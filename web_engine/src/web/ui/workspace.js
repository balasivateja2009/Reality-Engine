'use strict';

const $ = id => document.getElementById(id),
  E = RDEngine,
  W = RDWorkflow,
  A = globalThis.RDAuto;
let temporary = false,
  tempBlobs = new Map(),
  tempSave = null;
let project = null,
  allProjects = [],
  assets = [],
  reports = [],
  excluded = new Set(),
  providers = [],
  busy = false,
  aborter = null,
  shownReport = null,
  followContext = '',
  manual = null,
  stream = null,
  recorder = null,
  recording = false,
  sensorSamples = [],
  sensorListener = null,
  recordStart = 0,
  recordOrigin = '',
  recordSettings = null,
  refreshing = 0,
  pendingRecording = null,
  pendingManifest = null;
const show = (id, v = true) => $(id).classList.toggle('hidden', !v),
  status = t => $('status').textContent = t,
  elem = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
async function api(path, opt = {}) {
  const r = await fetch(path, {
    credentials: 'same-origin',
    ...opt
  });
  if (!r.ok) {
    let message = `HTTP ${r.status}`;
    try {
      message = (await r.json()).error || message;
    } catch {}
    throw Error(message);
  }
  return r.json();
}
const post = (path, b, signal) => api(path, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify(b),
  signal
});
const base = () => '/api/projects/' + project.id;
function currentProvider() {
  return providers.find(p => p.id === $('provider').value);
}
function updateProvider() {
  const p = currentProvider();
  $('providerInfo').textContent = p?.id === 'local' ? 'On-device trained request router, scientific measurements and focused answers. No API credits; not a general-purpose language model.' : p?.id === 'browser' ? 'Optional pretrained AI runs in a browser worker. First use may download about 0.8 GB of language weights, plus an optional vision model. No remote inference API; device performance varies.' : p?.id === 'manual' ? 'Optional manual AI reasoning using computed results.' : p?.external ? 'Authorized external AI; selected context is sent only with permission.' : 'Choose an analysis mode.';
  $('activeAI').textContent = p?.id === 'local' ? 'Local analysis' : p?.id === 'browser' ? 'On-device AI' : p?.id === 'manual' ? 'Manual AI' : p?.label.split(' · ')[0] || 'Local analysis';
  $('investigate').disabled = busy || recording || !p;
  if (p?.id !== 'manual') show('manual', false);
}
async function refreshProviders() {
  const prev = localStorage.getItem('rdbg102-mode') || 'local';
  let remote = [];
  try {
    remote = (await api('/api/providers')).providers.filter(p => p.external);
  } catch {}
  providers = [{
    id: 'local',
    label: 'Local analysis (no AI required)',
    external: false,
    vision: false
  }, {
    id: 'browser',
    label: 'On-device AI (optional model download)',
    external: false,
    vision: true
  }, {
    id: 'manual',
    label: 'Manual AI (optional)',
    external: false,
    vision: false
  }, ...remote];
  $('provider').replaceChildren(...providers.map(p => {
    const e = elem('option', p.label);
    e.value = p.id;
    return e;
  }));
  $('provider').value = providers.some(p => p.id === prev) ? prev : 'local';
  updateProvider();
}
function setBusy(v) {
  busy = v;
  for (const id of ['question', 'files', 'newProject', 'projects', 'rename', 'provider', 'refreshProviders', 'capture', 'prepareManual', 'runManual', 'followUp', 'researchConsent', 'rawAudio', 'captureQuality', 'openLibrary', 'newTemporary', 'saveTemporary', 'deleteProject', 'deleteReport', 'openMore', 'activeAI']) $(id).disabled = v;
  show('stop', v && !!aborter);
  updateProvider();
  $('runManual').disabled = v || !manual;
  renderEvidence();
  renderHistory();
  $('rename').disabled = v || temporary;
  $('deleteProject').disabled = v || temporary;
  for (const id of ['takePhoto', 'startRecord', 'closeCapture']) $(id).disabled = v || recording || id !== 'closeCapture' && !stream || id === 'startRecord' && typeof MediaRecorder === 'undefined';
}
async function pair(code) {
  await post('/api/pair', {
    code
  });
  await init();
}
async function init() {
  try {
    allProjects = await api('/api/projects');
    show('pairing', false);
    show('workspace');
    $('connection').textContent = 'Connected · private cloud workspace';
    await beginTemporary(false);
    for (const id of ['openLibrary', 'openMore']) show(id);
    await refreshProviders();
  } catch (e) {
    show('workspace', false);
    show('pairing');
    $('connection').textContent = 'Not paired';
    $('pairStatus').textContent = String(e);
  }
}
async function loadProjects(id) {
  const nextProjects = await api('/api/projects');
  if (!nextProjects.some(p => p.id === id)) throw Error('Project no longer available.');
  const nextData = await api('/api/projects/' + id);
  refreshing++;
  temporary = false;
  tempBlobs.clear();
  tempSave = null;
  allProjects = nextProjects;
  $('projects').replaceChildren(...allProjects.map(p => {
    const o = elem('option', p.name);
    o.value = p.id;
    return o;
  }));
  const wanted = id || localStorage.getItem('rdbg-project');
  project = allProjects.find(p => p.id === wanted) || allProjects[0];
  $('projects').value = project.id;
  localStorage.setItem('rdbg-project', project.id);
  excluded.clear();
  manual = null;
  shownReport = null;
  followContext = '';
  show('result', false);
  $('manualPacket').value = '';
  $('manualReply').value = '';
  $('copyManual').disabled = true;
  $('runManual').disabled = true;
  show('manual', false);
  assets = nextData.assets;
  reports = nextData.reports;
  renderEvidence();
  renderHistory();
  updateMode();
}
async function refreshProjectList() {
  const ps = await api('/api/projects');
  if (!project || busy || recording) return;
  allProjects = ps;
  if (temporary) {
    populateProjects();
    return;
  }
  if (!ps.some(p => p.id === project.id)) {
    await beginTemporary(false);
    return;
  }
  const selected = project.id;
  project = ps.find(p => p.id === selected) || project;
  const select = $('projects');
  if (document.activeElement !== select) {
    select.replaceChildren(...ps.map(p => {
      const o = elem('option', p.name);
      o.value = p.id;
      return o;
    }));
    select.value = selected;
  }
}
async function refreshProject() {
  if (!project) return;
  if (temporary) {
    renderEvidence();
    renderHistory();
    return;
  }
  const seq = ++refreshing,
    p = project.id;
  const d = await api('/api/projects/' + p);
  if (temporary || project.id !== p || seq !== refreshing) return;
  assets = d.assets;
  reports = d.reports;
  renderEvidence();
  renderHistory();
  $('connection').textContent = 'Connected · private cloud workspace';
  $('modeLabel').textContent = project.name + ' · saved & synced';
}
function renderEvidence() {
  const root = $('evidence');
  root.replaceChildren();
  show('evidenceDetails', assets.length > 0);
  $('evidenceTitle').textContent = `Evidence · ${assets.filter(a => !excluded.has(a.id)).length}/${assets.length} selected`;
  for (const a of assets) {
    const row = elem('div', null, 'asset'),
      l = elem('label'),
      box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = !excluded.has(a.id);
    box.disabled = busy;
    box.onchange = () => {
      if (box.checked) excluded.delete(a.id);else excluded.add(a.id);
      $('evidenceTitle').textContent = `Evidence · ${assets.filter(a => !excluded.has(a.id)).length}/${assets.length} selected`;
    };
    l.append(box, document.createTextNode(a.name + ' · ' + (a.size / 1024).toFixed(1) + ' KiB'));
    const prev = elem('button', 'Preview', 'small secondary');
    prev.disabled = !/^(image|video|audio)\//.test(a.mime);
    prev.onclick = async () => {
      try {
        const blob = await original(a);
        const u = URL.createObjectURL(blob),
          dialog = $('previewDialog'),
          m = a.mime.startsWith('image/') ? elem('img') : a.mime.startsWith('video/') ? elem('video') : elem('audio');
        m.src = u;
        m.controls = true;
        m.alt = a.name;
        $('previewContent').replaceChildren(m);
        $('previewName').textContent = a.name;
        dialog.onclose = () => {
          URL.revokeObjectURL(u);
          $('previewContent').replaceChildren();
        };
        dialog.showModal();
      } catch (e) {
        status(String(e));
      }
    };
    const down = elem('button', 'Download', 'small secondary');
    down.onclick = async () => {
      try {
        const b = await original(a);
        downloadBlob(b, a.name);
      } catch (e) {
        status(String(e));
      }
    };
    const del = elem('button', 'Remove', 'small secondary');
    del.disabled = busy;
    del.onclick = async () => {
      if (!confirm(temporary ? 'Remove this attachment?' : 'Delete this original from the shared workspace? Saved reports may still reference it.')) return;
      try {
        if (temporary) {
          tempBlobs.delete(a.id);
          assets = assets.filter(v => v.id !== a.id);
        } else await api(base() + '/assets/' + a.id + '?purge=1', {
          method: 'DELETE'
        });
        manual = null;
        await refreshProject();
      } catch (e) {
        status(String(e));
      }
    };
    row.append(l, prev, down, del);
    if (/\.acquisition\.json$/i.test(a.name)) {
      const convert = elem('button', 'Sensor CSV', 'small secondary');
      convert.disabled = busy;
      convert.onclick = async () => {
        try {
          const raw = JSON.parse(await (await original(a)).text()),
            n = E.normalizeAcquisition(raw);
          downloadBlob(new Blob([E.csv(n.columns, n.rows)], {
            type: 'text/csv'
          }), a.name + '.si.csv');
          status('Converted sensor data to SI units; original unchanged. Empty cells represent missing readings.');
        } catch (e) {
          status(String(e));
        }
      };
      row.append(convert);
    }
    root.append(row);
  }
}
function renderHistory() {
  const root = $('history');
  root.replaceChildren();
  for (const r of reports) {
    const b = elem('button', (r.objective || 'Investigation').slice(0, 85) + ' · ' + r.state, 'secondary small');
    b.disabled = busy;
    b.onclick = async () => {
      try {
        renderReport(temporary ? r : await api(base() + '/reports/' + r.id));
        $('libraryDialog').close();
      } catch (e) {
        status(String(e));
      }
    };
    root.append(b);
  }
}
const sha256 = async blob => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), v => v.toString(16).padStart(2, '0')).join('');
const CHUNK = 256 * 1024,
  CLOUD_MAX = 96 * 1024 * 1024;
