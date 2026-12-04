use std::{collections::VecDeque, fmt::Write as _, future::Future, time::Duration};

use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::{
    sync::watch,
    time::{Instant, sleep_until, timeout, timeout_at},
};
use tokio_tungstenite::tungstenite::{
    Error, Message,
    error::ProtocolError,
    protocol::{CloseFrame, frame::coding::CloseCode},
};

use super::{
    NetEvent, RelayPhase, RelayProtocol, RelayState, SelectedRelay, Writes,
    registry::{ConnectionRegistry, Write},
    relay::{self, ConnectError, RelayHeaders, RelaySocket},
};

pub(super) const MAX_BYTES: usize = 1_048_576;
pub(super) const MAX_FRAMES: usize = 4_096;
const MAX_CONTROL: usize = 4_096;
const INITIAL: Duration = Duration::from_secs(15);
const HANDSHAKE: Duration = Duration::from_secs(5);
const IDLE: Duration = Duration::from_secs(15);
const RECOVERY: Duration = Duration::from_secs(65);
const CLOSE_TIMEOUT: Duration = Duration::from_secs(1);

pub(super) struct Timing {
    pub retry_delay: Duration,
    pub recovery_quiet: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            retry_delay: Duration::from_secs(1),
            recovery_quiet: Duration::from_millis(250),
        }
    }
}

pub(super) struct RelayIo<'a> {
    pub registry: &'a ConnectionRegistry,
    pub id: u64,
    pub writes: Writes,
    pub credit: watch::Receiver<u32>,
    pub queued_ack: u32,
    pub emit: &'a (dyn Fn(NetEvent) -> Result<(), String> + Send + Sync),
}

struct Session {
    token: String,
    attempt: u32,
    offered: u32,
    sent: u32,
    acknowledged: u32,
    outbound: VecDeque<Message>,
    outbound_bytes: usize,
    received: u32,
    credited: u32,
    inbound_sizes: VecDeque<usize>,
    inbound_bytes: usize,
    recovery_count: u32,
}

pub(super) enum LinkEnd {
    Clean,
    PeerRejected,
    Retry(String),
    Expired,
    Terminal(String),
}

