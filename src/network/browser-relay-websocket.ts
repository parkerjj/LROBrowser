import { RELAY_RESUME_PROTOCOL, type RelayProtocol } from './relay-resume-protocol.mjs';
import {
  RELAY_CLOSE_WAIT_MS, RELAY_MAX_MESSAGE_BYTES, RELAY_WRITE_BUFFER_BYTES, RelaySessionSocket,
  type RelayPhysical, type RelayPhysicalEvents, type RelayWireProtocol,
} from './relay-session-socket';

function connectBrowserRelay(
  url: string, requested: RelayWireProtocol, events: RelayPhysicalEvents, Socket: typeof WebSocket,
): RelayPhysical {
  const ws = requested === 'resume' ? new Socket(url, RELAY_RESUME_PROTOCOL) : new Socket(url);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    if (requested === 'resume' && ws.protocol === RELAY_RESUME_PROTOCOL) events.open('resume');
    else if (ws.protocol === '') events.open('legacy');
    else events.close(4001, true);
  };
  ws.onmessage = event => {
    const data: unknown = event.data;
    if (typeof data === 'string') events.message(data);
    else if (data instanceof ArrayBuffer && data.byteLength <= RELAY_MAX_MESSAGE_BYTES) events.message(new Uint8Array(data));
    else events.close(4001, true);
  };
  // Browser error events hide the handshake status. Only a verified open can
  // indicate a missing selection. The close event or watchdog handles errors.
  ws.onclose = event => events.close(event.code, false, event.wasClean && event.code === 1000);
  const canSend = (bytes: number) => ws.readyState === 1 && bytes <= RELAY_WRITE_BUFFER_BYTES - ws.bufferedAmount;
  return {
    canSend,
    send(data) {
      // Relay control messages consist exclusively of ASCII.
      if (!canSend(typeof data === 'string' ? data.length : data.byteLength)) return false;
      ws.send(typeof data === 'string' ? data : new Uint8Array(data));
      return true;
    },
    close(code, waitForPeer) {
      ws.onopen = ws.onmessage = ws.onclose = null;
      if (waitForPeer && ws.readyState < 3) {
        return new Promise<boolean>(resolve => {
          const finish = (confirmed: boolean) => {
            clearTimeout(timer);
            ws.onclose = null;
            resolve(confirmed);
          };
          const timer = setTimeout(() => finish(false), RELAY_CLOSE_WAIT_MS);
          ws.onclose = event => finish(event.wasClean && event.code === 1000);
          if (ws.readyState < 2) ws.close(code);
        });
      }
      if (ws.readyState < 2) ws.close(code);
    },
  };
}

export function createBrowserRelaySocket(url: string, protocol?: RelayProtocol, Socket = globalThis.WebSocket): RelaySessionSocket {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'wss:' || !(endpoint.hostname === 'lastro.cn' || endpoint.hostname.endsWith('.lastro.cn'))
    || endpoint.port || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('中转连接必须使用官方 WSS');
  }
  return new RelaySessionSocket((requested, events) => connectBrowserRelay(endpoint.href, requested, events, Socket), protocol);
}
