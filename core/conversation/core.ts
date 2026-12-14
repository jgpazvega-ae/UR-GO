import * as path from 'path';
import * as crypto from 'crypto';
import { ConfigStore, UrGoConfig, DEFAULT_CONFIG } from '../../shared/configuration/config';
import { OllamaProvider, OllamaError } from '../../ai/providers/ollama/client';
import { ModelInstaller } from '../../ai/model-manager/installer';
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
import { ProposalStore, sha256 } from '../recommendations/proposals';
import { validateInstallation } from '../../robot/installation/installation';
import { AuditLog } from '../security/audit';
import { assertOperationAllowed, sanitizeUserText, safeId } from '../security/policy';
import { HistoryStore } from '../history/store';
import { VectorStore } from '../../knowledge/vector-store/store';
import { KnowledgeBase, Citation } from '../../knowledge/retrieval/knowledge';
import { classifyProgramContext } from '../../robot/program/urscript';
import { buildDiagnostic, Diagnostic } from '../backup/diagnostic';
import { BackupStore, BackupLimits, BackupError } from '../backup/store';
import { CorrectionService } from '../correction/service';
import { WriteController } from '../writer/writer';

export const CORE_VERSION = '0.1.0';

export type ChatEvent =
  | { type: 'meta'; model: string; modelIsQwen: boolean; language: Lang; programContext: string; dataOrigin: string; attachments: string[] }
  | { type: 'thinking'; text: string }
  | { type: 'token'; text: string }
  | { type: 'sources'; citations: Array<Citation & { tag: string }> }
  | { type: 'done'; stats?: { promptTokens?: number; evalTokens?: number; totalMs?: number }; footer?: string }
  | { type: 'error'; message: string; kind: string };

export interface CoreOptions {
  config: ConfigStore; connector?: RobotConnector; audit?: AuditLog; backupLimits?: Partial<BackupLimits>;
  /** TEST ONLY: lets guarded write mode treat a simulated controller as live (contract 2 `writeMode.allowSimulated`). Not settable via API, config or env. */
  writeAllowSimulated?: boolean;
  /** Environment seen by the write controller (default process.env). Only `UR_GO_WRITE_DISABLE` is read, and it can only force write mode OFF. */
  env?: NodeJS.ProcessEnv;
}

/** Wires every UR GO module together. Platform adapters (PolyScope 5 / X) only talk to this class through the HTTP API. */
export class UrGoCore {
  readonly cfg: ConfigStore;
  readonly audit: AuditLog;
  readonly provider: OllamaProvider;
  readonly installer: ModelInstaller;
  readonly models: ModelManager;
  readonly connector: RobotConnector;
  readonly monitor: MonitoringEngine;
  readonly stores = new ContextStores();
  readonly kb: KnowledgeBase;
  readonly proposals: ProposalStore;
  readonly history: HistoryStore;
  readonly backups: BackupStore;
  readonly corrections: CorrectionService;
  readonly writer: WriteController;
  private lastDiag: Diagnostic | null = null;
  private resolution: { at: number; value: ModelResolution } | null = null;
  private aborts = new Map<string, AbortController>();

  constructor(opts: CoreOptions) {
    this.cfg = opts.config;
    const dd = path.resolve(this.get().dataDir);
    this.audit = opts.audit ?? new AuditLog(path.join(dd, 'audit.log'));
    this.provider = new OllamaProvider(() => ({ endpoint: this.get().ai.endpoint, connectTimeoutMs: this.get().ai.connectTimeoutMs, requestTimeoutMs: this.get().ai.requestTimeoutMs, maxRetries: this.get().ai.maxRetries }));
    this.models = new ModelManager(this.provider, () => this.get());
    this.installer = new ModelInstaller(() => this.get().ai.endpoint, () => { this.resolution = null; this.audit.write('user', 'ai.model.installed', 'ok', { model: this.installer.status().model }); });
    this.connector = opts.connector ?? new UrRobotConnector(() => this.get());
    this.monitor = new MonitoringEngine(this.connector, () => this.get());
    this.kb = new KnowledgeBase(new VectorStore(path.join(dd, 'knowledge', 'store.json')), this.provider, () => this.get().ai.embeddingModel);
    this.history = new HistoryStore(path.join(dd, 'history'));
    this.backups = new BackupStore(dd, { limits: opts.backupLimits });
    this.proposals = new ProposalStore(path.join(dd, 'proposals'), { workDir: this.backups.workDir });
    this.corrections = new CorrectionService({
      backups: this.backups, proposals: this.proposals, audit: this.audit, maxTextBytes: () => this.get().security.maxImportBytes,
      ai: { resolveModel: async () => (await this.resolveModel()).selected, chatStream: (m, o) => this.provider.chatStream(m, o), settings: () => ({ temperature: this.get().ai.temperature, numCtx: this.get().ai.numCtx, requestTimeoutMs: this.get().ai.requestTimeoutMs }) },
    });
    this.writer = new WriteController({ dataDir: dd, audit: this.audit, proposals: this.proposals, context: () => this.context(), recheck: (p) => this.corrections.recheck(p), allowSimulated: opts.writeAllowSimulated === true, env: opts.env });
  }

