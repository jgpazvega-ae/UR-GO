'use strict';
/* UR GO UI - dependency-free, touch friendly. Uses RELATIVE api/ URLs so it works behind any ingress prefix. */
const I18N = {
  en: { chat: 'Chat', status: 'Robot status', live: 'Live monitoring', program: 'Program analysis', install: 'Installation', pstop: 'Protective stops', optim: 'Optimization', routines: 'Routines', settings: 'Settings', send: 'Send', clear: 'Clear', ph: 'Ask UR GO…', stop: 'Stop' },
  es: { chat: 'Chat', status: 'Estado del robot', live: 'Monitoreo en vivo', program: 'Análisis de programa', install: 'Instalación', pstop: 'Paros protectores', optim: 'Optimización', routines: 'Rutinas', settings: 'Ajustes', send: 'Enviar', clear: 'Limpiar', ph: 'Pregunta a UR GO…', stop: 'Detener' },
};
let lang = localStorage.getItem('urgo.lang') || ((navigator.language || 'en').startsWith('es') ? 'es' : 'en');
const T = (k) => I18N[lang][k] || k;
const SECTIONS = [['chat', '💬'], ['status', '🤖'], ['live', '📈'], ['program', '📄'], ['install', '🔧'], ['pstop', '⛔'], ['optim', '⚡'], ['routines', '🧩'], ['settings', '⚙']];
const $ = (s, r = document) => r.querySelector(s);
function fill(el, ...kids) { el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false)); }
function h(tag, attrs, ...kids) { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== false && v != null) e.setAttribute(k, v); } for (const kid of kids.flat()) if (kid != null) e.append(kid.nodeType ? kid : document.createTextNode(String(kid))); return e; }
let token = sessionStorage.getItem('urgo.token') || '';
async function api(path, opts = {}) {
  const headers = { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) };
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
    chips.append(h('span', { class: 'chip' }, 'READ-ONLY'));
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
async function errorsCard() {
  const e = await getJson('program/errors');
  const fixable = e.findings.filter((f) => f.autoFixable).length;
  return h('div', { class: 'card' }, h('h3', {}, 'Errors found by static analysis'), h('div', { class: 'banner safety' }, e.note),
    e.findings.length ? e.findings.map((f) => h('div', { class: 'kv' }, h('div', { class: 'k' }, h('span', { class: 'badge ' + (f.severity === 'error' ? 'unavailable' : 'program') }, f.severity), ` line ${f.line} · ${f.code}`), h('div', {}, f.message), h('div', { class: 'k' }, 'Why: ' + f.why), h('div', { class: 'k' }, 'Suggestion: ' + f.suggestion + (f.autoFixable ? ' (mechanical fix available)' : '')))) : h('div', {}, e.available ? 'No findings.' : ''),
    fixable ? h('button', { class: 'btn primary', onclick: async () => { const r = await api('program/fix', { method: 'POST', body: {} }); const j = await r.json(); alert(r.ok ? 'Fix proposal ' + j.proposal.id + ' created. Review the diff and approve it in the Optimization section; nothing is sent to the robot.' : j.error); } }, `Propose the ${fixable} mechanical fix(es) (needs your approval)`) : null);
}
const routineState = { tpl: null, vals: {}, result: null };
const parseVal = (d, s) => { s = String(s).trim(); if (s === '') return undefined; if (d.type === 'number' || d.type === 'integer') return Number(s); if (d.type === 'boolean') return s === 'true'; if (d.type === 'enum' || d.type === 'string') return s; if (s.startsWith('@')) return s; try { return JSON.parse(s); } catch { return s; } };
const render = {
  async chat() { /* static */ },
  async status() {
    const v = $('#view-status'); const ctx = await getJson('context'); fill(v, h('h2', {}, T('status')), ...banners(ctx),
      h('div', { class: 'card' }, `Connection: RTDE ${ctx.connection.rtde.state}${ctx.connection.rtde.lastError ? ' (' + ctx.connection.rtde.lastError + ')' : ''} · Dashboard ${ctx.connection.dashboard.state}${ctx.connection.dashboard.lastError ? ' (' + ctx.connection.dashboard.lastError + ')' : ''} · host ${ctx.connection.host}`),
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
      await errorsCard(),
      h('h3', {}, 'Structure'), h('div', { class: 'card' }, Object.entries(rep.summary).map(([k, x]) => h('div', {}, `${k}: ${x}`))), rep.completenessWarning ? h('div', { class: 'banner' }, rep.completenessWarning) : null);
  },
  async routines() {
    const v = $('#view-routines'); const { templates } = await getJson('routines/templates'); const taught = (await getJson('taught')).points;
    if (!routineState.tpl) routineState.tpl = templates[0].id; const tpl = templates.find((t) => t.id === routineState.tpl);
    const inputs = {};
    const form = tpl.params.map((d) => { const cur = routineState.vals[d.key]; const val = cur === undefined ? (d.default !== undefined ? JSON.stringify(d.default).replace(/^"|"$/g, '') : '') : cur; let inp;
      if (d.type === 'boolean') inp = h('select', {}, ['true', 'false'].map((o) => h('option', { value: o, selected: String(val) === o }, o)));
      else if (d.type === 'enum') inp = h('select', {}, d.options.map((o) => h('option', { value: o, selected: val === o }, o)));
      else { inp = h('input', { type: 'text', value: String(val), placeholder: d.type === 'pose' ? '@pointName or [x,y,z,rx,ry,rz]' : d.type === 'poselist' ? '["@a","@b"] or [[…],[…]]' : d.type === 'joints' ? '[q1..q6] rad' : d.type === 'vec3' ? '[x,y,z] m' : '' }); }
      inputs[d.key] = inp; return h('div', { class: 'kv' }, h('div', { class: 'k' }, d.label + (d.required ? ' *' : '') + (d.unit ? ` (${d.unit})` : '') + ` · ${d.key}`), inp, d.help ? h('div', { class: 'k' }, d.help) : null); });
    const collect = () => { const o = {}; for (const d of tpl.params) { const x = parseVal(d, inputs[d.key].value); if (x !== undefined) o[d.key] = x; } routineState.vals = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value])); return o; };
    const nl = h('textarea', { placeholder: 'e.g. "Pick at pickA and place at placeB, 5 cycles, payload 1.2 kg…"' });
    const out = h('div', {});
    const show = (r, ok) => fill(out, ok ? [h('div', { class: 'banner safety' }, 'Advisory text. Nothing has been sent to the robot.'), r.clamps?.length ? h('div', { class: 'banner' }, 'Limited for safety: ' + r.clamps.join('; ')) : null, r.warnings?.map((w) => h('div', { class: 'banner' }, '⚠ ' + w)), h('pre', { class: 'code' }, r.script)] : h('div', { class: 'banner' }, (r.errors || [r.error]).map((e) => h('div', {}, '✖ ' + e))));
    fill(v, h('h2', {}, T('routines')), h('div', { class: 'banner safety' }, 'UR GO generates routines as reviewable text with speed/payload/reach limits. It does not move the robot: you approve the proposal (Optimization section), load the file yourself, test in simulation and at reduced speed.'),
      h('div', { class: 'card' }, h('h3', {}, 'Teach points (reads the live pose; never moves the robot)'),
        h('div', {}, taught.length ? taught.map((p) => h('div', { class: 'k' }, `@${p.name} → [${p.pose.join(', ')}] · ${p.origin}`, ' ', h('button', { class: 'btn', onclick: async () => { await api('taught/' + p.name, { method: 'DELETE' }); render.routines(); } }, '✕'))) : 'No points yet.'),
        (() => { const n = h('input', { type: 'text', placeholder: 'point name, e.g. pickA' }); return h('div', { class: 'row' }, n, h('button', { class: 'btn primary', onclick: async () => { const r = await api('taught', { method: 'POST', body: { name: n.value } }); const j = await r.json(); if (!r.ok) alert(j.error); render.routines(); } }, 'Capture current pose')); })()),
      h('div', { class: 'card' }, h('h3', {}, 'Describe it in words (the AI only fills parameters)'), nl, h('button', { class: 'btn', onclick: async () => { const r = await api('routines/from-text', { method: 'POST', body: { text: nl.value } }); const j = await r.json(); if (!r.ok) { show(j, false); return; } routineState.tpl = j.template; routineState.vals = Object.fromEntries(Object.entries(j.params).map(([k, x]) => [k, typeof x === 'string' ? x : JSON.stringify(x)])); await render.routines(); fill($('#view-routines #out'), h('div', { class: 'banner' }, 'Missing: ' + (j.missing.join(', ') || 'nothing'), j.dropped.length ? ' · Dropped (not stated by you): ' + j.dropped.join('; ') : '')); } }, 'Fill the form with AI')),
      h('div', { class: 'card' }, h('h3', {}, 'Template'), h('select', { onchange: (e) => { routineState.tpl = e.target.value; routineState.vals = {}; render.routines(); } }, templates.map((t) => h('option', { value: t.id, selected: t.id === tpl.id }, `${t.name} (${t.category})`))), h('div', { class: 'k' }, tpl.description), form,
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { const r = await api('routines/compile', { method: 'POST', body: { templateId: tpl.id, params: collect() } }); show(await r.json(), r.ok); } }, 'Preview script'),
          h('button', { class: 'btn primary', onclick: async () => { const r = await api('routines/propose', { method: 'POST', body: { templateId: tpl.id, params: collect() } }); const j = await r.json(); if (r.ok) { show({ ...j.proposal, script: j.proposal.proposedText, warnings: j.warnings, clamps: j.clamps }, true); alert('Proposal ' + j.proposal.id + ' created. Approve and export it in the Optimization section.'); } else show(j, false); } }, 'Create proposal (needs approval)'))),
      h('div', { id: 'out' }, out));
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
      h('h3', {}, 'Proposals (approval workflow)'), ...props.proposals.map((p) => h('div', { class: 'card' }, h('b', {}, `${p.id} · ${p.status}`), h('div', {}, `${p.programName} · ${p.changedLines} changed line(s) · original sha256 ${p.originalSha256.slice(0, 12)}…`),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { const d = await getJson('proposals/' + p.id); $('#diff-' + p.id).textContent = d.diff + '\n\n' + d.rollback; } }, 'Show diff + rollback'),
          p.status === 'proposed' ? h('button', { class: 'btn primary', onclick: async () => { const by = prompt('Approver name'); if (!by) return; const c = prompt(`Type exactly:  APPROVE ${p.id}`); const r = await api('proposals/' + p.id + '/approve', { method: 'POST', body: { by, confirmation: c } }); if (!r.ok) alert((await r.json()).error); render.optim(); } }, 'Approve…') : null,
          p.status === 'approved' ? h('button', { class: 'btn primary', onclick: async () => { const r = await api('proposals/' + p.id + '/export', { method: 'POST' }); const j = await r.json(); alert(r.ok ? 'Exported to ' + j.dir + ' (nothing was sent to the robot)' : j.error); render.optim(); } }, 'Export files') : null),
        h('pre', { id: 'diff-' + p.id, style: 'display:block' }, ''))));
  },
  async settings() {
    const v = $('#view-settings'); const c = await getJson('config'); const ai = await getJson('ai/status'); const kb = await getJson('knowledge');
    const f = (label, el) => [h('label', {}, label), el]; const inp = (val, type = 'text') => h('input', { type, value: val });
    const ep = inp(c.ai.endpoint); const sel = h('select', {}, h('option', { value: '' }, '(auto: preferred Qwen models)'), ...ai.installed.map((m) => h('option', { value: m.name, selected: m.name === c.ai.model }, `${m.name}${m.isQwen ? '' : ' (not Qwen)'}${m.isEmbedding ? ' [embedding]' : ''}`)));
    const think = h('input', { type: 'checkbox', checked: c.ai.think ? 'checked' : null }); const emb = inp(c.ai.embeddingModel);
    const rh = inp(c.robot.host), rp = inp(c.robot.rtdePort, 'number'), dp = inp(c.robot.dashboardPort, 'number'), hz = inp(c.robot.rtdeFrequencyHz, 'number'); const org = h('select', {}, ['auto', 'real', 'simulated'].map((o) => h('option', { value: o, selected: o === c.robot.declaredOrigin }, o)));
    const res = h('pre', {}, ''); const kbText = h('textarea', { class: 'big', placeholder: 'Paste documentation text / markdown' }); const kbName = inp('my-guide.md');
    fill(v, h('h2', {}, T('settings')),
      h('div', { class: 'card' }, h('h3', {}, 'Local AI (Ollama + Qwen)'), ...f('Ollama endpoint (must be reachable from the machine running UR GO Core)', ep), ...f('Qwen model', sel), ...f('Embedding model (knowledge base)', emb), h('label', {}, think, ' Qwen3 thinking mode (slower, shows reasoning)'),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async () => { const r = await api('config', { method: 'PUT', body: { ai: { endpoint: ep.value, model: sel.value, think: think.checked, embeddingModel: emb.value } } }); res.textContent = r.ok ? 'Saved.' : JSON.stringify(await r.json()); refreshStatus(); } }, 'Save'), h('button', { class: 'btn', onclick: async () => { res.textContent = 'Testing…'; const r = await (await api('ai/test', { method: 'POST' })).json(); res.textContent = r.ok ? `OK · Ollama ${r.health.version} · model ${r.selectedModel} (${r.reason})` : `FAILED: ${r.health.error || r.warnings.join(' ')}`; } }, 'Test connection')), res),
      h('div', { class: 'card' }, h('h3', {}, 'Robot connection (read-only: RTDE + Dashboard queries)'), ...f('Robot IP / host', rh), ...f('RTDE port', rp), ...f('Dashboard port', dp), ...f('RTDE frequency (Hz)', hz), ...f('Data origin', org),
        h('button', { class: 'btn primary', onclick: async () => { const r = await api('config', { method: 'PUT', body: { robot: { host: rh.value, rtdePort: +rp.value, dashboardPort: +dp.value, rtdeFrequencyHz: +hz.value, declaredOrigin: org.value } } }); res.textContent = r.ok ? 'Saved; reconnecting…' : JSON.stringify(await r.json()); setTimeout(refreshStatus, 1500); } }, 'Save & reconnect')),
      h('div', { class: 'card' }, h('h3', {}, 'Knowledge base (local documents)'), h('ul', {}, kb.documents.map((d) => h('li', {}, `${d.source} · ${d.chunks} chunks · ${d.embedded ? 'semantic' : 'lexical only'} `, h('button', { class: 'btn', onclick: async () => { await api('knowledge/' + d.docId, { method: 'DELETE' }); render.settings(); } }, 'Remove')))), ...f('Document name', kbName), kbText,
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
