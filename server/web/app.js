'use strict';
/* UR GO UI - dependency-free, touch friendly. Uses RELATIVE api/ URLs so it works behind any ingress prefix. */
const I18N = {
  en: { chat: 'Chat', status: 'Robot status', live: 'Live monitoring', program: 'Program analysis', install: 'Installation', pstop: 'Protective stops', optim: 'Optimization', settings: 'Settings', send: 'Send', clear: 'Clear', ph: 'Ask UR GO…', stop: 'Stop', backup: 'Diagnose and back up',
    bkNote: 'Originals are never modified; changes are made on copies. By default UR GO never writes to the robot: transferring a new file to the controller is a manual step by you, unless you enable the guarded write mode in Corrections (NEW files only, never overwrites).', bkDiag: 'Diagnose', bkNow: 'Back up now', bkLabel: 'Backup label (optional)', bkFiles: 'Add program files (.urp, .script, .installation…) from this PC or a USB stick', bkStaged: 'file(s) ready for the next backup', bkRejected: 'Refused', bkList: 'Backups', bkVerify: 'Verify', bkDownload: 'Download', bkCopy: 'Work on a copy', bkWork: 'Working copies', bkNone: 'No backups yet.', bkSteps: 'Steps', bkFindings: 'Findings', bkMissing: 'Could not be read', bkVerified: 'Verified: all files match their SHA-256', bkProblems: 'PROBLEMS', bkRun: 'Press Diagnose to read everything UR GO can see (read-only).', bkEditable: 'editable copy', bkReadonly: 'copy (not editable)',
    corrections: 'Corrections', wmTitle: 'Write to robot (guarded mode)', wmOff: 'OFF — UR GO is read-only. Nothing is ever saved on the robot.', wmOn: 'ON — approved corrections can be saved on the controller as NEW files.',
    wmLimits: 'Even when ON, UR GO only creates NEW files through the URCap. It never overwrites, renames, moves or deletes a file, never changes the safety configuration, never sends robot commands (no play / stop / load / power / unlock). You load the new file yourself from the pendant. Delivery also needs: the URCap switch on the pendant, a live robot (not simulated), no protective or emergency stop, safety mode NORMAL and no program running.',
    wmEnable: 'Enable write mode', wmDisable: 'Disable write mode', wmApprover: 'Your name (approver)', wmType: 'Type exactly:', wmBlocked: 'Delivery blocked', wmReady: 'All preconditions hold: queued files are delivered to the URCap.', wmAgent: 'URCap on the controller', wmNever: 'never seen', wmLocalOn: 'local switch ON', wmLocalOff: 'local switch OFF', wmQueue: 'Queue', wmHistory: 'History', wmEmpty: 'empty', wmSim: 'Test mode: simulated robots count as live (allowSimulated).',
    crNote: 'Pick a file from a verified backup, then ask the local AI for a correction or paste your own corrected text. UR GO checks it (format, root, size, script sanity, SAFETY-ELEMENT GUARD) and shows the diff. Safety settings are never changed.', crBackup: 'Backup', crFile: 'File', crGoal: 'What should be corrected? (optional, max 500 characters)', crAi: 'Propose with AI', crManual: 'Propose manual text', crManualPh: 'Paste the complete corrected file here (manual mode)', crChecks: 'Checks', crWarnings: 'Warnings', crRationale: 'AI rationale (unverified)', crDiff: 'Diff', crApprove: 'Approve…', crApproveHelp: 'Approve only after reading every line of the diff.', crSend: 'Send to robot (queue)', crExport: 'Export file to the Core work area', crList: 'Correction proposals', crNone: 'No backup with program/installation files yet: create one in "Diagnose and back up".', crRejected: 'REJECTED — nothing was stored', crWorking: 'Working… (the local AI can take a few minutes)', crNewName: 'New file', crAsk: 'The AI needs more information (nothing was created). Refine the goal and try again:', crNoChange: 'The AI proposes no change (nothing was created):' },
  es: { chat: 'Chat', status: 'Estado del robot', live: 'Monitoreo en vivo', program: 'Análisis de programa', install: 'Instalación', pstop: 'Paros protectores', optim: 'Optimización', settings: 'Ajustes', send: 'Enviar', clear: 'Limpiar', ph: 'Pregunta a UR GO…', stop: 'Detener', backup: 'Diagnosticar y respaldar',
    bkNote: 'Los originales nunca se modifican; los cambios se hacen sobre copias. Por defecto UR GO nunca escribe en el robot: pasar un archivo nuevo al controlador es un paso manual tuyo, salvo que actives el modo de escritura protegido en Correcciones (solo archivos NUEVOS, nunca sobrescribe).', bkDiag: 'Diagnosticar', bkNow: 'Respaldar ahora', bkLabel: 'Etiqueta del respaldo (opcional)', bkFiles: 'Añadir archivos de programa (.urp, .script, .installation…) desde este PC o una memoria USB', bkStaged: 'archivo(s) listos para el próximo respaldo', bkRejected: 'Rechazados', bkList: 'Respaldos', bkVerify: 'Verificar', bkDownload: 'Descargar', bkCopy: 'Trabajar en una copia', bkWork: 'Copias de trabajo', bkNone: 'Aún no hay respaldos.', bkSteps: 'Pasos', bkFindings: 'Hallazgos', bkMissing: 'No se pudo leer', bkVerified: 'Verificado: todos los archivos coinciden con su SHA-256', bkProblems: 'PROBLEMAS', bkRun: 'Pulsa Diagnosticar para leer todo lo que UR GO puede ver (solo lectura).', bkEditable: 'copia editable', bkReadonly: 'copia (no editable)',
    corrections: 'Correcciones', wmTitle: 'Escribir en el robot (modo protegido)', wmOff: 'APAGADO — UR GO es de solo lectura. Nunca se guarda nada en el robot.', wmOn: 'ENCENDIDO — las correcciones aprobadas pueden guardarse en el controlador como archivos NUEVOS.',
    wmLimits: 'Incluso ENCENDIDO, UR GO solo crea archivos NUEVOS a través de la URCap. Nunca sobrescribe, renombra, mueve ni borra un archivo, nunca cambia la configuración de seguridad, nunca envía comandos al robot (ni play / stop / load / power / unlock). Tú cargas el archivo nuevo desde el pendant. La entrega además requiere: el interruptor de la URCap en el pendant, un robot real en vivo (no simulado), sin paro protector ni de emergencia, modo de seguridad NORMAL y ningún programa en ejecución.',
    wmEnable: 'Activar modo escritura', wmDisable: 'Desactivar modo escritura', wmApprover: 'Tu nombre (aprobador)', wmType: 'Escribe exactamente:', wmBlocked: 'Entrega bloqueada', wmReady: 'Se cumplen todas las condiciones: los archivos en cola se entregan a la URCap.', wmAgent: 'URCap en el controlador', wmNever: 'nunca visto', wmLocalOn: 'interruptor local ENCENDIDO', wmLocalOff: 'interruptor local APAGADO', wmQueue: 'Cola', wmHistory: 'Historial', wmEmpty: 'vacía', wmSim: 'Modo de prueba: los robots simulados cuentan como en vivo (allowSimulated).',
    crNote: 'Elige un archivo de un respaldo verificado y pide a la IA local una corrección o pega tu propio texto corregido. UR GO lo comprueba (formato, raíz, tamaño, sanidad del script, GUARDIA DE ELEMENTOS DE SEGURIDAD) y muestra el diff. La configuración de seguridad nunca se cambia.', crBackup: 'Respaldo', crFile: 'Archivo', crGoal: '¿Qué hay que corregir? (opcional, máx. 500 caracteres)', crAi: 'Proponer con IA', crManual: 'Proponer texto manual', crManualPh: 'Pega aquí el archivo corregido completo (modo manual)', crChecks: 'Comprobaciones', crWarnings: 'Avisos', crRationale: 'Explicación de la IA (no verificada)', crDiff: 'Diferencias', crApprove: 'Aprobar…', crApproveHelp: 'Aprueba solo después de leer cada línea del diff.', crSend: 'Enviar al robot (cola)', crExport: 'Exportar el archivo al área de trabajo del Core', crList: 'Propuestas de corrección', crNone: 'Aún no hay respaldos con archivos de programa/instalación: crea uno en "Diagnosticar y respaldar".', crRejected: 'RECHAZADA — no se guardó nada', crWorking: 'Trabajando… (la IA local puede tardar unos minutos)', crNewName: 'Archivo nuevo', crAsk: 'La IA necesita más información (no se creó nada). Precisa el objetivo y vuelve a intentarlo:', crNoChange: 'La IA no propone ningún cambio (no se creó nada):' },
};
let lang = localStorage.getItem('urgo.lang') || ((navigator.language || 'en').startsWith('es') ? 'es' : 'en');
const T = (k) => I18N[lang][k] || k;
const SECTIONS = [['chat', '💬'], ['status', '🤖'], ['live', '📈'], ['program', '📄'], ['install', '🔧'], ['pstop', '⛔'], ['optim', '⚡'], ['backup', '🛟'], ['corrections', '✎'], ['settings', '⚙']];
const $ = (s, r = document) => r.querySelector(s);
function fill(el, ...kids) { el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false)); }
function h(tag, attrs, ...kids) { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v); } for (const kid of kids.flat()) if (kid != null) e.append(kid.nodeType ? kid : document.createTextNode(String(kid))); return e; }
let token = sessionStorage.getItem('urgo.token') || '';
async function api(path, opts = {}) {
  // userAction: set ONLY by button handlers for propose / approve / enable write / queue (the Core refuses those without this header).
  const headers = { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(opts.userAction ? { 'x-ur-go-action': 'user' } : {}) };
  const r = await fetch('api/' + path, { ...opts, headers: { ...headers, ...(opts.headers || {}) }, body: opts.body && typeof opts.body !== 'string' ? JSON.stringify(opts.body) : opts.body });
  if (r.status === 401) { const t = prompt('UR GO access token'); if (t) { token = t; sessionStorage.setItem('urgo.token', t); return api(path, opts); } throw new Error('unauthorized'); }
  return r;
}
const getJson = async (p) => (await api(p)).json();
let convId = localStorage.getItem('urgo.conv') || '';
let status = null; let current = 'chat'; let busy = false;