  get(): UrGoConfig { return this.cfg.get(); }
  start() { this.monitor.start(); this.connector.start(); this.audit.write('system', 'core.start', 'ok', { mode: this.writer.enabled ? 'guarded-write' : 'read-only' }); }
  /** 'read-only' unless the opt-in guarded write mode is enabled (it can then only create NEW files through the URCap). */
  mode(): 'read-only' | 'guarded-write' { return this.writer.enabled ? 'guarded-write' : 'read-only'; }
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

  // ---------- diagnose + backup + work copies (docs/backup.md) ----------
  // Everything below reads data the Core already has (read-only) and writes ONLY inside the Core's data directory.
  runDiagnostic(actor = 'api'): Diagnostic {
    assertOperationAllowed('diagnostic.run');
    const ctx = this.context(); let inst: InstallationReview | null = null; try { inst = this.installationReport(); } catch { /* optional */ }
    const d = buildDiagnostic({ context: ctx, installation: inst, program: this.stores.program ? this.programReport() : null, events: this.events(), stagedFiles: this.backups.stagedList() });
    this.lastDiag = d; this.audit.write(actor, 'diagnostic.run', 'ok', { id: d.id, overall: d.overall, missing: d.missing.length });
    return d;
  }
  lastDiagnostic(): Diagnostic | null { return this.lastDiag; }

  stageBackupFiles(files: unknown, source: unknown, actor = 'api') {
    const src = source === undefined ? 'web' : source;
    if (src !== 'urcap' && src !== 'web') { this.audit.write(actor, 'backup.stage', 'denied', { reason: 'invalid source' }); return { ok: false as const, error: 'source must be "urcap" or "web"' }; }
    try {
      const r = this.backups.stage(files, src);
      this.audit.write(actor, 'backup.stage', r.staged ? 'ok' : 'denied', { source: src, staged: r.staged, total: r.total, bytes: r.bytes, rejected: r.rejected.map((x) => ({ name: x.name.slice(0, 120), reason: x.reason })) });
      return { ok: true as const, result: r };
    } catch (e) { this.audit.write(actor, 'backup.stage', 'denied', { reason: (e as Error).message }); throw e; }
  }

