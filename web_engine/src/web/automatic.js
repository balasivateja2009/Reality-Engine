'use strict';

/* Bounded deterministic evidence analysis. No semantic AI and no network calls. */
const RDAuto = (() => {
  const E = globalThis.RDEngine,
    median = a => {
      const s = a.slice().sort((x, y) => x - y);
      return s.length ? (s[s.length - 1 >> 1] + s[s.length >> 1]) / 2 : null;
    },
    fmt = x => Number.isFinite(x) ? Number(x.toPrecision(5)).toString() : 'unavailable';
  function foreground(frame, bg, w, h, bright) {
    const n = w * h,
      mask = new Uint8Array(n),
      q = new Int32Array(n);
    let changed = 0;
    for (let i = 0; i < n; i++) {
      const d = frame[i] - bg[i];
      if (Math.abs(d) >= 25) changed++;
      if (Math.abs(d) >= 25 && (!bright || frame[i] >= 165 && d >= 25)) mask[i] = 1;
    }
    const components = [];
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      let head = 0,
        tail = 1,
        sx = 0,
        sy = 0,
        minx = w,
        miny = h,
        maxx = 0,
        maxy = 0,
        contrast = 0;
      q[0] = i;
      mask[i] = 0;
      while (head < tail) {
        const k = q[head++],
          x = k % w,
          y = k / w | 0;
        sx += x;
        sy += y;
        minx = Math.min(minx, x);
        maxx = Math.max(maxx, x);
        miny = Math.min(miny, y);
        maxy = Math.max(maxy, y);
        contrast += Math.abs(frame[k] - bg[k]);
        let z;
        if (x && mask[z = k - 1]) {
          mask[z] = 0;
          q[tail++] = z;
        }
        if (x < w - 1 && mask[z = k + 1]) {
          mask[z] = 0;
          q[tail++] = z;
        }
        if (y && mask[z = k - w]) {
          mask[z] = 0;
          q[tail++] = z;
        }
        if (y < h - 1 && mask[z = k + w]) {
          mask[z] = 0;
          q[tail++] = z;
        }
      }
      const bw = maxx - minx + 1,
        bh = maxy - miny + 1;
      if (tail >= 6 && tail < n * .12 && tail / (bw * bh) >= .15) components.push({
        x: sx / tail,
        y: sy / tail,
        area: tail,
        box: [minx, miny, bw, bh],
        contrast: contrast / tail
      });
    }
    return {
      changedFraction: changed / n,
      components: components.sort((a, b) => b.area - a.area).slice(0, 20)
    };
  }
  function fit(rows, j) {
    if (rows.length < 10) return null;
    const t0 = rows[0][0],
      span = rows.at(-1)[0] - t0;
    if (!(span > 0)) return null;
    const train = rows.filter((_, i) => i % 5 !== 4),
      test = rows.filter((_, i) => i % 5 === 4),
      models = [];
    for (const degree of [0, 1, 2]) {
      try {
        const features = t => Array.from({
            length: degree + 1
          }, (_, i) => ((t - t0) / span) ** i),
          c = E.run('math.leastSquares', {
            A: train.map(r => features(r[0])),
            b: train.map(r => r[j])
          }).solution,
          evalAt = t => features(t).reduce((s, x, i) => s + x * c[i], 0),
          rmse = Math.sqrt(test.reduce((s, r) => s + (evalAt(r[0]) - r[j]) ** 2, 0) / test.length);
        models.push({
          degree,
          coefficients: c,
          timeOriginSeconds: t0,
          timeScaleSeconds: span,
          holdoutRMSE: rmse,
          trainingCount: train.length,
          testCount: test.length
        });
      } catch {}
    }
    if (!models.length) return null;
    const min = Math.min(...models.map(m => m.holdoutRMSE));
    return {
      selected: models.find(m => m.holdoutRMSE <= min + 0.5) || models[0],
      candidates: models,
      selection: 'Lowest holdout error within 0.5 coordinate units, preferring simpler degree; interleaved observations, not independent experiment.'
    };
  }
  // Translation-only image registration from distributed textured patches. Never a 3D camera pose.
  function register(frames, w, h) {
    const ref = frames[0].gray,
      R = 10,
      pad = Math.min(45, Math.floor(Math.min(w, h) / 4)),
      patches = [];
    if (w < 60 || h < 60) return null;
    const offsets = [];
    for (let y = -4; y <= 4; y += 2) for (let x = -4; x <= 4; x += 2) offsets.push(y * w + x);
    for (let gy = 0; gy < 4; gy++) for (let gx = 0; gx < 4; gx++) {
      let best = null;
      const x0 = Math.max(pad, Math.floor(gx * w / 4)),
        x1 = Math.min(w - pad, Math.floor((gx + 1) * w / 4)),
        y0 = Math.max(pad, Math.floor(gy * h / 4)),
        y1 = Math.min(h - pad, Math.floor((gy + 1) * h / 4));
      for (let y = y0; y < y1; y += 4) for (let x = x0; x < x1; x += 4) {
        const k = y * w + x,
          p = offsets.map(d => ref[k + d]),
          mean = p.reduce((a, b) => a + b, 0) / p.length,
          sd = Math.sqrt(p.reduce((a, b) => a + (b - mean) ** 2, 0) / p.length);
        if (sd > 20 && (!best || sd > best.sd)) best = {
          x,
          y,
          k,
          p,
          sd,
          quad: (gx >= 2 ? 1 : 0) + (gy >= 2 ? 2 : 0)
        };
      }
      if (best) patches.push(best);
    }
    if (patches.length < 6 || new Set(patches.map(p => p.quad)).size < 3) return null;
    const shifts = [{
      dx: 0,
      dy: 0,
      support: patches.length,
      total: patches.length
    }];
    for (const f of frames.slice(1)) {
      const hits = [];
      for (const p of patches) {
        let best = Infinity,
          bx = 0,
          by = 0;
        const scores = [];
        const prior = shifts.filter(Boolean).at(-1) || {
          dx: 0,
          dy: 0
        };
        for (let dy = prior.dy - R; dy <= prior.dy + R; dy++) for (let dx = prior.dx - R; dx <= prior.dx + R; dx++) {
          if (p.x + dx < 5 || p.x + dx >= w - 5 || p.y + dy < 5 || p.y + dy >= h - 5) continue;
          const k = p.k + dy * w + dx;
          let loss = 0;
          for (let i = 0; i < offsets.length; i++) loss += Math.abs(f.gray[k + offsets[i]] - p.p[i]);
          loss /= offsets.length;
          scores.push([loss, dx, dy]);
          if (loss < best) {
            best = loss;
            bx = dx;
            by = dy;
          }
        }
        let second = Infinity;
        for (const [loss, dx, dy] of scores) if (Math.hypot(dx - bx, dy - by) > 1.5) second = Math.min(second, loss);
        if (best <= 14 && second - best >= 3) hits.push({
          dx: bx,
          dy: by,
          quad: p.quad
        });
      }
      if (hits.length < 6) {
        shifts.push(null);
        continue;
      }
      const dx = median(hits.map(p => p.dx)),
        dy = median(hits.map(p => p.dy)),
        inliers = hits.filter(p => Math.hypot(p.dx - dx, p.dy - dy) <= 1);
      if (inliers.length < 6 || inliers.length < patches.length * .6 || new Set(inliers.map(p => p.quad)).size < 3) {
        shifts.push(null);
        continue;
      }
      shifts.push({
        dx: Math.round(median(inliers.map(p => p.dx))),
        dy: Math.round(median(inliers.map(p => p.dy))),
        support: inliers.length,
        total: patches.length
      });
    }
    const supported = shifts.filter(Boolean);
    if (supported.length < frames.length * .9 || !supported.some(p => Math.hypot(p.dx, p.dy) >= 2)) return null;
    const aligned = frames.map((f, i) => {
      const q = shifts[i];
      if (!q) return {
        ...f,
        skip: true
      };
      const g = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const xx = x + q.dx,
          yy = y + q.dy;
        g[y * w + x] = xx >= 0 && xx < w && yy >= 0 && yy < h ? f.gray[yy * w + xx] : ref[y * w + x];
      }
      return {
        ...f,
        gray: g
      };
    });
    return {
      frames: aligned,
      shifts,
      method: 'Distributed patch consensus, integer translation relative to first image; conditional on static background.',
      supportedFrames: supported.length,
      totalFrames: frames.length
    };
  }
  function motion(frames, w, h, opts = {}) {
    if (frames.length < 5 || frames.length > 240 || w * h > 500000 || frames.some((f, i) => f.gray.length !== w * h || !Number.isFinite(f.t) || i && f.t <= frames[i - 1].t)) throw Error('Expected 5–240 ordered, equal-sized frames');
    const originalFrames = frames;
    const registration = register(frames, w, h);
    if (registration) frames = registration.frames;
    const good = frames.filter(f => !f.skip),
      refs = Array.from({
        length: Math.min(15, good.length)
      }, (_, i) => good[Math.round(i * (good.length - 1) / (Math.min(15, good.length) - 1))].gray),
      bg = new Uint8Array(w * h);
    for (let i = 0; i < bg.length; i++) bg[i] = median(refs.map(a => a[i]));
    const scaleX = (opts.originalWidth || w) / w,
      scaleY = (opts.originalHeight || h) / h,
      rows = [],
      diagnostics = [];
    let last = null,
      ambiguous = 0,
      wide = 0,
      missing = 0;
    for (const [i, f] of frames.entries()) {
      if (f.skip) {
        missing++;
        rows.push([f.t, null, null, null]);
        diagnostics.push({
          t: f.t,
          changedFraction: null,
          candidateCount: 0,
          box: null,
          registrationMissing: true
        });
        continue;
      }
      const {
        components,
        changedFraction
      } = foreground(f.gray, bg, w, h, opts.bright === true);
      let chosen = null;
      const plausible = components.filter(c => !last || c.area >= last.area * .25 && c.area <= last.area * 4 && Math.hypot(c.x - last.x, c.y - last.y) <= Math.hypot(w, h) * .20);
      const sorted = plausible.map(c => ({
        c,
        score: c.area * (last ? 1 / (1 + Math.hypot(c.x - last.x, c.y - last.y) / Math.max(8, Math.sqrt(last.area) * 2)) : 1)
      })).sort((a, b) => b.score - a.score);
      if (changedFraction > .22) {
        wide++;
      } else if (sorted.length && (!sorted[1] || sorted[1].score < sorted[0].score * .65)) {
        chosen = sorted[0].c;
        last = chosen;
      } else if (sorted.length) {
        ambiguous++;
      }
      if (!chosen) missing++;
      rows.push([f.t, chosen ? (chosen.x + .5) * scaleX - .5 : null, chosen ? (chosen.y + .5) * scaleY - .5 : null, chosen ? chosen.area * scaleX * scaleY : null]);
      const shift = registration?.shifts[i];
      const box = chosen?.box;
      diagnostics.push({
        t: f.t,
        changedFraction,
        candidateCount: components.length,
        box: box ? [box[0] + (shift?.dx || 0), box[1] + (shift?.dy || 0), box[2], box[3]] : null
      });
    }
    let alternative = null;
    const oldCoverage = rows.filter(r => r[1] !== null).length / rows.length;
    if (oldCoverage < .9 && wide <= rows.length * .1 && diagnostics.some(d => d.changedFraction > .0001) && globalThis.RDReason) {
      const candidate = RDReason.shapeTrack(frames, w, h, opts);
      if (candidate && candidate.track.filter(Boolean).length / rows.length > oldCoverage + .08) {
        alternative = {
          method: 'Independent multi-threshold compact-component tracking',
          threshold: candidate.threshold,
          polarity: candidate.sign
        };
        missing = 0;
        ambiguous = 0;
        for (let i = 0; i < rows.length; i++) {
          const c = candidate.track[i],
            shift = registration?.shifts[i];
          if (!c) {
            missing++;
            rows[i] = [frames[i].t, null, null, null];
            diagnostics[i].box = null;
            continue;
          }
          rows[i] = [frames[i].t, (c.x + .5) * scaleX - .5, (c.y + .5) * scaleY - .5, c.area * scaleX * scaleY];
          diagnostics[i].box = [c.box[0] + (shift?.dx || 0), c.box[1] + (shift?.dy || 0), c.box[2], c.box[3]];
        }
      }
    }
    const valid = rows.filter(r => r[1] !== null),
      coverage = valid.length / rows.length,
      dt = median(rows.slice(1).map((r, i) => r[0] - rows[i][0]));
    let path = 0,
      steps = 0;
    const speeds = [];
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1],
        b = rows[i];
      if (a[1] === null || b[1] === null) continue;
      const d = Math.hypot(b[1] - a[1], b[2] - a[2]);
      path += d;
      steps++;
      speeds.push([b[0], d / (b[0] - a[0])]);
    }
    const reliable = coverage >= .7 && ambiguous <= rows.length * .1 && wide <= rows.length * .1 && valid.length >= 8;
    return {
      sceneMotion: globalThis.RDAgent?.sceneMotion(originalFrames, w, h, diagnostics) || null,
      alternative,
      columns: ['media_time_s', 'x_px', 'y_px', 'foreground_area_px2'],
      rows,
      diagnostics,
      coverage,
      acceptedFrames: valid.length,
      totalFrames: rows.length,
      ambiguousFrames: ambiguous,
      missingFrames: missing,
      wideChangeFrames: wide,
      status: reliable ? 'candidate trajectory' : 'insufficient or ambiguous detection',
      medianSampleIntervalSeconds: dt,
      observedAdjacentPathPixels: steps ? path : null,
      medianAdjacentSpeedPixelsPerSecond: median(speeds.map(r => r[1])),
      speedRows: speeds,
      models: reliable ? {
        x: fit(valid, 1),
        y: fit(valid, 2)
      } : null,
      registration: registration ? {
        method: registration.method,
        supportedFrames: registration.supportedFrames,
        totalFrames: registration.totalFrames,
        shifts: registration.shifts
      } : null,
      coordinateSystem: registration ? 'Reference-image pixel coordinates after conditional 2D translation compensation; x right, y down. No metric scale.' : 'Original image pixel coordinates, origin top left, x right, y down. No physical scale or camera compensation.',
      method: alternative?.method || 'Temporal median luminance background, changed-pixel connected components, conservative size and continuity association' + (opts.bright ? ' with bright foreground constraint' : ''),
      limitations: ['Candidate motion only; no semantic object recognition or confirmed identity. Camera motion, lighting, occlusion or stationary targets can invalidate the background model.', registration ? 'Translation compensation is conditional on static-background assumption. No rotation, parallax, scale change or 3D camera pose correction.' : 'No reliable nonzero distributed translation detected; camera motion is not removed.', 'Broad image changes and ambiguous candidates are rejected, not interpolated. Local camera motion can remain undetected.', 'Sampled, downscaled decoded frames; time values are browser seek positions, not verified frame presentation timestamps. Pixel speed is approximate.', 'Path sums only adjacent accepted samples; missing intervals are excluded. No 3D or metric inference.']
    };
  }
  function event(v, name, action, signal, ms = 12000) {
    return new Promise((resolve, reject) => {
      let timer;
      const end = () => {
          clearTimeout(timer);
          v.removeEventListener(name, good);
          v.removeEventListener('error', bad);
          signal?.removeEventListener('abort', stop);
        },
        good = () => {
          end();
          resolve();
        },
        bad = () => {
          end();
          reject(Error('Video decoding failed.'));
        },
        stop = () => {
          end();
          reject(Error('Stopped'));
        };
      if (signal?.aborted) {
        stop();
        return;
      }
      v.addEventListener(name, good, {
        once: true
      });
      v.addEventListener('error', bad, {
        once: true
      });
      signal?.addEventListener('abort', stop, {
        once: true
      });
      timer = setTimeout(() => {
        end();
        reject(Error('Video decoder timed out.'));
      }, ms);
      try {
        action();
      } catch (e) {
        end();
        reject(e);
      }
    });
  }
  async function video(a, question, signal, progress) {
    const v = document.createElement('video'),
      url = URL.createObjectURL(a.blob);
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    try {
      await event(v, 'loadeddata', () => v.src = url, signal);
      if (!Number.isFinite(v.duration)) {
        try {
          await event(v, 'seeked', () => v.currentTime = 1e10, signal, 10000);
        } catch {}
        if (signal?.aborted) throw Error('Stopped');
      }
      const duration = v.duration;
      if (!Number.isFinite(duration) || duration <= 0) throw Error('Browser could not establish a finite seekable video duration. Try a seekable MP4/WebM.');
      const ow = v.videoWidth,
        oh = v.videoHeight,
        s = Math.min(1, 480 / Math.max(ow, oh)),
        w = Math.max(1, Math.round(ow * s)),
        h = Math.max(1, Math.round(oh * s));
      if (!ow || !oh) throw Error('Video dimensions unavailable');
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', {
          willReadFrequently: true
        }),
        count = Math.max(5, Math.min(180, Math.ceil(duration * 12) + 1)),
        last = Math.max(0, duration - Math.min(.04, duration * .05)),
        frames = [],
        thumbs = [];
      for (let i = 0; i < count; i++) {
        if (signal?.aborted) throw Error('Stopped');
        const t = i * last / (count - 1);
        if (Math.abs(v.currentTime - t) > 1e-5 || v.seeking) await event(v, 'seeked', () => v.currentTime = t, signal);
        ctx.drawImage(v, 0, 0, w, h);
        const rgba = ctx.getImageData(0, 0, w, h).data,
          g = new Uint8Array(w * h);
        for (let k = 0; k < g.length; k++) g[k] = Math.round(.299 * rgba[4 * k] + .587 * rgba[4 * k + 1] + .114 * rgba[4 * k + 2]);
        const tm = v.currentTime;
        if (!frames.length || tm > frames.at(-1).t) frames.push({
          t: tm,
          gray: g
        });
        if (i === 0 || i === Math.floor(count / 2) || i === count - 1) thumbs.push({
          t: tm,
          rgba: new Uint8ClampedArray(rgba)
        });
        if (i % 8 === 0) {
          progress('Measuring video · ' + Math.round(100 * (i + 1) / count) + '%');
          await new Promise(r => setTimeout(r, 0));
        }
      }
      const r = motion(frames, w, h, {
        bright: /\b(white|bright|light.colou?red)\b/i.test(question),
        originalWidth: ow,
        originalHeight: oh
      });
      const intent = globalThis.RDAgent?.understand(question, ['video/mp4']),
        focus = globalThis.RDRequest?.plan(question, ['video/mp4']);
      if (globalThis.RDVision) {
        progress('Checking visual regions…');
        await new Promise(r => setTimeout(r, 0));
        if (signal?.aborted) throw Error('Stopped');
        r.visualRegions = RDVision.sample(frames, w, h, {
          maxSamples: focus?.target === 'head' ? 24 : 9
        });
        r.limitations.push(...r.visualRegions.limitations);
      }
      if (globalThis.RDLocalModel?.active() && /\b(?:person|human|body|head|face|object|objects|scene|what is happening|what do you see)\b/i.test(question)) {
        try {
          r.semanticRegions = await RDLocalModel.detect(thumbs.map(f => ({
            ...f,
            width: w,
            height: h
          })), signal, progress);
        } catch (e) {
          if (signal?.aborted) throw e;
          r.semanticRegionError = String(e.message || e);
        }
      }
      const sheet = document.createElement('canvas');
      sheet.width = 3 * 240;
      sheet.height = Math.round(h * 240 / w) + 28;
      const sc = sheet.getContext('2d');
      sc.fillStyle = '#15191f';
      sc.fillRect(0, 0, sheet.width, sheet.height);
      thumbs.forEach((th, i) => {
        ctx.putImageData(new ImageData(th.rgba, w, h), 0, 0);
        const d = r.diagnostics.find(d => d.t === th.t);
        if (d?.box) {
          ctx.strokeStyle = '#00ffaa';
          ctx.lineWidth = 2;
          ctx.strokeRect(...d.box);
        }
        sc.drawImage(canvas, i * 240, 0, 240, sheet.height - 28);
        sc.fillStyle = '#fff';
        sc.font = '13px sans-serif';
        sc.fillText(th.t.toFixed(3) + ' s', i * 240 + 8, sheet.height - 9);
      });
      return {
        ...r,
        originalWidth: ow,
        originalHeight: oh,
        analysisWidth: w,
        analysisHeight: h,
        durationSeconds: duration,
        contactSheet: sheet.toDataURL('image/jpeg', .78),
        provenance: {
          sourceAssetId: a.id,
          sha256: a.sha256,
          method: 'rdbg.auto.motion.v1'
        }
      };
    } finally {
      v.pause();
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    }
  }
  function table(text, delimiter) {
    /* Use existing robust parser from the unchanged scientific engine. */const t = parseScientificTable(text, delimiter);
    if (t.rows.length > 5000 || t.headers.length > 64) throw Error('Automatic table analysis supports up to 5000 rows and 64 columns.');
    const numeric = t.headers.map((h, i) => ({
      h,
      i,
      n: t.rows.filter(r => r[i].trim() && Number.isFinite(Number(r[i]))).length
    })).filter(x => x.n >= Math.max(5, t.rows.length * .8));
    if (numeric.length < 2) throw Error('At least two mostly numeric columns are required');
    const independent = numeric.find(c => /^(time|t|timestamp)(\b|_)/i.test(c.h)) || numeric[0],
      series = [];
    for (const y of numeric.filter(c => c.i !== independent.i).slice(0, 6)) {
      const rows = t.rows.filter(r => r[independent.i].trim() && r[y.i].trim()).map(r => [Number(r[independent.i]), Number(r[y.i])]).filter(r => r.every(Number.isFinite)).sort((a, b) => a[0] - b[0]);
      let comparison = null;
      try {
        const c = E.run('data.compareModels', {
          pairs: rows
        });
        comparison = {
          ...c,
          models: c.models.map(({
            predictions,
            ...m
          }) => m)
        };
      } catch {}
      series.push({
        columnIndex: y.i,
        columns: [independent.h, y.h],
        rows,
        excludedRows: t.rows.length - rows.length,
        comparison
      });
    }
    return {
      series,
      independentColumn: independent.h,
      selection: 'Header time-like column when present; otherwise first mostly numeric column. Column units are not inferred.',
      limitations: ['Descriptive relationship, not causal inference. Candidate models are limited; no physical-law proof.']
    };
  }
  async function run(choices, question, signal, progress = () => {}, prior = null) {
    const plan = globalThis.RDAgent?.understand(question, choices.map(a => a.type), prior?.objective);
    const results = [],
      summaries = [],
      missing = [],
      assumptions = [];
    for (const a of choices.slice(0, 12)) {
      if (signal?.aborted) throw Error('Stopped');
      progress('Analyzing ' + a.name + '…');
      try {
        let r, tool, summary;
        const type = a.type || a.blob.type || '';
        if (a.name === 'Evidence_provenance_map.json') continue;
        if (/^video\//.test(type) || /\.(mp4|webm|mov)$/i.test(a.name)) {
          tool = 'auto.motion';
          r = await video(a, question, signal, progress);
          summary = `${r.status}. ${r.acceptedFrames}/${r.totalFrames} sampled positions accepted; ${r.ambiguousFrames} ambiguous, ${r.wideChangeFrames} broad image changes. ${r.status === 'candidate trajectory' ? 'Observed adjacent path: ' + fmt(r.observedAdjacentPathPixels) + ' px; median adjacent speed: ' + fmt(r.medianAdjacentSpeedPixelsPerSecond) + ' px/s. ' : ''}Image coordinates only. ${r.registration ? 'Conditional 2D translation compensation from distributed patches.' : 'Camera motion not removed.'}`;
          if (r.models) for (const k of ['x', 'y']) {
            const m = r.models[k]?.selected;
            if (m) summary += `\n${k}(t) ≈ ${m.coefficients.map((v, i) => fmt(v) + (i ? '·z' + (i === 2 ? '²' : '') : '')).join(' + ')}, z=(t−${fmt(m.timeOriginSeconds)})/${fmt(m.timeScaleSeconds)}; held-out RMSE ${fmt(m.holdoutRMSE)} px.`;
          }
          if (globalThis.RDReason) {
            const extra = RDReason.enrichMotion(r, question);
            summary += '\n' + extra.text;
            missing.push(...extra.missing);
          }
          if (r.status !== 'candidate trajectory') missing.push('For ' + a.name + ': clearer isolated object, steady camera, or a user-selected region may be needed.');
          if (plan?.intents.some(x => x === 'overview' || x === 'audio') && !signal?.aborted) {
            try {
              const audio = (await E.execute({
                calls: [{
                  tool: 'asset.audio',
                  args: {
                    assetId: a.id,
                    channel: 0,
                    startSeconds: 0,
                    durationSeconds: 1
                  },
                  evidenceIds: [a.id]
                }]
              }, {
                projectId: a.projectId,
                evidence: [{
                  id: a.id
                }]
              }, [a], () => signal?.aborted))[0];
              if (audio?.result && !audio.error) {
                const ar = audio.result;
                ar.spectralInterpretation = RDReason.audioSummary(ar.analysis);
                ar.provenance = {
                  ...ar.provenance,
                  sourceAssetId: a.id,
                  sha256: a.sha256
                };
                results.push({
                  ...audio,
                  tool: 'asset.audio',
                  evidenceIds: [a.id],
                  result: ar
                });
              } else if (plan.intents.includes('audio')) missing.push('No supported decodable audio track or window in ' + a.name + '.');
            } catch (e) {
              if (signal?.aborted) throw e;
              if (plan.intents.includes('audio')) missing.push('Audio decoding was unavailable for ' + a.name + '.');
            }
          }
        } else if (/\.acquisition\.json$/i.test(a.name)) {
          tool = 'auto.sensors';
          const n = E.normalizeAcquisition(JSON.parse(await a.blob.text()));
          r = {
            ...n.summary,
            columns: n.columns,
            rows: n.rows.filter((_, i) => i % Math.max(1, Math.ceil(n.rows.length / 3000)) === 0),
            totalValidRows: n.rows.length,
            limitations: n.limitations
          };
          const valid = n.rows.filter(row => row.slice(1).some(Number.isFinite)).length;
          summary = `${valid}/${n.summary.receivedEvents} events contain at least one valid sensor channel. Receipt rate ${fmt(n.summary.meanSamplingHz)} Hz; exact camera synchronization unavailable.`;
          if (valid < 2) missing.push('No usable sensor time series in ' + a.name + '. Check permission and browser sensor availability.');
        } else if (/\.(csv|tsv)$/i.test(a.name) || /^(text\/csv|text\/tab-separated-values)/.test(type)) {
          tool = 'auto.table';
          if (a.blob.size > 10 * 1024 * 1024) throw Error('Table exceeds 10 MiB decoding budget.');
          r = table(await a.blob.text(), /\.tsv$/i.test(a.name) || type.includes('tab-separated') ? '\t' : ',');
          summary = r.series.map(s => `${s.columns[1]} vs ${s.columns[0]}: ${s.rows.length} pairs; ${s.comparison?.models[0] ? 'best candidate ' + s.comparison.models[0].name + ', held-out RMSE ' + fmt(s.comparison.models[0].holdoutRMSE) : 'no identifiable fitted candidate'}.`).join('\n');
          if (globalThis.RDReason) {
            const extra = RDReason.enrichTable(r, question);
            summary += '\n' + extra.text;
            missing.push(...extra.missing);
          }
        } else if (/^audio\//.test(type)) {
          tool = 'asset.audio';
          const out = (await E.execute({
            calls: [{
              tool,
              args: {
                assetId: a.id,
                channel: 0,
                startSeconds: 0,
                durationSeconds: 1
              },
              evidenceIds: [a.id]
            }]
          }, {
            projectId: a.projectId,
            evidence: [{
              id: a.id
            }]
          }, [a], () => signal?.aborted))[0];
          if (out?.error || !out?.result) throw Error(out?.error || 'Audio decoding stopped');
          r = out.result;
          summary = 'Decoded initial audio window. ' + (r.analysis?.peaks?.length ? 'Strongest spectral peaks: ' + r.analysis.peaks.slice(0, 3).map(p => fmt(p.frequencyHz) + ' Hz').join(', ') + '. ' : 'No reliable spectral peaks reported. ') + 'No source identification inferred.';
          if (globalThis.RDReason) {
            const interpretation = RDReason.audioSummary(r.analysis);
            r.spectralInterpretation = interpretation;
            summary += '\n' + interpretation.text;
          }
        } else if (/^image\//.test(type)) {
          tool = 'asset.imageFeatures';
          const out = (await E.execute({
            calls: [{
              tool,
              args: {
                assetId: a.id,
                timeSeconds: 0
              },
              evidenceIds: [a.id]
            }]
          }, {
            projectId: a.projectId,
            evidence: [{
              id: a.id
            }]
          }, [a], () => signal?.aborted))[0];
          if (out?.error || !out?.result) throw Error(out?.error || 'Image decoding stopped');
          r = out.result;
          if (globalThis.RDLocalModel?.active() && typeof createImageBitmap === 'function') {
            try {
              const bm = await createImageBitmap(a.blob);
              try {
                const scale = Math.min(1, 480 / Math.max(bm.width, bm.height)),
                  c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(bm.width * scale));
                c.height = Math.max(1, Math.round(bm.height * scale));
                const cx = c.getContext('2d', {
                  willReadFrequently: true
                });
                cx.drawImage(bm, 0, 0, c.width, c.height);
                r.semanticRegions = await RDLocalModel.detect([{
                  t: 0,
                  width: c.width,
                  height: c.height,
                  rgba: cx.getImageData(0, 0, c.width, c.height).data
                }], signal, progress);
              } finally {
                bm.close();
              }
            } catch (e) {
              if (signal?.aborted) throw e;
              r.semanticRegionError = String(e.message || e);
            }
          }
          summary = 'Decoded ' + (r.originalDimensions || []).join(' × ') + ' pixels; ' + (r.corners?.length || 0) + ' luminance features detected. Object identity and metric dimensions are not inferred.';
        } else {
          missing.push(a.name + ': no automatic analyzer for this file type; retained for optional AI reasoning.');
          continue;
        }
        r.provenance = {
          ...r.provenance,
          sourceAssetId: a.id,
          sha256: a.sha256
        };
        results.push({
          tool,
          evidenceIds: [a.id],
          result: r,
          status: 'computed from original; interpretation conditional'
        });
        summaries.push(a.name + '\n' + summary);
        assumptions.push(...(r.limitations || []));
      } catch (e) {
        if (signal?.aborted) throw e;
        results.push({
          tool: 'auto.evidence',
          evidenceIds: [a.id],
          error: String(e),
          status: 'failed'
        });
        summaries.push(a.name + '\nAnalysis unavailable: ' + e.message);
      }
    }
    if (globalThis.RDReason) {
      const imgs = choices.filter(a => /^image\//.test(a.type || a.blob.type)),
        left = imgs.filter(a => /\bleft\b|(?:^|[_-])left(?:[_.-]|$)/i.test(a.name)),
        right = imgs.filter(a => /\bright\b|(?:^|[_-])right(?:[_.-]|$)/i.test(a.name));
      if (/stereo|disparity|depth|3d|point cloud/i.test(question) && left.length === 1 && right.length === 1) {
        let cal = null,
          calFile = null;
        for (const a of choices.filter(a => /\.(txt|json)$/i.test(a.name) && a.blob.size < 65536)) {
          const c = RDReason.calibration(await a.blob.text());
          if (c) {
            if (cal) {
              cal = null;
              calFile = null;
              break;
            }
            cal = c;
            calFile = a;
          }
        }
        if (cal) {
          try {
            const evidenceIds = [left[0].id, right[0].id, calFile.id],
              tool = 'asset.stereo',
              out = (await E.execute({
                calls: [{
                  tool,
                  args: {
                    ...cal,
                    assetId: left[0].id,
                    secondAssetId: right[0].id,
                    maxDisparity: 64,
                    stride: 6
                  },
                  evidenceIds
                }]
              }, {
                projectId: left[0].projectId,
                evidence: choices.map(a => ({
                  id: a.id
                }))
              }, choices, () => signal?.aborted))[0];
            if (out?.error || !out?.result) throw Error(out?.error || 'Stereo calculation failed');
            const r = out.result;
            const zs = (r.points || []).map(p => p.pointMeters?.[2]).filter(Number.isFinite);
            r.calibrationEvidence = {
              id: calFile.id,
              sha256: calFile.sha256,
              values: cal
            };
            const mi = missing.indexOf(calFile.name + ': no automatic analyzer for this file type; retained for optional AI reasoning.');
            if (mi >= 0) missing.splice(mi, 1);
            results.push({
              ...out,
              tool,
              evidenceIds,
              result: r
            });
            summaries.push('Calibrated stereo: ' + zs.length + ' reconstructed points. ' + (zs.length ? 'Depth range ' + fmt(Math.min(...zs)) + ' to ' + fmt(Math.max(...zs)) + ' m. ' : 'No accepted metric points. ') + 'Rectification and calibration are supplied assumptions.');
            assumptions.push(...(r.limitations || []));
          } catch (e) {
            missing.push('Stereo reconstruction failed: ' + e.message);
          }
        } else missing.push('Stereo requires unambiguous left/right images and explicitly supplied valid rectification, focal lengths, principal point and baseline.');
      }
      const calculation = RDReason.evaluateQuestion(question);
      if (calculation) {
        summaries.push('Numerical evaluation (no external AI)\n' + calculation.text);
        results.push({
          tool: 'local.expression',
          result: {
            expression: calculation.expression,
            value: calculation.value
          },
          evidenceIds: [],
          status: 'computed'
        });
      }
      const concepts = RDReason.knowledge(question);
      if (concepts.length) {
        summaries.push('Relevant scientific concepts (local reference, not evidence-derived findings)\n' + concepts.map(c => c.title + ': ' + c.text + (c.source ? ' Reference: ' + c.source : '')).join('\n\n'));
      }
      if (!results.some(x => x.result) && !concepts.length) missing.push('This question is outside the current local concept and computation coverage. Optional authorized AI or further evidence is needed.');
      if (choices.length && /prove|unique|unknown|random|predict|derive|identify|uncertainty|hamiltonian|rotation|rolling|slip/i.test(question)) assumptions.push('Question-level interpretation is limited to supported local methods; uncomputed quantities and unresolved hypotheses are not claimed.');
    }
    if (choices.length > 12) missing.push('Automatic pass analyzed at most 12 selected originals; select remaining files for a separate pass.');
    const measured = {
      answer: summaries.length ? 'Local scientific investigation · computed evidence and bounded reference reasoning\n\n' + summaries.join('\n\n') : 'No supported calculation or local concept match. Attach evidence or choose optional AI for broader reasoning.',
      results,
      assumptions: [...new Set(assumptions.filter(v => typeof v === 'string' && v.trim()))],
      missingEvidence: missing
    };
    return globalThis.RDAgent ? RDAgent.compose(choices, question, measured, prior) : measured;
  }
  return {
    motion,
    fit,
    table,
    run,
    register
  };
})();
globalThis.RDAuto = RDAuto;
