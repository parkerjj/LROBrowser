use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot},
    time::timeout,
};
use tokio_tungstenite::{
    WebSocketStream, accept_hdr_async,
    tungstenite::{
        Message,
        handshake::server::{Request, Response},
        protocol::{CloseFrame, frame::coding::CloseCode},
    },
};

use super::{
    NetEvent, RelayPhase, RelayProtocol, SelectedRelay, registry::ConnectionRegistry,
    relay_resume::Timing,
};

const TIMEOUT: Duration = Duration::from_secs(5);
const PROTOCOL: &str = "wsproxy.resume.v1";
type Peer = WebSocketStream<TcpStream>;

fn start(
    registry: &ConnectionRegistry,
    listener: &TcpListener,
    mode: RelayProtocol,
) -> (u64, mpsc::UnboundedReceiver<NetEvent>) {
    let (tx, rx) = mpsc::unbounded_channel();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let timing = Timing {
        retry_delay: Duration::from_millis(20),
        recovery_quiet: Duration::from_millis(40),
    };
    let id = super::start_relay(registry, "main", url, mode, timing, move |event| {
        tx.send(event).map_err(|error| error.to_string())
    })
    .unwrap();
    (id, rx)
}

#[expect(
    clippy::result_large_err,
    reason = "tungstenite owns the HTTP handshake response"
)]
async fn upgrade(listener: &TcpListener, offer_expected: bool, resume: bool) -> Peer {
    let (stream, _) = listener.accept().await.unwrap();
    accept_hdr_async(stream, |request: &Request, mut response: Response| {
        assert_eq!(
            request
                .headers()
                .get("Sec-WebSocket-Protocol")
                .map(|header| header.to_str().unwrap()),
            offer_expected.then_some(PROTOCOL)
        );
        assert_eq!(request.headers()["Origin"], "https://game.lastro.cn");
        if resume {
            response
                .headers_mut()
                .insert("Sec-WebSocket-Protocol", PROTOCOL.parse().unwrap());
        }
        Ok(response)
    })
    .await
    .unwrap()
}

fn wire(seq: u32, payload: &[u8]) -> Message {
    Message::binary([&seq.to_be_bytes()[..], payload].concat())
}

async fn receive(peer: &mut Peer) -> Message {
    timeout(TIMEOUT, peer.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap()
}

async fn read_json(peer: &mut Peer) -> Value {
    serde_json::from_str(receive(peer).await.to_text().unwrap()).unwrap()
}

async fn send_json(peer: &mut Peer, control: Value) {
    peer.send(Message::text(control.to_string())).await.unwrap();
}

async fn ready(peer: &mut Peer, ack: u32) {
    send_json(peer, json!({"type":"ready", "ack":ack})).await;
}

async fn close(peer: &mut Peer, code: u16) {
    peer.close(Some(CloseFrame {
        code: CloseCode::from(code),
        reason: "".into(),
    }))
    .await
    .unwrap();
    assert!(matches!(receive(peer).await, Message::Close(_)));
}

async fn state(
    events: &mut mpsc::UnboundedReceiver<NetEvent>,
    expected: RelayPhase,
    selected: SelectedRelay,
) {
    assert!(
        matches!(timeout(TIMEOUT, events.recv()).await.unwrap(), Some(NetEvent::State { state }) if state.phase == expected && state.protocol == selected)
    );
}

#[tokio::test]
async fn relay_finishes_local_shutdown_after_the_peer_replies_to_close() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (id, mut events) = start(&registry, &listener, RelayProtocol::Resume);
    let mut peer = upgrade(&listener, true, true).await;
    assert_eq!(read_json(&mut peer).await["type"], "open");
    ready(&mut peer, 0).await;
    state(&mut events, RelayPhase::Connected, SelectedRelay::Resume).await;

    peer.send(wire(1, &[10])).await.unwrap();
    assert_eq!(
        timeout(TIMEOUT, events.recv()).await.unwrap(),
        Some(NetEvent::Data(vec![10]))
    );
    registry.credit("main", id, 1).unwrap();
    assert_eq!(read_json(&mut peer).await, json!({"type":"ack", "ack":1}));

    let mut closed = match registry.close("main", id, None).unwrap() {
        super::registry::CloseHandle::Wait(closed) => closed,
        super::registry::CloseHandle::Immediate(_) => panic!("active relay close handle"),
    };
    assert!(
        matches!(receive(&mut peer).await, Message::Close(Some(frame)) if frame.code == CloseCode::Normal)
    );
    assert!(
        timeout(Duration::from_millis(20), events.recv())
            .await
            .is_err()
    );
    assert!(!closed.has_changed().unwrap());

    peer.flush().await.unwrap();
    assert!(timeout(TIMEOUT, closed.changed()).await.unwrap().is_ok());
    assert_eq!(*closed.borrow(), Some(super::CloseOutcome::Confirmed));
    assert!(matches!(
        timeout(TIMEOUT, events.recv()).await.unwrap(),
        Some(NetEvent::Closed { error: None })
    ));
}