impl LinkEnd {
    pub(super) fn message(self) -> String {
        match self {
            Self::Clean => "relay closed before ready".into(),
            Self::PeerRejected => "relay rejected the session".into(),
            Self::Retry(message) | Self::Terminal(message) => message,
            Self::Expired => "relay recovery expired".into(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum CloseOutcome {
    Confirmed,
    PeerRejected,
    Unconfirmed,
}

impl CloseOutcome {
    pub(super) fn allows_close(self, map_restart: bool) -> bool {
        self == Self::Confirmed || (map_restart && self == Self::PeerRejected)
    }
}

impl From<String> for LinkEnd {
    fn from(error: String) -> Self {
        Self::Terminal(error)
    }
}

type LinkResult<T> = Result<T, LinkEnd>;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Control {
    Ready { ack: u32 },
    Ack { ack: u32 },
    Ping,
}

impl Session {
    fn new() -> Result<Self, String> {
        let mut bytes = [0; 32];
        rustls::crypto::ring::default_provider()
            .secure_random
            .fill(&mut bytes)
            .map_err(|_| "relay session randomness unavailable")?;
        let mut token = String::with_capacity(64);
        for byte in bytes {
            write!(&mut token, "{byte:02x}").expect("writing to a String cannot fail");
        }
        Ok(Self {
            token,
            attempt: 0,
            offered: 0,
            sent: 0,
            acknowledged: 0,
            outbound: VecDeque::new(),
            outbound_bytes: 0,
            received: 0,
            credited: 0,
            inbound_sizes: VecDeque::new(),
            inbound_bytes: 0,
            recovery_count: 0,
        })
    }

    fn stage(&mut self, write: Write) -> LinkResult<()> {
        let size = write.bytes.len() + 4;
        if write.bytes.is_empty()
            || self.outbound.len() >= MAX_FRAMES
            || size > MAX_BYTES - self.outbound_bytes
            || self.sent == u32::MAX
        {
            let message = "native relay write queue exceeded".to_owned();
            let _ = write.result.send(Err(message.clone()));
            return Err(LinkEnd::Terminal(message));
        }
        self.sent += 1;
        let mut bytes = Vec::with_capacity(size);
        bytes.extend_from_slice(&self.sent.to_be_bytes());
        bytes.extend_from_slice(&write.bytes);
        self.outbound.push_back(Message::binary(bytes));
        self.outbound_bytes += size;
        let _ = write.result.send(Ok(()));
        Ok(())
    }

    fn acknowledge(&mut self, ack: u32, io: &RelayIo<'_>) -> LinkResult<()> {
        if ack < self.acknowledged || ack > self.offered {
            return Err(invalid("invalid relay ACK"));
        }
        let frames = (ack - self.acknowledged) as usize;
        if frames > 0 {
            let bytes = self.outbound.drain(..frames).map(|frame| frame.len()).sum();
            self.outbound_bytes -= bytes;
            self.acknowledged = ack;
            io.registry.capacity(io.id, frames, bytes, io.emit)?;
        }
        Ok(())
    }

    fn receive(&mut self, bytes: &[u8], io: &RelayIo<'_>) -> LinkResult<bool> {
        if bytes.len() <= 4 {
            return Err(invalid("invalid relay binary frame"));
        }
        let sequence = u32::from_be_bytes(bytes[..4].try_into().unwrap());
        if sequence == 0 || sequence > self.received.saturating_add(1) {
            return Err(invalid("invalid relay packet sequence"));
        }
        if sequence <= self.received {
            return Ok(false);
        }
        if self.inbound_sizes.len() >= MAX_FRAMES || bytes.len() > MAX_BYTES - self.inbound_bytes {
            return Err(invalid("native relay receive queue exceeded"));
        }
        io.registry.data(io.id, bytes[4..].to_vec(), io.emit)?;
        self.received = sequence;
        self.inbound_bytes += bytes.len();
        self.inbound_sizes.push_back(bytes.len());
        Ok(true)
    }

    fn collect_credit(&mut self, io: &mut RelayIo<'_>) -> bool {
        let credited = *io.credit.borrow_and_update();
        let previous = self.credited;
        let bytes: usize = self
            .inbound_sizes
            .drain(..(credited - previous) as usize)
            .sum();
        self.inbound_bytes -= bytes;
        self.credited = credited;
        credited != previous
    }

    fn state(
        &self,
        io: &RelayIo<'_>,
        phase: RelayPhase,
        outage: Option<Instant>,
    ) -> LinkResult<()> {
        io.registry.state(
            io.id,
            RelayState {
                phase,
                protocol: SelectedRelay::Resume,
                recovery_count: Some(self.recovery_count),
                recovery_ms: outage.map(|start| start.elapsed().as_millis() as u64),
                pending_frames: Some(self.outbound.len()),
                pending_bytes: Some(self.outbound_bytes),
            },
            io.emit,
        )?;
        Ok(())
    }

    async fn stage_while<T>(
        &mut self,
        io: &mut RelayIo<'_>,
        future: impl Future<Output = LinkResult<T>>,
    ) -> LinkResult<T> {
        tokio::pin!(future);
        loop {
            tokio::select! {
                result = &mut future => return result,
                write = io.writes.recv() => self.stage(write.ok_or(LinkEnd::Clean)?)?,
            }
        }
    }
}

pub(super) async fn run(
    url: &str,
    mode: RelayProtocol,
    timing: &Timing,
    io: &mut RelayIo<'_>,
    opened: &mut bool,
    socket: &mut Option<RelaySocket>,
) -> LinkResult<SelectedRelay> {
    let initial_deadline = Instant::now() + INITIAL;
    let offer = mode != RelayProtocol::Legacy;
    let initial = timeout_at(
        initial_deadline,
        relay::connect(url, &RelayHeaders::OFFICIAL, offer),
    )
    .await
    .map_err(|_| invalid("relay handshake timed out"))?;
    let legacy = match initial {
        Ok(link) => {
            *socket = Some(link);
            !offer
        }
        Err(ConnectError::MissingSubprotocol) if mode == RelayProtocol::Auto => {
            let link = timeout_at(
                initial_deadline,
                relay::connect(url, &RelayHeaders::OFFICIAL, false),
            )
            .await
            .map_err(|_| invalid("relay handshake timed out"))?
            .map_err(ConnectError::message)?;
            *socket = Some(link);
            true
        }
        Err(error) => return Err(error.message().into()),
    };
    if legacy {
        io.registry.state(
            io.id,
            RelayState {
                phase: RelayPhase::Connected,
                protocol: SelectedRelay::Legacy,
                recovery_count: None,
                recovery_ms: None,
                pending_frames: None,
                pending_bytes: None,
            },
            io.emit,
        )?;
        *opened = true;
        let id = io.id;
        return relay::run(socket.as_mut().unwrap(), &mut io.writes, |bytes| {
            io.registry.data(id, bytes, io.emit)
        })
        .await
        .map(|()| SelectedRelay::Legacy)
        .map_err(Into::into);
    }
    let mut session = Session::new()?;
    match resumed(
        url,
        timing,
        io,
        opened,
        socket,
        &mut session,
        initial_deadline,
    )
    .await
    {
        Ok(()) | Err(LinkEnd::Clean) => Ok(SelectedRelay::Resume),
        Err(LinkEnd::Expired) => {
            *socket = None;
            Err(LinkEnd::Expired)
        }
        Err(LinkEnd::Terminal(message)) => {
            close(socket, 4001, false, None).await;
            Err(LinkEnd::Terminal(message))
        }
        Err(error) => Err(error),
    }
}

async fn resumed(
    url: &str,
    timing: &Timing,
    io: &mut RelayIo<'_>,
    opened: &mut bool,
    socket: &mut Option<RelaySocket>,
    session: &mut Session,
    initial_deadline: Instant,
) -> LinkResult<()> {
    session.attempt = 1;
    let link = socket.as_mut().unwrap();
    handshake(session, io, link, initial_deadline, false).await?;
    session.state(io, RelayPhase::Connected, None)?;
    *opened = true;
    let mut outage = None;
    loop {
        let active = link_loop(session, timing, io, socket.as_mut().unwrap(), &mut outage).await;
        match active {
            Err(LinkEnd::Retry(_)) => {}
            other => return other,
        }
        let start = *outage.get_or_insert_with(|| {
            session.recovery_count = session.recovery_count.saturating_add(1);
            Instant::now()
        });
        let deadline = start + RECOVERY;
        loop {
            if Instant::now() >= deadline {
                return Err(LinkEnd::Expired);
            }
            session.state(io, RelayPhase::Reconnecting, Some(start))?;
            let retry_at = (Instant::now() + timing.retry_delay).min(deadline);
            // Retire the old link within the same recovery window.
            let _ = timeout_at(deadline, close(socket, 4000, false, None)).await;
            session
                .stage_while(io, async {
                    sleep_until(retry_at).await;
                    Ok(())
                })
                .await?;
            if Instant::now() >= deadline {
                return Err(LinkEnd::Expired);
            }
            session.attempt = session
                .attempt
                .checked_add(1)
                .ok_or_else(|| invalid("relay attempt limit reached"))?;
            let handshake_deadline = (Instant::now() + HANDSHAKE).min(deadline);
            let upgrade = session
                .stage_while(io, async {
                    match timeout_at(
                        handshake_deadline,
                        relay::connect(url, &RelayHeaders::OFFICIAL, true),
                    )
                    .await
                    {
                        Ok(result) => result.map_err(|error| match error {
                            ConnectError::Transient(message) => LinkEnd::Retry(message),
                            other => LinkEnd::Terminal(other.message()),
                        }),
                        Err(_) => Err(LinkEnd::Retry("relay handshake timed out".into())),
                    }
                })
                .await;
            match upgrade {
                Ok(link) => *socket = Some(link),
                Err(LinkEnd::Retry(_)) => continue,
                Err(error) => return Err(error),
            }
            let link = socket.as_mut().unwrap();
            match handshake(session, io, link, handshake_deadline, true).await {
                Ok(()) => break,
                Err(LinkEnd::Retry(_)) => {}
                Err(error) => return Err(error),
            }
        }
    }
}

async fn handshake(
    session: &mut Session,
    io: &mut RelayIo<'_>,
    socket: &mut RelaySocket,
    deadline: Instant,
    resume: bool,
) -> LinkResult<()> {
    session.collect_credit(io);
    let hello = json!({
        "type": if resume { "resume" } else { "open" },
        "token": session.token,
        "attempt": session.attempt,
        "ack": session.credited,
    });
    let ack = session
        .stage_while(io, async {
            timeout_at(deadline, async {
                socket
                    .send(Message::text(hello.to_string()))
                    .await
                    .map_err(wire_error)?;
                loop {
                    match next_frame(socket).await? {
                        Message::Text(text) => match control(&text)? {
                            Control::Ready { ack } => return Ok(ack),
                            Control::Ping => pong(socket).await?,
                            Control::Ack { .. } => {
                                return Err(invalid("unexpected relay handshake control"));
                            }
                        },
                        Message::Ping(_) => socket.flush().await.map_err(wire_error)?,
                        Message::Pong(_) => {}
                        Message::Close(close) => return Err(close_end(close)),
                        _ => return Err(invalid("unexpected relay handshake frame")),
                    }
                }
            })
            .await
            .unwrap_or_else(|_| Err(LinkEnd::Retry("relay handshake timed out".into())))
        })
        .await?;
    io.queued_ack = session.credited;
    session.acknowledge(ack, io)
}

async fn link_loop(
    session: &mut Session,
    timing: &Timing,
    io: &mut RelayIo<'_>,
    socket: &mut RelaySocket,
    outage: &mut Option<Instant>,
) -> LinkResult<()> {
    let mut last_input = Instant::now();
    let mut idle = last_input + IDLE;
    let mut recovery_ping: Option<Instant> = None;
    let mut written = session.acknowledged;
    if let Some(start) = *outage {
        if last_input >= start + RECOVERY {
            return Err(LinkEnd::Expired);
        }
        session.state(io, RelayPhase::Recovering, Some(start))?;
    }
    loop {
        let recovery_deadline = outage.map(|start| start + RECOVERY);
        let deadline = recovery_deadline.map_or(idle, |recovery| recovery.min(idle));
        if Instant::now() >= deadline {
            return deadline_error(recovery_deadline);
        }
        if written < session.sent {
            let frame = session.outbound[(written - session.acknowledged) as usize].clone();
            wire_until(deadline, socket.feed(frame)).await?;
            written += 1;
            session.offered = session.offered.max(written);
            wire_until(deadline, socket.flush()).await?;
            continue;
        }
        let quiet_at = recovery_ping.map(|ping| ping.max(last_input) + timing.recovery_quiet);
        tokio::select! {
            biased;
            _ = sleep_until(deadline) => return deadline_error(recovery_deadline),
            changed = io.credit.changed() => {
                changed.map_err(|_| LinkEnd::Clean)?;
                if session.collect_credit(io) {
                    wire_until(deadline, socket.feed(ack_frame(session.credited))).await?;
                    // A close will flush queued frames even if it interrupts this flush.
                    io.queued_ack = session.credited;
                    wire_until(deadline, socket.flush()).await?;
                }
            }
            write = io.writes.recv() => session.stage(write.ok_or(LinkEnd::Clean)?)?,
            frame = next_frame(socket) => {
                let frame = frame?;
                idle = Instant::now() + IDLE;
                match frame {
                    Message::Text(text) => match control(&text)? {
                        Control::Ack { ack } => session.acknowledge(ack, io)?,
                        Control::Ping => {
                            wire_until(deadline, pong(socket)).await?;
                            if outage.is_some() {
                                recovery_ping.get_or_insert_with(Instant::now);
                            }
                        }
                        Control::Ready { .. } => return Err(invalid("unexpected relay ready")),
                    },
                    Message::Binary(bytes) => {
                        if session.receive(&bytes, io)? {
                            last_input = Instant::now();
                        } else {
                            wire_until(deadline, socket.send(ack_frame(session.credited))).await?;
                        }
                    }
                    Message::Ping(_) => wire_until(deadline, socket.flush()).await?,
                    Message::Pong(_) => {}
                    Message::Close(close) => return Err(close_end(close)),
                    _ => return Err(invalid("unexpected relay frame")),
                }
            }
            _ = sleep_until(quiet_at.unwrap_or(deadline)), if quiet_at.is_some() && session.received == session.credited => {
                session.state(io, RelayPhase::Connected, outage.take())?;
                recovery_ping = None;
            }
        }
    }
}

fn invalid(message: &str) -> LinkEnd {
    LinkEnd::Terminal(message.into())
}

fn control(text: &str) -> LinkResult<Control> {
    if text.len() > MAX_CONTROL {
        return Err(invalid("invalid relay control size"));
    }
    serde_json::from_str(text).map_err(|_| invalid("invalid relay control"))
}

fn wire_error(error: Error) -> LinkEnd {
    match error {
        Error::Io(ref io) if io.kind() != std::io::ErrorKind::InvalidData => {
            LinkEnd::Retry("relay connection lost".into())
        }
        Error::ConnectionClosed | Error::Protocol(ProtocolError::ResetWithoutClosingHandshake) => {
            LinkEnd::Retry("relay connection lost".into())
        }
        _ => invalid("invalid relay websocket traffic"),
    }
}

fn deadline_error(recovery: Option<Instant>) -> LinkResult<()> {
    if recovery.is_some_and(|deadline| Instant::now() >= deadline) {
        return Err(LinkEnd::Expired);
    }
    Err(LinkEnd::Retry("relay connection idle".into()))
}

async fn wire_until<T, E: Into<LinkEnd>>(
    deadline: Instant,
    future: impl Future<Output = Result<T, E>>,
) -> LinkResult<T> {
    timeout_at(deadline, future)
        .await
        .map_err(|_| LinkEnd::Retry("relay write timed out".into()))?
        .map_err(Into::into)
}

impl From<Error> for LinkEnd {
    fn from(error: Error) -> Self {
        wire_error(error)
    }
}

async fn next_frame(socket: &mut RelaySocket) -> LinkResult<Message> {
    socket
        .next()
        .await
        .ok_or_else(|| LinkEnd::Retry("relay connection lost".into()))?
        .map_err(wire_error)
}

fn close_end(close: Option<CloseFrame>) -> LinkEnd {
    // Return the classification before flushing the automatically queued reply.
    match close.map(|frame| u16::from(frame.code)) {
        Some(1000) => LinkEnd::Clean,
        Some(4001) => LinkEnd::PeerRejected,
        Some(1002 | 1003 | 1007 | 1008 | 1009 | 1010) => invalid("relay rejected the session"),
        _ => LinkEnd::Retry("relay connection lost".into()),
    }
}

fn ack_frame(ack: u32) -> Message {
    Message::text(json!({ "type": "ack", "ack": ack }).to_string())
}

async fn pong(socket: &mut RelaySocket) -> Result<(), Error> {
    socket.send(Message::text(r#"{"type":"pong"}"#)).await
}

pub(super) async fn close(
    socket: &mut Option<RelaySocket>,
    code: u16,
    wait_for_peer: bool,
    final_ack: Option<u32>,
) -> CloseOutcome {
    use CloseOutcome::{Confirmed, PeerRejected, Unconfirmed};
    let Some(mut socket) = socket.take() else {
        return if wait_for_peer {
            Unconfirmed
        } else {
            Confirmed
        };
    };
    let frame = CloseFrame {
        code: CloseCode::from(code),
        reason: "".into(),
    };
    timeout(CLOSE_TIMEOUT, async {
        if let Some(ack) = final_ack
            && socket.send(ack_frame(ack)).await.is_err()
        {
            return Unconfirmed;
        }
        match socket.close(Some(frame)).await {
            Ok(()) if wait_for_peer => {
                while let Some(Ok(message)) = socket.next().await {
                    if let Message::Close(frame) = message {
                        return match frame.map(|frame| u16::from(frame.code)) {
                            Some(1000) => Confirmed,
                            Some(4001) => PeerRejected,
                            _ => Unconfirmed,
                        };
                    }
                }
                Unconfirmed
            }
            Ok(()) => Confirmed,
            Err(Error::Protocol(ProtocolError::SendAfterClosing)) if !wait_for_peer => {
                if socket.flush().await.is_ok() {
                    Confirmed
                } else {
                    Unconfirmed
                }
            }
            Err(_) => Unconfirmed,
        }
    })
    .await
    .unwrap_or(Unconfirmed)
}
