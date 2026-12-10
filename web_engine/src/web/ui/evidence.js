async function retry(fn) {
  let e;
  for (let i = 0; i < 3; i++) {
    try {
      return await fn();
    } catch (err) {
      e = err;
      if (i < 2) await new Promise(r => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw e;
}
async function original(a) {
  if (temporary) {
    const b = tempBlobs.get(a.id);
    if (!b) throw Error('Temporary original unavailable');
    return b;
  }
  const path = base() + '/assets/' + a.id;
  let b;
  if (a.size > 4 * 1024 * 1024) {
    const parts = [];
    for (let i = 0; i < Math.ceil(a.size / CHUNK); i++) {
      const part = await retry(async () => {
        const r = await fetch(path + '?part=' + i);
        if (!r.ok) throw Error('Download interrupted. Retry.');
        const q = await r.blob();
        if (q.size !== Math.min(CHUNK, a.size - i * CHUNK) || (await sha256(q)) !== r.headers.get('X-Chunk-SHA256')) throw Error('Chunk integrity mismatch');
        return q;
      });
      parts.push(part);
    }
    b = new Blob(parts, {
      type: a.mime
    });
  } else {
    const r = await fetch(path);
    if (!r.ok) throw Error('Original unavailable: ' + a.name);
    b = await r.blob();
  }
  if (b.size !== a.size || (await sha256(b)) !== a.sha256) throw Error('Original integrity mismatch');
  return new Blob([b], {
    type: a.mime
  });
}
async function uploadCloud(path, f, name = f.name, mime = f.type || 'application/octet-stream') {
  mime = mime.split(';')[0];
  if (f.size > CLOUD_MAX) throw Error('Saved file exceeds the 96 MiB free-workspace prototype limit. Use temporary mode.');
  if (f.size <= 4 * 1024 * 1024) return api(path + '/assets', {
    method: 'POST',
    headers: {
      'Content-Type': mime,
      'X-File-Name': encodeURIComponent(name)
    },
    body: f
  });
  const hash = await sha256(f),
    start = await retry(() => post(path + '/assets?upload=begin', {
      name,
      mime,
      size: f.size,
      sha256: hash
    })),
    u = path + '/assets/' + start.id,
    done = new Set(start.uploaded);
  for (let i = 0; i < Math.ceil(f.size / CHUNK); i++) {
    if (done.has(i)) continue;
    const chunk = f.slice(i * CHUNK, (i + 1) * CHUNK),
      h = await sha256(chunk);
    await retry(() => api(u + '?upload=part&part=' + i, {
      method: 'PUT',
      headers: {
        'X-Chunk-SHA256': h,
        'Content-Type': 'application/octet-stream'
      },
      body: chunk
    }));
    if (i % 4 === 0) status('Saving ' + name + ' · ' + Math.round(100 * Math.min(f.size, (i + 1) * CHUNK) / f.size) + '%');
  }
  return retry(() => post(u + '?upload=finish', {}));
}
async function getChoices() {
  const selected = assets.filter(a => !excluded.has(a.id));
  if (selected.length > 30) throw Error('Select at most 30 files.');
  const bytes = selected.reduce((s, a) => s + a.size, 0);
  if (bytes > 512 * 1024 * 1024) throw Error('Selected originals exceed the 512 MiB browser investigation budget. Select relevant files.');
  const out = [];
  for (const a of selected) {
    const blob = await original(a);
    if (blob.size !== a.size) throw Error('Original size mismatch: ' + a.name);
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))).map(v => v.toString(16).padStart(2, '0')).join('');
    if (sha !== a.sha256) throw Error('Original integrity mismatch: ' + a.name);
    out.push({
      id: a.id,
      projectId: project.id,
      name: a.name,
      type: a.mime,
      size: a.size,
      sha256: sha,
      blob
    });
  }
  return out;
}
async function storeOriginal(f) {
  if (temporary) {
    if (f.size > 128 * 1024 * 1024 || assets.reduce((n, a) => n + a.size, 0) + f.size > 256 * 1024 * 1024) throw Error('Temporary browser file budget exceeded. Download or remove files first.');
    const a = {
      id: crypto.randomUUID().replaceAll('-', ''),
      project: project.id,
      name: f.name,
      mime: f.type || 'application/octet-stream',
      size: f.size,
      sha256: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer())), v => v.toString(16).padStart(2, '0')).join('')
    };
    tempBlobs.set(a.id, new Blob([f], {
      type: a.mime
    }));
    assets.push(a);
    return a;
  }
  return uploadCloud(base(), f);
}
async function uploadFiles(files) {
  if (!files.length) return;
  let n = 0;
  try {
    for (const f of files) {
      status('Adding ' + f.name + '…');
      await storeOriginal(f);
      n++;
    }
  } finally {
    await refreshProject();
  }
  status(`${n} attachment(s) added${temporary ? ' · not saved to cloud' : ''}.`);
}
function downloadBlob(blob, name) {
  const u = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}
async function saveReport(r) {
  if (temporary) {
    reports = [structuredClone(r), ...reports.filter(x => x.id !== r.id)];
    return;
  }
  await post('/api/projects/' + r.projectId + '/reports', r);
}