#[tokio::test]
async fn relay_acknowledges_the_delivered_restart_packet_before_closing() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (id, mut events) = start(&registry, &listener, RelayProtocol::Resume);
    let mut peer = upgrade(&listener, true, true).await;
    assert_eq!(read_json(&mut peer).await["type"], "open");
    ready(&mut peer, 0).await;
    state(&mut events, RelayPhase::Connected, SelectedRelay::Resume).await;

    let restart_ack = [0xb3, 0, 1];
    peer.send(wire(1, &restart_ack)).await.unwrap();
    assert_eq!(
        timeout(TIMEOUT, events.recv()).await.unwrap(),
        Some(NetEvent::Data(restart_ack.to_vec()))
    );
    assert!(registry.close("other-window", id, Some(1)).is_err());
    assert!(registry.close("main", id, Some(2)).is_err());
    let mut closed = match registry.close("main", id, Some(1)).unwrap() {
        super::registry::CloseHandle::Wait(closed) => closed,
        super::registry::CloseHandle::Immediate(_) => panic!("active relay close handle"),
    };

    assert_eq!(
        receive(&mut peer).await,
        Message::text(json!({"type":"ack", "ack":1}).to_string())
    );
    assert!(
        matches!(receive(&mut peer).await, Message::Close(Some(frame)) if frame.code == CloseCode::Normal)
    );
    assert!(!closed.has_changed().unwrap());
    peer.flush().await.unwrap();
    assert!(timeout(TIMEOUT, closed.changed()).await.unwrap().is_ok());
    assert_eq!(*closed.borrow(), Some(super::CloseOutcome::Confirmed));
}

#[tokio::test]
async fn relay_records_4001_when_the_local_map_shutdown_wins_the_race() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (id, mut events) = start(&registry, &listener, RelayProtocol::Resume);
    let mut peer = upgrade(&listener, true, true).await;
    assert_eq!(read_json(&mut peer).await["type"], "open");
    ready(&mut peer, 0).await;
    state(&mut events, RelayPhase::Connected, SelectedRelay::Resume).await;

    let restart_ack = [0xb3, 0, 1];
    peer.send(wire(1, &restart_ack)).await.unwrap();
    assert_eq!(
        timeout(TIMEOUT, events.recv()).await.unwrap(),
        Some(NetEvent::Data(restart_ack.to_vec()))
    );
    let super::registry::CloseHandle::Wait(mut closed) =
        registry.close("main", id, Some(1)).unwrap()
    else {
        panic!("active relay close handle");
    };
    assert_eq!(read_json(&mut peer).await, json!({"type":"ack", "ack":1}));
    close(&mut peer, 4001).await;
    let outcome = timeout(TIMEOUT, closed.wait_for(Option::is_some))
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(outcome, super::CloseOutcome::PeerRejected);
    assert!(!outcome.allows_close(false));
    assert!(outcome.allows_close(true));
}

