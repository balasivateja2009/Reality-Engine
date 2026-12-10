'use strict';

/* Trained Viola-Jones frontal-face detector. Local candidate localization only. No identity, biometric template, age, emotion or attribute inference. */
const RDVision = (() => {
  function detect(gray, w, h, opts = {}) {
    const M = globalThis.RDFrontalFaceModel;
    if (!M || gray.length !== w * h || w * h > 500000) return [];
    const results = [],
      minSize = Math.max(24, opts.minSize || Math.min(w, h) * .08),
      maxSize = Math.min(w, h) * .7;
    let windows = 0;
    for (let side = minSize; side <= maxSize; side *= 1.24) {
      const scale = side / 24,
        sw = Math.floor(w / scale),
        sh = Math.floor(h / scale),
        stride = sw + 1;
      if (sw < 24 || sh < 24) continue;
      const I = new Float64Array((sw + 1) * (sh + 1)),
        S = new Float64Array(I.length);
      for (let y = 0; y < sh; y++) {
        let row = 0,
          sq = 0;
        for (let x = 0; x < sw; x++) {
          const v = gray[Math.min(h - 1, Math.floor((y + .5) * scale)) * w + Math.min(w - 1, Math.floor((x + .5) * scale))];
          row += v;
          sq += v * v;
          I[(y + 1) * stride + x + 1] = I[y * stride + x + 1] + row;
          S[(y + 1) * stride + x + 1] = S[y * stride + x + 1] + sq;
        }
      }
      const rect = (a, k, x, y, ww, hh) => {
        const u = k + y * stride + x,
          v = u + hh * stride;
        return a[v + ww] - a[v] - a[u + ww] + a[u];
      };
      const feats = M.features.map(f => f.map(([x, y, ww, hh, wt]) => [y * stride + x, ww, hh, wt]));
      for (let y = 0; y <= sh - 24; y += 2) for (let x = 0; x <= sw - 24; x += 2) {
        if (++windows > 110000) break;
        const k = y * stride + x,
          sum = rect(I, k, 1, 1, 22, 22),
          sq = rect(S, k, 1, 1, 22, 22),
          variance = 484 * sq - sum * sum;
        if (variance <= 484 * 484 * 25) continue;
        const norm = Math.sqrt(variance);
        let ok = true;
        for (const [threshold, weak] of M.stages) {
          let score = 0;
          for (const [i, t, left, right] of weak) {
            let f = 0;
            for (const [offset, ww, hh, wt] of feats[i]) {
              const u = k + offset,
                v = u + hh * stride;
              f += wt * (I[v + ww] - I[v] - I[u + ww] + I[u]);
            }
            score += f < t * norm ? left : right;
          }
          if (score < threshold - 1e-5) {
            ok = false;
            break;
          }
        }
        if (ok) results.push([x * scale, y * scale, 24 * scale, 24 * scale]);
      }
      if (windows > 110000) break;
    }
    const groups = [];
    for (const r of results) {
      const [x, y, ww, hh] = r;
      let g = groups.find(g => Math.abs(g.x - x) < .28 * Math.max(g.w, ww) && Math.abs(g.y - y) < .28 * Math.max(g.h, hh) && Math.abs(g.w - ww) < .35 * Math.max(g.w, ww));
      if (!g) {
        groups.push({
          x,
          y,
          w: ww,
          h: hh,
          n: 1
        });
        continue;
      }
      g.n++;
      g.x += (x - g.x) / g.n;
      g.y += (y - g.y) / g.n;
      g.w += (ww - g.w) / g.n;
      g.h += (hh - g.h) / g.n;
    }
    return groups.filter(g => g.n >= 3).sort((a, b) => b.n - a.n).slice(0, 8).map(g => ({
      box: [g.x, g.y, g.w, g.h],
      supportingWindows: g.n
    }));
  }
  function sample(frames, w, h, opts = {}) {
    const n = Math.min(opts.maxSamples || 9, frames.length),
      out = [];
    for (let i = 0; i < n; i++) {
      const f = frames[Math.round(i * (frames.length - 1) / Math.max(1, n - 1))],
        d = detect(f.gray, w, h);
      out.push({
        t: f.t,
        candidates: d
      });
    }
    const groups = [];
    for (const f of out) for (const c of f.candidates) {
      const [x, y, ww, hh] = c.box,
        cx = x + ww / 2,
        cy = y + hh / 2;
      let g = groups.find(g => Math.hypot(cx - g.cx, cy - g.cy) < .65 * Math.max(ww, g.size) && Math.max(ww, g.size) / Math.min(ww, g.size) < 1.7 && !g.samples.some(s => s.t === f.t));
      if (!g) {
        g = {
          cx,
          cy,
          size: ww,
          samples: []
        };
        groups.push(g);
      }
      g.samples.push({
        t: f.t,
        box: c.box
      });
      const count = g.samples.length;
      g.cx += (cx - g.cx) / count;
      g.cy += (cy - g.cy) / count;
      g.size += (ww - g.size) / count;
    }
    const recurring = groups.filter(g => g.samples.length >= 3).sort((a, b) => b.samples.length - a.samples.length);
    return {
      method: 'OpenCV trained frontal-face Haar cascade, local JavaScript implementation',
      sampledFrames: n,
      sampleTimes: out.map(f => f.t),
      framesWithCandidates: out.filter(f => f.candidates.length).length,
      recurringRegions: recurring.map(g => ({
        normalizedCenter: [g.cx / w, g.cy / h],
        sampleCount: g.samples.length,
        samples: g.samples
      })),
      limitations: ['Frontal-face-like detections only; side views, tilt, blur and occlusion can cause missed detections. False positives are possible. Repeated location is not identity matching. No identity, age, emotion, physical appearance assessment or head-pose inference.']
    };
  }
  return {
    detect,
    sample
  };
})();
globalThis.RDVision = RDVision;
