import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { UrGoCore } from '../core/conversation/core';
import { reportToText } from '../core/diagnostics/protective-stop';
import { detectLanguage } from '../ai/prompts/system';
import { safeId } from '../core/security/policy';
import { RtdeSample } from '../shared/models/robot';

export const CORE_VERSION = '0.1.0';
const WEB_DIR = ((): string => { const a = path.join(__dirname, 'web'); return fs.existsSync(a) ? a : path.join(__dirname, '..', '..', 'server', 'web'); })();
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

function readBody(req: http.IncomingMessage, limit: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let n = 0; let over = false;
    // On overflow we stop buffering (memory stays bounded) but keep draining so the client receives a clean 413.
    req.on('data', (c: Buffer) => { n += c.length; if (over) return; if (n > limit) { over = true; chunks.length = 0; reject(new HttpError(413, 'request body too large')); } else chunks.push(c); });
    req.on('end', () => { if (over) return; if (!n) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'invalid JSON')); } });
    req.on('error', reject);
  });
}

function send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(status === 413 ? { connection: 'close' } : {}), 'x-content-type-options': 'nosniff', ...headers });
  res.end(s);
}

const tokenOk = (given: string, expected: string) => { const a = Buffer.from(given), b = Buffer.from(expected); return a.length === b.length && crypto.timingSafeEqual(a, b); };

function liveView(core: UrGoCore, seconds: number) {
  const hist = core.monitor.history(seconds);
  const pick = (s: RtdeSample) => ({ t: s.receivedAt, tcpSpeed: Array.isArray(s.values.actual_TCP_speed) ? Math.hypot(...(s.values.actual_TCP_speed as number[]).slice(0, 3)) : null, tcpForce: Array.isArray(s.values.actual_TCP_force) ? Math.hypot(...(s.values.actual_TCP_force as number[]).slice(0, 3)) : null, safety: s.values.safety_mode ?? null, current: Array.isArray(s.values.actual_current) ? Math.max(...(s.values.actual_current as number[])) : null });
  return { samples: hist.slice(-300).map(pick), sampleHz: core.get().robot.historySampleHz };
}

