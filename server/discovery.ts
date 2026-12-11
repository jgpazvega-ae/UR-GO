import * as dgram from 'dgram';
import * as os from 'os';

/**
 * LAN discovery: a URCap (or any client) broadcasts the text "URGO-DISCOVER?1" to UDP port 8766; the Core answers with a small JSON
 * (product, version, HTTP port, host name). The client takes the sender address of the reply as the Core's address.
 * The answer contains NO secrets (no token, no robot data).
 */
export const DISCOVERY_PORT = 8766;
export const DISCOVERY_QUERY = 'URGO-DISCOVER?1';

export function startDiscovery(opts: { port?: number; httpPort: number; version: string; address?: string }): Promise<dgram.Socket> {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', reject);
    sock.on('message', (msg, rinfo) => {
      if (msg.length > 64 || msg.toString('utf8').trim() !== DISCOVERY_QUERY) return;
      const reply = JSON.stringify({ product: 'UR GO', version: opts.version, port: opts.httpPort, name: os.hostname() });
      sock.send(reply, rinfo.port, rinfo.address);
    });
    sock.bind(opts.port ?? DISCOVERY_PORT, opts.address, () => { sock.off('error', reject); sock.on('error', () => { /* keep serving */ }); resolve(sock); });
  });
}
