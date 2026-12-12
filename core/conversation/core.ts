import * as path from 'path';
import * as crypto from 'crypto';
import { ConfigStore, UrGoConfig, DEFAULT_CONFIG } from '../../shared/configuration/config';
import { OllamaProvider, OllamaError } from '../../ai/providers/ollama/client';
import { ModelManager, ModelResolution } from '../../ai/model-manager/manager';
import { buildSystemPrompt, detectLanguage, Lang, SUGGESTED_QUESTIONS } from '../../ai/prompts/system';
import { UrRobotConnector } from '../../robot/communication/connector';
import { RobotConnector } from '../../shared/interfaces/robot';
import { MonitoringEngine, RobotEvent } from '../../robot/monitoring/monitor';
import { ContextStores, RobotContext, buildRobotContext, importProgram } from '../context/state';
import { inferModel } from '../../robot/status/identity';
import { analyzeProtectiveStop, reportToText, ProtectiveStopReport } from '../diagnostics/protective-stop';
import { reviewInstallation, InstallationReview } from '../diagnostics/installation';
import { analyzeProgram, OptimizationReport } from '../recommendations/optimizer';
import { compileRoutine, listTemplates, getTemplate } from '../routines/compiler';
import { TaughtPoint } from '../routines/types';
import { checkProgramErrors, applySafeFixes, ProgramFinding } from '../diagnostics/program-errors';
import { ProposalStore, sha256 } from '../recommendations/proposals';
import { validateInstallation } from '../../robot/installation/installation';
import { AuditLog } from '../security/audit';
import { assertOperationAllowed, sanitizeUserText, safeId } from '../security/policy';
import { HistoryStore } from '../history/store';
import { VectorStore } from '../../knowledge/vector-store/store';
import { KnowledgeBase, Citation } from '../../knowledge/retrieval/knowledge';
import { classifyProgramContext } from '../../robot/program/urscript';

export type ChatEvent =
  | { type: 'meta'; model: string; modelIsQwen: boolean; language: Lang; programContext: string; dataOrigin: string; attachments: string[] }
  | { type: 'thinking'; text: string }
  | { type: 'token'; text: string }
  | { type: 'sources'; citations: Array<Citation & { tag: string }> }
  | { type: 'done'; stats?: { promptTokens?: number; evalTokens?: number; totalMs?: number }; footer?: string }
  | { type: 'error'; message: string; kind: string };

export interface CoreOptions { config: ConfigStore; connector?: RobotConnector; audit?: AuditLog }

/** Wires every UR GO module together. Platform adapters (PolyScope 5 / X) only talk to this class through the HTTP API. */
export class UrGoCore {
  readonly cfg: ConfigStore;
  readonly audit: AuditLog;
  readonly provider: OllamaProvider;
  readonly models: ModelManager;
  readonly connector: RobotConnector;
  readonly monitor: MonitoringEngine;
  readonly stores = new ContextStores();
  readonly kb: KnowledgeBase;
  readonly proposals: ProposalStore;
  readonly history: HistoryStore;
  private resolution: { at: number; value: ModelResolution } | null = null;
  private aborts = new Map<string, AbortController>();

  constructor(opts: CoreOptions) {
    this.cfg = opts.config;
    const dd = path.resolve(this.get().dataDir);
    this.audit = opts.audit ?? new AuditLog(path.join(dd, 'audit.log'));
    this.provider = new OllamaProvider(() => ({ endpoint: this.get().ai.endpoint, connectTimeoutMs: this.get().ai.connectTimeoutMs, requestTimeoutMs: this.get().ai.requestTimeoutMs, maxRetries: this.get().ai.maxRetries }));
    this.models = new ModelManager(this.provider, () => this.get());
    this.connector = opts.connector ?? new UrRobotConnector(() => this.get());
    this.monitor = new MonitoringEngine(this.connector, () => this.get());
    this.kb = new KnowledgeBase(new VectorStore(path.join(dd, 'knowledge', 'store.json')), this.provider, () => this.get().ai.embeddingModel);
    this.proposals = new ProposalStore(path.join(dd, 'proposals'));
    this.history = new HistoryStore(path.join(dd, 'history'));
  }