function buildNav() {
  const nav = $('#nav'); fill(nav, );
  SECTIONS.forEach(([id, ic]) => nav.append(h('button', { class: id === current ? 'active' : '', onclick: () => show(id) }, h('span', {}, ic), h('span', { class: 'lbl' }, T(id)))));
  $('#send').textContent = T('send'); $('#clear').textContent = T('clear'); $('#stop').textContent = T('stop'); $('#input').placeholder = T('ph');
}
function show(id) { current = id; document.querySelectorAll('section.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + id)); buildNav(); render[id] && render[id](); }

function chip(text, cls) { return h('span', { class: 'chip ' + (cls || '') }, h('span', { class: 'dot' }), text); }
async function refreshStatus() {
  try {
    status = await getJson('status'); const chips = $('#chips'); fill(chips, );
    const a = status.ai, r = status.robot;
    chips.append(chip(a.reachable ? `AI: ${a.model || 'no model'}${a.model && !a.isQwen ? ' ⚠' : ''}` : 'AI offline', a.reachable && a.model ? 'ok' : 'bad'));
    chips.append(chip(`Robot: ${r.connection.rtde.state === 'connected' ? (r.model || 'connected') : r.connection.rtde.state}`, r.connection.rtde.state === 'connected' ? 'ok' : 'bad'));
    if (r.robotMode) chips.append(chip(`${r.robotMode} · ${r.safetyMode || '?'}`, r.safetyMode === 'NORMAL' ? 'ok' : 'bad'));
    chips.append(chip(status.program.label, status.program.level === 'full' ? 'ok' : 'warn'));
    if (r.dataOrigin === 'simulated') chips.append(h('span', { class: 'chip sim' }, '◆ SIMULATED DATA'));
    chips.append(status.writeEnabled ? h('span', { class: 'chip write' }, '⚠ WRITE MODE ON (new files only)') : h('span', { class: 'chip' }, 'READ-ONLY'));
  } catch (e) { const chips = $('#chips'); fill(chips, chip('Core unreachable', 'bad')); }
}

/* ---------------- chat ---------------- */
function addMsg(role, text) { const m = h('div', { class: 'msg ' + role }); m.append(h('div', { class: 'body' }, text)); $('#msgs').append(m); $('#msgs').scrollTop = 1e9; return m; }
async function loadHistory() {
  $('#msgs').replaceChildren();
  if (convId) { try { const d = await getJson('chat/history?conversationId=' + encodeURIComponent(convId)); d.messages.forEach((m) => addMsg(m.role, m.content)); } catch { /* ignore */ } }
  if (!$('#msgs').children.length) addMsg('assistant', lang === 'es' ? 'Soy UR GO, tu asistente técnico local. Soy de solo lectura: no controlo el robot ni las funciones de seguridad.' : 'I am UR GO, your local technical assistant. I am read-only: I do not control the robot or any safety function.');
}
async function loadSuggestions() { const d = await getJson('suggestions?lang=' + lang); const s = $('#sugg'); fill(s, d.questions.map((q) => h('button', { onclick: () => { $('#input').value = q; send(); } }, q))); }
let abortCtl = null;
async function send() {
  const input = $('#input'); const text = input.value.trim(); if (!text || busy) return; input.value = ''; busy = true; $('#send').style.display = 'none'; $('#stop').style.display = '';
  addMsg('user', text); const m = addMsg('assistant', ''); const body = $('.body', m); let think = null;
  abortCtl = new AbortController();
  try {
    const r = await api('chat', { method: 'POST', body: { conversationId: convId, message: text }, signal: abortCtl.signal });
    convId = r.headers.get('x-conversation-id') || convId; localStorage.setItem('urgo.conv', convId);
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { done, value } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; const ev = JSON.parse(line);
        if (ev.type === 'token') body.textContent += ev.text;
        else if (ev.type === 'thinking') { if (!think) { think = h('div', { class: 'think' }); m.insertBefore(think, body); } think.textContent += ev.text; }
        else if (ev.type === 'meta') { m.dataset.model = ev.model; }
        else if (ev.type === 'sources') m.append(h('div', { class: 'src' }, ev.citations.map((c) => `[${c.tag}] ${c.source} › ${c.section}`).join('  |  ')));
        else if (ev.type === 'done' && ev.footer) m.append(h('div', { class: 'foot' }, ev.footer + (m.dataset.model ? ' · ' + m.dataset.model : '')));
        else if (ev.type === 'error') { m.className = 'msg error'; body.textContent += (body.textContent ? '\n' : '') + '⚠ ' + ev.message; }
        $('#msgs').scrollTop = 1e9;
      }
    }
  } catch (e) { if (e.name !== 'AbortError') { m.className = 'msg error'; body.textContent = '⚠ ' + e.message; } }
  busy = false; $('#send').style.display = ''; $('#stop').style.display = 'none'; abortCtl = null;
}

