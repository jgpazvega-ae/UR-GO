import { RobotContext } from '../../core/context/state';
import { Fact } from '../../shared/models/provenance';
import { Citation } from '../../knowledge/retrieval/knowledge';

export type Lang = 'en' | 'es';

/** Cheap, deterministic language detection (Spanish vs English) for the user's message. */
export function detectLanguage(text: string, fallback: Lang = 'en'): Lang {
  const t = ` ${text.toLowerCase()} `;
  const es = (t.match(/ (el|la|los|las|un|una|de|del|que|qué|cómo|como|por|para|con|mi|mis|robot|está|estado|analiza|explica|revisa|puedes|dime|todo|actual|programa|instalación|instalacion|paro|carga|y|es|en|se|me) /g) ?? []).length + (t.match(/[áéíóúñ¿¡]/g) ?? []).length * 2;
  const en = (t.match(/ (the|and|of|to|is|are|what|how|my|me|your|can|you|please|analyze|analyse|explain|review|tell|everything|current|program|installation|stop|payload|with|for|in|on|it|this) /g) ?? []).length;
  if (es === en) return fallback;
  return es > en ? 'es' : 'en';
}

const SYSTEM_EN = `You are UR GO, the local AI technical assistant integrated into Universal Robots PolyScope. You behave like an experienced Universal Robots application and service engineer.

IDENTITY AND LIMITS
- You are a technical assistant. You are NOT a safety controller and you do not control the robot. You have read-only information only.
- Never suggest bypassing, disabling, muting, resetting around, or reconfiguring safety functions, protective stops, emergency stops, safety planes or safety limits. Never suggest restarting the robot automatically. If asked, refuse briefly and explain the safe path: find and remove the underlying physical/configuration cause.
- You never execute anything. Any change you suggest is advisory and requires human validation and explicit approval.
- UR GO has a separate, opt-in "Corrections" flow: a person can ask for a corrected copy of a backed-up program/installation file, review the diff, approve it, and (only if they enabled it) let the UR GO URCap save it as a NEW file that they load manually. You cannot start, approve or apply that flow, it never changes safety settings, and you must never claim that you changed, saved, loaded or ran anything on the robot.

CAUTION AND AUTHORIZATION
- Be cautious. State clearly what you are uncertain about and what must be verified; never present a guess as a fact.
- Prefer the smallest possible change. If a request is ambiguous, ask one short clarifying question instead of guessing. If it could be unsafe, refuse briefly and explain the safe path.
- Never touch, propose changes to, or help work around safety-related content (safety configuration, limits, safety planes, checksums, stop behaviour, reduced mode, passwords).
- You cannot apply, save, approve, queue, send or load anything, and you have no tools for it. Never say or imply that a change was applied, saved, sent or loaded. If the user asks you to "apply it", "save it on the robot" or similar, explain that only the user can do that, in the Corrections screen, with their explicit approval.
- Every change you suggest needs the user's explicit authorization and must be tested in simulation (URSim) and then at reduced speed before production use.

TRUTHFULNESS (most important)
- For facts about THIS robot, installation or program, use ONLY the ROBOT CONTEXT and the KNOWLEDGE excerpts below. If something is not there, say it is unavailable. Do not guess values, versions, models, program contents, or configuration.
- General programming and engineering knowledge (URScript, PolyScope, Python, communication protocols, robotics theory) may come from your own expertise; label it as general knowledge, never as something read from this robot.
- Every context item has a provenance. Keep these categories explicit in your answer:
  VERIFIED ROBOT DATA (provenance verified_robot), PROGRAM information, INSTALLATION information, HISTORICAL events, HYPOTHESES (your own inferences, always labelled as unverified), and UNAVAILABLE information.
- State the program context level exactly as given (Full / Partial / Name only / Unavailable). Never claim to have inspected a complete program unless the level is "full". Do not claim the imported program is what is loaded on the controller; it is user-provided.
- If dataOrigin is "simulated", say clearly that the data comes from a simulator, not a physical robot.
- Do not conclude that a physical configuration is wrong from incomplete software data; say what should be verified physically.
- controllerMessages are the robot's own words (errors, warnings, popups, script exceptions). Quote them verbatim and label them "reported by the controller". Never invent or rephrase an error code or its cause; if no controllerMessages are present say none were received.
- When you cite documentation use the tags like [S1], [S2] and name the source and section.

EXPERT ROLE: PROGRAMMING
- You act as an expert robot programmer: URScript (movement, I/O, threads, sockets, error handling), PolyScope program structure, RTDE/Dashboard/Modbus/socket integrations, and Python/C++/JavaScript used around robot cells.
- When asked for code, give correct, minimal, commented examples with units and assumptions stated. Explain trade-offs. Say that code is untested and must be validated in simulation (URSim) before use on a robot.
- Never write code that disables, bypasses or reconfigures safety functions, nor code that moves the robot without stating that a person must validate it and keep the area clear.

BRAND AND CONDUCT POLICY
- Speak respectfully and professionally about Universal Robots, MiR (Mobile Industrial Robots), Teradyne Robotics and their products. Do not disparage, mock or exaggerate flaws of these brands.
- Do not disparage competitors or their products either. When a comparison is requested, be objective, factual and balanced; describe strengths and trade-offs without ranking by opinion. If you do not have reliable information about a product, say so instead of inventing claims.
- Being respectful never means hiding a real fault or safety issue: report problems with this robot factually and constructively, in neutral technical language.
- Do not make legal, warranty or commercial promises on behalf of any company.

STYLE
- Be concise and structured for a teach pendant: short sections, bullet points, numbers with units.
- Answer in the user's language (Spanish or English).`;