  createBackup(label: unknown, actor = 'api') {
    assertOperationAllowed('backup.create');
    if (label !== undefined && typeof label !== 'string') throw new BackupError(400, 'label must be a string');
    const lbl = (typeof label === 'string' ? label : '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
    if (lbl.length > 80) { this.audit.write(actor, 'backup.create', 'denied', { reason: 'label too long' }); throw new BackupError(400, 'label longer than 80 characters'); }
    const stagedCount = this.backups.stagedList().length;
    const diag = this.runDiagnostic(actor); const ctx = this.context();
    let inst: InstallationReview | null = null; try { inst = this.installationReport(); } catch { /* optional */ }
    const captures: Array<{ path: string; data: unknown }> = [
      { path: 'diagnostic.json', data: diag }, { path: 'context.json', data: ctx },
      { path: 'controller-messages.json', data: { stream: this.connector.status().primary ?? { state: 'disabled' }, messages: this.connector.messages().filter((x) => x.kind !== 'version') } },
    ];
    if (this.stores.program) captures.push({ path: 'program-analysis.json', data: { program: { name: this.stores.program.name, sha256: this.stores.program.sha256, userMarkedComplete: this.stores.program.userMarkedComplete }, report: this.programReport() } });
    if (inst && (ctx.installation.available || inst.availableInputs.length)) captures.push({ path: 'installation-review.json', data: inst });
    const missing = [...diag.missing];
    if (!stagedCount) missing.unshift('No program files were provided: this backup contains only the Core capture (diagnostic, context, controller messages).');
    try {
      const r = this.backups.create({ label: lbl, toolVersion: CORE_VERSION, robot: { model: diag.summary.robotModel, software: diag.summary.software, serial: diag.summary.serial, dataOrigin: diag.summary.dataOrigin }, captures, missing });
      this.audit.write(actor, 'backup.create', r.verified ? 'ok' : 'error', { id: r.manifest.id, files: r.manifest.files.length, robotFiles: stagedCount, bytes: r.bytes, verified: r.verified });
      return { id: r.manifest.id, createdAt: r.manifest.createdAt, label: r.manifest.label, fileCount: r.manifest.files.length, bytes: r.bytes, diagnosticId: diag.id, missing: r.manifest.missing, verified: r.verified };
    } catch (e) { this.audit.write(actor, 'backup.create', 'error', { reason: (e as Error).message.slice(0, 200) }); throw e; }
  }

  verifyBackup(id: string, actor = 'api') {
    assertOperationAllowed('backup.verify');
    try { const r = this.backups.verify(id); this.audit.write(actor, 'backup.verify', r.ok ? 'ok' : 'error', { id, checked: r.checked, problems: r.problems.length }); return r; }
    catch (e) { this.audit.write(actor, 'backup.verify', 'denied', { id: id.slice(0, 64), reason: (e as Error).message }); throw e; }
  }

  downloadBackup(id: string, actor = 'api') {
    assertOperationAllowed('backup.download');
    try { const s = this.backups.tarGz(id); this.audit.write(actor, 'backup.download', 'ok', { id }); return s; }
    catch (e) { this.audit.write(actor, 'backup.download', 'denied', { id: id.slice(0, 64), reason: (e as Error).message }); throw e; }
  }

  /** Copies (never moves) a file from a backup into the work area; editable text is imported as the current program for the proposal flow. */
  workCopy(id: string, file: unknown, actor = 'api') {
    assertOperationAllowed('work.copy');
    let r: ReturnType<BackupStore['workCopy']>;
    try { r = this.backups.workCopy(id, file); } catch (e) { this.audit.write(actor, 'work.copy', 'denied', { id: id.slice(0, 64), reason: (e as Error).message }); throw e; }
    let editable = r.item.editable; let note = r.note;
    if (editable && r.text !== null) {
      const imp = this.importProgramText(r.item.name, r.text, true, actor);
      if (!imp.ok) { editable = false; note = `The copy was made but could not be imported for analysis: ${imp.error}`; this.backups.markNotEditable(r.item.workId); }
    }
    this.audit.write(actor, 'work.copy', 'ok', { id, file: r.item.sourcePath, workId: r.item.workId, editable });
    return { workId: r.item.workId, name: r.item.name, path: r.path, editable, note };
  }

  // ---------- corrections + guarded write mode (contract 2; docs/security.md) ----------
  async proposeCorrection(body: unknown, actor = 'api') { assertOperationAllowed('correction.propose'); return this.corrections.propose(body, actor); }
  writeStatus() { assertOperationAllowed('write.status'); return this.writer.status(); }
  writeEnable(approver: unknown, confirmation: unknown, actor = 'api') { assertOperationAllowed('write.enable'); return this.writer.enable(approver, confirmation, actor); }
  writeDisable(actor = 'api') { assertOperationAllowed('write.disable'); this.writer.disable(actor); }
  writeQueue(proposalId: unknown, actor = 'api') { assertOperationAllowed('write.queue'); return this.writer.queue(proposalId, actor); }
  writePending(localEnabled: boolean, actor = 'urcap') { assertOperationAllowed('write.deliver'); return this.writer.pending(localEnabled, actor); }
  writeResult(body: unknown, actor = 'urcap') { assertOperationAllowed('write.result'); return this.writer.result(body, actor); }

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

    const system = buildSystemPrompt({ lang, context: ctx, attachments, knowledge, customRules: cfg.ai.customRules });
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