#[tokio::test]
async fn relay_preserves_the_peer_shutdown_outcome_for_a_late_local_close() {
    use super::CloseOutcome;
    for (code, expected) in [
        (1000, CloseOutcome::Confirmed),
        (4001, CloseOutcome::PeerRejected),
        (1008, CloseOutcome::Unconfirmed),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let registry = ConnectionRegistry::default();
        let (id, mut events) = start(&registry, &listener, RelayProtocol::Resume);
        let mut peer = upgrade(&listener, true, true).await;
        assert_eq!(read_json(&mut peer).await["type"], "open");
        ready(&mut peer, 0).await;
        state(&mut events, RelayPhase::Connected, SelectedRelay::Resume).await;

        let restart_ack = [0xb3, 0, 1];
        peer.send(wire(1, &restart_ack)).await.unwrap();
        close(&mut peer, code).await;
        assert_eq!(
            timeout(TIMEOUT, events.recv()).await.unwrap(),
            Some(NetEvent::Data(restart_ack.to_vec()))
        );
        let Some(NetEvent::Closed { error }) = timeout(TIMEOUT, events.recv()).await.unwrap()
        else {
            panic!("relay close event");
        };
        assert_eq!(error.is_none(), code == 1000);
        assert!(registry.close("other-window", id, None).is_err());

        let mut closed = match registry.close("main", id, Some(1)).unwrap() {
            super::registry::CloseHandle::Wait(closed) => closed,
            super::registry::CloseHandle::Immediate(_) => panic!("terminal relay outcome"),
        };
        let outcome = timeout(TIMEOUT, closed.wait_for(Option::is_some))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(*outcome, Some(expected));
        assert_eq!(expected.allows_close(false), code == 1000);
        assert_eq!(expected.allows_close(true), matches!(code, 1000 | 4001));
        assert!(matches!(
            registry.close("main", id, None).unwrap(),
            super::registry::CloseHandle::Immediate(false)
        ));
    }
}

#[tokio::test]
async fn relay_reports_unconfirmed_shutdown_after_the_close_deadline() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (id, mut events) = start(&registry, &listener, RelayProtocol::Resume);
    let mut peer = upgrade(&listener, true, true).await;
    assert_eq!(read_json(&mut peer).await["type"], "open");
    ready(&mut peer, 0).await;
    state(&mut events, RelayPhase::Connected, SelectedRelay::Resume).await;

    let mut closed = match registry.close("main", id, None).unwrap() {
        super::registry::CloseHandle::Wait(closed) => closed,
        super::registry::CloseHandle::Immediate(_) => panic!("active relay close handle"),
    };
    assert!(matches!(receive(&mut peer).await, Message::Close(_)));
    assert!(timeout(TIMEOUT, closed.changed()).await.unwrap().is_ok());
    assert_eq!(*closed.borrow(), Some(super::CloseOutcome::Unconfirmed));
}

#[tokio::test]
async fn relay_legacy_shutdown_does_not_wait_for_a_close_reply() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (id, mut events) = start(&registry, &listener, RelayProtocol::Legacy);
    let mut peer = upgrade(&listener, false, false).await;
    state(&mut events, RelayPhase::Connected, SelectedRelay::Legacy).await;

    registry.close("main", id, None).unwrap();
    assert!(matches!(receive(&mut peer).await, Message::Close(_)));
    assert!(matches!(
        timeout(Duration::from_millis(300), events.recv())
            .await
            .unwrap(),
        Some(NetEvent::Closed { error: None })
    ));
}