export function createHttpServer(core: UrGoCore): http.Server {
  return http.createServer(async (req, res) => {
    const cfg = core.get();
    const url = new URL(req.url ?? '/', 'http://x');
    const origin = req.headers.origin;
    const cors: Record<string, string> = {};
    if (origin && cfg.server.corsOrigins.includes(origin)) { cors['access-control-allow-origin'] = origin; cors['vary'] = 'Origin'; cors['access-control-allow-headers'] = 'content-type, authorization'; cors['access-control-allow-methods'] = 'GET,POST,PUT,DELETE,OPTIONS'; }
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }

    try {
      const p = url.pathname;
      if (!p.startsWith('/api/') && p !== '/health') return serveStatic(p, res);
      if (p === '/health') return send(res, 200, { ok: true, name: 'UR GO Core', version: CORE_VERSION, mode: 'read-only' }, cors);
      // CSRF / DNS-rebinding defence for the local API: Host must be loopback or the configured host, Origin (if any) must be same-origin or allowlisted,
      // and bodies must be declared JSON (a cross-site "simple" text/plain POST can't pass).
      const hostName = (req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      const okHosts = new Set(['127.0.0.1', 'localhost', '::1', cfg.server.host]);
      if (cfg.server.host === '0.0.0.0' || cfg.server.host === '::') okHosts.add(hostName); // listening on all interfaces: Host cannot be pinned (token is the control)
      if (!okHosts.has(hostName)) return send(res, 403, { error: 'host not allowed' }, cors);
      if (origin && !cfg.server.corsOrigins.includes(origin) && new URL(origin).host !== req.headers.host) return send(res, 403, { error: 'cross-origin request refused' }, cors);
      const hasBody = req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length'] ?? 0) > 0;
      if ((req.method === 'POST' || req.method === 'PUT') && hasBody && !/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) return send(res, 415, { error: 'Content-Type must be application/json' }, cors);
      if (cfg.server.authToken) {
        const h = req.headers.authorization ?? '';
        if (!h.startsWith('Bearer ') || !tokenOk(h.slice(7), cfg.server.authToken)) { core.audit.write('anonymous', 'api.auth', 'denied', { path: p }); return send(res, 401, { error: 'unauthorized' }, cors); }
      }
      const bodyLimit = cfg.security.maxImportBytes + 65536;
      const m = req.method ?? 'GET';
      const json = (b: unknown, s = 200) => send(res, s, b, cors);

      if (m === 'GET' && p === '/api/status') {
        const ctx = core.context(); const ai = await core.aiStatus();
        return json({ product: 'UR GO', version: CORE_VERSION, mode: 'read-only', ai: { reachable: ai.health.reachable, version: ai.health.version, model: ai.selectedModel, isQwen: ai.modelIsQwen, error: ai.health.error, warnings: ai.warnings }, robot: { connection: ctx.connection, model: ctx.robot.robotModel.value, robotMode: ctx.robot.robotMode.value, safetyMode: ctx.robot.safetyMode.value, programState: ctx.robot.programRuntimeState.value, protectiveStop: ctx.robot.protectiveStop.value, emergencyStop: ctx.robot.emergencyStop.value, dataOrigin: ctx.dataOrigin }, program: { level: ctx.program.level, label: ctx.program.levelLabel, name: ctx.program.loadedProgramName }, installationAvailable: ctx.installation.available });
      }
      if (m === 'GET' && p === '/api/context') return json(core.context());
      if (m === 'GET' && p === '/api/live') return json({ context: core.context(), ...liveView(core, Math.min(600, Number(url.searchParams.get('seconds')) || 60)) });
      if (m === 'GET' && p === '/api/config') return json(core.cfg.redacted());
      if (m === 'PUT' && p === '/api/config') { const errs = core.applyConfig(await readBody(req, 65536), 'api'); return errs.length ? json({ errors: errs }, 400) : json(core.cfg.redacted()); }
      if (m === 'GET' && p === '/api/ai/status') return json(await core.aiStatus());
      if (m === 'POST' && p === '/api/ai/test') { const s = await core.aiStatus(); return json({ ok: s.health.reachable && !!s.selectedModel, ...s }); }
      if (m === 'GET' && p === '/api/suggestions') return json({ questions: core.suggestedQuestions((url.searchParams.get('lang') as 'en' | 'es') === 'es' ? 'es' : 'en') });

      if (m === 'POST' && p === '/api/chat') {
        const b = (await readBody(req, 65536)) as { conversationId?: string; message?: string };
        const cid = safeId(b.conversationId) ?? core.newConversationId();
        res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-conversation-id': cid, 'x-content-type-options': 'nosniff', ...cors });
        const ac = new AbortController(); res.on('close', () => { if (!res.writableEnded) core.cancelChat(cid); });
        for await (const ev of core.chat(cid, String(b.message ?? ''), 'api')) res.write(JSON.stringify(ev) + '\n');
        return void res.end();
      }
      if (m === 'POST' && p === '/api/chat/cancel') { const b = (await readBody(req, 4096)) as { conversationId?: string }; const cid = safeId(b.conversationId); if (cid) core.cancelChat(cid); return json({ ok: true }); }
      if (m === 'GET' && p === '/api/chat/history') { const cid = safeId(url.searchParams.get('conversationId')); return cid ? json({ conversationId: cid, messages: core.history.get(cid) }) : json({ error: 'invalid conversationId' }, 400); }
      if (m === 'DELETE' && p === '/api/chat/history') { core.clearConversation(url.searchParams.get('conversationId') ?? ''); return json({ ok: true }); }

      if (m === 'GET' && p === '/api/events') return json({ events: core.events().map(({ evidence, after, dashboard, ...e }) => ({ ...e, evidenceSamples: evidence.length, afterSamples: after.length })) });
      if (m === 'GET' && p === '/api/protective-stop/report') { const r = core.protectiveStopReport(url.searchParams.get('eventId') ?? undefined); return r ? json({ report: r, text: reportToText(r) }) : json({ report: null, message: 'No protective stop recorded.' }); }
      if (m === 'GET' && p === '/api/program/analysis') return json(core.programReport());
      if (m === 'POST' && p === '/api/program/import') {
        const b = (await readBody(req, bodyLimit)) as { name?: string; text?: string; complete?: boolean };
        if (typeof b.text !== 'string' || !b.text.trim()) return json({ error: 'text is required' }, 400);
        const r = core.importProgramText(String(b.name ?? 'program.script'), b.text, b.complete === true, 'api'); return r.ok ? json({ ok: true, context: core.context().program }) : json({ error: r.error }, 413);
      }
      if (m === 'GET' && p === '/api/installation/review') return json(core.installationReport());
      if (m === 'POST' && p === '/api/installation/import') { const r = core.importInstallationJson(await readBody(req, bodyLimit), 'api'); return r.ok ? json({ ok: true }) : json({ errors: r.errors }, 400); }

      if (m === 'GET' && p === '/api/routines/templates') return json({ templates: core.routineTemplates(), note: 'Routines are generated as advisory text. Nothing is sent to the robot; every export needs human approval.' });
      if (m === 'POST' && (p === '/api/routines/compile' || p === '/api/routines/propose')) {
        const b = (await readBody(req, 65536)) as { templateId?: string; params?: Record<string, unknown> };
        if (typeof b.templateId !== 'string' || typeof b.params !== 'object' || b.params === null || Array.isArray(b.params)) return json({ error: 'templateId (string) and params (object) are required' }, 400);
        if (p.endsWith('compile')) { const r = core.compileRoutineParams(b.templateId, b.params); return r.ok ? json(r) : json(r, 422); }
        const r = core.proposeRoutine(b.templateId, b.params); return r.ok ? json(r, 201) : json(r, 422);
      }
      if (m === 'POST' && p === '/api/routines/from-text') { const b = (await readBody(req, 16384)) as { text?: string }; const r = await core.routineFromText(String(b.text ?? '')); return r.ok ? json(r) : json(r, 422); }
      if (m === 'GET' && p === '/api/taught') return json({ points: core.listTaughtPoints(), note: 'Captured from the live robot pose. Capturing never moves the robot.' });
      if (m === 'POST' && p === '/api/taught') { const b = (await readBody(req, 4096)) as { name?: string }; const r = core.captureTaughtPoint(String(b.name ?? '')); return r.ok ? json(r, 201) : json(r, 409); }
      { const tm = /^\/api\/taught\/([A-Za-z0-9_-]{1,64})$/.exec(p); if (tm && m === 'DELETE') return core.removeTaughtPoint(tm[1]) ? json({ ok: true }) : json({ error: 'not found' }, 404); }
      if (m === 'GET' && p === '/api/program/errors') return json(core.programErrors());
      if (m === 'POST' && p === '/api/program/fix') { const r = core.proposeErrorFixes(); return r.ok ? json(r, 201) : json(r, 422); }
      if (m === 'GET' && p === '/api/proposals') return json({ proposals: core.proposals.list().map(({ originalText, proposedText, ...x }) => x) });
      if (m === 'POST' && p === '/api/proposals') {
        if (!core.stores.program) return json({ error: 'No program text has been imported; nothing to propose changes for.' }, 400);
        const rep = core.programReport(); const b = (await readBody(req, 65536)) as { recommendationIds?: string[] };
        const recs = rep.recommendations.filter((r) => r.autoPatch && (!b.recommendationIds || b.recommendationIds.includes(r.id)));
        if (!recs.length) return json({ error: 'No patchable recommendations selected.' }, 400);
        const pr = core.proposals.create(core.stores.program.name, core.stores.program.text, recs); core.audit.write('api', 'proposal.create', 'ok', { id: pr.id, changedLines: pr.changedLines }); return json(pr, 201);
      }
      const pm = /^\/api\/proposals\/([A-Za-z0-9_-]+)(?:\/(approve|reject|export))?$/.exec(p);
      if (pm) {
        const id = pm[1]; const act = pm[2];
        if (m === 'GET' && !act) { const x = core.proposals.get(id); return x ? json(x) : json({ error: 'not found' }, 404); }
        if (m === 'POST' && act === 'approve') { const b = (await readBody(req, 8192)) as { by?: string; confirmation?: string; note?: string }; const r = core.proposals.approve(id, String(b.by ?? ''), String(b.confirmation ?? ''), b.note); core.audit.write(String(b.by ?? 'api'), 'proposal.approve', r.ok ? 'ok' : 'denied', { id }); return r.ok ? json(r.proposal) : json({ error: r.error }, 400); }
        if (m === 'POST' && act === 'reject') { const b = (await readBody(req, 4096)) as { by?: string }; const r = core.proposals.reject(id, String(b.by ?? 'api')); core.audit.write(String(b.by ?? 'api'), 'proposal.reject', r.ok ? 'ok' : 'denied', { id }); return r.ok ? json({ ok: true }) : json({ error: r.error }, 400); }
        if (m === 'POST' && act === 'export') { const r = core.proposals.export(id); core.audit.write('api', 'proposal.export', r.ok ? 'ok' : 'denied', { id }); return r.ok ? json(r) : json({ error: r.error }, 400); }
      }

      if (m === 'GET' && p === '/api/knowledge') return json({ documents: core.kb.listDocuments() });
      if (m === 'POST' && p === '/api/knowledge') {
        const b = (await readBody(req, bodyLimit)) as { source?: string; text?: string };
        if (typeof b.source !== 'string' || !b.source.trim() || typeof b.text !== 'string' || !b.text.trim()) return json({ error: 'source and text are required' }, 400);
        const d = await core.kb.addDocument(b.source.slice(0, 200), b.text); core.audit.write('api', 'knowledge.add', 'ok', { source: d.source, chunks: d.chunks }); return json(d, 201);
      }
      if (m === 'DELETE' && p.startsWith('/api/knowledge/')) { const ok = core.kb.removeDocument(safeId(p.slice(15)) ?? ''); core.audit.write('api', 'knowledge.remove', ok ? 'ok' : 'denied'); return json({ ok }, ok ? 200 : 404); }
      if (m === 'POST' && p === '/api/knowledge/search') { const b = (await readBody(req, 8192)) as { query?: string; k?: number }; return json(await core.kb.search(String(b.query ?? ''), Math.min(10, Number(b.k) || 4))); }
      if (m === 'GET' && p === '/api/audit') return json({ entries: core.audit.recent(Math.min(500, Number(url.searchParams.get('n')) || 100)) });
      if (m === 'GET' && p === '/api/language') return json({ language: detectLanguage(url.searchParams.get('text') ?? '', 'en') });
      return json({ error: 'not found' }, 404);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'internal error' : (e as Error).message }, cors);
      else res.end();
      if (status === 500) core.audit.write('system', 'api.error', 'error', { message: (e as Error).message.slice(0, 200) });
    }
  });
}

function serveStatic(p: string, res: http.ServerResponse) {
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const full = path.normalize(path.join(WEB_DIR, rel));
  if (!full.startsWith(WEB_DIR + path.sep) && full !== WEB_DIR) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(full)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors *" });
    res.end(data);
  });
}
