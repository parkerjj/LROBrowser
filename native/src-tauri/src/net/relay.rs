use std::{error::Error as _, io::ErrorKind, time::Duration};

use futures_util::{SinkExt, StreamExt};
use reqwest::{Client, Response, StatusCode, Upgraded, Version};
use tokio_tungstenite::{
    WebSocketStream,
    tungstenite::{
        Message,
        handshake::{client::generate_key, derive_accept_key},
        http::header::{
            CONNECTION, CONTENT_LENGTH, HeaderMap, HeaderName, ORIGIN, REFERER,
            SEC_WEBSOCKET_ACCEPT, SEC_WEBSOCKET_EXTENSIONS, SEC_WEBSOCKET_KEY,
            SEC_WEBSOCKET_PROTOCOL, SEC_WEBSOCKET_VERSION, TRANSFER_ENCODING, UPGRADE, USER_AGENT,
        },
        protocol::{Role, WebSocketConfig},
    },
};
use url::Url;

use crate::policy::CHROME_UA;

use super::{Writes, public_tls_config};

pub(super) type RelaySocket = WebSocketStream<Upgraded>;
const SUBPROTOCOL: &str = "wsproxy.resume.v1";
const MAX_UPGRADE_HEADER_BYTES: usize = 64 * 1024;

pub(super) enum ConnectError {
    MissingSubprotocol,
    Transient(String),
    Terminal(String),
}

impl ConnectError {
    pub(super) fn message(self) -> String {
        match self {
            Self::MissingSubprotocol => "relay did not negotiate wsproxy.resume.v1".into(),
            Self::Terminal(message) | Self::Transient(message) => message,
        }
    }
}

pub(super) struct RelayHeaders {
    origin: &'static str,
    referer: &'static str,
    user_agent: &'static str,
}

impl RelayHeaders {
    pub(super) const OFFICIAL: Self = Self {
        origin: "https://game.lastro.cn",
        referer: "https://game.lastro.cn/",
        user_agent: CHROME_UA,
    };
}

pub(super) async fn connect(
    url: &str,
    headers: &RelayHeaders,
    resume: bool,
) -> Result<RelaySocket, ConnectError> {
    let invalid_url = || ConnectError::Terminal("invalid relay URL".into());
    let mut url = Url::parse(url).map_err(|_| invalid_url())?;
    let scheme = match url.scheme() {
        "wss" => "https",
        "ws" => "http",
        _ => return Err(invalid_url()),
    };
    url.set_scheme(scheme).map_err(|_| invalid_url())?;

    // Keep the HTTP response until every upgrade field has been verified. The
    // tungstenite client does not return the response for a missing subprotocol.
    let client = Client::builder()
        .http1_only()
        .http1_max_headers(124)
        .no_proxy()
        .no_gzip()
        .pool_max_idle_per_host(0)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .tls_backend_preconfigured(public_tls_config())
        .build()
        .map_err(handshake_error)?;
    let key = generate_key();
    let mut request = client
        .get(url)
        .header(ORIGIN, headers.origin)
        .header(REFERER, headers.referer)
        .header(USER_AGENT, headers.user_agent)
        .header(UPGRADE, "websocket")
        .header(CONNECTION, "Upgrade")
        .header(SEC_WEBSOCKET_VERSION, "13")
        .header(SEC_WEBSOCKET_KEY, &key);
    if resume {
        request = request.header(SEC_WEBSOCKET_PROTOCOL, SUBPROTOCOL);
    }
    let response = request.send().await.map_err(handshake_error)?;
    let selected = verify_upgrade(&response, &key, resume)?;
    let stream = response.upgrade().await.map_err(handshake_error)?;
    if resume && !selected {
        return Err(ConnectError::MissingSubprotocol);
    }

    let config = resume.then(|| {
        let max = super::relay_resume::MAX_BYTES;
        WebSocketConfig::default()
            .max_message_size(Some(max))
            .max_frame_size(Some(max))
            // Keep a complete game frame in the sink until the caller flushes it.
            .write_buffer_size(max + 14)
            .max_write_buffer_size(max * 2)
    });
    Ok(WebSocketStream::from_raw_socket(stream, Role::Client, config).await)
}