#[tokio::test]
async fn relay_replays_original_writes_and_waits_for_inbound_credit_and_server_ping() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (id, mut events) = start(&registry, &listener, RelayProtocol::Auto);
    let (uncredited, observed) = oneshot::channel();
    let (finish, finished) = oneshot::channel();
    let server = tokio::spawn(async move {
        let mut first = upgrade(&listener, true, true).await;
        let open = read_json(&mut first).await;
        let token = open["token"].as_str().unwrap();
        assert_eq!(token.len(), 64);
        assert!(
            token
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        );
        assert_eq!(
            open,
            json!({"type":"open", "token":token, "attempt":1, "ack":0})
        );
        ready(&mut first, 0).await;
        first.send(wire(1, &[10])).await.unwrap();
        assert!(
            timeout(Duration::from_millis(40), first.next())
                .await
                .is_err()
        );
        uncredited.send(()).unwrap();
        assert_eq!(read_json(&mut first).await, json!({"type":"ack", "ack":1}));
        let original = receive(&mut first).await;
        assert_eq!(original, wire(1, &[30, 40]));
        close(&mut first, 4000).await;

        // The middle physical attempt reaches HTTP then closes before replying.
        let (failed, _) = listener.accept().await.unwrap();
        let mut failed = BufReader::new(failed);
        let mut line = String::new();
        loop {
            line.clear();
            assert_ne!(failed.read_line(&mut line).await.unwrap(), 0);
            if line == "\r\n" {
                break;
            }
        }
        failed.get_mut().shutdown().await.unwrap();
        let mut resumed = upgrade(&listener, true, true).await;
        assert_eq!(
            read_json(&mut resumed).await,
            json!({"type":"resume", "token":token, "attempt":3, "ack":1})
        );
        ready(&mut resumed, 0).await;
        assert_eq!(receive(&mut resumed).await, original);
        assert_eq!(receive(&mut resumed).await, wire(2, &[50]));
        resumed.send(wire(1, &[10])).await.unwrap();
        assert_eq!(
            read_json(&mut resumed).await,
            json!({"type":"ack", "ack":1})
        );
        resumed.send(wire(2, &[20])).await.unwrap();
        resumed.send(Message::Ping(vec![5].into())).await.unwrap();
        assert_eq!(receive(&mut resumed).await, Message::Pong(vec![5].into()));
        send_json(&mut resumed, json!({"type":"ping"})).await;
        assert_eq!(read_json(&mut resumed).await, json!({"type":"pong"}));
        assert_eq!(
            read_json(&mut resumed).await,
            json!({"type":"ack", "ack":2})
        );
        send_json(&mut resumed, json!({"type":"ack", "ack":2})).await;
        finished.await.unwrap();
        close(&mut resumed, 1000).await;
        assert!(
            timeout(Duration::from_millis(80), listener.accept())
                .await
                .is_err()
        );
    });

    state(&mut events, RelayPhase::Connected, SelectedRelay::Resume).await;
    assert_eq!(events.recv().await, Some(NetEvent::Data(vec![10])));
    observed.await.unwrap();
    assert!(registry.credit("other-window", id, 1).is_err());
    registry.credit("main", id, 1).unwrap();
    registry.send("main", id, vec![30, 40]).await.unwrap();
    state(&mut events, RelayPhase::Reconnecting, SelectedRelay::Resume).await;
    registry.send("main", id, vec![50]).await.unwrap();
    state(&mut events, RelayPhase::Reconnecting, SelectedRelay::Resume).await;
    state(&mut events, RelayPhase::Recovering, SelectedRelay::Resume).await;
    assert_eq!(events.recv().await, Some(NetEvent::Data(vec![20])));
    assert!(
        timeout(Duration::from_millis(80), events.recv())
            .await
            .is_err()
    );
    registry.credit("main", id, 2).unwrap();
    let mut connected = false;
    let mut released = false;
    for _ in 0..2 {
        match timeout(TIMEOUT, events.recv()).await.unwrap() {
            Some(NetEvent::Capacity {
                frames: 2,
                bytes: 11,
            }) => released = true,
            Some(NetEvent::State { state })
                if state.phase == RelayPhase::Connected
                    && state.protocol == SelectedRelay::Resume =>
            {
                connected = true;
            }
            other => panic!("unexpected relay event: {other:?}"),
        }
    }
    assert!(connected && released);
    finish.send(()).unwrap();
    assert_eq!(events.recv().await, Some(NetEvent::Closed { error: None }));
    assert_eq!(events.recv().await, None);
    timeout(TIMEOUT, server).await.unwrap().unwrap();
}

