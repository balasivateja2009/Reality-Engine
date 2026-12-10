'use strict';

/* Deterministic, bounded scientific reasoning. Original explanations, no remote data or eval. */
const RDReason = (() => {
  const E = globalThis.RDEngine,
    f = x => Number.isFinite(x) ? Number(x.toPrecision(6)).toString() : 'unavailable',
    mean = a => a.reduce((s, v) => s + v, 0) / a.length,
    med = a => {
      const b = a.slice().sort((x, y) => x - y);
      return b.length ? (b[b.length - 1 >> 1] + b[b.length >> 1]) / 2 : null;
    },
    rms = a => Math.sqrt(mean(a.map(x => x * x))),
    ls = (A, b) => {
      const n = A[0].length,
        m = A.length,
        Q = [],
        R = Array.from({
          length: n
        }, () => Array(n).fill(0));
      if (m < n) throw Error('Too few rows');
      for (let j = 0; j < n; j++) {
        const v = Float64Array.from(A, r => r[j]);
        for (let k = 0; k < j; k++) {
          let d = 0;
          for (let i = 0; i < m; i++) d += Q[k][i] * v[i];
          R[k][j] = d;
          for (let i = 0; i < m; i++) v[i] -= d * Q[k][i];
        }
        let norm = 0;
        for (let i = 0; i < m; i++) norm += v[i] * v[i];
        norm = Math.sqrt(norm);
        if (norm < 1e-10) throw Error('Rank deficient');
        R[j][j] = norm;
        for (let i = 0; i < m; i++) v[i] /= norm;
        Q.push(v);
      }
      const x = Q.map(q => {
        let d = 0;
        for (let i = 0; i < m; i++) d += q[i] * b[i];
        return d;
      });
      for (let j = n - 1; j >= 0; j--) {
        for (let k = j + 1; k < n; k++) x[j] -= R[j][k] * x[k];
        x[j] /= R[j][j];
      }
      return x;
    };
  function blobs(gray, w, h, threshold, sign) {
    const n = w * h,
      m = new Uint8Array(n),
      q = new Int32Array(n),
      out = [];
    for (let i = 0; i < n; i++) m[i] = sign * (gray[i] - threshold) > 0 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      if (!m[i]) continue;
      let head = 0,
        tail = 1,
        sx = 0,
        sy = 0,
        x0 = w,
        y0 = h,
        x1 = 0,
        y1 = 0;
      q[0] = i;
      m[i] = 0;
      while (head < tail) {
        const k = q[head++],
          x = k % w,
          y = k / w | 0;
        sx += x;
        sy += y;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
        let j;
        if (x && m[j = k - 1]) {
          m[j] = 0;
          q[tail++] = j;
        }
        if (x < w - 1 && m[j = k + 1]) {
          m[j] = 0;
          q[tail++] = j;
        }
        if (y && m[j = k - w]) {
          m[j] = 0;
          q[tail++] = j;
        }
        if (y < h - 1 && m[j = k + w]) {
          m[j] = 0;
          q[tail++] = j;
        }
      }
      const bw = x1 - x0 + 1,
        bh = y1 - y0 + 1,
        fill = tail / (bw * bh);
      if (tail >= 12 && tail < n * .06 && Math.min(bw, bh) >= 3 && Math.max(bw, bh) / Math.min(bw, bh) <= 2.5 && fill >= .44) out.push({
        x: sx / tail,
        y: sy / tail,
        area: tail,
        box: [x0, y0, bw, bh]
      });
    }
    return out.sort((a, b) => b.area - a.area).slice(0, 24);
  }
  function shapeTrack(frames, w, h, opts = {}) {
    const hist = new Uint32Array(256);
    for (const fr of frames.filter((_, i) => i % Math.max(1, Math.floor(frames.length / 7)) === 0)) for (let i = 0; i < fr.gray.length; i += 3) hist[fr.gray[i]]++;
    const total = hist.reduce((a, b) => a + b, 0);
    let count = 0,
      center = 0;
    for (let i = 0; i < 256; i++) {
      count += hist[i];
      if (count >= total / 2) {
        center = i;
        break;
      }
    }
    const settings = [];
    for (const sign of opts.bright ? [1] : [1, -1]) for (const fraction of [.35, .65, .83]) {
      const threshold = Math.round(center + fraction * ((sign === 1 ? 255 : 0) - center));
      if (Math.abs(threshold - center) >= 20) settings.push([threshold, sign]);
    }
    const candidates = [];
    for (const [threshold, sign] of settings) {
      const lists = frames.map(fr => fr.skip ? [] : blobs(fr.gray, w, h, threshold, sign));
      const seeds = lists.slice(0, Math.min(8, lists.length)).flatMap((l, i) => l.map(c => ({
        i,
        c
      }))).slice(0, 24);
      for (const seed of seeds) {
        const track = Array(frames.length).fill(null);
        track[seed.i] = seed.c;
        let last = seed.c,
          lastI = seed.i,
          previous = null;
        for (let i = seed.i + 1; i < frames.length; i++) {
          const gap = i - lastI,
            pred = previous && gap <= 3 ? [last.x + (last.x - previous.x) * gap, last.y + (last.y - previous.y) * gap] : [last.x, last.y],
            radius = Math.max(12, Math.sqrt(last.area) * 2.5, Math.hypot(w, h) * .09) * Math.min(3, gap);
          const scored = lists[i].filter(c => c.area / last.area >= .5 && c.area / last.area <= 2 && Math.hypot(c.x - last.x, c.y - last.y) <= radius).map(c => ({
            c,
            score: Math.hypot(c.x - pred[0], c.y - pred[1]) / radius + .55 * Math.abs(Math.log(c.area / last.area))
          })).sort((a, b) => a.score - b.score);
          if (!scored.length || scored[1] && scored[1].score - scored[0].score < .13) continue;
          previous = gap === 1 ? last : null;
          last = scored[0].c;
          lastI = i;
          track[i] = last;
        }
        const valid = track.filter(Boolean);
        if (valid.length < frames.length * .7) continue;
        const mx = mean(valid.map(c => c.x)),
          my = mean(valid.map(c => c.y)),
          spread = rms(valid.map(c => Math.hypot(c.x - mx, c.y - my))),
          size = med(valid.map(c => c.area));
        if (spread < Math.max(2, Math.sqrt(size) * .3)) continue;
        const consistency = med(valid.map(c => Math.abs(Math.log(c.area / size))));
        if (consistency > .35) continue;
        const coexist = track.filter((c, i) => c && lists[i].some(d => d !== c && d.area / c.area > .65 && d.area / c.area < 1.55 && Math.hypot(d.x - c.x, d.y - c.y) > Math.sqrt(c.area) * 2)).length;
        if (coexist > valid.length * .16) continue;
        candidates.push({
          track,
          score: valid.length / frames.length - .4 * consistency,
          threshold,
          sign
        });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best) return null;
    for (const other of candidates.slice(1)) {
      if (other.score < best.score - .1) break;
      const distances = best.track.flatMap((c, i) => c && other.track[i] ? [Math.hypot(c.x - other.track[i].x, c.y - other.track[i].y)] : []);
      if (distances.length > frames.length * .5 && med(distances) > Math.max(5, Math.sqrt(med(best.track.filter(Boolean).map(c => c.area))))) return null;
    }
    return best;
  }
  function modelSeries(input) {
    const pairs = input.filter(r => r.slice(0, 2).every(Number.isFinite)).map(r => r.slice(0, 2));
    if (pairs.length < 20 || pairs.some((r, i) => i && r[0] <= pairs[i - 1][0])) return null;
    const t0 = pairs[0][0],
      span = pairs.at(-1)[0] - t0;
    if (!(span > 0)) return null;
    let rows = pairs.map(([t, y]) => [(t - t0) / span, y]);
    if (rows.length > 600) rows = rows.filter((_, i) => i % Math.ceil(rows.length / 600) === 0);
    const cut = Math.floor(rows.length * .75),
      train = rows.slice(0, cut),
      test = rows.slice(cut),
      ys = train.map(r => r[1]),
      sd = rms(ys.map(v => v - mean(ys))),
      dy = med(rows.slice(1).map((r, i) => r[0] - rows[i][0]));
    if (!(sd > 1e-12 && dy > 0)) return null;
    const models = [];
    function solve(name, features, extra = {}, complexity = 0) {
      try {
        const c = ls(train.map(r => features(r[0])), ys),
          predict = z => features(z).reduce((s, v, i) => s + v * c[i], 0),
          tr = rms(train.map(([z, y]) => predict(z) - y)),
          te = rms(test.map(([z, y]) => predict(z) - y));
        return {
          name,
          coefficients: c,
          trainRMSE: tr,
          holdoutRMSE: te,
          complexity: c.length + complexity,
          ...extra
        };
      } catch {
        return null;
      }
    }
    for (let d = 0; d <= 2; d++) {
      const m = solve(['Constant', 'Linear', 'Quadratic'][d], z => Array.from({
        length: d + 1
      }, (_, i) => z ** i));
      if (m) models.push(m);
    }
    const exact = models.find(m => m.trainRMSE < sd * .0001);
    if (exact) return {
      timeOrigin: t0,
      timeScale: span,
      selected: exact,
      models,
      trainCount: train.length,
      testCount: test.length,
      selection: 'Near-exact polynomial on training; chronological holdout reported separately.',
      limitations: ['Restricted model families; extrapolation and causality not guaranteed.']
    };
    let bestExp = null;
    for (let k = .08; k <= 40; k *= 1.18) {
      const m = solve('Offset exponential', z => [1, Math.exp(-k * z)], {
        decayPerUnit: k / span
      }, 1);
      if (m && (!bestExp || m.trainRMSE < bestExp.trainRMSE)) bestExp = m;
    }
    if (bestExp) {
      let k = bestExp.decayPerUnit * span;
      for (let step = k * .12; step > 1e-5; step *= .5) {
        for (const k1 of [k - step, k + step]) if (k1 > 0) {
          const m = solve('Offset exponential', z => [1, Math.exp(-k1 * z)], {
            decayPerUnit: k1 / span
          }, 1);
          if (m && m.trainRMSE < bestExp.trainRMSE) {
            bestExp = m;
            k = k1;
          }
        }
      }
      models.push(bestExp);
    }
    // Frequency search on training observations, then nonlinear damped refinement. Frequencies in radians per original time unit.
    const maxW = Math.min(140, Math.PI / dy * .7),
      wmin = 2 * Math.PI / .75;
    let best = null;
    const harmonic = (w, d) => solve('Damped sinusoid', z => [1, Math.exp(-d * z) * Math.cos(w * z), Math.exp(-d * z) * Math.sin(w * z)], {
      angularFrequency: w / span,
      decayPerUnit: d / span
    }, 2);
    for (let w = wmin; w <= maxW; w += .65) for (const d of [0, 1, 3]) {
      const m = harmonic(w, d);
      if (m && (!best || m.trainRMSE < best.trainRMSE)) best = m;
    }
    if (best) {
      let w = best.angularFrequency * span,
        d = best.decayPerUnit * span;
      for (let step = .5; step > .0001; step *= .5) {
        for (let iter = 0; iter < 4; iter++) {
          let moved = false;
          for (const [ww, dd] of [[w - step, d], [w + step, d], [w, Math.max(0, d - step)], [w, d + step]]) if (ww > wmin * .6 && ww <= maxW && dd <= 20) {
            const m = harmonic(ww, dd);
            if (m && m.trainRMSE < best.trainRMSE) {
              best = m;
              w = ww;
              d = dd;
              moved = true;
            }
          }
          if (!moved) break;
        }
      }
      best.amplitude = Math.hypot(best.coefficients[1], best.coefficients[2]);
      best.phaseRad = Math.atan2(-best.coefficients[2], best.coefficients[1]);
      best.period = 2 * Math.PI / best.angularFrequency;
      models.push(best);
      // Greedy residual frequency discovery, then jointly refit; no causal or randomness proof.
      const first = w;
      let two = null;
      for (let ww = wmin; ww <= maxW; ww += .65) {
        if (Math.abs(ww - first) < 3) continue;
        const m = solve('Two-frequency sinusoid', z => [1, Math.cos(first * z), Math.sin(first * z), Math.cos(ww * z), Math.sin(ww * z)], {
          angularFrequencies: [first / span, ww / span]
        }, 2);
        if (m && (!two || m.trainRMSE < two.trainRMSE)) two = m;
      }
      if (two) {
        let ws = two.angularFrequencies.map(x => x * span);
        for (let step = .5; step > .0001; step *= .5) for (let iter = 0; iter < 4; iter++) for (let j = 0; j < 2; j++) for (const sign of [-1, 1]) {
          const q = ws.slice();
          q[j] += sign * step;
          if (q[j] < wmin * .6 || q[j] > maxW || Math.abs(q[0] - q[1]) < 2) continue;
          const m = solve('Two-frequency sinusoid', z => [1, Math.cos(q[0] * z), Math.sin(q[0] * z), Math.cos(q[1] * z), Math.sin(q[1] * z)], {
            angularFrequencies: q.map(x => x / span)
          }, 2);
          if (m && m.trainRMSE < two.trainRMSE) {
            two = m;
            ws = q;
          }
        }
        models.push(two);
      }
    }
    models.sort((a, b) => a.trainRMSE - b.trainRMSE);
    const bestTrain = models[0],
      minTrain = bestTrain?.trainRMSE;
    const selected = models.filter(m => m.trainRMSE <= minTrain + Math.max(sd * .008, minTrain * .15)).sort((a, b) => a.complexity - b.complexity || a.trainRMSE - b.trainRMSE)[0];
    return {
      timeOrigin: t0,
      timeScale: span,
      selected,
      models,
      trainCount: train.length,
      testCount: test.length,
      selection: 'Training-error screening, simpler near-tied candidate; final chronological holdout not used for fitting or selection.',
      limitations: ['Restricted model families, not unrestricted law discovery. Holdout error measures this series only; extrapolation and causality are not guaranteed.']
    };
  }
  function predict(m, t) {
    const s = m.selected,
      z = (t - m.timeOrigin) / m.timeScale,
      c = s.coefficients;
    switch (s.name) {
      case 'Offset exponential':
        return c[0] + c[1] * Math.exp(-s.decayPerUnit * (t - m.timeOrigin));
      case 'Damped sinusoid':
        return c[0] + Math.exp(-s.decayPerUnit * (t - m.timeOrigin)) * (c[1] * Math.cos(s.angularFrequency * (t - m.timeOrigin)) + c[2] * Math.sin(s.angularFrequency * (t - m.timeOrigin)));
      case 'Two-frequency sinusoid':
        return c[0] + s.angularFrequencies.reduce((v, w, i) => v + c[1 + 2 * i] * Math.cos(w * (t - m.timeOrigin)) + c[2 + 2 * i] * Math.sin(w * (t - m.timeOrigin)), 0);
      default:
        return c.reduce((v, k, i) => v + k * z ** i, 0);
    }
  }
  function circle(rows) {
    const p = rows.filter(r => r[1] != null);
    if (p.length < 20) return null;
    const mx = mean(p.map(r => r[1])),
      my = mean(p.map(r => r[2]));
    let c;
    try {
      c = ls(p.map(r => [2 * (r[1] - mx), 2 * (r[2] - my), 1]), p.map(r => (r[1] - mx) ** 2 + (r[2] - my) ** 2));
    } catch {
      return null;
    }
    const cx = mx + c[0],
      cy = my + c[1],
      radius = Math.sqrt(c[2] + c[0] ** 2 + c[1] ** 2);
    if (!Number.isFinite(radius) || radius < 3) return null;
    const err = rms(p.map(r => Math.hypot(r[1] - cx, r[2] - cy) - radius));
    const angular = p.map(r => [r[0], Math.atan2(r[1] - cx, r[2] - cy)]);
    for (let i = 1; i < angular.length; i++) {
      let a = angular[i][1],
        b = angular[i - 1][1];
      while (a - b > Math.PI) a -= 2 * Math.PI;
      while (a - b < -Math.PI) a += 2 * Math.PI;
      angular[i][1] = a;
    }
    const span = Math.max(...angular.map(r => r[1])) - Math.min(...angular.map(r => r[1]));
    if (err > Math.max(1.5, radius * .015) || span < .35 || span > 20) return null;
    const fit = modelSeries(angular);
    let dynamics = null;
    try {
      const dt = med(angular.slice(1).map((r, i) => r[0] - angular[i][0])),
        der = [];
      for (let i = 3; i < angular.length - 3; i++) {
        const center = angular[i][0],
          win = angular.slice(i - 3, i + 4);
        if (win.at(-1)[0] - win[0][0] > dt * 8) continue;
        const coeff = ls(win.map(r => [1, (r[0] - center) / dt, ((r[0] - center) / dt) ** 2, ((r[0] - center) / dt) ** 3]), win.map(r => r[1]));
        der.push([center, coeff[0], coeff[1] / dt, 2 * coeff[2] / dt ** 2]);
      }
      const cut = Math.floor(der.length * .75),
        tr = der.slice(0, cut),
        te = der.slice(cut);
      if (tr.length >= 10 && te.length >= 3) {
        const candidates = [['sin(theta)', a => Math.sin(a)], ['theta', a => a]].map(([name, fn]) => {
          const c = ls(tr.map(r => [-r[2], -fn(r[1])]), tr.map(r => r[3]));
          return {
            restoringTerm: name,
            dampingPerSecond: c[0],
            restoringPerSecondSquared: c[1],
            holdoutAccelerationRMSE: rms(te.map(r => r[3] + c[0] * r[2] + c[1] * fn(r[1])))
          };
        });
        dynamics = {
          candidates,
          derivativeRows: der,
          limitations: ['Local cubic derivative estimates amplify tracking and frame-time errors; comparison is conditional on image plane and vertical direction. No independent g or L without calibration.']
        };
      }
    } catch {}
    return {
      centerPixels: [cx, cy],
      radiusPixels: radius,
      radialRMSEPixels: err,
      angularRangeRad: span,
      angularRows: angular,
      fit,
      dynamics
    };
  }
  function probability(rows) {
    try {
      return rdDensityMoments({
        pairs: rows
      });
    } catch {
      return null;
    }
  }
  const concepts = RDConceptIndex;
  function knowledge(question) {
    const q = String(question).toLowerCase(),
      tokens = new Set((q.match(/[a-z0-9]+/g) || []).flatMap(w => [w, ...(w.length > 4 && w.endsWith('s') ? [w.slice(0, -1)] : [])]));
    return concepts.map(([title, keys, text, source]) => ({
      title,
      text,
      source,
      score: keys.split(' ').filter(k => tokens.has(k)).length
    })).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(({
      score,
      ...x
    }) => x);
  }
  function describeModel(m, units = 'input units') {
    if (!m?.selected) return '';
    const s = m.selected,
      c = s.coefficients;
    let eq;
    switch (s.name) {
      case 'Offset exponential':
        eq = `y = ${f(c[0])} ${c[1] < 0 ? '−' : '+'} ${f(Math.abs(c[1]))} exp(−${f(s.decayPerUnit)} Δt); decay time ${f(1 / s.decayPerUnit)}.`;
        break;
      case 'Damped sinusoid':
        eq = `y = ${f(c[0])} + ${f(s.amplitude)} exp(−${f(s.decayPerUnit)} Δt) cos(${f(s.angularFrequency)} Δt ${s.phaseRad < 0 ? '−' : '+'} ${f(Math.abs(s.phaseRad))}); period ${f(s.period)}, phase ${f(s.phaseRad)} rad.`;
        break;
      case 'Two-frequency sinusoid':
        eq = `y = ${f(c[0])} + ${s.angularFrequencies.map((w, i) => `${f(c[1 + 2 * i])} cos(${f(w)} Δt) + ${f(c[2 + 2 * i])} sin(${f(w)} Δt)`).join(' + ')}; angular frequencies ${s.angularFrequencies.map(f).join(', ')} rad per input time unit.`;
        break;
      default:
        eq = `y = ${c.map((v, i) => f(v) + (i ? ' z^' + i : '')).join(' + ')}, z=Δt/${f(m.timeScale)}.`;
    }
    return `${s.name}: ${eq} Δt=t−${f(m.timeOrigin)}. Chronological held-out RMSE ${f(s.holdoutRMSE)} ${units} (training RMSE ${f(s.trainRMSE)}).`;
  }
  function targetTime(question, last) {
    const q = String(question);
    let m = q.match(/\b(?:at|t\s*=)\s*(\d+(?:\.\d+)?)\s*(?:seconds?|s\b)/i);
    if (m) return +m[1];
    m = q.match(/\b(\d+(?:\.\d+)?|one|two|three|four|five)\s+seconds?\s+(?:after|beyond)/i);
    if (m) return last + ({
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5
    }[m[1].toLowerCase()] ?? Number(m[1]));
    return null;
  }
  function derivatives(rows) {
    const dt = med(rows.slice(1).map((r, i) => r[0] - rows[i][0]));
    if (rows.length < 7 || !(dt > 0)) return [];
    const out = [];
    for (let i = 3; i < rows.length - 3; i++) {
      const v = rows.slice(i - 3, i + 4),
        t = rows[i][0];
      if (v.some((p, j) => !Number.isFinite(p[1]) || !Number.isFinite(p[2]) || j > 0 && (p[0] - v[j - 1][0] > 1.6 * dt || p[0] <= v[j - 1][0]))) continue;
      try {
        const design = v.map(r => [1, (r[0] - t) / dt, ((r[0] - t) / dt) ** 2, ((r[0] - t) / dt) ** 3]),
          x = ls(design, v.map(r => r[1])),
          y = ls(design, v.map(r => r[2]));
        out.push([t, x[1] / dt, y[1] / dt, 2 * x[2] / dt ** 2, 2 * y[2] / dt ** 2]);
      } catch {}
    }
    return out;
  }
  function audioSummary(a) {
    const peaks = (a?.peaks || []).filter(p => Number.isFinite(p.amplitude) && p.amplitude > 0).sort((x, y) => y.amplitude - x.amplitude);
    if (!peaks.length) return {
      text: 'No nonzero spectral peak found.',
      peaks: []
    };
    const strong = peaks.filter(p => p.amplitude >= peaks[0].amplitude * .12),
      tol = Math.max(a.binSpacingHz || 0, 1 / (a.observedDurationSeconds || 1));
    let fundamental = null;
    if (strong.length >= 3) {
      const low = Math.min(...strong.map(p => p.frequencyHz));
      for (let n = 1; n <= 12; n++) {
        const guess = low / n;
        if (guess < 3 * tol) break;
        const harmonics = strong.map(p => Math.round(p.frequencyHz / guess));
        if (new Set(harmonics).size < 3) continue;
        const refined = strong.reduce((s, p, i) => s + p.frequencyHz * harmonics[i], 0) / harmonics.reduce((s, h) => s + h * h, 0);
        if (strong.every((p, i) => Math.abs(p.frequencyHz - harmonics[i] * refined) <= 2 * tol)) {
          fundamental = {
            frequencyHz: refined,
            harmonics,
            observed: strong.some(p => Math.abs(p.frequencyHz - refined) <= 2 * tol)
          };
          break;
        }
      }
    }
    return {
      peaks: strong,
      fundamental,
      text: 'Prominent spectral peaks (frequency Hz, relative input amplitude): ' + strong.map(p => f(p.frequencyHz) + ' Hz / ' + f(p.amplitude)).join('; ') + '. ' + (fundamental ? 'Possible common harmonic spacing ' + f(fundamental.frequencyHz) + ' Hz; ' + (fundamental.observed ? 'present among prominent peaks.' : 'absent among prominent peaks, not proof of zero amplitude.') : 'No well-supported common harmonic spacing among these peaks.') + ' Finite-window estimate, not a source identification.'
    };
  }
  function evaluateQuestion(question) {
    let q = String(question).trim().replace(/[−–]/g, '-').replace(/[×]/g, '*').replace(/÷/g, '/').replace(/\*\*/g, '^').replace(/^(?:calculate|evaluate|compute|what is)\s+/i, '').replace(/[?=]\s*$/, '').trim();
    if (!q || q.length > 160 || !/[0-9]/.test(q)) return null;
    const tokens = q.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[a-zA-Z]+|[+\-*/^()]/g) || [];
    if (tokens.join('') !== q.replace(/\s+/g, '')) return null;
    let i = 0,
      depth = 0;
    function atom() {
      if (++depth > 24) throw Error('Expression nesting limit');
      const v = tokens[i++];
      let x;
      if (v === '(') {
        x = expr();
        if (tokens[i++] !== ')') throw Error('Expected )');
      } else if (v === 'pi') x = Math.PI;else if (v === 'e') x = Math.E;else if (/^(sin|cos|tan|sqrt|exp|log|abs)$/.test(v || '')) {
        if (tokens[i++] !== '(') throw Error('Expected (');
        const y = expr();
        if (tokens[i++] !== ')') throw Error('Expected )');
        x = Math[v](y);
      } else if (v && /^(?:\d|\.)/.test(v)) x = Number(v);else throw Error('Unsupported expression');
      depth--;
      return x;
    }
    function power() {
      let x = atom();
      if (tokens[i] === '^') {
        i++;
        x = x ** unary();
      }
      return x;
    }
    function unary() {
      if (tokens[i] === '-') {
        i++;
        return -unary();
      }
      if (tokens[i] === '+') {
        i++;
        return unary();
      }
      return power();
    }
    function term() {
      let x = unary();
      while (tokens[i] === '*' || tokens[i] === '/') {
        const op = tokens[i++],
          y = unary();
        x = op === '*' ? x * y : x / y;
      }
      return x;
    }
    function expr() {
      let x = term();
      while (tokens[i] === '+' || tokens[i] === '-') {
        const op = tokens[i++],
          y = term();
        x = op === '+' ? x + y : x - y;
      }
      return x;
    }
    try {
      const value = expr();
      if (i !== tokens.length || !Number.isFinite(value)) return null;
      return {
        expression: q,
        value,
        text: q + ' = ' + f(value) + '. Numerical evaluation; trigonometric arguments are radians and log is natural logarithm.'
      };
    } catch {
      return null;
    }
  }
  function enrichMotion(r, q) {
    const valid = r.rows.filter(x => x[1] != null);
    if (r.status !== 'candidate trajectory') return {
      text: 'No trustworthy full trajectory: do not infer a governing equation from these partial measurements.',
      missing: ['Continuous identity and trajectory are unresolved.']
    };
    r.derivativeRows = derivatives(r.rows);
    const modelX = modelSeries(valid.map(x => x.slice(0, 2))),
      modelY = modelSeries(valid.map(x => [x[0], x[2]]));
    r.scientificModels = {
      x: modelX,
      y: modelY
    };
    const c = circle(r.rows);
    r.circularGeometry = c;
    const lines = [];
    if (r.derivativeRows.length) {
      const a = r.derivativeRows,
        medianSpeed = med(a.map(v => Math.hypot(v[1], v[2]))),
        medianAcceleration = med(a.map(v => Math.hypot(v[3], v[4])));
      lines.push('Local cubic derivative estimates: median speed ' + f(medianSpeed) + ' px/s, median acceleration magnitude ' + f(medianAcceleration) + ' px/s². Derivatives amplify measurement error.');
    }
    if (modelX) lines.push('Horizontal: ' + describeModel(modelX, 'px'));
    if (modelY) lines.push('Vertical: ' + describeModel(modelY, 'px'));
    if (c) {
      lines.push(`Circular-arc candidate: center (${c.centerPixels.map(f).join(', ')}) px, radius ${f(c.radiusPixels)} px, radial RMSE ${f(c.radialRMSEPixels)} px; angular range ${f(c.angularRangeRad)} rad.`);
      if (c.fit) lines.push('Angular motion: ' + describeModel(c.fit, 'rad'));
      if (c.angularRangeRad > .5) lines.push('The observed angular excursion is substantial; a linear small-angle approximation is not automatically justified.');
      if (c.dynamics) for (const d of c.dynamics.candidates) lines.push(`Conditional dynamics θ″ + ${f(d.dampingPerSecond)}θ′ + ${f(d.restoringPerSecondSquared)} ${d.restoringTerm}=0; held-out acceleration RMSE ${f(d.holdoutAccelerationRMSE)} rad/s².`);
      lines.push('Interpretation requires a planar fixed-pivot model. Absolute g, L, mass and joules are not independently observable.');
    }
    const t = targetTime(q, valid.at(-1)[0]);
    if (Number.isFinite(t) && modelX && modelY && Math.abs(t - modelX.timeOrigin) < 5 * modelX.timeScale) lines.push(`Conditional model forecast at ${f(t)} s: (${f(predict(modelX, t))}, ${f(predict(modelY, t))}) px. This is not a measured position or calibrated prediction interval.`);
    if (/random|deterministic/i.test(q)) lines.push('A fitted periodic model does not prove randomness is absent.');
    if (/roll|slip|rotat|angular motion/i.test(q) && !c) lines.push('Center motion does not establish rotation of the object; marker tracking and surface geometry are needed to test no-slip.');
    return {
      text: lines.join('\n'),
      missing: /roll|slip|rotat/i.test(q) && !c ? ['Rotation/no-slip has not been measured.'] : []
    };
  }
  function enrichTable(r, q) {
    const lines = [],
      missing = [];
    for (const s of r.series) {
      const declaration = rdDensityDeclaration(s, r.series, q);
      if (declaration) {
        s.quantityRole = {
          kind: 'probability-density',
          basis: declaration
        };
        try {
          if (s.excludedRows) throw Error('Missing coordinate or density values interrupt the sampled support.');
          const p = rdDensityMoments({
            pairs: s.rows
          });
          s.probability = p;
          lines.push(s.columns[1] + ': on the supplied interval the integral is ' + f(p.integral) + ', the normalized mean is ' + f(p.mean) + ' and the variance is ' + f(p.variance) + '.');
        } catch (error) {
          s.interpretationError = error.message;
          missing.push(s.columns[1] + ': ' + error.message);
        }
        continue;
      }
      const m = modelSeries(s.rows);
      s.scientificModel = m;
      if (m) {
        lines.push(s.columns.join(' vs ') + ': ' + describeModel(m));
        const t = targetTime(q, s.rows.at(-1)[0]);
        if (Number.isFinite(t) && Math.abs(t - m.timeOrigin) < 5 * m.timeScale) lines.push(`Conditional forecast at ${f(t)}: ${f(predict(m, t))}. Not a measured value.`);
      }
    }
    return {
      text: lines.join('\n'),
      missing
    };
  }
  return {
    shapeTrack,
    modelSeries,
    predict,
    circle,
    probability,
    knowledge,
    describeModel,
    targetTime,
    enrichMotion,
    enrichTable,
    calibration: rdStereoCalibration,
    derivatives,
    audioSummary,
    evaluateQuestion
  };
})();
globalThis.RDReason = RDReason;
