import * as net from 'net';
import { EventEmitter } from 'events';
import { PacketFramer, parseRobotMessage, ParsedMessage, PrimaryProtocolError } from './protocol';

/**
 * Read-only client for the UR primary-interface message stream.
 * SAFETY: this class has NO send path - it never calls socket.write()/end(data). The primary interface on port 30001 also
 * accepts URScript, so UR GO connects to the dedicated read-only port (30011) by default and, in addition, structurally
 * cannot transmit anything. A test asserts the controller receives zero bytes.
 * Events: 'message' (ParsedMessage, receivedAt ms), 'close', 'error'.
 */
export class PrimaryClient extends EventEmitter {
  private sock: net.Socket | null = null;
  private framer = new PacketFramer();
  constructor(private host: string, private port: number, private connectTimeoutMs = 3000) { super(); }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const s = net.connect({ host: this.host, port: this.port }); this.sock = s; s.setNoDelay(true);
      const t = setTimeout(() => { s.destroy(); reject(new Error(`Primary interface connect timeout (${this.host}:${this.port})`)); }, this.connectTimeoutMs);
      s.once('connect', () => { clearTimeout(t); resolve(); });
      s.once('error', (e) => { clearTimeout(t); reject(e); });
      s.on('data', (chunk) => {
        try { for (const pkt of this.framer.push(chunk)) { const m = parseRobotMessage(pkt); if (m) this.emit('message', m as ParsedMessage, Date.now()); } }
        catch (e) { this.emit('error', e instanceof PrimaryProtocolError ? e : new Error(String(e))); this.close(); }
      });
      s.on('close', () => this.emit('close'));
      // Before connect() settles the rejection above carries the error; afterwards only emit if someone listens (an unhandled 'error' event would crash the Core).
      s.on('error', (e) => { if (this.listenerCount('error') > 0) this.emit('error', e); });
    });
  }
  close(): void { this.sock?.destroy(); this.sock = null; }
}
