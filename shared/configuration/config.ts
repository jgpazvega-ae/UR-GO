import * as fs from 'fs';
import * as path from 'path';

/**
 * UR GO runtime configuration. Persisted as JSON so that the Qwen model, Ollama endpoint, robot endpoint and
 * monitoring rates can be changed WITHOUT recompiling or repackaging any URCap.
 */
export interface UrGoConfig {
  ai: {
    provider: 'ollama';
    /** Ollama endpoint. Must be reachable from the machine running the Core (NOT necessarily "localhost" of the robot). */
    endpoint: string;
    /** Preferred model tag. If empty or not installed, the model manager picks from `preferredModels`. */
    model: string;
    /** Ordered preference list used for auto-selection among INSTALLED models. */
    preferredModels: string[];
    /** Model used for URScript-focused analysis requests (optional). */
    codeModel: string;
    embeddingModel: string;
    /** Qwen3 "thinking" mode. false = faster, direct answers (recommended on a pendant workflow). */
    think: boolean;
    temperature: number;
    numCtx: number;
    /** Extra organisation rules appended to the assistant's instructions (tone, brand, scope). They can never override the read-only/safety rules. Max 4000 chars. */
    customRules: string;
    requestTimeoutMs: number;
    connectTimeoutMs: number;
    maxRetries: number;
  };
  robot: {
    /** Which robot software platform the endpoint runs. PolyScope 5 uses the Dashboard Server (port 29999); PolyScope X uses the REST Robot API. */
    platform: 'polyscope5' | 'polyscopex';
    /** PolyScope X Robot API base URL. From a URCap backend container: http://servicegateway/universal-robots/robot-api . Empty = http://<host>/universal-robots/robot-api */
    robotApiUrl: string;
    host: string;
    rtdePort: number;
    dashboardPort: number;
    /** Primary-interface READ-ONLY message port (e-Series: 30011). Never use 30001 here: that port also accepts URScript. 0 disables the message stream. */
    primaryPort: number;
    /** Host of the primary-interface read-only service. Empty = same as `host`. On PolyScope X each controller service has its own DNS name (read-only primary: `urcontrol-primary-read-only`). */
    primaryHost: string;
    /** Desired RTDE output frequency (Hz). The controller supports up to 125 (CB3) / 500 (e-Series); keep low. */
    rtdeFrequencyHz: number;
    /** How often the monitoring engine stores a sample into the history ring buffer. */
    historySampleHz: number;
    /** Seconds of high-resolution history kept for protective stop evidence. */
    historySeconds: number;
    /** Dashboard poll period (slow-changing data), ms. */
    dashboardPollMs: number;
    connectTimeoutMs: number;
    reconnectMinMs: number;
    reconnectMaxMs: number;
    /** Explicitly declare that the endpoint is a simulator (mock or URSim). Used to label data origin. */
    declaredOrigin: 'real' | 'simulated' | 'auto';
  };
  server: {
    host: string;
    port: number;
    /** Optional shared token; when set, every /api request must carry `Authorization: Bearer <token>`. */
    authToken: string;
    corsOrigins: string[];
    /** UDP port answering LAN discovery queries (0 = off). Only used when listening on a non-loopback address. */
    discoveryPort: number;
  };
  security: {
    /** UR GO is READ-ONLY. This flag exists to document the mode; write operations are not implemented. */
    mode: 'read-only';
    maxMessageChars: number;
    maxImportBytes: number;
  };
  dataDir: string;
  language: 'auto' | 'en' | 'es';
}

export const DEFAULT_CONFIG: UrGoConfig = {
  ai: {
    provider: 'ollama',
    endpoint: 'http://127.0.0.1:11434',
    model: '',
    preferredModels: ['qwen3:14b', 'qwen3:8b', 'qwen3:4b', 'qwen3:1.7b', 'qwen3:0.6b'],
    codeModel: '',
    embeddingModel: 'nomic-embed-text',
    think: false,
    temperature: 0.3,
    numCtx: 8192,
    customRules: '',
    requestTimeoutMs: 180_000,
    connectTimeoutMs: 4_000,
    maxRetries: 2,
  },
  robot: {
    platform: 'polyscope5',
    robotApiUrl: '',
    host: '127.0.0.1',
    rtdePort: 30004,
    dashboardPort: 29999,
    primaryPort: 30011,
    primaryHost: '',
    rtdeFrequencyHz: 10,
    historySampleHz: 5,
    historySeconds: 60,
    dashboardPollMs: 3000,
    connectTimeoutMs: 3000,
    reconnectMinMs: 1000,
    reconnectMaxMs: 15000,
    declaredOrigin: 'auto',
  },
  server: { host: '127.0.0.1', port: 8765, authToken: '', corsOrigins: [], discoveryPort: 8766 },
  security: { mode: 'read-only', maxMessageChars: 8000, maxImportBytes: 2_000_000 },
  dataDir: '.ur-go-data',
  language: 'auto',
};