  get(): UrGoConfig { return this.cfg.get(); }
  start() { this.monitor.start(); this.connector.start(); this.audit.write('system', 'core.start', 'ok', { mode: 'read-only' }); }
  stop() { this.connector.stop(); this.monitor.stop(); for (const a of this.aborts.values()) a.abort(); }

  // ---------- configuration ----------
  applyConfig(patch: unknown, actor = 'api'): string[] {
    const before = this.get(); const robotBefore = JSON.stringify(before.robot); const aiBefore = before.ai.endpoint + before.ai.model;
    const errs = this.cfg.update(patch);
    if (errs.length) { this.audit.write(actor, 'config.update', 'denied', { errors: errs }); return errs; }
    const after = this.get();
    this.audit.write(actor, 'config.update', 'ok', { robotChanged: robotBefore !== JSON.stringify(after.robot), aiChanged: aiBefore !== after.ai.endpoint + after.ai.model });
    if (robotBefore !== JSON.stringify(after.robot) && 'restart' in this.connector) (this.connector as UrRobotConnector).restart();
    this.resolution = null;
    return [];
  }

  // ---------- AI ----------
  async resolveModel(force = false): Promise<ModelResolution> {
    if (!force && this.resolution && Date.now() - this.resolution.at < 10_000) return this.resolution.value;
    const v = await this.models.resolve(); this.resolution = { at: Date.now(), value: v }; return v;
  }
  async aiStatus() {
    const health = await this.provider.health();
    if (!health.reachable) return { health, selectedModel: null, modelIsQwen: false, reason: 'Ollama unreachable', installed: [], warnings: [health.error ?? ''] };
    try { const r = await this.resolveModel(true); const caps = r.selected ? await this.provider.capabilities(r.selected) : []; return { health, selectedModel: r.selected, modelIsQwen: r.isQwen, reason: r.reason, capabilities: caps, installed: r.installed, warnings: r.warnings }; }
    catch (e) { return { health, selectedModel: null, modelIsQwen: false, reason: 'cannot list models', installed: [], warnings: [e instanceof Error ? e.message : String(e)] }; }
  }

