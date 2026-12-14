import * as path from 'path';
import { loadConfigStore } from '../shared/configuration/config';
import { UrGoCore } from '../core/conversation/core';
import { createHttpServer, CORE_VERSION } from './http';
import { startDiscovery } from './discovery';

/** UR GO Core service. Config: UR_GO_CONFIG (default ./.ur-go-data/config.json) + UR_GO_* env overrides. */
const dataDir = process.env.UR_GO_DATA_DIR ?? '.ur-go-data';
const file = process.env.UR_GO_CONFIG ?? path.join(dataDir, 'config.json');
const store = loadConfigStore(file);
const core = new UrGoCore({ config: store });
const cfg = core.get();
const server = createHttpServer(core);
const loopback = ['127.0.0.1', '::1', 'localhost'].includes(cfg.server.host);
server.listen(cfg.server.port, cfg.server.host, () => {
  console.log(`[UR GO] Core ${CORE_VERSION} listening on http://${cfg.server.host}:${cfg.server.port}  (mode: ${core.mode() === 'read-only' ? 'READ-ONLY' : 'GUARDED WRITE (new files only, via the URCap)'})`);
  console.log(`[UR GO] Ollama: ${cfg.ai.endpoint} | Robot: ${cfg.robot.host} (RTDE ${cfg.robot.rtdePort}, Dashboard ${cfg.robot.dashboardPort})`);
  if (!loopback && !cfg.server.authToken) console.warn('[UR GO] WARNING: listening on a non-loopback address without server.authToken. Set UR_GO_TOKEN and restrict the network.');
});
if (!loopback && cfg.server.discoveryPort > 0) startDiscovery({ port: cfg.server.discoveryPort, httpPort: cfg.server.port, version: CORE_VERSION }).then(() => console.log(`[UR GO] LAN discovery on UDP ${cfg.server.discoveryPort}`)).catch((e) => console.warn('[UR GO] discovery disabled:', e.message));
core.start();
const shutdown = () => { core.stop(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