/* ---------------- views ---------------- */
function provBadge(f) { return h('span', { class: 'badge ' + f.provenance }, f.provenance === 'unavailable' ? 'n/a' : f.provenance.replace('_robot', '')); }
function factList(group) { return h('div', { class: 'grid' }, Object.values(group).map((f) => h('div', { class: 'kv' }, h('div', { class: 'k' }, f.label, provBadge(f)), h('div', { class: 'v' + (f.value === null ? ' unavail' : '') }, f.value === null ? 'unavailable' : (typeof f.value === 'object' ? JSON.stringify(f.value) : String(f.value))), f.note && f.value === null ? h('div', { class: 'k', style: 'grid-column:1/3' }, f.note) : null))); }
function banners(ctx) { return [ctx.dataOrigin === 'simulated' ? h('div', { class: 'banner sim' }, '◆ ' + ctx.originNote) : null]; }
let bkLast = '';
const render = {
  async chat() { /* static */ },
  async status() {
    const v = $('#view-status'); const ctx = await getJson('context'); fill(v, h('h2', {}, T('status')), ...banners(ctx),
      h('div', { class: 'card' }, `Connection: RTDE ${ctx.connection.rtde.state}${ctx.connection.rtde.lastError ? ' (' + ctx.connection.rtde.lastError + ')' : ''} · Dashboard ${ctx.connection.dashboard.state}${ctx.connection.dashboard.lastError ? ' (' + ctx.connection.dashboard.lastError + ')' : ''} · host ${ctx.connection.host}`),
      h('h3', {}, 'Controller messages'), h('div', { class: 'card' }, h('div', {}, 'Reported by the controller itself (' + ctx.controllerMessages.stream + '). Shown verbatim; UR GO does not interpret error codes.'),
        ctx.controllerMessages.items.length ? h('ul', {}, ctx.controllerMessages.items.slice().reverse().map((m) => h('li', {}, `${new Date(m.at).toLocaleTimeString()} · ${m.source} · ${m.kind}${m.level ? ' ' + m.level : ''}${m.code !== undefined ? ' · code ' + m.code + (m.argument !== undefined ? '/' + m.argument : '') : ''}${m.safetyMode ? ' → ' + m.safetyMode : ''}${m.title ? ' · ' + m.title : ''}${m.text ? ': ' + m.text : ''}`))) : h('div', {}, 'No messages received.')),
      h('h3', {}, 'Robot'), factList(ctx.robot), h('h3', {}, 'Application'), factList(ctx.application),
      h('h3', {}, 'Program context'), h('div', { class: 'card' }, h('b', {}, ctx.program.levelLabel), h('div', {}, ctx.program.caveat)),
      h('h3', {}, 'Missing information'), h('div', { class: 'card' }, h('ul', {}, ctx.missing.map((m) => h('li', {}, m)))));
  },
  async live() {
    const v = $('#view-live'); fill(v, h('h2', {}, T('live')), h('div', { id: 'liveBody' }));
    const tick = async () => { if (current !== 'live') return; try { const d = await getJson('live?seconds=60'); const b = $('#liveBody'); if (!b) return;
      const ctx = d.context; const c1 = h('canvas', { width: 600, height: 120 }), c2 = h('canvas', { width: 600, height: 120 }), c3 = h('canvas', { width: 600, height: 120 });
      fill(b, ...banners(ctx), h('div', { class: 'grid' }, h('div', {}, h('h3', {}, 'TCP speed (m/s)'), c1), h('div', {}, h('h3', {}, 'TCP force (N)'), c2), h('div', {}, h('h3', {}, 'Max joint current (A)'), c3)), h('h3', {}, 'Motion'), factList(ctx.motion));
      spark(c1, d.samples.map((s) => s.tcpSpeed)); spark(c2, d.samples.map((s) => s.tcpForce), '#ffb81c'); spark(c3, d.samples.map((s) => s.current), '#2fbf71'); } catch { /* ignore */ } setTimeout(tick, 1500); };
    tick();
  },
  async program() {
    const v = $('#view-program'); const rep = await getJson('program/analysis'); const ctx = await getJson('context');
    const ta = h('textarea', { class: 'big', placeholder: '# Paste exported URScript here (def program(): … end)' }); const name = h('input', { type: 'text', value: 'program.script' }); const cb = h('input', { type: 'checkbox' });
    const file = h('input', { type: 'file', accept: '.script,.txt,.urscript', onchange: async (e) => { const f = e.target.files[0]; if (f) { ta.value = await f.text(); name.value = f.name; } } });
    fill(v, h('h2', {}, T('program')), h('div', { class: 'banner safety' }, 'Advisory only. UR GO cannot read program content from the controller through RTDE/Dashboard; import an exported URScript to analyse it.'),
      h('div', { class: 'card' }, h('b', {}, 'Context: ' + ctx.program.levelLabel), h('div', {}, ctx.program.caveat)),
      h('div', { class: 'card' }, h('label', {}, 'Program name'), name, h('label', {}, 'URScript'), ta, file, h('div', { class: 'row' }, h('label', {}, cb, ' This is the COMPLETE program'), h('button', { class: 'btn primary', onclick: async () => { const r = await api('program/import', { method: 'POST', body: { name: name.value, text: ta.value, complete: cb.checked } }); if (!r.ok) alert((await r.json()).error); else { refreshStatus(); render.program(); } } }, 'Import & analyse'))),
      h('h3', {}, 'Structure'), h('div', { class: 'card' }, Object.entries(rep.summary).map(([k, x]) => h('div', {}, `${k}: ${x}`))), rep.completenessWarning ? h('div', { class: 'banner' }, rep.completenessWarning) : null);
  },
  async install() {
    const v = $('#view-install'); const rep = await getJson('installation/review');
    const ta = h('textarea', { class: 'big', placeholder: '{"payloads":[{"name":"Gripper+part","massKg":1.9,"cog":[0,0,0.06],"active":true}],"tcps":[{"name":"Gripper","pose":[0,0,0.15,0,0,0],"active":true}],"toolDescription":"…"}' });
    fill(v, h('h2', {}, T('install')), h('div', { class: 'banner safety' }, rep.disclaimer),
      h('div', { class: 'card' }, h('label', {}, 'Import installation data (JSON)'), ta, h('button', { class: 'btn primary', onclick: async () => { let j; try { j = JSON.parse(ta.value); } catch { return alert('Invalid JSON'); } const r = await api('installation/import', { method: 'POST', body: j }); if (!r.ok) alert(JSON.stringify((await r.json()).errors)); else render.install(); } }, 'Import')),
      h('h3', {}, 'Findings'), ...rep.findings.map((f) => h('div', { class: 'card rec' }, h('span', { class: 'sev ' + f.severity }, f.severity), ' ', h('b', {}, f.title), h('div', {}, f.detail), h('div', { class: 'k', style: 'color:var(--dim)' }, `Basis: ${f.basis}${f.requiresPhysicalVerification ? ' · physical verification required' : ''}`))),
      h('h3', {}, 'Available inputs'), h('div', { class: 'card' }, rep.availableInputs.join(', ') || 'none'), h('h3', {}, 'Missing inputs'), h('div', { class: 'card' }, h('ul', {}, rep.missingInputs.map((m) => h('li', {}, m)))));
  },
  async pstop() {
    const v = $('#view-pstop'); const ev = await getJson('events'); const rep = await getJson('protective-stop/report');
    fill(v, h('h2', {}, T('pstop')), h('div', { class: 'banner safety' }, 'UR GO never clears, bypasses or restarts after a protective stop. It only helps find the underlying cause.'),
      h('h3', {}, 'Event history'), h('div', { class: 'card' }, ev.events.length ? h('table', {}, h('tr', {}, h('th', {}, 'Time'), h('th', {}, 'Type'), h('th', {}, 'Summary'), h('th', {}, '')), ev.events.slice().reverse().map((e) => h('tr', {}, h('td', {}, new Date(e.detectedAt).toLocaleTimeString()), h('td', {}, e.type), h('td', {}, e.summary), h('td', {}, e.type === 'protective_stop' ? h('button', { class: 'btn', onclick: async () => { const r = await getJson('protective-stop/report?eventId=' + e.id); $('#psText').textContent = r.text; } }, 'Report') : '')))) : 'No events recorded.'),
      h('h3', {}, 'Latest protective stop report'), h('pre', { id: 'psText' }, rep.text || rep.message), h('button', { class: 'btn', onclick: () => { addMsgFromUi(lang === 'es' ? 'Analiza el último paro protector.' : 'Analyze the last protective stop.'); } }, 'Ask UR GO to explain'));
  },
  async optim() {
    const v = $('#view-optim'); const rep = await getJson('program/analysis'); const props = await getJson('proposals');
    fill(v, h('h2', {}, T('optim')), h('div', { class: 'banner safety' }, rep.advisoryNotice), rep.completenessWarning ? h('div', { class: 'banner' }, rep.completenessWarning) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => { const r = await api('proposals', { method: 'POST', body: {} }); const j = await r.json(); if (!r.ok) alert(j.error); else render.optim(); } }, 'Create change proposal (diff + backup)')),
      ...rep.recommendations.map((r) => h('div', { class: 'card rec' }, h('span', { class: 'sev ' + r.severity }, r.severity), ' ', h('b', {}, r.title), h('dl', {}, ...[['Current condition', r.currentCondition], ['Proposed improvement', r.proposedImprovement], ['Technical explanation', r.technicalExplanation], ['Expected benefit', r.expectedBenefit], ['Potential risks', r.risks], ['Required validation', r.requiredValidation]].flatMap(([k, x]) => [h('dt', {}, k), h('dd', {}, x)])))),
      !rep.recommendations.length ? h('div', { class: 'card' }, 'No recommendations for the available program information.') : null,
      h('h3', {}, 'Proposals (approval workflow)'), ...props.proposals.filter((p) => !p.backupId).map((p) => h('div', { class: 'card' }, h('b', {}, `${p.id} · ${p.status}`), h('div', {}, `${p.programName} · ${p.changedLines} changed line(s) · original sha256 ${p.originalSha256.slice(0, 12)}…`),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { const d = await getJson('proposals/' + p.id); $('#diff-' + p.id).textContent = d.diff + '\n\n' + d.rollback; } }, 'Show diff + rollback'),
          p.status === 'proposed' ? h('button', { class: 'btn primary', onclick: async () => { const by = prompt('Approver name'); if (!by) return; const c = prompt(`Type exactly:  APPROVE ${p.id}`); const r = await api('proposals/' + p.id + '/approve', { method: 'POST', userAction: true, body: { by, confirmation: c } }); if (!r.ok) alert((await r.json()).error); render.optim(); } }, 'Approve…') : null,
          p.status === 'approved' ? h('button', { class: 'btn primary', onclick: async () => { const r = await api('proposals/' + p.id + '/export', { method: 'POST' }); const j = await r.json(); alert(r.ok ? 'Exported to ' + j.dir + ' (nothing was sent to the robot)' : j.error); render.optim(); } }, 'Export files') : null),
        h('pre', { id: 'diff-' + p.id, style: 'display:block' }, ''))));
  },
  async backup() {
    const v = $('#view-backup'); const ICON = { ok: '✔', partial: '◐', unavailable: '✖' };
    const [last, list, work] = await Promise.all([getJson('diagnostic/last'), getJson('backups'), getJson('work')]);
    const msg = h('pre', {}, bkLast); bkLast = ''; const label = h('input', { type: 'text', maxlength: '80', placeholder: T('bkLabel') });
    const diagBox = h('div', {});
    const showDiag = (d) => {
      if (!d || d.diagnostic === null) return fill(diagBox, h('div', { class: 'card' }, T('bkRun')));
      fill(diagBox, h('div', { class: 'card' }, h('b', {}, `${ICON[d.overall]} ${d.overall.toUpperCase()} · ${new Date(d.at).toLocaleString()}`),
        h('div', {}, `${d.summary.robotModel || '?'} · ${d.summary.software || '?'} · ${d.summary.robotMode} / ${d.summary.safetyMode}${d.summary.dataOrigin === 'simulated' ? ' · ◆ SIMULATED' : ''}`),
        h('h3', {}, T('bkSteps')), h('ul', { class: 'steps' }, d.steps.map((st) => h('li', { class: 'step ' + st.status }, h('span', { class: 'ic' }, ICON[st.status]), h('b', {}, st.label), ' — ', st.detail))),
        d.findings.length ? [h('h3', {}, T('bkFindings')), ...d.findings.map((f) => h('div', { class: 'rec' }, h('span', { class: 'sev ' + f.severity }, f.severity), ' ', h('b', {}, f.title), h('div', {}, f.detail)))] : null,
        d.missing.length ? [h('h3', {}, T('bkMissing')), h('ul', {}, d.missing.map((m) => h('li', {}, m)))] : null));
    };
    showDiag(last);
    const toB64 = async (f) => { const bytes = new Uint8Array(await f.arrayBuffer()); let bin = ''; for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(bin); };
    const kindOf = (n) => /\.(urp|urpx)$/i.test(n) ? 'program' : /\.installation$/i.test(n) ? 'installation' : /\.(script|urscript)$/i.test(n) ? 'script' : 'other';
    const picker = h('input', { type: 'file', multiple: true, accept: '.urp,.urpx,.installation,.script,.urscript,.txt,.json,.xml,.variables,.nodes', onchange: async (e) => {
      const files = [...e.target.files]; if (!files.length) return; msg.textContent = '…'; const out = []; const rejected = [];
      for (const f of files) { // one request per file keeps each body small (max 20 MB per file)
        const r = await api('backup/files', { method: 'POST', body: { source: 'web', files: [{ name: f.name, kind: kindOf(f.name), contentBase64: await toB64(f), mtime: new Date(f.lastModified).toISOString() }] } });
        const j = await r.json(); if (!r.ok) rejected.push(`${f.name}: ${j.error}`); else { out.push(j); rejected.push(...j.rejected.map((x) => `${x.name}: ${x.reason}`)); }
      }
      const lastR = out[out.length - 1]; msg.textContent = (lastR ? `${lastR.total} ${T('bkStaged')} (${(lastR.bytes / 1024).toFixed(1)} KB)` : '') + (rejected.length ? `\n${T('bkRejected')}:\n` + rejected.join('\n') : ''); e.target.value = '';
    } });
    const workBox = h('div', {}, work.items.length ? h('ul', {}, work.items.map((w) => h('li', {}, `${w.name} · ${w.editable ? T('bkEditable') : T('bkReadonly')} · ${w.fromBackup} · ${new Date(w.createdAt).toLocaleString()}`))) : '—');
    const backupCard = (b) => {
      const out = h('pre', { style: 'display:none' }, '');
      const say = (t) => { out.style.display = 'block'; out.textContent = t; };
      const files = h('div', {});
      return h('div', { class: 'card' }, h('b', {}, `${b.label || b.id}`), h('div', { class: 'k' }, `${b.id} · ${new Date(b.createdAt).toLocaleString()} · ${b.fileCount} files · ${(b.bytes / 1024).toFixed(1)} KB${b.robotModel ? ' · ' + b.robotModel : ''}`),
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: async () => { const r = await (await api('backups/' + b.id + '/verify', { method: 'POST' })).json(); say(r.ok ? `✔ ${T('bkVerified')} (${r.checked})` : `✖ ${T('bkProblems')}:\n` + (r.problems || []).map((p) => `${p.path}: ${p.problem}`).join('\n') + (r.error || '')); } }, T('bkVerify')),
          h('button', { class: 'btn', onclick: async () => { const r = await api('backups/' + b.id + '/download'); if (!r.ok) return say((await r.json()).error); const url = URL.createObjectURL(await r.blob()); const a = h('a', { href: url, download: `ur-go-backup-${b.id}.tar.gz` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000); } }, T('bkDownload')),
          h('button', { class: 'btn', onclick: async () => { const m = await getJson('backups/' + b.id); fill(files, h('ul', {}, m.files.filter((f) => f.source === 'robot-file').map((f) => h('li', {}, `${f.path.slice(12)} · ${f.bytes} B `, h('button', { class: 'btn', onclick: async () => { const r = await api('backups/' + b.id + '/work-copy', { method: 'POST', body: { file: f.path } }); const j = await r.json(); say(r.ok ? `${j.name} → ${j.path}\n${j.note}` : j.error); if (r.ok) render.backup(); } }, T('bkCopy')))))); } }, '📂')),
        files, out);
    };
    fill(v, h('h2', {}, T('backup')), h('div', { class: 'banner safety' }, T('bkNote')),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => { msg.textContent = '…'; const r = await api('diagnostic/run', { method: 'POST', body: {} }); const j = await r.json(); msg.textContent = ''; r.ok ? showDiag(j) : (msg.textContent = j.error); } }, T('bkDiag'))),
      diagBox,
      h('div', { class: 'card' }, h('label', {}, T('bkFiles')), picker, h('label', {}, T('bkLabel')), label,
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => { msg.textContent = '…'; const r = await api('backup/create', { method: 'POST', body: { label: label.value } }); const j = await r.json(); if (!r.ok) { msg.textContent = j.error; return; } msg.textContent = `${j.verified ? '✔' : '✖'} ${j.id} · ${j.fileCount} files${j.missing.length ? '\n' + T('bkMissing') + ':\n- ' + j.missing.join('\n- ') : ''}`; bkLast = msg.textContent; render.backup(); } }, T('bkNow'))), msg),
      h('h3', {}, T('bkList')), list.backups.length ? list.backups.map(backupCard) : h('div', { class: 'card' }, T('bkNone')),
      h('h3', {}, T('bkWork')), h('div', { class: 'card' }, workBox));
  },
  async corrections() {
    const v = $('#view-corrections');
    const [ws, list, props] = await Promise.all([getJson('write/status'), getJson('backups'), getJson('proposals')]);
    const out = h('pre', { style: 'display:none' }, ''); const say = (t) => { out.style.display = 'block'; out.textContent = t; };
    /* ---- write mode (prominent) ---- */
    const approver = h('input', { type: 'text', maxlength: '80', placeholder: T('wmApprover') }); const PHRASE = 'I ALLOW UR GO TO SAVE NEW FILES ON THE ROBOT';
    const conf = h('input', { type: 'text', placeholder: PHRASE, autocomplete: 'off' });
    const qRow = (x) => h('li', {}, `${x.name} · ${x.status}${x.result && x.result.path ? ' · ' + x.result.path : ''}${x.result && x.result.error ? ' · ' + x.result.error : ''} · ${new Date(x.finishedAt || x.createdAt).toLocaleString()}`);
    const wm = h('div', { class: 'card write-mode ' + (ws.enabled ? 'on' : 'off') },
      h('h3', {}, T('wmTitle')), h('div', { class: 'wm-state' }, ws.enabled ? T('wmOn') : T('wmOff')),
      ws.enabled ? h('div', { class: 'k' }, `${ws.enabledBy} · ${new Date(ws.enabledAt).toLocaleString()}`) : null,
      h('div', { class: 'banner safety' }, T('wmLimits')),
      ws.allowSimulated ? h('div', { class: 'banner sim' }, T('wmSim')) : null,
      h('div', {}, h('b', {}, ws.blocked ? T('wmBlocked') + ': ' : ''), ws.blocked || T('wmReady')),
      h('div', {}, `${T('wmAgent')}: ${ws.urcapAgent.seenAt ? new Date(ws.urcapAgent.seenAt).toLocaleString() + ' · ' + (ws.urcapAgent.localEnabled ? T('wmLocalOn') : T('wmLocalOff')) : T('wmNever')}`),
      ws.enabled
        ? h('div', { class: 'row' }, h('button', { class: 'btn danger', onclick: async () => { await api('write/disable', { method: 'POST', body: {} }); refreshStatus(); render.corrections(); } }, T('wmDisable')))
        : h('div', {}, h('label', {}, T('wmApprover')), approver, h('label', {}, `${T('wmType')}  ${PHRASE}`), conf,
          h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { const r = await api('write/enable', { method: 'POST', userAction: true, body: { approver: approver.value, confirmation: conf.value } }); const j = await r.json(); if (!r.ok) return say(j.error); refreshStatus(); render.corrections(); } }, T('wmEnable')))),
      h('h3', {}, T('wmQueue')), ws.queue.length ? h('ul', {}, ws.queue.map(qRow)) : h('div', { class: 'k' }, T('wmEmpty')),
      h('h3', {}, T('wmHistory')), ws.history.length ? h('ul', {}, ws.history.slice(0, 20).map(qRow)) : h('div', { class: 'k' }, T('wmEmpty')));
    /* ---- propose ---- */
    const OK_EXT = /\.(urp|urpx|installation|script|urscript)$/i;
    const bSel = h('select', {}, list.backups.map((b) => h('option', { value: b.id }, `${b.label || b.id} · ${new Date(b.createdAt).toLocaleString()}`)));
    const fSel = h('select', {});
    const loadFiles = async () => { if (!bSel.value) return; const m = await getJson('backups/' + bSel.value); fill(fSel, m.files.filter((f) => f.source === 'robot-file' && OK_EXT.test(f.path)).map((f) => h('option', { value: f.path }, `${f.path.slice(12)} · ${f.bytes} B`))); };
    bSel.addEventListener('change', loadFiles); await loadFiles();
    const goal = h('input', { type: 'text', maxlength: '500', placeholder: T('crGoal') }); const manual = h('textarea', { class: 'big', placeholder: T('crManualPh') });
    const result = h('div', {});
    const showChecks = (checks) => h('ul', { class: 'steps' }, (checks || []).map((c) => h('li', { class: 'step ' + (c.ok ? 'ok' : 'unavailable') }, h('span', { class: 'ic' }, c.ok ? '✔' : '✖'), h('b', {}, c.id), ' — ', c.detail)));
    const propose = async (mode) => {
      if (!fSel.value) return; fill(result, h('div', { class: 'card' }, T('crWorking')));
      const r = await api('correct/propose', { method: 'POST', userAction: true, body: { backupId: bSel.value, file: fSel.value, goal: goal.value, mode, ...(mode === 'manual' ? { manualText: manual.value } : {}) } }); const j = await r.json();
      if (!r.ok) return fill(result, h('div', { class: 'card' }, h('b', {}, j.rejected ? T('crRejected') : '✖'), h('div', {}, j.error), j.checks ? [h('h3', {}, T('crChecks')), showChecks(j.checks)] : null, j.rationale ? [h('h3', {}, T('crRationale')), h('pre', {}, j.rationale)] : null));
      if (j.decision && j.decision !== 'proposed') return fill(result, h('div', { class: 'card' }, h('b', {}, j.decision === 'needs-clarification' ? T('crAsk') : T('crNoChange')), h('pre', {}, j.question || '—')));
      fill(result, proposalCard({ id: j.proposalId, status: 'proposed', targetName: j.name, kind: j.kind, proposedSha256: j.sha256, checks: j.checks, warnings: j.warnings, rationale: j.rationale, diff: j.diff, programName: fSel.value.slice(12) }, true));
    };
    const proposalCard = (p, open) => {
      const diff = h('pre', { style: open ? '' : 'display:none' }, p.diff || ''); const msg = h('pre', { style: 'display:none' }, '');
      const note = (t) => { msg.style.display = 'block'; msg.textContent = t; };
      const sha8 = (p.proposedSha256 || '').slice(0, 8); const by = h('input', { type: 'text', maxlength: '80', placeholder: T('wmApprover') }); const typed = h('input', { type: 'text', placeholder: 'APPLY ' + sha8, autocomplete: 'off' });
      return h('div', { class: 'card' }, h('b', {}, `${T('crNewName')}: ${p.targetName}`), h('div', { class: 'k' }, `${p.id} · ${p.status} · ${p.kind} · ${p.programName} → sha256 ${sha8}…`),
        (p.warnings || []).map((w) => h('div', { class: 'banner safety' }, '⚠ ' + w)),
        h('h3', {}, T('crChecks')), showChecks(p.checks),
        p.rationale ? [h('h3', {}, T('crRationale')), h('pre', {}, p.rationale)] : null,
        h('h3', {}, T('crDiff')), h('button', { class: 'btn', onclick: async () => { if (!diff.textContent) diff.textContent = (await getJson('proposals/' + p.id)).diff; diff.style.display = diff.style.display === 'none' ? '' : 'none'; } }, T('crDiff')), diff,
        p.status === 'proposed' ? h('div', {}, h('div', { class: 'k' }, T('crApproveHelp')), h('label', {}, T('wmApprover')), by, h('label', {}, `${T('wmType')}  APPLY ${sha8}`), typed,
          h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => { const r = await api('proposals/' + p.id + '/approve', { method: 'POST', userAction: true, body: { by: by.value, confirmation: typed.value } }); if (!r.ok) return note((await r.json()).error); render.corrections(); } }, T('crApprove')))) : null,
        p.status === 'approved' || p.status === 'exported' ? h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: async () => { const r = await api('write/queue', { method: 'POST', userAction: true, body: { proposalId: p.id } }); const j = await r.json(); if (!r.ok) return note(j.error + ':\n- ' + (j.reasons || []).join('\n- ')); render.corrections(); } }, T('crSend')),
          h('button', { class: 'btn', onclick: async () => { const r = await api('proposals/' + p.id + '/export', { method: 'POST' }); const j = await r.json(); note(r.ok ? j.dir : j.error); } }, T('crExport'))) : null,
        msg);
    };
    const corrs = props.proposals.filter((p) => p.backupId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    fill(v, h('h2', {}, T('corrections')), wm, out,
      h('div', { class: 'card' }, h('div', { class: 'banner safety' }, T('crNote')),
        list.backups.length ? [h('label', {}, T('crBackup')), bSel, h('label', {}, T('crFile')), fSel, h('label', {}, T('crGoal')), goal,
          h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => propose('ai') }, T('crAi'))), manual,
          h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => propose('manual') }, T('crManual')))] : h('div', {}, T('crNone'))),
      result,
      h('h3', {}, T('crList')), corrs.length ? corrs.map((p) => proposalCard(p, false)) : h('div', { class: 'card k' }, T('wmEmpty')));
  },
  async settings() {
    const v = $('#view-settings'); const c = await getJson('config'); const ai = await getJson('ai/status'); const kb = await getJson('knowledge');
    const f = (label, el) => [h('label', {}, label), el]; const inp = (val, type = 'text') => h('input', { type, value: val });
    const ep = inp(c.ai.endpoint); const sel = h('select', {}, h('option', { value: '' }, '(auto: preferred Qwen models)'), ...ai.installed.map((m) => h('option', { value: m.name, selected: m.name === c.ai.model }, `${m.name}${m.isQwen ? '' : ' (not Qwen)'}${m.isEmbedding ? ' [embedding]' : ''}`)));
    const rules = h('textarea', { class: 'big', maxlength: '4000', placeholder: 'e.g. Always answer in formal Spanish. Prefer URScript examples.' }); rules.value = c.ai.customRules || '';
    const think = h('input', { type: 'checkbox', checked: c.ai.think ? 'checked' : null }); const emb = inp(c.ai.embeddingModel);
    const rh = inp(c.robot.host), rp = inp(c.robot.rtdePort, 'number'), dp = inp(c.robot.dashboardPort, 'number'), hz = inp(c.robot.rtdeFrequencyHz, 'number'); const org = h('select', {}, ['auto', 'real', 'simulated'].map((o) => h('option', { value: o, selected: o === c.robot.declaredOrigin }, o)));
    const cat = await getJson('ai/catalog'); const pullMsg = h('pre', {}, '');
    const showPull = (st) => { pullMsg.textContent = st.state === 'idle' ? 'No download in progress.' : `${st.model || ''}: ${st.state} ${st.percent !== undefined ? st.percent + '%' : ''} ${st.error || st.message || ''}`; };
    const followPull = async () => { for (;;) { const st = await getJson('ai/pull'); showPull(st); if (st.state !== 'pulling') { refreshStatus(); return; } await new Promise((r) => setTimeout(r, 1000)); } };
    const pullBtns = cat.models.map((m) => h('button', { class: 'btn', onclick: async () => { const r = await api('ai/pull', { method: 'POST', body: { model: m.name } }); if (!r.ok) { pullMsg.textContent = (await r.json()).error || 'Cannot start the download'; return; } followPull(); } }, `Download ${m.label} (${m.approxDownloadGB} GB)`));
    if (cat.pull.state === 'pulling') followPull(); else showPull(cat.pull);
    const res = h('pre', {}, ''); const kbText = h('textarea', { class: 'big', placeholder: 'Paste documentation text / markdown' }); const kbName = inp('my-guide.md');
    fill(v, h('h2', {}, T('settings')),
      h('div', { class: 'card' }, h('h3', {}, 'Local AI (Ollama + Qwen)'), ...f('Ollama endpoint (must be reachable from the machine running UR GO Core)', ep), ...f('Qwen model', sel), ...f('Embedding model (knowledge base)', emb), h('label', {}, think, ' Qwen3 thinking mode (slower, shows reasoning)'),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => { const r = await api('config', { method: 'PUT', body: { ai: { endpoint: ep.value, model: sel.value, think: think.checked, embeddingModel: emb.value, customRules: rules.value } } }); res.textContent = r.ok ? 'Saved.' : JSON.stringify(await r.json()); refreshStatus(); } }, 'Save'), h('button', { class: 'btn', onclick: async () => { res.textContent = 'Testing…'; const r = await (await api('ai/test', { method: 'POST' })).json(); res.textContent = r.ok ? `OK · Ollama ${r.health.version} · model ${r.selectedModel} (${r.reason})` : `FAILED: ${r.health.error || r.warnings.join(' ')}`; } }, 'Test connection')), res),
      h('div', { class: 'card' }, h('h3', {}, 'Assistant rules'), h('p', {}, 'Built in: respectful about Universal Robots, MiR, Teradyne Robotics and competitors; acts as an expert robot programmer. Add your own rules below (tone, scope, language). They can never override the read-only and safety rules. Press Save in the AI card above to apply.'), rules),
      h('div', { class: 'card' }, h('h3', {}, 'Download a local model'), h('p', {}, 'Downloads into the Ollama server above (it must be installed and have internet access). UR GO never runs the model on the robot.'), h('div', { class: 'row' }, pullBtns), pullMsg),
      h('div', { class: 'card' }, h('h3', {}, 'Robot connection (read-only: RTDE + Dashboard queries)'), ...f('Robot IP / host', rh), ...f('RTDE port', rp), ...f('Dashboard port', dp), ...f('RTDE frequency (Hz)', hz), ...f('Data origin', org),
        h('button', { class: 'btn primary', onclick: async () => { const r = await api('config', { method: 'PUT', body: { robot: { host: rh.value, rtdePort: +rp.value, dashboardPort: +dp.value, rtdeFrequencyHz: +hz.value, declaredOrigin: org.value } } }); res.textContent = r.ok ? 'Saved; reconnecting…' : JSON.stringify(await r.json()); setTimeout(refreshStatus, 1500); } }, 'Save & reconnect')),
      h('div', { class: 'card' }, h('h3', {}, 'Knowledge base (local documents)'), h('ul', {}, kb.documents.map((d) => h('li', {}, `${d.source} · ${d.chunks} chunks · ${d.embedded ? 'semantic' : 'lexical only'} `, h('button', { class: 'btn', onclick: async () => { await api('knowledge/' + d.docId, { method: 'DELETE' }); render.settings(); } }, 'Remove')))), ...f('Document name', kbName), kbText,
        h('label', {}, 'Or import a PDF (text-based; scanned PDFs are not supported)'), h('input', { type: 'file', accept: '.pdf,application/pdf', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; res.textContent = 'Reading PDF…'; const bytes = new Uint8Array(await f.arrayBuffer()); let bin = ''; for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); const r = await api('knowledge', { method: 'POST', body: { source: f.name, pdfBase64: btoa(bin) } }); const j = await r.json(); res.textContent = r.ok ? (j.warning || `Imported ${j.chunks} chunks.`) : j.error; render.settings(); } }),
        h('button', { class: 'btn primary', onclick: async () => { const r = await api('knowledge', { method: 'POST', body: { source: kbName.value, text: kbText.value } }); const j = await r.json(); res.textContent = r.ok ? (j.warning || 'Imported.') : j.error; render.settings(); } }, 'Import document')),
      h('div', { class: 'card' }, h('h3', {}, 'Language'), h('div', { class: 'row' }, ['en', 'es'].map((l) => h('button', { class: 'btn' + (l === lang ? ' primary' : ''), onclick: () => { lang = l; localStorage.setItem('urgo.lang', l); buildNav(); loadSuggestions(); render.settings(); } }, l.toUpperCase())))));
  },
};
function addMsgFromUi(text) { show('chat'); $('#input').value = text; send(); }
function spark(canvas, data, color = '#00a3e0') {
  const c = canvas.getContext('2d'); const w = canvas.width, hgt = canvas.height; c.clearRect(0, 0, w, hgt); const d = data.filter((x) => x != null); if (d.length < 2) return;
  const max = Math.max(...d, 1e-6), min = Math.min(...d, 0); c.strokeStyle = color; c.lineWidth = 2; c.beginPath();
  d.forEach((y, i) => { const px = (i / (d.length - 1)) * (w - 8) + 4, py = hgt - 8 - ((y - min) / (max - min || 1)) * (hgt - 16); i ? c.lineTo(px, py) : c.moveTo(px, py); }); c.stroke();
  c.fillStyle = '#93a1ae'; c.font = '12px sans-serif'; c.fillText(`max ${max.toFixed(2)}`, 6, 14);
}
$('#send').addEventListener('click', send); $('#stop').addEventListener('click', () => { abortCtl && abortCtl.abort(); if (convId) api('chat/cancel', { method: 'POST', body: { conversationId: convId } }); });
$('#clear').addEventListener('click', async () => { if (convId) await api('chat/history?conversationId=' + convId, { method: 'DELETE' }); loadHistory(); });
$('#input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
buildNav(); show('chat'); loadHistory(); loadSuggestions(); refreshStatus(); setInterval(refreshStatus, 3000);
