$('logout').onclick = async () => {
  if (!canLeave()) return;
  try {
    await post('/api/logout', {});
    location.reload();
  } catch (e) {
    status(String(e));
  }
};
$('closePreview').onclick = () => $('previewDialog').close();
$('pairForm').onsubmit = async e => {
  e.preventDefault();
  try {
    await pair($('pairCode').value.trim());
  } catch (err) {
    $('pairStatus').textContent = String(err);
  }
};
$('newProject').onclick = async () => {
  if (!canLeave()) return;
  const name = prompt('Project name', 'New investigation');
  if (!name?.trim()) return;
  try {
    const p = await post('/api/projects', {
      name
    });
    await loadProjects(p.id);
    $('question').value = '';
    $('libraryDialog').close();
  } catch (e) {
    status(String(e));
  }
};
$('projects').onchange = () => {
  const id = $('projects').value;
  if (!id || !canLeave()) {
    populateProjects();
    return;
  }
  loadProjects(id).then(() => {
    $('question').value = '';
    $('libraryDialog').close();
  }).catch(e => status(String(e)));
};
$('rename').onclick = async () => {
  const name = prompt('Project name', project.name);
  if (name?.trim()) {
    try {
      await post(base() + '/rename', {
        name
      });
      await loadProjects(project.id);
    } catch (e) {
      status(String(e));
    }
  }
};
$('refresh').onclick = () => refreshProject().catch(e => status(String(e)));
$('refreshProviders').onclick = refreshProviders;
$('provider').onchange = () => {
  if ($('provider').value !== 'browser') globalThis.RDLocalModel?.enable(false);
  localStorage.setItem('rdbg102-mode', $('provider').value);
  updateProvider();
};
$('files').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = '';
  setBusy(true);
  try {
    await uploadFiles(files);
  } catch (err) {
    status(String(err));
  } finally {
    setBusy(false);
    renderEvidence();
  }
};
$('investigate').onclick = investigate;
$('stop').onclick = () => {
  aborter?.abort();
  status('Stopping. A request already sent to a provider may continue or incur charges.');
};
$('downloadText').onclick = () => {
  if (shownReport) downloadBlob(new Blob([shownReport.objective + '\n\n' + (shownReport.answer || shownReport.error || '') + '\n\nAssumptions: ' + JSON.stringify(shownReport.assumptions || []) + '\nMissing evidence: ' + JSON.stringify(shownReport.missingEvidence || [])], {
    type: 'text/plain'
  }), 'Investigation_answer.txt');
};
$('download').onclick = () => {
  if (shownReport) downloadBlob(new Blob([JSON.stringify(shownReport, null, 2)], {
    type: 'application/json'
  }), 'Investigation_report.json');
};
$('followUp').onclick = () => {
  followContext = (shownReport?.objective || '') + '\nPrevious answer: ' + (shownReport?.answer || '') + '\nPrevious verification: ' + JSON.stringify(shownReport?.verification || {});
  $('question').value = '';
  $('question').focus();
  status('Follow-up context included from this report.');
};
$('capture').onclick = openCapture;
$('closeCapture').onclick = closeCapture;
$('takePhoto').onclick = async () => {
  if (busy || recording) return;
  setBusy(true);
  try {
    await takePhoto();
  } catch (e) {
    status(String(e));
  } finally {
    setBusy(false);
  }
};
$('startRecord').onclick = startRecord;
$('endRecord').onclick = () => {
  if (recorder?.state === 'recording') recorder.stop();
};
$('prepareManual').onclick = manualPrepare;
$('runManual').onclick = manualRun;
$('copyManual').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('manualPacket').value);
    status('Copied manual request.');
  } catch {
    $('manualPacket').select();
    status('Select and copy the request.');
  }
};
function populateProjects() {
  const select = $('projects');
  select.replaceChildren(elem('option', 'Choose a saved project'), ...allProjects.map(p => {
    const o = elem('option', p.name);
    o.value = p.id;
    return o;
  }));
  select.options[0].value = '';
  select.value = temporary ? '' : project?.id || '';
}
function updateMode() {
  $('modeLabel').textContent = temporary ? 'Temporary · not saved' : project.name + ' · saved & synced';
  $('rename').disabled = temporary || busy;
  $('deleteProject').disabled = temporary || busy;
  show('saveTemporary', temporary);
  populateProjects();
}
function canLeave() {
  if (busy || recording || pendingRecording || pendingManifest) {
    status('Finish the active operation or download the unsaved recording first.');
    return false;
  }
  return !temporary || !(assets.length || reports.length || $('question').value.trim()) || confirm('Discard this temporary investigation? Download or save it first if needed.');
}
async function beginTemporary(check = true) {
  if (check && !canLeave()) return;
  closeCapture();
  temporary = true;
  tempBlobs.clear();
  tempSave = null;
  project = {
    id: crypto.randomUUID().replaceAll('-', ''),
    name: 'Temporary investigation'
  };
  assets = [];
  reports = [];
  excluded.clear();
  manual = null;
  shownReport = null;
  followContext = '';
  $('question').value = '';
  $('manualPacket').value = '';
  $('manualReply').value = '';
  $('copyManual').disabled = true;
  $('runManual').disabled = true;
  show('manual', false);
  show('result', false);
  status('');
  updateMode();
  await refreshProject();
}
function dialog(id) {
  $(id).showModal();
}
$('openLibrary').onclick = () => dialog('libraryDialog');
$('closeLibrary').onclick = () => $('libraryDialog').close();
$('activeAI').onclick = () => dialog('aiDialog');
$('closeAI').onclick = () => $('aiDialog').close();
$('openMore').onclick = () => dialog('moreDialog');
$('closeMore').onclick = () => $('moreDialog').close();
$('newTemporary').onclick = async () => {
  if (!canLeave()) return;
  await beginTemporary(false);
  $('libraryDialog').close();
};
$('deleteProject').onclick = async () => {
  if (temporary || busy || recording || !confirm('Delete this shared project, its files and reports for everyone?')) return;
  setBusy(true);
  try {
    await api(base(), {
      method: 'DELETE'
    });
    allProjects = await api('/api/projects');
    await beginTemporary(false);
    $('libraryDialog').close();
  } catch (e) {
    status(String(e));
  } finally {
    setBusy(false);
    updateMode();
  }
};
$('deleteReport').onclick = async () => {
  if (!shownReport || busy || !confirm('Delete this result?')) return;
  try {
    if (temporary) reports = reports.filter(r => r.id !== shownReport.id);else await api(base() + '/reports/' + shownReport.id, {
      method: 'DELETE'
    });
    if (manual?.report.id === shownReport.id) manual = null;
    shownReport = null;
    followContext = '';
    show('result', false);
    await refreshProject();
  } catch (e) {
    status(String(e));
  }
};
$('saveTemporary').onclick = async () => {
  if (!temporary || busy || recording) return;
  if (assets.some(a => a.size > CLOUD_MAX)) {
    status('Some attachments exceed the 96 MiB cloud limit. Download or remove them before saving.');
    $('libraryDialog').close();
    return;
  }
  const name = tempSave?.name || prompt('Save as project', $('question').value.trim().slice(0, 60) || 'New investigation');
  if (!name?.trim()) return;
  if (!confirm('Save files and results to the shared workspace? Everyone paired can access them.')) return;
  setBusy(true);
  $('libraryDialog').close();
  try {
    if (!tempSave) {
      const p = await post('/api/projects', {
        name
      });
      tempSave = {
        ...p,
        mapping: {},
        reportIds: {}
      };
    }
    const path = '/api/projects/' + tempSave.id;
    for (const a of assets) {
      if (tempSave.mapping[a.id]) continue;
      const b = await original(a);
      const saved = await uploadCloud(path, b, a.name, a.mime);
      tempSave.mapping[a.id] = saved.id;
    }
    for (const r of reports) {
      const rid = tempSave.reportIds[r.id] || crypto.randomUUID().replaceAll('-', '');
      tempSave.reportIds[r.id] = rid;
      await post(path + '/reports', {
        ...r,
        id: rid,
        projectId: tempSave.id,
        originalTemporaryProjectId: project.id,
        originalTemporaryReportId: r.id,
        savedEvidenceMapping: {
          ...tempSave.mapping
        }
      });
    }
    if (assets.length && !tempSave.mapSaved) {
      await api(path + '/assets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-File-Name': 'Evidence_provenance_map.json'
        },
        body: JSON.stringify({
          schema: 'rdbg.evidence-mapping.v1',
          originalTemporaryProjectId: project.id,
          cloudProjectId: tempSave.id,
          assetIds: tempSave.mapping
        })
      });
      tempSave.mapSaved = true;
    }
    const savedId = tempSave.id,
      previous = shownReport?.id && tempSave.reportIds[shownReport.id];
    await loadProjects(savedId);
    if (previous) renderReport(await api(base() + '/reports/' + previous));
    status('Saved and synced.');
  } catch (e) {
    status('Save incomplete; temporary data remains here. A partial cloud project may exist. Retry to continue or download originals. ' + e.message);
  } finally {
    setBusy(false);
    updateMode();
  }
};
window.addEventListener('beforeunload', e => {
  if (temporary && (assets.length || reports.length || $('question').value.trim()) || pendingRecording || pendingManifest || recording) {
    e.preventDefault();
    e.returnValue = '';
  }
});
$('question').addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !busy && !recording) {
    e.preventDefault();
    investigate();
  }
});
setInterval(() => {
  if (project && !busy && !recording && !document.hidden) Promise.all([refreshProject(), refreshProjectList()]).catch(() => {
    $('connection').textContent = 'Connection lost; refresh to reconnect';
    if (!temporary) $('modeLabel').textContent = project.name + ' · connection lost';
  });
}, 15000);
const fragment = new URLSearchParams(location.hash.slice(1)),
  code = fragment.get('pair');
if (code) {
  history.replaceState(null, '', location.pathname);
  pair(code).catch(e => {
    show('pairing');
    $('pairStatus').textContent = String(e);
  });
} else init();