type Json = Record<string, unknown>;

function isObj(v: unknown): v is Json { return typeof v === 'object' && v !== null && !Array.isArray(v); }

/** Deep merge of `patch` into `base`, only for keys that exist in `base` with the same primitive type. Unknown keys are ignored. */
export function mergeConfig<T extends Json>(base: T, patch: unknown): T {
  const out: Json = { ...base };
  if (!isObj(patch)) return out as T;
  for (const key of Object.keys(base)) {
    const b = base[key];
    const p = (patch as Json)[key];
    if (p === undefined) continue;
    if (isObj(b)) out[key] = mergeConfig(b as Json, p);
    else if (Array.isArray(b)) { if (Array.isArray(p) && p.every((x) => typeof x === 'string')) out[key] = p; }
    else if (typeof b === typeof p) out[key] = p;
  }
  return out as T;
}

export function validateConfig(c: UrGoConfig): string[] {
  const errs: string[] = [];
  try { const u = new URL(c.ai.endpoint); if (!/^https?:$/.test(u.protocol)) errs.push('ai.endpoint must be http(s)'); } catch { errs.push('ai.endpoint is not a valid URL'); }
  if (c.robot.rtdeFrequencyHz < 0.1 || c.robot.rtdeFrequencyHz > 125) errs.push('robot.rtdeFrequencyHz must be within 0.1..125');
  if (c.robot.historySampleHz <= 0 || c.robot.historySampleHz > 50) errs.push('robot.historySampleHz must be within (0, 50]');
  if (c.robot.historySeconds < 5 || c.robot.historySeconds > 3600) errs.push('robot.historySeconds must be within 5..3600');
  if (c.robot.robotApiUrl) { try { const u = new URL(c.robot.robotApiUrl); if (!/^https?:$/.test(u.protocol)) errs.push('robot.robotApiUrl must be http(s)'); } catch { errs.push('robot.robotApiUrl is not a valid URL'); } }
  if (!['polyscope5', 'polyscopex'].includes(c.robot.platform)) errs.push('robot.platform must be polyscope5 or polyscopex');
  if (!/^[A-Za-z0-9_.:-]+$/.test(c.robot.host)) errs.push('robot.host contains invalid characters');
  for (const p of [c.robot.rtdePort, c.robot.dashboardPort, c.server.port]) if (!Number.isInteger(p) || p < 1 || p > 65535) errs.push('invalid port ' + p);
  if (!Number.isInteger(c.robot.primaryPort) || c.robot.primaryPort < 0 || c.robot.primaryPort > 65535) errs.push('invalid port ' + c.robot.primaryPort);
  if (c.robot.primaryPort === 30001 || c.robot.primaryPort === 30002 || c.robot.primaryPort === 30003) errs.push('primaryPort ' + c.robot.primaryPort + ' accepts URScript commands; UR GO is read-only and only supports the read-only port (30011/30012/30013) or 0 to disable');
  if (c.ai.temperature < 0 || c.ai.temperature > 2) errs.push('ai.temperature must be within 0..2');
  if (c.ai.numCtx < 512 || c.ai.numCtx > 262144) errs.push('ai.numCtx out of range');
  if (typeof c.ai.customRules !== 'string' || c.ai.customRules.length > 4000) errs.push('ai.customRules must be text of at most 4000 characters');
  if (c.ai.model && !/^[A-Za-z0-9_.:/-]+$/.test(c.ai.model)) errs.push('ai.model has invalid characters');
  return errs;
}

