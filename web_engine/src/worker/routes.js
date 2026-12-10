async function route(req, env) {
  const u = new URL(req.url),
    path = u.pathname,
    m = req.method;
  if (m === 'GET' && Object.hasOwn(STATIC, path)) return response(STATIC[path], 200, path === '/' ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', path === '/local-model-worker.js' ? {
    'Content-Security-Policy': "default-src 'none'; script-src https://cdn.jsdelivr.net 'wasm-unsafe-eval'; connect-src https://cdn.jsdelivr.net https://huggingface.co https://*.huggingface.co https://*.hf.co; worker-src 'none'; object-src 'none'; base-uri 'none'"
  } : {});
  if (!path.startsWith('/api/')) fail(404, 'Not found.');
  if (!env.DB) fail(503, 'D1 binding DB missing.');
  const secret = env.RDBG_WORKSPACE_CODE;
  if (typeof secret !== 'string' || secret.length < 32 || secret.length > 256) fail(503, 'Administrator must configure a strong RDBG_WORKSPACE_CODE secret.');
  if (m !== 'GET' && req.headers.get('Origin') !== u.origin) fail(403, 'Cross-origin write refused.');
  const d = env.DB;
  if (path === '/api/pair' && m === 'POST') {
    const b = await json(req, 4096);
    if (typeof b.code !== 'string' || b.code.length > 256 || !(await verify(secret, 'workspace-code', await signature(b.code || 'invalid', 'workspace-code')))) fail(403, 'Incorrect workspace code.');
    await init(d);
    const token = Math.floor(now() + 43200) + '.' + id();
    return j({
      ok: true
    }, 200, {
      'Set-Cookie': cookie(token + '.' + (await signature(secret, token)), 43200)
    });
  }
  await auth(req, secret);
  if (path === '/api/logout' && m === 'POST') return j({
    ok: true
  }, 200, {
    'Set-Cookie': cookie('', 0)
  });
  if (path === '/api/providers' && m === 'GET') return j({
    providers: providers(env)
  });
  if (path === '/api/readiness' && m === 'GET') {
    await run(d, schema[0]);
    const day = new Date().toISOString().slice(0, 10);
    const usage = await all(d, 'SELECT kind,n FROM rd10_budget WHERE day=?', day);
    return j({
      version: RELEASE_VERSION,
      cloudEnabled: env.RDBG_ENABLE_AUTHORIZED_CLOUD === '1',
      providers: Object.entries(SPECS).map(([kind, [label, k]]) => ({
        id: kind,
        label,
        keyConfigured: !!env[k],
        modelConfigured: !!env['RDBG_' + kind.toUpperCase() + '_MODEL'],
        available: providers(env).some(p => p.id === kind)
      })),
      usage,
      limits: {
        AI: 20,
        research: 15
      },
      liveConnectionVerified: false
    });
  }
  if (path === '/api/research' && m === 'POST') {
    await run(d, schema[0]);
    return j(await research(env, await json(req, 4096)));
  }
  if (path === '/api/projects' && m === 'GET') return j(await all(d, 'SELECT * FROM rd9_projects ORDER BY created DESC'));
  if (path === '/api/projects' && m === 'POST') {
    const b = await json(req, 4096),
      name = b.name ?? 'New investigation';
    if (!validName(name)) fail(400, 'Invalid project name.');
    const p = id();
    await run(d, 'INSERT INTO rd9_projects VALUES(?,?,?)', p, name.trim(), now());
    return j({
      id: p,
      name: name.trim()
    }, 201);
  }
  const match = path.match(/^\/api\/projects\/([a-f0-9]{32})(?:\/(assets|reports|rename)(?:\/([a-f0-9]{32}))?)?$/);
  if (match) {
    const [, p, kind, a] = match;
    await project(d, p);
    if (!kind && m === 'DELETE') {
      await d.batch([stmt(d, "DELETE FROM rd9_chunks WHERE kind='asset' AND item IN (SELECT id FROM rd9_assets WHERE project=?)", p), stmt(d, "DELETE FROM rd9_chunks WHERE kind='report' AND item IN (SELECT id FROM rd9_reports WHERE project=?)", p), stmt(d, 'DELETE FROM rd9_assets WHERE project=?', p), stmt(d, 'DELETE FROM rd9_reports WHERE project=?', p), stmt(d, 'DELETE FROM rd9_projects WHERE id=?', p)]);
      return j({
        ok: true
      });
    }
    if (!kind && m === 'GET') return j({
      assets: await all(d, 'SELECT * FROM rd9_assets WHERE project=? AND deleted=0 ORDER BY created', p),
      reports: await all(d, 'SELECT id,created,objective,state FROM rd9_reports WHERE project=? ORDER BY created DESC', p)
    });
    if (kind === 'rename' && !a && m === 'POST') {
      const b = await json(req, 4096);
      if (!validName(b.name)) fail(400, 'Invalid name.');
      await run(d, 'UPDATE rd9_projects SET name=? WHERE id=?', b.name.trim(), p);
      return j({
        ok: true
      });
    }
    if (kind === 'assets' && !a && m === 'POST' && u.searchParams.get('upload') === 'begin') {
      const b = await json(req, 4096),
        name = b.name,
        mime = b.mime,
        size = b.size,
        sha = b.sha256;
      await upgradeQuota(d);
      if (typeof name !== 'string' || !name || name.length > 240 || /[\x00-\x1f]/.test(name) || typeof mime !== 'string' || !/^[-a-zA-Z0-9.+]+\/[-a-zA-Z0-9.+]+$/.test(mime) || !Number.isSafeInteger(size) || size <= LIMIT || size > LARGE_LIMIT || typeof sha !== 'string' || !/^[a-f0-9]{64}$/.test(sha)) fail(400, 'Invalid large-file metadata.');
      const expired = now() - 86400;
      await d.batch([stmt(d, "DELETE FROM rd9_chunks WHERE kind='asset' AND item IN (SELECT id FROM rd9_assets WHERE deleted=2 AND created<?)", expired), stmt(d, 'DELETE FROM rd9_assets WHERE deleted=2 AND created<?', expired)]);
      let meta = await first(d, 'SELECT * FROM rd9_assets WHERE project=? AND name=? AND mime=? AND size=? AND sha256=? AND deleted=2', p, name, mime, size, sha);
      if (!meta) {
        const item = id();
        await run(d, 'INSERT INTO rd9_assets(id,project,name,mime,size,sha256,created,deleted) VALUES(?,?,?,?,?,?,?,2)', item, p, name, mime, size, sha, now());
        meta = await first(d, 'SELECT * FROM rd9_assets WHERE id=?', item);
      } else await run(d, 'UPDATE rd9_assets SET created=? WHERE id=? AND deleted=2', now(), meta.id);
      const uploaded = await all(d, "SELECT seq FROM rd9_chunks WHERE kind='asset' AND item=? ORDER BY seq", meta.id);
      return j({
        id: meta.id,
        chunkSize: CHUNK,
        uploaded: uploaded.map(x => x.seq)
      }, 201);
    }
    if (kind === 'assets' && a && u.searchParams.has('upload')) {
      const action = u.searchParams.get('upload'),
        meta = await first(d, 'SELECT * FROM rd9_assets WHERE project=? AND id=? AND deleted IN (0,2)', p, a);
      if (!meta) fail(404, 'Upload not found.');
      if (action === 'part' && m === 'PUT') {
        if (meta.deleted !== 2) fail(409, 'Upload already finalized.');
        const part = u.searchParams.get('part');
        if (!/^\d+$/.test(part || '')) fail(400, 'Invalid chunk index.');
        const n = Number(part),
          total = Math.ceil(meta.size / CHUNK);
        if (n >= total) fail(400, 'Chunk index out of range.');
        const bytes = await read(req, CHUNK);
        if (bytes.length !== Math.min(CHUNK, meta.size - n * CHUNK)) fail(400, 'Incorrect chunk length.');
        const hash = req.headers.get('X-Chunk-SHA256');
        if (hash !== (await digest(bytes))) fail(400, 'Chunk integrity check failed.');
        await run(d, "INSERT INTO rd9_chunks(kind,item,seq,data) SELECT 'asset',?,?,? WHERE EXISTS(SELECT 1 FROM rd9_assets WHERE id=? AND project=? AND deleted=2) ON CONFLICT(kind,item,seq) DO UPDATE SET data=excluded.data", a, n, bytes.buffer, a, p);
        return j({
          ok: true
        });
      }
      if (action === 'finish' && m === 'POST') {
        if (meta.deleted === 0) return j(meta);
        const c = await first(d, "SELECT COUNT(*) n,COALESCE(SUM(length(data)),0) size,MIN(seq) lo,MAX(seq) hi FROM rd9_chunks WHERE kind='asset' AND item=?", a);
        const n = Math.ceil(meta.size / CHUNK);
        if (c.n !== n || c.size !== meta.size || c.lo !== 0 || c.hi !== n - 1) fail(409, 'Upload incomplete. Retry with the same original file.');
        await run(d, "UPDATE rd9_assets SET deleted=0 WHERE id=? AND project=? AND deleted=2 AND (SELECT COUNT(*) FROM rd9_chunks WHERE kind='asset' AND item=?)=? AND (SELECT COALESCE(SUM(length(data)),0) FROM rd9_chunks WHERE kind='asset' AND item=?)=?", a, p, a, n, a, meta.size);
        const published = await first(d, 'SELECT * FROM rd9_assets WHERE id=? AND project=? AND deleted=0', a, p);
        if (!published) fail(409, 'Upload interrupted during finalization. Retry with the same original.');
        return j(published);
      }
      if (action === 'cancel' && m === 'DELETE') {
        if (meta.deleted !== 2) fail(409, 'Upload already finalized.');
        await d.batch([stmt(d, "DELETE FROM rd9_chunks WHERE kind='asset' AND item=? AND EXISTS(SELECT 1 FROM rd9_assets WHERE id=? AND project=? AND deleted=2)", a, a, p), stmt(d, 'DELETE FROM rd9_assets WHERE id=? AND project=? AND deleted=2', a, p)]);
        return j({
          ok: true
        });
      }
      fail(400, 'Invalid upload action.');
    }
    if (kind === 'assets' && !a && m === 'POST') {
      await upgradeQuota(d);
      let name;
      try {
        name = decodeURIComponent(req.headers.get('X-File-Name') || '');
      } catch {
        fail(400, 'Invalid filename.');
      }
      if (!name || name.length > 240 || /[\x00-\x1f]/.test(name)) fail(400, 'Invalid filename.');
      let mime = req.headers.get('Content-Type') || 'application/octet-stream';
      if (!/^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+$/.test(mime)) mime = 'application/octet-stream';
      const bytes = await read(req, LIMIT),
        item = id(),
        sha = await digest(bytes),
        created = now();
      await d.batch([stmt(d, 'INSERT INTO rd9_assets(id,project,name,mime,size,sha256,created) VALUES(?,?,?,?,?,?,?)', item, p, name, mime, bytes.length, sha, created), ...parts(d, 'asset', item, bytes)]);
      return j({
        id: item,
        project: p,
        name,
        mime,
        size: bytes.length,
        sha256: sha,
        created,
        deleted: 0
      }, 201);
    }
    if (kind === 'assets' && a && (m === 'GET' || m === 'DELETE')) {
      const meta = await first(d, 'SELECT * FROM rd9_assets WHERE project=? AND id=? AND deleted=0', p, a);
      if (!meta) fail(404, 'Original not found.');
      if (m === 'DELETE') {
        if (u.searchParams.get('purge') === '1') {
          await d.batch([stmt(d, "DELETE FROM rd9_chunks WHERE kind='asset' AND item=?", a), stmt(d, 'DELETE FROM rd9_assets WHERE project=? AND id=?', p, a)]);
          return j({
            ok: true
          });
        }
        await run(d, 'UPDATE rd9_assets SET deleted=1 WHERE project=? AND id=?', p, a);
        return j({
          ok: true,
          note: 'Hidden; original retained for reproducibility.'
        });
      }
      if (u.searchParams.has('part')) {
        const value = u.searchParams.get('part');
        if (!/^\d+$/.test(value || '')) fail(400, 'Invalid chunk index.');
        const n = Number(value);
        if (n >= Math.ceil(meta.size / CHUNK)) fail(404, 'Chunk not found.');
        const part = await first(d, "SELECT data FROM rd9_chunks WHERE kind='asset' AND item=? AND seq=?", a, n);
        if (!part) fail(500, 'Stored chunk missing.');
        const bytes = new Uint8Array(part.data);
        if (bytes.length !== Math.min(CHUNK, meta.size - n * CHUNK)) fail(500, 'Stored chunk length mismatch.');
        return response(bytes, 200, 'application/octet-stream', {
          'X-Chunk-SHA256': await digest(bytes)
        });
      }
      if (meta.size > LIMIT) fail(413, 'Use the chunked download protocol for this original.');
      return response(await getBytes(d, 'asset', meta), 200, 'application/octet-stream', {
        'Content-Disposition': 'attachment'
      });
    }
    if (kind === 'reports' && !a && m === 'POST') {
      await upgradeQuota(d);
      const b = await json(req),
        item = b.id;
      if (typeof item !== 'string' || !/^[a-f0-9]{32}$/.test(item) || b.projectId !== p) fail(400, 'Invalid report.');
      const bytes = enc.encode(JSON.stringify(b));
      if (bytes.length > LIMIT) fail(413, 'Report exceeds 4 MiB storage limit.');
      const old = await first(d, 'SELECT project FROM rd9_reports WHERE id=?', item);
      if (old && old.project !== p) fail(409, 'Report ID conflict.');
      const objective = typeof b.objective === 'string' ? b.objective.slice(0, 16000) : '',
        state = typeof b.state === 'string' ? b.state.slice(0, 80) : 'unknown';
      await d.batch([stmt(d, 'INSERT INTO rd9_reports(id,project,created,objective,state,size,sha256) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET project=excluded.project,created=excluded.created,objective=excluded.objective,state=excluded.state,size=excluded.size,sha256=excluded.sha256', item, p, now(), objective, state, bytes.length, await digest(bytes)), stmt(d, "DELETE FROM rd9_chunks WHERE kind='report' AND item=?", item), ...parts(d, 'report', item, bytes)]);
      return j({
        ok: true
      });
    }
    if (kind === 'reports' && a && m === 'DELETE') {
      const meta = await first(d, 'SELECT id FROM rd9_reports WHERE project=? AND id=?', p, a);
      if (!meta) fail(404, 'Report not found.');
      await d.batch([stmt(d, "DELETE FROM rd9_chunks WHERE kind='report' AND item=?", a), stmt(d, 'DELETE FROM rd9_reports WHERE project=? AND id=?', p, a)]);
      return j({
        ok: true
      });
    }
    if (kind === 'reports' && a && m === 'GET') {
      const meta = await first(d, 'SELECT * FROM rd9_reports WHERE project=? AND id=?', p, a);
      if (!meta) fail(404, 'Report not found.');
      return response(await getBytes(d, 'report', meta));
    }
  }
  if (path === '/api/ai' && m === 'POST') {
    await run(d, schema[0]);
    return j({
      text: await ask(env, await json(req, 12 * 1024 * 1024))
    });
  }
  fail(404, 'Not found.');
}
export default {
  async fetch(req, env) {
    try {
      return await route(req, env);
    } catch (e) {
      if (e instanceof Fail) return j({
        error: e.message
      }, e.status);
      if (String(e).includes('RD9_PROJECT_CONFLICT')) return j({
        error: 'Report ID conflict.'
      }, 409);
      if (String(e).includes('RD9_QUOTA')) return j({
        error: 'Private prototype storage quota reached. Archived originals count toward the quota.'
      }, 507);
      return j({
        error: 'Cloud operation failed. Check D1 binding, free-tier limits, and deployment logs. No credentials are returned.'
      }, 500);
    }
  }
};
