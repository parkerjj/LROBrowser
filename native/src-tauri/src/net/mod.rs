pub(crate) mod registry;
mod relay;
mod relay_resume;
mod tcp;

#[cfg(test)]
mod relay_tests;
#[cfg(test)]
mod tests;

use std::{future::Future, time::Duration};

use registry::{CloseHandle, ConnectionRegistry, Writes};
use relay_resume::{CloseOutcome, LinkEnd};
use serde::{Deserialize, Serialize};
use tauri::{
    State, WebviewWindow,
    ipc::{InvokeResponseBody, JavaScriptChannelId},
};
use tokio::io::{AsyncRead, AsyncWrite};

use crate::policy::{validate_relay_url, validate_tcp_target, validate_tls_target};

pub(crate) fn public_tls_config() -> rustls::ClientConfig {
    let roots = rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    rustls::ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth()
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum NetKind {
    Tcp,
    Tls,
    Relay,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum NetEvent {
    Open,
    Failed {
        message: String,
    },
    #[serde(skip)]
    Data(Vec<u8>),
    State {
        state: RelayState,
    },
    Capacity {
        frames: usize,
        bytes: usize,
    },
    Closed {
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum NetEventChannel {
    Socket(String),
    Relay { channel: String, route: u32 },
}

#[derive(Serialize)]
struct RoutedNetEvent {
    route: u32,
    event: NetEvent,
}

fn encode_event(event: NetEvent, route: Option<u32>) -> Result<InvokeResponseBody, String> {
    if let NetEvent::Data(bytes) = event {
        let Some(route) = route else {
            return Ok(InvokeResponseBody::Raw(bytes));
        };
        let mut data = Vec::with_capacity(4 + bytes.len());
        data.extend_from_slice(&route.to_be_bytes());
        data.extend(bytes);
        return Ok(InvokeResponseBody::Raw(data));
    }
    let json = match route {
        Some(route) => serde_json::to_string(&RoutedNetEvent { route, event }),
        None => serde_json::to_string(&event),
    };
    json.map(InvokeResponseBody::Json)
        .map_err(|error| error.to_string())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub(crate) enum RelayProtocol {
    #[default]
    Auto,
    Legacy,
    Resume,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum RelayPhase {
    Connected,
    Reconnecting,
    Recovering,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum SelectedRelay {
    Legacy,
    Resume,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct RelayState {
    phase: RelayPhase,
    protocol: SelectedRelay,
    #[serde(skip_serializing_if = "Option::is_none")]
    recovery_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recovery_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pending_frames: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pending_bytes: Option<usize>,
}

trait ByteStream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> ByteStream for T {}

enum Transport {
    Stream(Box<dyn ByteStream>),
    Tls(Box<dyn ByteStream>),
}

impl Transport {
    fn stream(stream: impl ByteStream + 'static) -> Self {
        Self::Stream(Box::new(stream))
    }

    async fn run(
        self,
        writes: Writes,
        on_data: impl Fn(Vec<u8>) -> Result<(), String>,
    ) -> Result<(), String> {
        match self {
            Self::Stream(stream) => tcp::run(stream, writes, on_data, false).await,
            Self::Tls(stream) => tcp::run(stream, writes, on_data, true).await,
        }
    }
}

async fn connect(kind: NetKind, host: String, port: u16) -> Result<Transport, String> {
    match kind {
        NetKind::Tcp => {
            validate_tcp_target(&host, port).map_err(|error| error.to_string())?;
            tcp::connect_public(&host, port)
                .await
                .map(Transport::stream)
        }
        NetKind::Tls => {
            validate_tls_target(&host, port).map_err(|error| error.to_string())?;
            tcp::connect_tls(&host, port)
                .await
                .map(|stream| Transport::Tls(Box::new(stream)))
        }
        NetKind::Relay => Err("relay requires a session".into()),
    }
}

fn start_relay(
    registry: &ConnectionRegistry,
    owner: &str,
    url: String,
    mode: RelayProtocol,
    timing: relay_resume::Timing,
    emit: impl Fn(NetEvent) -> Result<(), String> + Send + Sync + 'static,
) -> Result<u64, String> {
    let (credited, credit) = tokio::sync::watch::channel(0);
    let (finished, closed) = tokio::sync::watch::channel(None);
    let (id, writes, mut cancelled) = registry.insert_relay(owner, credited, closed)?;
    let registry = registry.clone();
    tauri::async_runtime::spawn(async move {
        let mut io = relay_resume::RelayIo {
            registry: &registry,
            id,
            writes,
            credit,
            queued_ack: 0,
            emit: &emit,
        };
        let mut opened = false;
        let mut socket = None;
        let (event, outcome) = tokio::select! {
            biased;
            _ = &mut cancelled => {
                let ready = registry.resume_link_ready(id);
                let wait_for_peer = ready == Some(true);
                let received = *io.credit.borrow();
                // The cancel branch can overtake the relay's normal credit handler.
                let final_ack = (wait_for_peer && received > io.queued_ack).then_some(received);
                let closed = relay_resume::close(&mut socket, 1000, wait_for_peer, final_ack).await;
                (None, if ready == Some(false) { CloseOutcome::Unconfirmed } else { closed })
            }
            result = relay_resume::run(&url, mode, &timing, &mut io, &mut opened, &mut socket) => {
                // Finish a peer-initiated shutdown even if net_close arrives during the reply.
                let (error, outcome) = match result {
                    Ok(SelectedRelay::Resume) => {
                        let closed = relay_resume::close(&mut socket, 1000, false, None).await;
                        let error = (closed != CloseOutcome::Confirmed).then(|| "relay close handshake not confirmed".into());
                        (error, closed)
                    }
                    Ok(SelectedRelay::Legacy) => (None, CloseOutcome::Confirmed),
                    Err(LinkEnd::PeerRejected) => {
                        let closed = relay_resume::close(&mut socket, 4001, false, None).await;
                        let outcome = if closed == CloseOutcome::Confirmed {
                            CloseOutcome::PeerRejected
                        } else {
                            CloseOutcome::Unconfirmed
                        };
                        (Some(LinkEnd::PeerRejected.message()), outcome)
                    }
                    Err(error) => (Some(error.message()), CloseOutcome::Unconfirmed),
                };
                let event = if opened {
                    NetEvent::Closed { error }
                } else {
                    NetEvent::Failed { message: error.unwrap_or_else(|| "relay closed before ready".into()) }
                };
                (Some(event), if opened { outcome } else { CloseOutcome::Unconfirmed })
            }
        };
        drop(socket);
        registry.finish(id, event, &emit);
        // Wake net_close callers after the relay task has released the socket.
        finished.send_replace(Some(outcome));
    });
    Ok(id)
}

fn start(
    registry: &ConnectionRegistry,
    owner: &str,
    connect: impl Future<Output = Result<Transport, String>> + Send + 'static,
    emit: impl Fn(NetEvent) -> Result<(), String> + Send + Sync + 'static,
) -> Result<u64, String> {
    let (id, writes, mut cancelled) = registry.insert(owner)?;
    let registry = registry.clone();
    tauri::async_runtime::spawn(async move {
        const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
        let transport = tokio::select! {
            biased;
            _ = &mut cancelled => {
                registry.finish(id, None, &emit);
                return;
            }
            result = tokio::time::timeout(CONNECT_TIMEOUT, connect) => match result {
                Ok(result) => result,
                Err(_) => Err("connection timed out".into()),
            },
        };
        let event = match transport {
            Err(message) => Some(NetEvent::Failed { message }),
            Ok(transport) if registry.open(id, &emit) => {
                let error = tokio::select! {
                    biased;
                    _ = &mut cancelled => None,
                    result = transport.run(writes, |data| registry.data(id, data, &emit)) => result.err(),
                };
                Some(NetEvent::Closed { error })
            }
            Ok(_) => None,
        };
        registry.finish(id, event, &emit);
    });
    Ok(id)
}

#[tauri::command]
pub(crate) fn net_open(
    window: WebviewWindow,
    registry: State<'_, ConnectionRegistry>,
    kind: NetKind,
    host: String,
    port: u16,
    relay_protocol: Option<RelayProtocol>,
    on_event: NetEventChannel,
) -> Result<u64, String> {
    let owner = window.label();
    if matches!(kind, NetKind::Relay) {
        let target = validate_relay_url(&host).map_err(|error| error.to_string())?;
        let url = url::Url::parse(&target.url).map_err(|error| error.to_string())?;
        if url.host_str() != Some("port.lastro.cn") || url.port_or_known_default() != Some(443) {
            return Err("relay endpoint must be wss://port.lastro.cn/".into());
        }
        let NetEventChannel::Relay { channel, route } = on_event else {
            return Err("relay requires a shared event channel".into());
        };
        if route == 0 {
            return Err("invalid relay channel route".into());
        }
        let callback = channel.parse::<JavaScriptChannelId>()?;
        let on_event = registry.relay_channel(owner, channel, || {
            callback.channel_on(window.as_ref().clone())
        });
        return start_relay(
            &registry,
            owner,
            target.url,
            relay_protocol.unwrap_or_default(),
            relay_resume::Timing::default(),
            move |event| {
                on_event
                    .send(encode_event(event, Some(route))?)
                    .map_err(|error| error.to_string())
            },
        );
    }
    let NetEventChannel::Socket(channel) = on_event else {
        return Err("invalid socket event channel".into());
    };
    let on_event = channel
        .parse::<JavaScriptChannelId>()?
        .channel_on::<_, InvokeResponseBody>(window.as_ref().clone());
    start(&registry, owner, connect(kind, host, port), move |event| {
        on_event
            .send(encode_event(event, None)?)
            .map_err(|error| error.to_string())
    })
}

#[tauri::command]
pub(crate) fn net_receive(
    window: WebviewWindow,
    registry: State<'_, ConnectionRegistry>,
    id: u64,
    received: u32,
) -> Result<(), String> {
    registry.credit(window.label(), id, received)
}

#[tauri::command]
pub(crate) async fn net_send(
    window: WebviewWindow,
    registry: State<'_, ConnectionRegistry>,
    id: u64,
    bytes: Vec<u8>,
) -> Result<(), String> {
    registry.send(window.label(), id, bytes).await
}

#[tauri::command]
pub(crate) async fn net_close(
    window: WebviewWindow,
    registry: State<'_, ConnectionRegistry>,
    id: u64,
    received: Option<u32>,
    map_restart: Option<bool>,
) -> Result<bool, String> {
    match registry.close(window.label(), id, received)? {
        CloseHandle::Immediate(confirmed) => Ok(confirmed),
        CloseHandle::Wait(mut closed) => {
            Ok(closed.wait_for(Option::is_some).await.is_ok_and(|result| {
                result.is_some_and(|outcome| outcome.allows_close(map_restart == Some(true)))
            }))
        }
    }
}