#[tokio::test]
async fn ready_and_websocket_ping_do_not_complete_recovery() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (_, mut events) = start(&registry, &listener, RelayProtocol::Resume);
    let (release_ping, ping_allowed) = oneshot::channel();
    let (terminal, close_allowed) = oneshot::channel();
    let server = tokio::spawn(async move {
        let mut first = upgrade(&listener, true, true).await;
        assert_eq!(read_json(&mut first).await["type"], "open");
        ready(&mut first, 0).await;
        close(&mut first, 4000).await;

        let mut resumed = upgrade(&listener, true, true).await;
        assert_eq!(read_json(&mut resumed).await["type"], "resume");
        ready(&mut resumed, 0).await;
        resumed.send(Message::Ping(vec![5].into())).await.unwrap();
        assert_eq!(receive(&mut resumed).await, Message::Pong(vec![5].into()));
        ping_allowed.await.unwrap();
        send_json(&mut resumed, json!({"type":"ping"})).await;
        assert_eq!(read_json(&mut resumed).await, json!({"type":"pong"}));
        close_allowed.await.unwrap();
        close(&mut resumed, 4001).await;
        assert!(
            timeout(Duration::from_millis(80), listener.accept())
                .await
                .is_err()
        );
    });

    state(&mut events, RelayPhase::Connected, SelectedRelay::Resume).await;
    state(&mut events, RelayPhase::Reconnecting, SelectedRelay::Resume).await;
    state(&mut events, RelayPhase::Recovering, SelectedRelay::Resume).await;
    assert!(
        timeout(Duration::from_millis(80), events.recv())
            .await
            .is_err()
    );
    release_ping.send(()).unwrap();
    state(&mut events, RelayPhase::Connected, SelectedRelay::Resume).await;
    terminal.send(()).unwrap();
    assert!(matches!(
        timeout(TIMEOUT, events.recv()).await.unwrap(),
        Some(NetEvent::Closed { error: Some(message) }) if message.contains("rejected")
    ));
    timeout(TIMEOUT, server).await.unwrap().unwrap();
}

#[tokio::test]
async fn auto_uses_legacy_only_after_an_upgrade_without_a_subprotocol() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (_id, mut events) = start(&registry, &listener, RelayProtocol::Auto);
    let server = tokio::spawn(async move {
        let mut declined = upgrade(&listener, true, false).await;
        assert!(declined.next().await.is_none_or(|frame| frame.is_err()));
        let mut legacy = upgrade(&listener, false, false).await;
        legacy.send(Message::binary(vec![11, 12])).await.unwrap();
        close(&mut legacy, 1000).await;
    });
    state(&mut events, RelayPhase::Connected, SelectedRelay::Legacy).await;
    assert_eq!(events.recv().await, Some(NetEvent::Data(vec![11, 12])));
    assert_eq!(events.recv().await, Some(NetEvent::Closed { error: None }));
    timeout(TIMEOUT, server).await.unwrap().unwrap();
}

#[tokio::test]
#[expect(
    clippy::result_large_err,
    reason = "tungstenite owns the HTTP handshake response"
)]
async fn auto_does_not_downgrade_after_denial() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (_id, mut events) = start(&registry, &listener, RelayProtocol::Auto);
    let (stream, _) = timeout(TIMEOUT, listener.accept()).await.unwrap().unwrap();
    let _ = accept_hdr_async(stream, |_: &Request, _: Response| {
        Err(tokio_tungstenite::tungstenite::http::Response::builder()
            .status(403)
            .body(None)
            .unwrap())
    })
    .await;
    assert!(
        matches!(timeout(TIMEOUT, events.recv()).await.unwrap(), Some(NetEvent::Failed { message }) if message.contains("403"))
    );
    assert!(
        timeout(Duration::from_millis(80), listener.accept())
            .await
            .is_err()
    );
}

#[tokio::test]
#[expect(
    clippy::result_large_err,
    reason = "tungstenite owns the HTTP handshake response"
)]
async fn auto_does_not_downgrade_after_an_unrequested_extension() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = ConnectionRegistry::default();
    let (_, mut events) = start(&registry, &listener, RelayProtocol::Auto);
    let (stream, _) = timeout(TIMEOUT, listener.accept()).await.unwrap().unwrap();
    let mut rejected = accept_hdr_async(stream, |_: &Request, mut response: Response| {
        response.headers_mut().insert(
            "Sec-WebSocket-Extensions",
            "permessage-deflate".parse().unwrap(),
        );
        Ok(response)
    })
    .await
    .unwrap();
    assert!(rejected.next().await.is_none_or(|frame| frame.is_err()));
    tokio::select! {
        event = events.recv() => assert!(matches!(event, Some(NetEvent::Failed { .. }))),
        _ = listener.accept() => panic!("invalid upgrade caused a legacy retry"),
        _ = tokio::time::sleep(TIMEOUT) => panic!("relay did not reject the invalid upgrade"),
    }
}