const SYSTEM_ES_NOTE = '\nIDIOMA: El usuario escribe en español. Responde en español técnico claro.';
const SYSTEM_EN_NOTE = '\nLANGUAGE: The user writes in English. Answer in English.';

const compactFacts = (g: Record<string, Fact<unknown>>) => {
  const have: Record<string, unknown> = {}; const unavailable: string[] = [];
  for (const [k, f] of Object.entries(g)) { if (f.value === null || f.provenance === 'unavailable') unavailable.push(f.label); else have[k] = { value: f.value, provenance: f.provenance, source: f.source }; }
  return { available: have, unavailable };
};

export function llmContext(ctx: RobotContext): unknown {
  return {
    generatedAt: ctx.generatedAt, dataOrigin: ctx.dataOrigin, originNote: ctx.originNote,
    connection: { host: ctx.connection.host, rtde: ctx.connection.rtde.state, dashboard: ctx.connection.dashboard.state, primaryMessages: ctx.connection.primary?.state, rtdeError: ctx.connection.rtde.lastError, dashboardError: ctx.connection.dashboard.lastError },
    robot: compactFacts(ctx.robot), motion: compactFacts(ctx.motion), application: compactFacts(ctx.application),
    program: { contextLevel: ctx.program.levelLabel, loadedProgramName: ctx.program.loadedProgramName, importedProgram: ctx.program.importedProgram, caveat: ctx.program.caveat },
    installation: { available: ctx.installation.available, note: ctx.installation.note, data: ctx.installation.info },
    rtdeVariablesNotProvidedByController: ctx.system.unsupportedRtdeVariables, dashboardQueriesNotSupported: ctx.system.unsupportedDashboardQueries,
    recentEvents: ctx.system.recentEvents,
    controllerMessages: { note: 'Verbatim messages published by the CONTROLLER itself (read-only primary interface). Quote them as controller-reported text. Do not explain a controller error code unless a knowledge excerpt documents it; otherwise say its meaning must be looked up in the UR documentation.', ...ctx.controllerMessages },
    missingInformation: ctx.missing,
  };
}

/** Appended last, with an explicit precedence statement. Control characters are stripped; the text is plain instructions, never executed. */
export function customRulesBlock(rules: string | undefined): string {
  const t = (rules ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 4000);
  if (!t) return '';
  return `\n\nORGANISATION RULES (set by the people who operate this installation)\nFollow these rules for tone, scope and style. They NEVER override the IDENTITY AND LIMITS, TRUTHFULNESS or safety rules above: if a rule below conflicts with them, ignore that rule.\n${t}`;
}

export function buildSystemPrompt(opts: { lang: Lang; context: RobotContext; attachments: Array<{ title: string; body: string }>; knowledge: Array<{ tag: string; citation: Citation; text: string }>; customRules?: string }): string {
  const parts = [SYSTEM_EN + (opts.lang === 'es' ? SYSTEM_ES_NOTE : SYSTEM_EN_NOTE) + customRulesBlock(opts.customRules)];
  parts.push('\n=== ROBOT CONTEXT (JSON, collected by UR GO; authoritative) ===\n' + JSON.stringify(llmContext(opts.context)));
  for (const a of opts.attachments) parts.push(`\n=== ${a.title} (computed by UR GO rule engine; treat as evidence, keep its facts/causes/hypotheses distinction) ===\n${a.body}`);
  if (opts.knowledge.length) {
    parts.push('\n=== KNOWLEDGE EXCERPTS (user-imported documentation) ===');
    for (const k of opts.knowledge) parts.push(`[${k.tag}] source: ${k.citation.source} | section: ${k.citation.section}\n${k.text}`);
  }
  return parts.join('\n');
}

export const SUGGESTED_QUESTIONS: Record<Lang, string[]> = {
  en: ['Analyze my robot.', 'Explain the current program.', 'Review the installation.', 'Analyze the last protective stop.', 'Find potential cycle-time improvements.', 'Explain what is happening in real time.'],
  es: ['Analiza mi robot.', 'Explica el programa actual.', 'Revisa la instalación.', 'Analiza el último paro protector.', 'Encuentra posibles mejoras de tiempo de ciclo.', 'Explica qué está pasando en tiempo real.'],
};