  // ---------- context & analyses ----------
  context(): RobotContext { assertOperationAllowed('robot.context'); return buildRobotContext(this.connector, this.stores, this.monitor); }
  programReport(): OptimizationReport {
    assertOperationAllowed('optimization.report');
    const level = classifyProgramContext({ loadedName: this.connector.dashboard()?.loadedProgramName ?? null, imported: this.stores.program ? { model: this.stores.program.model, userMarkedComplete: this.stores.program.userMarkedComplete } : null });
    return analyzeProgram(this.stores.program?.model ?? { statements: [], functions: [], variables: [], waypoints: [], totalLines: 0, parseWarnings: [], hasMainFunction: false, balanced: true }, level);
  }
  installationReport(): InstallationReview {
    assertOperationAllowed('installation.review');
    const c = this.context(); const pm = c.application.payloadMassKg.value as number | null; const cog = c.application.payloadCogM.value as number[] | null;
    return reviewInstallation({ model: inferModel(this.connector.dashboard())?.model ?? null, rtdePayloadKg: pm, rtdeCogM: cog, installation: this.stores.installation?.info ?? null, program: this.stores.program?.model ?? null });
  }
  protectiveStopReport(eventId?: string): ProtectiveStopReport | null {
    assertOperationAllowed('protective_stop.report');
    const stops = this.monitor.getEvents().filter((e) => e.type === 'protective_stop');
    const ev = eventId ? stops.find((e) => e.id === eventId) : stops[stops.length - 1];
    if (!ev) return null;
    return analyzeProtectiveStop({ event: ev, previousStops: stops.filter((e) => e.detectedAt < ev.detectedAt), program: this.stores.program?.model ?? null, installation: this.stores.installation?.info ?? null });
  }
  // ---------- routines (templates), taught points, program errors: document generation only ----------
  readonly taught = new Map<string, TaughtPoint>();
  routineTemplates() { assertOperationAllowed('routine.templates'); return listTemplates(); }
  private compileOpts() { return { model: inferModel(this.connector.dashboard())?.model ?? null, taught: Object.fromEntries(this.taught) }; }
  compileRoutineParams(templateId: string, params: Record<string, unknown>) { assertOperationAllowed('routine.compile'); return compileRoutine(templateId, params, this.compileOpts()); }
  proposeRoutine(templateId: string, params: Record<string, unknown>, actor = 'api') {
    assertOperationAllowed('routine.propose');
    const r = compileRoutine(templateId, params, this.compileOpts());
    if (!r.ok) { this.audit.write(actor, 'routine.propose', 'denied', { templateId, errors: r.errors.slice(0, 5) }); return r; }
    const notes = [...r.warnings.map((w) => 'WARNING: ' + w), ...r.clamps.map((c) => 'CLAMPED: ' + c)];
    const pr = this.proposals.createFromTexts('routine', `routine:${templateId}`, '', r.script, notes);
    this.audit.write(actor, 'routine.propose', 'ok', { id: pr.id, templateId, motions: r.summary.motions });
    return { ok: true as const, proposal: pr, warnings: r.warnings, clamps: r.clamps };
  }
  /** Captures the CURRENT live pose (read-only) as a named point. Never moves the robot. */
  captureTaughtPoint(name: string, actor = 'api'): { ok: true; point: TaughtPoint } | { ok: false; error: string } {
    assertOperationAllowed('taught.capture');
    const id = safeId(name); if (!id) return { ok: false, error: 'name must be 1-64 characters: letters, digits, _ or -' };
    const st = this.connector.status(); const s = this.connector.latest();
    if (st.rtde.state !== 'connected' || !s || Date.now() - s.receivedAt > 3000) return { ok: false, error: 'No live RTDE data: cannot capture a point (UR GO never guesses a position).' };
    const pose = s.values.actual_TCP_pose; const q = s.values.actual_q;
    if (!Array.isArray(pose) || pose.length !== 6) return { ok: false, error: 'This controller does not provide actual_TCP_pose over RTDE.' };
    const point: TaughtPoint = { name: id, pose: (pose as number[]).map((x) => Math.round(x * 1e5) / 1e5), joints: Array.isArray(q) ? (q as number[]).map((x) => Math.round(x * 1e5) / 1e5) : undefined, capturedAt: new Date().toISOString(), origin: st.origin };
    this.taught.set(id, point); this.audit.write(actor, 'taught.capture', 'ok', { name: id, origin: st.origin }); return { ok: true, point };
  }
  removeTaughtPoint(name: string, actor = 'api'): boolean { assertOperationAllowed('taught.remove'); const ok = this.taught.delete(name); this.audit.write(actor, 'taught.remove', ok ? 'ok' : 'denied', { name }); return ok; }
  listTaughtPoints(): TaughtPoint[] { assertOperationAllowed('taught.list'); return [...this.taught.values()]; }

