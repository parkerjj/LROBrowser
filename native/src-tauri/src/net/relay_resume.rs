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
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            retry_delay: Duration::from_secs(1),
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

enum LinkEnd {
    Clean,
    Retry(String),
    Terminal(String),
}

impl From<String> for LinkEnd {
    fn from(error: String) -> Self {
        Self::Terminal(error)
    }
}

type LinkResult<T> = Result<T, LinkEnd>;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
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
) -> Result<(), String> {
    let initial_deadline = Instant::now() + INITIAL;
    let offer = mode != RelayProtocol::Legacy;
    let initial = timeout_at(
        initial_deadline,
        relay::connect(url, &RelayHeaders::OFFICIAL, offer),
    )
    .await
    .map_err(|_| "relay handshake timed out")?;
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
            .map_err(|_| "relay handshake timed out")?
            .map_err(ConnectError::message)?;
            *socket = Some(link);
            true
        }
        Err(error) => return Err(error.message()),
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
        .await;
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
        Ok(()) | Err(LinkEnd::Clean) => Ok(()),
        Err(LinkEnd::Retry(message) | LinkEnd::Terminal(message)) => Err(message),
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
    loop {
        match link_loop(session, io, socket.as_mut().unwrap()).await {
            Err(LinkEnd::Retry(_)) => {}
            other => return other,
        }
        session.recovery_count = session.recovery_count.saturating_add(1);
        let start = Instant::now();
        let deadline = start + RECOVERY;
        loop {
            session.state(io, RelayPhase::Reconnecting, Some(start))?;
            let retry_at = (Instant::now() + timing.retry_delay).min(deadline);
            session
                .stage_while(io, async {
                    let _ = timeout_at(retry_at, close(socket, 4000, None)).await;
                    sleep_until(retry_at).await;
                    Ok(())
                })
                .await?;
            if Instant::now() >= deadline {
                return Err(invalid("relay recovery expired"));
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
                        // A failed upgrade says nothing about the session itself.
                        Ok(result) => result.map_err(|error| match error {
                            ConnectError::Failed(message) => LinkEnd::Retry(message),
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
        // The relay sends missed game data after Ready with no end marker.
        session.state(io, RelayPhase::Connected, Some(start))?;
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
    io: &mut RelayIo<'_>,
    socket: &mut RelaySocket,
) -> LinkResult<()> {
    let mut idle = Instant::now() + IDLE;
    let mut written = session.acknowledged;
    loop {
        if written < session.sent {
            let frame = session.outbound[(written - session.acknowledged) as usize].clone();
            wire_until(idle, socket.feed(frame)).await?;
            written += 1;
            session.offered = session.offered.max(written);
            wire_until(idle, socket.flush()).await?;
            continue;
        }
        tokio::select! {
            biased;
            changed = io.credit.changed() => {
                changed.map_err(|_| LinkEnd::Clean)?;
                if session.collect_credit(io) {
                    wire_until(idle, socket.feed(ack_frame(session.credited))).await?;
                    // A close will flush queued frames even if it interrupts this flush.
                    io.queued_ack = session.credited;
                    wire_until(idle, socket.flush()).await?;
                }
            }
            write = io.writes.recv() => session.stage(write.ok_or(LinkEnd::Clean)?)?,
            frame = next_frame(socket) => {
                let frame = frame?;
                idle = Instant::now() + IDLE;
                match frame {
                    Message::Text(text) => match control(&text)? {
                        Control::Ack { ack } => session.acknowledge(ack, io)?,
                        Control::Ping => wire_until(idle, pong(socket)).await?,
                        Control::Ready { .. } => return Err(invalid("unexpected relay ready")),
                    },
                    Message::Binary(bytes) => {
                        if !session.receive(&bytes, io)? {
                            wire_until(idle, socket.send(ack_frame(session.credited))).await?;
                        }
                    }
                    Message::Ping(_) => wire_until(idle, socket.flush()).await?,
                    Message::Pong(_) => {}
                    Message::Close(close) => return Err(close_end(close)),
                    _ => return Err(invalid("unexpected relay frame")),
                }
            }
            // Last, so data that is already waiting still proves the link is alive.
            _ = sleep_until(idle) => return Err(LinkEnd::Retry("relay connection idle".into())),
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

// 4001 is also how the relay reports that the game server closed its TCP
// connection. Every other code is a lost link that the session survives.
fn close_end(close: Option<CloseFrame>) -> LinkEnd {
    match close.map(|frame| u16::from(frame.code)) {
        Some(1000) => LinkEnd::Clean,
        Some(4001) => invalid("relay session ended (4001)"),
        _ => LinkEnd::Retry("relay connection lost".into()),
    }
}

fn ack_frame(ack: u32) -> Message {
    Message::text(json!({ "type": "ack", "ack": ack }).to_string())
}

async fn pong(socket: &mut RelaySocket) -> Result<(), Error> {
    socket.send(Message::text(r#"{"type":"pong"}"#)).await
}

/// Flush the final ACK and Close, then read until the peer answers: dropping a
/// TCP connection with unread data would reset it before the relay sees Close.
pub(super) async fn close(socket: &mut Option<RelaySocket>, code: u16, final_ack: Option<u32>) {
    let Some(mut socket) = socket.take() else {
        return;
    };
    let frame = CloseFrame {
        code: CloseCode::from(code),
        reason: "".into(),
    };
    let _ = timeout(CLOSE_TIMEOUT, async {
        if let Some(ack) = final_ack {
            socket.send(ack_frame(ack)).await?;
        }
        match socket.close(Some(frame)).await {
            // The peer closed first, so only the queued reply is left to flush.
            Err(Error::Protocol(ProtocolError::SendAfterClosing)) => socket.flush().await?,
            result => {
                result?;
                while !socket
                    .next()
                    .await
                    .transpose()?
                    .is_none_or(|reply| reply.is_close())
                {}
            }
        }
        Ok::<_, Error>(())
    })
    .await;
}
