async function rd7Table(asset, a) {
  if (asset.blob.size > 10 * 1024 * 1024) throw Error('Table exceeds 10 MiB analysis budget');
  const d = a.delimiter ?? (/\.tsv$/i.test(asset.name) ? '\t' : ',');
  if (![',', '\t', ';'].includes(d)) throw Error('Unsupported delimiter');
  const t = parseScientificTable(await asset.blob.text(), d),
    x = rd7Int(a.xColumn, 0, t.headers.length - 1, 'x column'),
    y = rd7Int(a.yColumn, 0, t.headers.length - 1, 'y column');
  if (x === y) throw Error('Select distinct columns');
  const rows = t.rows.map((r, i) => ({
    row: i + 1,
    pair: [r[x], r[y]].map(v => typeof v === 'string' && v.trim() ? Number(v) : NaN)
  })).filter(r => r.pair.every(Number.isFinite));
  rdArray(rows, 2, 5000, 'numeric rows');
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await asset.blob.arrayBuffer())), v => v.toString(16).padStart(2, '0')).join('');
  const xUnitInfo = typeof rdParseColumnUnit === 'function' ? rdParseColumnUnit(t.headers[x]) : null;
  const yUnitInfo = typeof rdParseColumnUnit === 'function' ? rdParseColumnUnit(t.headers[y]) : null;
  const xDeclared = a.xUnit ? { column: t.headers[x], unit: rdParseUnit(a.xUnit), basis: 'caller-declared' } : xUnitInfo;
  const yDeclared = a.yUnit ? { column: t.headers[y], unit: rdParseUnit(a.yUnit), basis: 'caller-declared' } : yUnitInfo;
  const frame = typeof rdMakeFrame === 'function'
    ? rdMakeFrame(a.coordinateFrame || { id: 'table:' + asset.id, kind: 'local', calibrated: false, epistemic: 'unknown' })
    : null;
  return {
    pairs: rows.map(r => r.pair),
    seriesMetadata: xDeclared && yDeclared ? {
      schema: 'rdbg.series-meta.v1',
      x: { column: xDeclared.column, unit: xDeclared.unit.symbol, dimension: xDeclared.unit.dim, status: xDeclared.unit.status, kind: xDeclared.unit.kind, basis: xDeclared.basis },
      y: { column: yDeclared.column, unit: yDeclared.unit.symbol, dimension: yDeclared.unit.dim, status: yDeclared.unit.status, kind: yDeclared.unit.kind, basis: yDeclared.basis },
      coordinateFrame: frame
    } : undefined,
    provenance: {
      sourceAssetId: asset.id,
      sha256,
      columns: [t.headers[x], t.headers[y]],
      dataRowIndexes: rows.map(r => r.row),
      excludedRows: t.rows.length - rows.length,
      scope: 'original bytes read locally; row numbers are 1-based data rows, not physical line numbers'
    }
  };
}
function rd7ODEVerify(a, pairs) {
  const o = rdODE(a),
    state = rd7Int(a.stateColumn ?? 0, 0, a.initial.length - 1, 'state index') + 1,
    rows = o.rows.slice().sort((a, b) => a[0] - b[0]);
  const predict = t => {
    if (t < rows[0][0] - 1e-10 || t > rows[rows.length - 1][0] + 1e-10) throw Error('Observation outside integration domain');
    let l = 0,
      r = rows.length - 1;
    while (r - l > 1) {
      const m = l + r >> 1;
      if (rows[m][0] <= t) l = m;else r = m;
    }
    return rows[l][state] + (rows[r][state] - rows[l][state]) * (t - rows[l][0]) / (rows[r][0] - rows[l][0]);
  };
  const pred = pairs.map(r => predict(r[0]));
  return {
    metrics: rd7Metrics(pairs.map(r => r[1]), pred),
    predictions: pairs.map(([t, y], i) => [t, y, pred[i]]),
    stepComparisonMaxAbs: o.stepComparisonMaxAbs,
    limitations: ['Linear interpolation between numerical output times adds error; comparison is not independent experimental replication']
  };
}
async function rd7Asset(c, choices, packet) {
  const a = c.args,
    asset = choices.find(x => x.id === a.assetId && x.blob && !x.deleted);
  if (!asset || !c.evidenceIds.includes(a.assetId) || !packet.evidence.some(e => e.id === a.assetId)) throw Error('Selected linked original asset required');
  if (['asset.fit', 'asset.verify', 'asset.verifyODE', 'asset.series'].includes(c.tool)) {
    const {
      pairs,
      seriesMetadata,
      provenance
    } = await rd7Table(asset, a);
    let result = c.tool === 'asset.fit' ? rd7Fit({
      ...a,
      pairs
    }) : c.tool === 'asset.verify' ? rd7Verify({
      ...a,
      pairs
    }) : c.tool === 'asset.verifyODE' ? rd7ODEVerify(a, pairs) : {
      pairs,
      ...(seriesMetadata ? { seriesMetadata } : {})
    };
    return {
      ...result,
      provenance
    };
  }
  return rdRunAssetTool(c, choices, packet);
}
async function rd7Frame(asset, time, maxSide = 640) {
  const b = asset.blob,
    c = document.createElement('canvas');
  let source,
    cleanup = () => {},
    actualTime = null,
    duration = null;
  try {
    if ((asset.type || b.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(asset.name)) {
      source = await createImageBitmap(b);
      cleanup = () => source.close();
    } else if ((asset.type || b.type || '').startsWith('video/') || /\.(mp4|webm|mov)$/i.test(asset.name)) {
      const v = document.createElement('video'),
        url = URL.createObjectURL(b);
      cleanup = () => {
        v.pause();
        v.removeAttribute('src');
        v.load();
        URL.revokeObjectURL(url);
      };
      v.muted = true;
      v.preload = 'auto';
      const event = (name, action) => new Promise((ok, no) => {
        const end = () => {
            clearTimeout(timer);
            v.removeEventListener(name, good);
            v.removeEventListener('error', bad);
          },
          good = () => {
            end();
            ok(null);
          },
          bad = () => {
            end();
            no(Error('Video decoding failed'));
          },
          timer = setTimeout(() => {
            end();
            no(Error('Video decode timeout'));
          }, 10000);
        v.addEventListener(name, good, {
          once: true
        });
        v.addEventListener('error', bad, {
          once: true
        });
        action();
      });
      await event('loadeddata', () => {
        v.src = url;
      });
      const t = rdNum(time ?? 0, 'media time');
      if (t < 0 || !Number.isFinite(v.duration) || t >= v.duration) throw Error('Requested time outside seekable video');
      if (Math.abs(v.currentTime - t) > 1e-5) await event('seeked', () => {
        v.currentTime = t;
      });
      source = v;
      actualTime = v.currentTime;
      duration = v.duration;
    } else throw Error('Unsupported image or video format');
    const w = source.videoWidth || source.width,
      h = source.videoHeight || source.height;
    if (!w || !h) throw Error('Media dimensions unavailable');
    const s = Math.min(1, maxSide / Math.max(w, h));
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    const ctx = c.getContext('2d', {
      willReadFrequently: true
    });
    ctx.drawImage(source, 0, 0, c.width, c.height);
    const pix = ctx.getImageData(0, 0, c.width, c.height).data,
      gray = new Float32Array(c.width * c.height);
    for (let i = 0; i < gray.length; i++) gray[i] = .299 * pix[i * 4] + .587 * pix[i * 4 + 1] + .114 * pix[i * 4 + 2];
    return {
      gray,
      width: c.width,
      height: c.height,
      originalWidth: w,
      originalHeight: h,
      time: actualTime,
      duration,
      rgba: new Uint8ClampedArray(pix)
    };
  } finally {
    cleanup();
  }
}
function rd7Corners(f, max = 80) {
  const {
      gray: g,
      width: w,
      height: h
    } = f,
    c = [];
  for (let y = 6; y < h - 6; y += 2) for (let x = 6; x < w - 6; x += 2) {
    let a = 0,
      b = 0,
      d = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const k = (y + j) * w + x + i,
        gx = g[k + 1] - g[k - 1],
        gy = g[k + w] - g[k - w];
      a += gx * gx;
      b += gx * gy;
      d += gy * gy;
    }
    const score = (a + d - Math.sqrt((a - d) ** 2 + 4 * b * b)) / 2;
    if (score > 100) c.push({
      x,
      y,
      score
    });
  }
  c.sort((a, b) => b.score - a.score);
  const out = [];
  for (const p of c) {
    if (out.every(q => (p.x - q.x) ** 2 + (p.y - q.y) ** 2 >= 64)) out.push(p);
    if (out.length >= max) break;
  }
  return out;
}
function rd7Match(f, g, points, radius = 24) {
  if (f.width !== g.width || f.height !== g.height) throw Error('Matching requires equal decoded dimensions');
  const w = f.width,
    h = f.height,
    r = 4,
    patch = (frame, x, y) => {
      const p = [];
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) p.push(frame.gray[(y + j) * w + x + i]);
      const mean = p.reduce((s, v) => s + v / p.length, 0),
        v = p.map(x => x - mean),
        n = Math.sqrt(rdDot(v, v));
      return n > 1 ? v.map(x => x / n) : null;
    };
  const find = (a, b, x, y) => {
    const p = patch(a, x, y);
    if (!p) return null;
    let best = null,
      second = -2;
    for (let yy = Math.max(r, y - radius); yy <= Math.min(h - r - 1, y + radius); yy++) for (let xx = Math.max(r, x - radius); xx <= Math.min(w - r - 1, x + radius); xx++) {
      const q = patch(b, xx, yy);
      if (!q) continue;
      const s = rdDot(p, q);
      if (!best || s > best.score) {
        if (best && Math.hypot(best.x - xx, best.y - yy) > 2) second = Math.max(second, best.score);
        best = {
          x: xx,
          y: yy,
          score: s
        };
      } else if (Math.hypot(best.x - xx, best.y - yy) > 2) second = Math.max(second, s);
    }
    return best && best.score >= .85 && best.score - second >= .04 ? best : null;
  };
  const out = [];
  for (const p of points) {
    const q = find(f, g, p.x, p.y);
    if (!q) continue;
    const back = find(g, f, q.x, q.y);
    if (back && Math.hypot(back.x - p.x, back.y - p.y) <= 1.5) out.push({
      reference: [p.x * f.originalWidth / w, p.y * f.originalHeight / h],
      current: [q.x * g.originalWidth / w, q.y * g.originalHeight / h],
      score: q.score
    });
  }
  return out;
}
rd7Register('asset.imageFeatures', 'Detect image/video-frame corners and luminance statistics directly from original evidence; no object semantics', {
  assetId: 'selected asset id',
  timeSeconds: 0,
  maxFeatures: 60
}, () => {
  throw Error('Requires original asset');
});
rd7Register('asset.matchFrames', 'Match local visual features in two images or times within a video; optional robust background alignment, not semantic tracking', {
  assetId: 'selected asset id',
  secondAssetId: 'selected asset id',
  timeSeconds: 0,
  secondTimeSeconds: 0.1,
  searchRadius: 18,
  assumeStaticBackground: false
}, () => {
  throw Error('Requires original assets');
});
async function rd7Media(c, choices, packet) {
  const a = c.args,
    get = id => {
      const asset = choices.find(x => x.id === id && x.blob && !x.deleted);
      if (!asset || !c.evidenceIds.includes(id) || !packet.evidence.some(e => e.id === id)) throw Error('Both originals must be selected and linked');
      return asset;
    };
  const first = get(a.assetId),
    f = await rd7Frame(first, a.timeSeconds, 480),
    p = rd7Corners(f, rd7Int(a.maxFeatures ?? 40, 4, 80, 'features'));
  if (c.tool === 'asset.imageFeatures') {
    const mean = f.gray.reduce((s, v) => s + v / f.gray.length, 0);
    return {
      sourceAssetId: first.id,
      mediaTimeSeconds: f.time,
      originalDimensions: [f.originalWidth, f.originalHeight],
      meanLuminance: mean,
      corners: p.map(v => ({
        pixel: [v.x * f.originalWidth / f.width, v.y * f.originalHeight / f.height],
        cornerResponse: v.score
      })),
      limitations: ['Downsampled luminance corner detection, not semantic identification; browser seek time is not independently verified frame timestamp']
    };
  }
  const second = get(a.secondAssetId ?? a.assetId),
    g = await rd7Frame(second, a.secondTimeSeconds, 480),
    matches = rd7Match(f, g, p, rd7Int(a.searchRadius ?? 18, 2, 30, 'search radius'));
  let alignment = null,
    alignmentError = null;
  if (a.assumeStaticBackground === true) {
    try {
      alignment = rdSimilarity({
        backgroundPairs: matches.slice(0, 40).map(m => [m.current, m.reference]),
        points: matches.map(m => m.current),
        inlierPixels: a.inlierPixels ?? 3
      });
    } catch (e) {
      alignmentError = String(e);
    }
  }
  return {
    sourceAssetIds: [first.id, second.id],
    mediaTimes: [f.time, g.time],
    matches,
    alignment,
    alignmentError,
    limitations: ['Local patch matching; large motion, repetitive patterns and lighting changes can fail', 'Background transform only when static-background assumption explicitly supplied; no 3D pose estimation']
  };
}