export class ConfigStore {
  private cfg: UrGoConfig;
  constructor(private file: string, initial?: UrGoConfig) {
    this.cfg = initial ?? this.read();
  }
  private read(): UrGoConfig {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const merged = mergeConfig(DEFAULT_CONFIG as unknown as Json, raw) as unknown as UrGoConfig;
      return validateConfig(merged).length ? structuredClone(DEFAULT_CONFIG) : merged;
    } catch { return structuredClone(DEFAULT_CONFIG); }
  }
  /** Config as loaded from the file, before environment overrides. */
  fileBase: UrGoConfig | null = null;
  envPaths: string[][] = [];
  get(): UrGoConfig { return this.cfg; }
  /** Returns validation errors; config is only changed and persisted when valid. */
  update(patch: unknown): string[] {
    const next = mergeConfig(this.cfg as unknown as Json, patch) as unknown as UrGoConfig;
    // `security.mode` is not user-changeable.
    next.security.mode = 'read-only';
    const errs = validateConfig(next);
    if (errs.length) return errs;
    this.cfg = next;
    this.persist();
    return [];
  }
  persist(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    // Values forced by UR_GO_* environment variables are runtime-only: write the file value for those keys, never the override.
    const out = structuredClone(this.cfg) as unknown as Json;
    for (const path of this.envPaths) {
      let o: Json = out, b: Json | undefined = this.fileBase as unknown as Json;
      for (const k of path.slice(0, -1)) { o = o[k] as Json; b = b?.[k] as Json | undefined; }
      const last = path[path.length - 1]; if (b && last in b) o[last] = b[last]; else delete o[last];
    }
    fs.writeFileSync(tmp, JSON.stringify(out, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  /** Config without secrets, for API responses. */
  redacted(): UrGoConfig {
    const c = structuredClone(this.cfg);
    if (c.server.authToken) c.server.authToken = '***';
    return c;
  }
}

/** Load config from file path with environment overrides (UR_GO_*). */
export function loadConfigStore(file: string, env: NodeJS.ProcessEnv = process.env): ConfigStore {
  const store = new ConfigStore(file);
  const patch: Json = {};
  const paths: string[][] = [];
  const set = (p: string[], v: unknown) => { paths.push(p); let o = patch; for (const k of p.slice(0, -1)) o = (o[k] ??= {}) as Json; o[p[p.length - 1]] = v; };
  if (env.UR_GO_OLLAMA_URL) set(['ai', 'endpoint'], env.UR_GO_OLLAMA_URL);
  if (env.UR_GO_MODEL) set(['ai', 'model'], env.UR_GO_MODEL);
  if (env.UR_GO_ROBOT_HOST) set(['robot', 'host'], env.UR_GO_ROBOT_HOST);
  if (env.UR_GO_PLATFORM) set(['robot', 'platform'], env.UR_GO_PLATFORM);
  if (env.UR_GO_ROBOT_API_URL) set(['robot', 'robotApiUrl'], env.UR_GO_ROBOT_API_URL);
  if (env.UR_GO_CORS_ORIGINS) set(['server', 'corsOrigins'], env.UR_GO_CORS_ORIGINS.split(',').map((x) => x.trim()).filter(Boolean));
  if (env.UR_GO_RTDE_PORT) set(['robot', 'rtdePort'], Number(env.UR_GO_RTDE_PORT));
  if (env.UR_GO_DASHBOARD_PORT) set(['robot', 'dashboardPort'], Number(env.UR_GO_DASHBOARD_PORT));
  if (env.UR_GO_PRIMARY_HOST) set(['robot', 'primaryHost'], env.UR_GO_PRIMARY_HOST);
  if (env.UR_GO_PRIMARY_PORT) set(['robot', 'primaryPort'], Number(env.UR_GO_PRIMARY_PORT));
  if (env.UR_GO_ROBOT_ORIGIN) set(['robot', 'declaredOrigin'], env.UR_GO_ROBOT_ORIGIN);
  if (env.UR_GO_PORT) set(['server', 'port'], Number(env.UR_GO_PORT));
  if (env.UR_GO_HOST) set(['server', 'host'], env.UR_GO_HOST);
  if (env.UR_GO_TOKEN) set(['server', 'authToken'], env.UR_GO_TOKEN);
  if (env.UR_GO_DATA_DIR) set(['dataDir'], env.UR_GO_DATA_DIR);
  if (Object.keys(patch).length) {
    const next = mergeConfig(store.get() as unknown as Json, patch) as unknown as UrGoConfig;
    if (validateConfig(next).length === 0) { store.fileBase = structuredClone(store.get()); store.envPaths = paths; (store as unknown as { cfg: UrGoConfig }).cfg = next; } // env overrides are runtime-only
  }
  return store;
}
