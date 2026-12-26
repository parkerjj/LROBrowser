use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::sync::{mpsc, oneshot, watch};

use super::{NetEvent, RelayPhase, RelayState, SelectedRelay, relay_resume};

const MAX_CONNECTION_ID: u64 = (1 << 53) - 1;
const WRITE_QUEUE_SIZE: usize = 16;

pub(super) type Writes = mpsc::Receiver<Write>;
type Emit<'a> = &'a dyn Fn(NetEvent) -> Result<(), String>;

pub(super) struct Write {
    pub bytes: Vec<u8>,
    pub result: oneshot::Sender<Result<(), String>>,
}

struct Connection {
    owner: String,
    opened: bool,
    writes: mpsc::Sender<Write>,
    cancel: Option<oneshot::Sender<()>>,
    receive: Option<ReceiveCredit>,
    outbound_frames: usize,
    outbound_bytes: usize,
    resumable: bool,
}

impl Connection {
    fn credit(&self, received: u32) -> Result<(), String> {
        if !self.resumable {
            return Err("connection does not use receive credit".into());
        }
        let receive = self.receive.as_ref().ok_or("relay credit unavailable")?;
        if received > receive.delivered || received < *receive.credited.borrow() {
            return Err("invalid relay receive credit".into());
        }
        receive.credited.send_if_modified(|previous| {
            if *previous == received {
                return false;
            }
            *previous = received;
            true
        });
        Ok(())
    }
}

struct ReceiveCredit {
    delivered: u32,
    credited: watch::Sender<u32>,
}

#[derive(Default)]
struct Connections {
    next_id: u64,
    entries: HashMap<u64, Connection>,
    relay_channels: HashMap<String, (String, Channel<InvokeResponseBody>)>,
}

#[derive(Clone, Default)]
pub(crate) struct ConnectionRegistry(Arc<Mutex<Connections>>);

impl ConnectionRegistry {
    pub(super) fn relay_channel(
        &self,
        owner: &str,
        key: String,
        create: impl FnOnce() -> Channel<InvokeResponseBody>,
    ) -> Channel<InvokeResponseBody> {
        let mut connections = self.0.lock().unwrap();
        if let Some((previous_key, channel)) = connections.relay_channels.get(owner)
            && *previous_key == key
        {
            return channel.clone();
        }
        // A new document has its own callbacks and cannot receive old relay events.
        connections
            .entries
            .retain(|_, connection| connection.owner != owner || connection.receive.is_none());
        let channel = create();
        connections
            .relay_channels
            .insert(owner.to_owned(), (key, channel.clone()));
        channel
    }

    pub(super) fn insert(
        &self,
        owner: &str,
    ) -> Result<(u64, Writes, oneshot::Receiver<()>), String> {
        self.insert_connection(owner, None)
    }

    pub(super) fn insert_relay(
        &self,
        owner: &str,
        credited: watch::Sender<u32>,
    ) -> Result<(u64, Writes, oneshot::Receiver<()>), String> {
        self.insert_connection(
            owner,
            Some(ReceiveCredit {
                delivered: 0,
                credited,
            }),
        )
    }

    fn insert_connection(
        &self,
        owner: &str,
        receive: Option<ReceiveCredit>,
    ) -> Result<(u64, Writes, oneshot::Receiver<()>), String> {
        let (writes, receiver) = mpsc::channel(WRITE_QUEUE_SIZE);
        let (cancel, cancelled) = oneshot::channel();
        let mut connections = self.0.lock().unwrap();
        if connections.next_id == MAX_CONNECTION_ID {
            return Err("connection identifier limit reached".into());
        }
        connections.next_id += 1;
        let id = connections.next_id;
        connections.entries.insert(
            id,
            Connection {
                owner: owner.to_owned(),
                opened: false,
                writes,
                cancel: Some(cancel),
                receive,
                outbound_frames: 0,
                outbound_bytes: 0,
                resumable: false,
            },
        );
        Ok((id, receiver, cancelled))
    }