fn single_header(headers: &HeaderMap, name: HeaderName) -> Result<Option<&str>, ConnectError> {
    let mut values = headers.get_all(name).into_iter();
    let value = values.next().map(|value| value.to_str());
    match (value, values.next()) {
        (None, _) => Ok(None),
        (Some(Ok(value)), None) => Ok(Some(value)),
        _ => Err(ConnectError::Terminal(
            "invalid relay handshake header".into(),
        )),
    }
}

fn verify_upgrade(response: &Response, key: &str, resume: bool) -> Result<bool, ConnectError> {
    if response.status() != StatusCode::SWITCHING_PROTOCOLS {
        return Err(ConnectError::Terminal(format!(
            "relay handshake failed: HTTP {}",
            response.status().as_u16()
        )));
    }
    let headers = response.headers();
    let upgrade = single_header(headers, UPGRADE)?;
    let connection = single_header(headers, CONNECTION)?;
    let accept = single_header(headers, SEC_WEBSOCKET_ACCEPT)?;
    let header_bytes: usize = headers
        .iter()
        .map(|(name, value)| name.as_str().len() + value.as_bytes().len() + 4)
        .sum();
    if response.version() != Version::HTTP_11
        || header_bytes > MAX_UPGRADE_HEADER_BYTES
        || !upgrade.is_some_and(|value| value.eq_ignore_ascii_case("websocket"))
        || !connection.is_some_and(|value| value.eq_ignore_ascii_case("upgrade"))
        || accept != Some(derive_accept_key(key.as_bytes()).as_str())
        || headers.contains_key(SEC_WEBSOCKET_EXTENSIONS)
        || headers.contains_key(CONTENT_LENGTH)
        || headers.contains_key(TRANSFER_ENCODING)
    {
        return Err(ConnectError::Terminal(
            "invalid relay handshake headers".into(),
        ));
    }
    match single_header(headers, SEC_WEBSOCKET_PROTOCOL)? {
        Some(SUBPROTOCOL) if resume => Ok(true),
        None => Ok(false),
        Some(_) => Err(ConnectError::Terminal(
            "unexpected relay subprotocol".into(),
        )),
    }
}

fn handshake_error(error: reqwest::Error) -> ConnectError {
    let mut source = error.source();
    let mut transient = error.is_timeout() || error.is_dns();
    while let Some(cause) = source {
        if cause.is::<rustls::Error>() {
            transient = false;
            break;
        }
        if let Some(http) = cause.downcast_ref::<hyper::Error>() {
            if http.is_parse() {
                transient = false;
                break;
            }
            transient |= http.is_incomplete_message() || http.is_canceled() || http.is_closed();
        }
        if let Some(io) = cause.downcast_ref::<std::io::Error>() {
            if io.kind() == ErrorKind::InvalidData {
                transient = false;
                break;
            }
            transient = true;
        }
        source = cause.source();
    }
    if transient {
        ConnectError::Transient("relay handshake interrupted".into())
    } else {
        ConnectError::Terminal("relay handshake failed".into())
    }
}

pub(super) async fn run(
    socket: &mut RelaySocket,
    writes: &mut Writes,
    on_data: impl Fn(Vec<u8>) -> Result<(), String>,
) -> Result<(), String> {
    let (mut sink, mut frames) = socket.split();
    let read = async {
        while let Some(frame) = frames.next().await {
            match frame.map_err(|error| error.to_string())? {
                Message::Binary(bytes) => on_data(bytes.to_vec())?,
                Message::Close(_) => return Ok(true),
                _ => {}
            }
        }
        Ok::<_, String>(false)
    };
    let write = async {
        while let Some(write) = writes.recv().await {
            let result = sink
                .send(Message::Binary(write.bytes.into()))
                .await
                .map_err(|error| error.to_string());
            let _ = write.result.send(result.clone());
            result?;
        }
        Ok(())
    };
    let peer_closed = tokio::select! {
        result = read => result?,
        result = write => return result,
    };
    if peer_closed {
        // Tungstenite queues the reply to Close. Bound the flush if the peer stops reading.
        let _ = tokio::time::timeout(Duration::from_secs(1), sink.flush()).await;
    }
    Ok(())
}