  programErrors(): { available: boolean; programName?: string; findings: ProgramFinding[]; note: string } {
    assertOperationAllowed('program.errors');
    const pg = this.stores.program; if (!pg) return { available: false, findings: [], note: 'No program text imported: UR GO cannot look for errors in a program it has not seen (RTDE/Dashboard do not expose program content).' };
    return { available: true, programName: pg.name, findings: checkProgramErrors(pg.model, pg.text), note: pg.userMarkedComplete ? 'Static analysis of the imported text. UR GO cannot run the program, so absence of findings does not prove it is correct.' : 'PARTIAL text: findings may be incomplete or false positives (e.g. variables defined elsewhere).' };
  }
  proposeErrorFixes(actor = 'api') {
    assertOperationAllowed('program.fix_proposal');
    const pg = this.stores.program; if (!pg) return { ok: false as const, error: 'No program text imported.' };
    const found = checkProgramErrors(pg.model, pg.text); const fixed = applySafeFixes(pg.text, found);
    if (!fixed.applied.length) return { ok: false as const, error: 'No mechanical fixes are available. The remaining findings need a person (see the list).' };
    const notes = fixed.applied.map((f) => `Fixes ${f.code} at line ${f.line}: ${f.suggestion}`); const left = found.filter((f) => !f.autoFixable).length; if (left) notes.push(`${left} finding(s) are NOT fixed automatically and still need a person.`);
    const pr = this.proposals.createFromTexts('fix', pg.name, pg.text, fixed.text, notes);
    this.audit.write(actor, 'program.fix_proposal', 'ok', { id: pr.id, fixes: fixed.applied.length }); return { ok: true as const, proposal: pr };
  }
  /** Natural language -> template parameters. The model only fills parameters; it cannot invent poses. Compilation stays deterministic. */
  async routineFromText(text: string, actor = 'api') {
    assertOperationAllowed('routine.from_text');
    const s = sanitizeUserText(text, this.get().security.maxMessageChars); if (!s.ok) return { ok: false as const, error: s.error };
    let res: ModelResolution; try { res = await this.resolveModel(); } catch (e) { return { ok: false as const, error: e instanceof Error ? e.message : String(e) }; }
    if (!res.selected) return { ok: false as const, error: res.reason ?? 'No Qwen model available' };
    const cat = listTemplates().map((t) => `- ${t.id}: ${t.description}\n  params: ${t.params.map((p) => `${p.key}(${p.type}${p.required ? ',required' : ''})`).join(', ')}`).join('\n');
    const names = [...this.taught.keys()];
    const sys = ['You turn a request into parameters for ONE robot routine template. Reply ONLY with JSON: {"template": "<id>", "params": {...}, "notes": "<short>"}.', 'Rules: use only the templates and parameter keys listed. NEVER invent poses, coordinates, payloads or I/O numbers: include a value only if the user stated it. For poses use ONLY the taught point names given, written as "@name". Omit anything unknown.', 'Templates:\n' + cat, 'Taught points available: ' + (names.length ? names.map((n) => '@' + n).join(', ') : '(none)')].join('\n');
    let raw = ''; try { for await (const ch of this.provider.chatStream([{ role: 'system', content: sys }, { role: 'user', content: s.text }], { model: res.selected, temperature: 0, think: false, format: 'json', numCtx: this.get().ai.numCtx })) if (ch.content) raw += ch.content; }
    catch (e) { return { ok: false as const, error: e instanceof Error ? e.message : String(e) }; }
    let j: any; try { j = JSON.parse(raw); } catch { return { ok: false as const, error: 'The model did not return valid JSON; nothing was generated.' }; }
    const t = typeof j?.template === 'string' ? getTemplate(j.template) : undefined; if (!t) return { ok: false as const, error: 'The model did not pick a known template.', raw: raw.slice(0, 300) };
    const userNums = new Set((s.text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)); const dropped: string[] = []; const params: Record<string, unknown> = {};
    const poseOk = (v: unknown): boolean => (typeof v === 'string' && v.startsWith('@') && this.taught.has(v.slice(1))) || (Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number' && userNums.has(x)));
    for (const d of t.params) {
      const v = j.params?.[d.key]; if (v === undefined || v === null) continue;
      if (d.type === 'pose' && !poseOk(v)) { dropped.push(`${d.key}: not a taught point or a pose the user typed - dropped`); continue; }
      if (d.type === 'poselist') { if (!Array.isArray(v) || !v.every((x) => poseOk(x))) { dropped.push(`${d.key}: contains invented poses - dropped`); continue; } }
      if ((d.type === 'vec3' || d.type === 'joints') && !(Array.isArray(v) && v.every((x) => typeof x === 'number' && userNums.has(x)))) { dropped.push(`${d.key}: values were not stated by the user - dropped`); continue; }
      if ((d.type === 'number' || d.type === 'integer') && typeof v === 'number' && !userNums.has(v)) { dropped.push(`${d.key}: ${v} was not stated by the user - dropped`); continue; }
      params[d.key] = v;
    }
    const missing = t.params.filter((d) => d.required && params[d.key] === undefined).map((d) => d.key);
    this.audit.write(actor, 'routine.from_text', 'ok', { template: t.id, missing: missing.length, dropped: dropped.length });
    return { ok: true as const, template: t.id, params, missing, dropped, notes: typeof j.notes === 'string' ? j.notes.slice(0, 300) : '', model: res.selected, compile: compileRoutine(t.id, params, this.compileOpts()) };
  }

  events(): RobotEvent[] { return this.monitor.getEvents(); }

  importProgramText(name: string, text: string, complete: boolean, actor = 'api') {
    const max = this.get().security.maxImportBytes;
    if (Buffer.byteLength(text) > max) { this.audit.write(actor, 'program.import', 'denied', { reason: 'too large' }); return { ok: false as const, error: `program too large (max ${max} bytes)` }; }
    const safeName = name.replace(/[^\w.\- ]/g, '_').slice(0, 100) || 'program.script';
    this.stores.program = importProgram(safeName, text, complete, sha256(text));
    this.audit.write(actor, 'program.import', 'ok', { name: safeName, bytes: Buffer.byteLength(text), complete });
    return { ok: true as const };
  }
  importInstallationJson(raw: unknown, actor = 'api') {
    const v = validateInstallation(raw);
    if (!v.ok) { this.audit.write(actor, 'installation.import', 'denied', { errors: v.errors }); return { ok: false as const, errors: v.errors }; }
    this.stores.installation = { info: v.value, importedAt: Date.now() }; this.audit.write(actor, 'installation.import', 'ok'); return { ok: true as const };
  }

  // ---------- chat ----------
  suggestedQuestions(lang: Lang = 'en') { return SUGGESTED_QUESTIONS[lang]; }
  cancelChat(conversationId: string) { this.aborts.get(conversationId)?.abort(); }

  private routeIntents(message: string): { attachments: Array<{ title: string; body: string }>; wantsCode: boolean } {
    const att: Array<{ title: string; body: string }> = []; let wantsCode = false;
    if (/protective|paro\s*protector|parada\s*protec|p[- ]?stop|\bstop(ped)?\b|\bparo\b|se detuvo|colisi/i.test(message)) {
      const r = this.protectiveStopReport();
      att.push({ title: 'PROTECTIVE STOP DIAGNOSTIC REPORT', body: r ? reportToText(r) : 'No protective stop has been recorded by UR GO since monitoring started. State that no event is available; do not invent one.' });
    }
    if (/program|programa|urscript|script|movej|movel|cycle|ciclo|optimi|mejora|improve|waypoint|blend/i.test(message)) {
      const rep = this.programReport(); wantsCode = true;
      att.push({ title: 'PROGRAM ANALYSIS / OPTIMIZATION REPORT', body: JSON.stringify({ contextLevel: rep.contextLabel, completenessWarning: rep.completenessWarning, summary: rep.summary, recommendations: rep.recommendations.map(({ autoPatch, ...x }) => x).slice(0, 8), advisoryNotice: rep.advisoryNotice }) });
    }
    if (/install|instalaci|payload|carga\b|tcp|gravedad|gravity|cog\b|mounting|montaje|config/i.test(message)) {
      att.push({ title: 'INSTALLATION REVIEW', body: JSON.stringify(this.installationReport()) });
    }
    return { attachments: att, wantsCode };
  }

  async *chat(conversationId: string, message: string, actor = 'api'): AsyncGenerator<ChatEvent> {
    const cid = safeId(conversationId);
    if (!cid) { yield { type: 'error', message: 'invalid conversation id', kind: 'validation' }; return; }
    const m = sanitizeUserText(message, this.get().security.maxMessageChars);
    if (!m.ok) { this.audit.write(actor, 'chat', 'denied', { reason: m.error }); yield { type: 'error', message: m.error, kind: 'validation' }; return; }
    const cfg = this.get();
    const lang = cfg.language === 'auto' ? detectLanguage(m.text, 'en') : cfg.language;

    let res: ModelResolution;
    try { res = await this.resolveModel(); }
    catch (e) { const msg = e instanceof OllamaError ? e.message : String(e); this.audit.write(actor, 'chat', 'error', { kind: 'ai_unreachable' }); yield { type: 'error', message: lang === 'es' ? `No se puede usar el servidor de IA local. ${msg}` : msg, kind: e instanceof OllamaError ? e.kind : 'unreachable' }; return; }
    if (!res.selected) { yield { type: 'error', message: res.warnings.join(' ') || 'No model available', kind: 'no_model' }; return; }

    const ctx = this.context();
    const { attachments, wantsCode } = this.routeIntents(m.text);
    let knowledge: Array<{ tag: string; citation: Citation; text: string }> = [];
    if (this.kb.listDocuments().length) {
      assertOperationAllowed('knowledge.search');
      try { const s = await this.kb.search(m.text, 4); knowledge = s.hits.map((h, i) => ({ tag: `S${i + 1}`, citation: h.citation, text: h.text })); } catch { /* retrieval is optional */ }
    }
    let model = res.selected;
    if (wantsCode && cfg.ai.codeModel && res.installed.some((i) => i.name === cfg.ai.codeModel)) model = cfg.ai.codeModel;

    const system = buildSystemPrompt({ lang, context: ctx, attachments, knowledge });
    const hist = this.history.forModel(cid, Math.max(2000, cfg.ai.numCtx * 4 - system.length - 1500));
    const msgs = [{ role: 'system' as const, content: system }, ...hist, { role: 'user' as const, content: m.text }];

    yield { type: 'meta', model, modelIsQwen: /^qwen/i.test(model), language: lang, programContext: ctx.program.levelLabel, dataOrigin: ctx.dataOrigin, attachments: attachments.map((a) => a.title) };
    this.history.append(cid, { role: 'user', content: m.text, ts: new Date().toISOString() });
    const ac = new AbortController(); this.aborts.set(cid, ac);
    let answer = ''; let stats: { promptTokens?: number; evalTokens?: number; totalMs?: number } | undefined;
    this.audit.write(actor, 'chat', 'ok', { conversation: cid, model, chars: m.text.length, intents: attachments.map((a) => a.title), kbHits: knowledge.length, origin: ctx.dataOrigin });
    try {
      for await (const ch of this.provider.chatStream(msgs, { model, temperature: cfg.ai.temperature, numCtx: cfg.ai.numCtx, think: cfg.ai.think, signal: ac.signal })) {
        if (ch.thinking) yield { type: 'thinking', text: ch.thinking };
        if (ch.content) { answer += ch.content; yield { type: 'token', text: ch.content }; }
        if (ch.done) stats = ch.stats;
      }
      if (knowledge.length) yield { type: 'sources', citations: knowledge.map((k) => ({ ...k.citation, tag: k.tag })) };
      this.history.append(cid, { role: 'assistant', content: answer, ts: new Date().toISOString(), model, contextLevel: ctx.program.levelLabel, dataOrigin: ctx.dataOrigin, sources: knowledge.map((k) => k.citation) });
      yield { type: 'done', stats, footer: provenanceFooter(ctx, lang) };
    } catch (e) {
      const oe = e instanceof OllamaError ? e : null;
      const msg = oe ? oe.message : e instanceof Error ? e.message : String(e);
      if (answer) this.history.append(cid, { role: 'assistant', content: answer + '\n[interrupted]', ts: new Date().toISOString(), model });
      this.audit.write(actor, 'chat.stream', 'error', { kind: oe?.kind ?? 'unknown' });
      yield { type: 'error', message: msg, kind: oe?.kind ?? 'unknown' };
    } finally { this.aborts.delete(cid); }
  }

  clearConversation(id: string) { const cid = safeId(id); if (cid) this.history.clear(cid); }
  newConversationId() { return 'c-' + crypto.randomBytes(5).toString('hex'); }
}

/** Deterministic provenance line appended by UR GO itself (not by the LLM), so the user always sees data origin and program coverage. */
export function provenanceFooter(ctx: RobotContext, lang: Lang): string {
  const origin = ctx.dataOrigin === 'simulated' ? (lang === 'es' ? 'SIMULADO (no es un robot físico)' : 'SIMULATED (not a physical robot)') : ctx.dataOrigin === 'real' ? (lang === 'es' ? 'robot real' : 'real robot') : (lang === 'es' ? 'origen no declarado' : 'origin not declared');
  const live = ctx.connection.rtde.state === 'connected' ? (lang === 'es' ? 'RTDE en vivo' : 'live RTDE') : (lang === 'es' ? 'SIN conexión RTDE' : 'NO RTDE connection');
  return lang === 'es' ? `Datos: ${origin} · ${live} · Programa: ${ctx.program.levelLabel} · Faltan ${ctx.missing.length} elementos de información` : `Data: ${origin} · ${live} · Program: ${ctx.program.levelLabel} · ${ctx.missing.length} information items unavailable`;
}

export { DEFAULT_CONFIG };