    pub(super) async fn send(&self, owner: &str, id: u64, bytes: Vec<u8>) -> Result<(), String> {
        let (result, written) = oneshot::channel();
        {
            let mut connections = self.0.lock().unwrap();
            let connection = connections
                .entries
                .get_mut(&id)
                .ok_or("connection is closed")?;
            if connection.owner != owner {
                return Err("connection belongs to another window".into());
            }
            if !connection.opened || connection.cancel.is_none() {
                return Err("connection is not open".into());
            }
            let size = bytes.len().saturating_add(4);
            if connection.resumable
                && (bytes.is_empty()
                    || size > relay_resume::MAX_BYTES - connection.outbound_bytes
                    || connection.outbound_frames >= relay_resume::MAX_FRAMES)
            {
                return Err("native relay write queue exceeded".into());
            }
            connection
                .writes
                .try_send(Write { bytes, result })
                .map_err(|error| match error {
                    mpsc::error::TrySendError::Closed(_) => "connection is closed",
                    mpsc::error::TrySendError::Full(_) => "connection write queue is full",
                })?;
            if connection.resumable {
                connection.outbound_frames += 1;
                connection.outbound_bytes += size;
            }
        }
        written.await.map_err(|_| "connection is closed")?
    }

    pub(super) fn close(&self, owner: &str, id: u64, received: Option<u32>) -> Result<(), String> {
        let mut connections = self.0.lock().unwrap();
        if let Some(connection) = connections.entries.get_mut(&id) {
            if connection.owner != owner {
                return Err("connection belongs to another window".into());
            }
            if connection.cancel.is_some()
                && let Some(received) = received
            {
                connection.credit(received)?;
            }
            if let Some(cancel) = connection.cancel.take() {
                let _ = cancel.send(());
            }
        }
        Ok(())
    }

    pub(crate) fn close_window(&self, owner: &str) {
        // Removing entries drops the cancellation senders and prevents further IPC.
        let mut connections = self.0.lock().unwrap();
        connections
            .entries
            .retain(|_, connection| connection.owner != owner);
        connections.relay_channels.remove(owner);
    }

    #[cfg(test)]
    pub(super) fn owner(&self, id: u64) -> Option<String> {
        self.0
            .lock()
            .unwrap()
            .entries
            .get(&id)
            .map(|connection| connection.owner.clone())
    }

    pub(super) fn open(&self, id: u64, emit: Emit<'_>) -> bool {
        let mut connections = self.0.lock().unwrap();
        if let Some(connection) = connections.entries.get_mut(&id)
            && connection.cancel.is_some()
            && emit(NetEvent::Open).is_ok()
        {
            connection.opened = true;
            return true;
        }
        false
    }

    pub(super) fn data(&self, id: u64, bytes: Vec<u8>, emit: Emit<'_>) -> Result<(), String> {
        let mut connections = self.0.lock().unwrap();
        let connection = active(&mut connections, id)?;
        emit(NetEvent::Data(bytes))?;
        if connection.resumable
            && let Some(receive) = &mut connection.receive
        {
            receive.delivered += 1;
        }
        Ok(())
    }

    pub(super) fn credit(&self, owner: &str, id: u64, received: u32) -> Result<(), String> {
        let mut connections = self.0.lock().unwrap();
        let Some(connection) = connections.entries.get_mut(&id) else {
            // A raw channel callback may cross the final socket event.
            return Ok(());
        };
        if connection.owner != owner {
            return Err("connection belongs to another window".into());
        }
        if connection.cancel.is_none() {
            return Ok(());
        }
        connection.credit(received)
    }

    pub(super) fn state(&self, id: u64, state: RelayState, emit: Emit<'_>) -> Result<(), String> {
        let mut connections = self.0.lock().unwrap();
        let connection = active(&mut connections, id)?;
        if state.phase == RelayPhase::Connected {
            connection.opened = true;
            connection.resumable = state.protocol == SelectedRelay::Resume;
        }
        emit(NetEvent::State { state })
    }

    pub(super) fn capacity(
        &self,
        id: u64,
        frames: usize,
        bytes: usize,
        emit: Emit<'_>,
    ) -> Result<(), String> {
        let mut connections = self.0.lock().unwrap();
        let connection = active(&mut connections, id)?;
        connection.outbound_frames -= frames;
        connection.outbound_bytes -= bytes;
        emit(NetEvent::Capacity { frames, bytes })
    }

    pub(super) fn finish(&self, id: u64, event: Option<NetEvent>, emit: Emit<'_>) {
        let mut connections = self.0.lock().unwrap();
        let Some(connection) = connections.entries.remove(&id) else {
            return;
        };
        // Keep removal and final delivery ordered against close_window.
        if connection.cancel.is_none() {
            if connection.opened {
                let _ = emit(NetEvent::Closed { error: None });
            }
        } else if let Some(event) = event {
            let _ = emit(event);
        }
    }
}

fn active(connections: &mut Connections, id: u64) -> Result<&mut Connection, String> {
    connections
        .entries
        .get_mut(&id)
        .filter(|connection| connection.cancel.is_some())
        .ok_or_else(|| "connection is closed".into())
}
