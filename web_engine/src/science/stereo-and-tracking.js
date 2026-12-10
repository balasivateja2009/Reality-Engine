function rd8Stereo(a) {
  const w = rd7Int(a.width, 16, 640, 'width'),
    h = rd7Int(a.height, 12, 480, 'height'),
    left = a.left,
    right = a.right;
  if (left.length !== w * h || right.length !== w * h) throw Error('Image dimensions mismatch');
  const fx = rdPositive(a.fx, 'fx'),
    fy = rdPositive(a.fy, 'fy'),
    cx = rdNum(a.cx),
    cy = rdNum(a.cy),
    B = rdPositive(a.baselineMeters, 'baseline'),
    max = rd7Int(a.maxDisparity ?? 32, 2, Math.min(128, w - 7), 'maximum disparity'),
    r = rd7Int(a.patchRadius ?? 2, 1, 4, 'patch radius'),
    stride = rd7Int(a.stride ?? 6, 2, 24, 'stride');
  const search = (src, dst, x, y, sign) => {
    let best = Infinity,
      second = Infinity,
      d0 = 0,
      mean = 0,
      ss = 0,
      n = (2 * r + 1) ** 2;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const v = src[(y + j) * w + x + i];
      mean += v;
      ss += v * v;
    }
    if (ss / n - (mean / n) ** 2 < 20) return null;
    const costs = [];
    for (let d = 1; d <= max; d++) {
      const q = x + sign * d;
      if (q - r < 0 || q + r >= w) continue;
      let cost = 0;
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) cost += Math.abs(src[(y + j) * w + x + i] - dst[(y + j) * w + q + i]);
      cost /= n;
      costs.push([d, cost]);
      if (cost < best) {
        best = cost;
        d0 = d;
      }
    }
    for (const [d, c] of costs) if (Math.abs(d - d0) > 1) second = Math.min(second, c);
    if (!Number.isFinite(second) || best > 25 || second - best < Math.max(2, .15 * best)) return null;
    let delta = 0;
    if (a.subpixel === true && best > 1e-8) {
      const l = costs.find(c => c[0] === d0 - 1)?.[1],
        r = costs.find(c => c[0] === d0 + 1)?.[1],
        den = l + r - 2 * best;
      if (Number.isFinite(den) && den > 1e-8) delta = Math.max(-.5, Math.min(.5, .5 * (l - r) / den));
    }
    return {
      d: d0,
      refined: d0 + delta,
      cost: best
    };
  };
  const points = [],
    rejected = {
      ambiguous: 0,
      consistency: 0
    };
  let tested = 0;
  if (Math.ceil(w / stride) * Math.ceil(h / stride) * max * (2 * r + 1) ** 2 > 30000000) throw Error('Stereo computation budget exceeded; increase stride or reduce disparity range/patch radius');
  for (let y = r; y < h - r; y += stride) for (let x = r + max; x < w - r; x += stride) {
    tested++;
    const m = search(left, right, x, y, -1);
    if (!m) {
      rejected.ambiguous++;
      continue;
    }
    const reverse = search(right, left, x - m.d, y, 1);
    if (!reverse || Math.abs(reverse.d - m.d) > 1) {
      rejected.consistency++;
      continue;
    }
    const disparity = m.refined ?? m.d;
    const z = fx * B / disparity;
    points.push({
      pixel: [x, y],
      disparity,
      pointMeters: [(x - cx) * z / fx, (y - cy) * z / fy, z],
      meanAbsolutePhotometricError: m.cost
    });
  }
  if (!points.length) throw Error('No reliable stereo matches. Check rectification, texture, overlap and disparity range.');
  return {
    points,
    valid: points.length,
    tested,
    rejected,
    coordinateSystem: 'left rectified camera: x right, y down, z forward',
    limitations: ['Requires synchronized or static scene, rectified undistorted images, matching intrinsics and known metric baseline', a.subpixel === true ? 'Optional local quadratic disparity refinement; not a calibrated error estimate' : 'Integer disparity; sparse/semi-dense sampling; no fabricated points in occluded or ambiguous areas', 'Photometric residual is not measurement uncertainty']
  };
}
function rd8TrackFrame(f, g, regions, radius = 20) {
  if (f.width !== g.width || f.height !== g.height) throw Error('Tracking frame dimensions changed');
  const w = f.width,
    h = f.height;
  const output = [];
  for (const reg of regions) {
    const [x, y, r] = reg;
    const ix = Math.round(x),
      iy = Math.round(y);
    if (ix - r < 0 || iy - r < 0 || ix + r >= w || iy + r >= h) {
      output.push(null);
      continue;
    }
    let template = [];
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) template.push(f.gray[(iy + j) * w + ix + i]);
    const mean = template.reduce((s, v) => s + v, 0) / template.length;
    template = template.map(v => v - mean);
    const norm = Math.hypot(...template);
    if (norm < 5) {
      output.push(null);
      continue;
    }
    let best = -2,
      second = -2,
      bx = 0,
      by = 0;
    const scores = [];
    for (let yy = Math.max(r, iy - radius); yy <= Math.min(h - r - 1, iy + radius); yy++) for (let xx = Math.max(r, ix - radius); xx <= Math.min(w - r - 1, ix + radius); xx++) {
      let sum = 0,
        sq = 0,
        dot = 0,
        k = 0;
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        const v = g.gray[(yy + j) * w + xx + i];
        sum += v;
        sq += v * v;
        dot += template[k++] * v;
      }
      const den = norm * Math.sqrt(Math.max(0, sq - sum * sum / template.length));
      if (den <= 1) continue;
      const score = dot / den;
      scores.push([xx, yy, score]);
      if (score > best) {
        best = score;
        bx = xx;
        by = yy;
      }
    }
    for (const [xx, yy, s] of scores) if (Math.hypot(xx - bx, yy - by) > 2) second = Math.max(second, s);
    output.push(best >= .8 && best - second >= .035 ? {
      x: bx,
      y: by,
      score: best
    } : null);
  }
  return output;
}
function rd8PoseFromControl(a) {
  const fx = rdPositive(a.fx, 'fx'),
    fy = rdPositive(a.fy, 'fy'),
    cx = rdNum(a.cx),
    cy = rdNum(a.cy),
    pairs = rdArray(a.controlPoints, 6, 100, '3D controls').map(p => ({
      world: rdVector(p.worldMeters, 3),
      pixel: rdVector(p.pixel, 2)
    }));
  const rot = v => {
    const [x, y, z] = v,
      th = Math.hypot(x, y, z),
      A = th < 1e-8 ? 1 - th * th / 6 : Math.sin(th) / th,
      B = th < 1e-8 ? .5 - th * th / 24 : (1 - Math.cos(th)) / (th * th);
    return [[1 - B * (y * y + z * z), B * x * y - A * z, B * x * z + A * y], [B * y * x + A * z, 1 - B * (x * x + z * z), B * y * z - A * x], [B * z * x - A * y, B * z * y + A * x, 1 - B * (x * x + y * y)]];
  };
  const project = (p, v) => {
    const R = rot(v.slice(0, 3)),
      q = R.map((row, i) => rdDot(row, p) + v[i + 3]);
    if (q[2] <= 1e-7) throw Error('Control point behind camera');
    return [fx * q[0] / q[2] + cx, fy * q[1] / q[2] + cy];
  };
  const center = [0, 1, 2].map(j => pairs.reduce((z, p) => z + p.world[j], 0) / pairs.length),
    delta = pairs.map(p => p.world.map((x, j) => x - center[j])),
    cov = [0, 1, 2].map(i => [0, 1, 2].map(j => delta.reduce((sum, r) => sum + r[i] * r[j], 0)));
  try {
    rdSolve(cov, [1, 1, 1]);
  } catch {
    throw Error('Require non-coplanar 3D control points for this pose method');
  }
  let v = rdVector(a.initialWorldToCamera, 6, 'initial pose [rotation vector radians, translation metres]');
  const residual = v => pairs.flatMap(p => project(p.world, v).map((u, i) => u - p.pixel[i]));
  let e = residual(v),
    loss = rdDot(e, e),
    lambda = 1e-3,
    iterations = 0;
  for (; iterations < 80; iterations++) {
    const cols = v.map((x, j) => {
      const step = 1e-6 * Math.max(1, Math.abs(x)),
        q = v.slice();
      q[j] += step;
      const b = residual(q);
      return b.map((u, i) => (u - e[i]) / step);
    });
    const H = cols.map((c, i) => cols.map((d, j) => rdDot(c, d) + (i === j ? lambda * Math.max(1, rdDot(c, c)) : 0))),
      rhs = cols.map(c => -rdDot(c, e));
    let step;
    try {
      step = rdSolve(H, rhs);
    } catch {
      lambda *= 10;
      continue;
    }
    const q = v.map((x, i) => x + step[i]);
    try {
      const ne = residual(q),
        nl = rdDot(ne, ne);
      if (nl < loss) {
        v = q;
        e = ne;
        loss = nl;
        lambda = Math.max(1e-12, lambda / 3);
        if (Math.hypot(...step) < 1e-9) break;
      } else lambda *= 10;
    } catch {
      lambda *= 10;
    }
    if (lambda > 1e12) break;
  }
  const R = rot(v.slice(0, 3)),
    rotation = R[0].map((_, i) => R.map(row => row[i])),
    origin = rotation.map(row => -rdDot(row, v.slice(3))),
    rmse = Math.sqrt(loss / pairs.length);
  return {
    rotation,
    origin,
    worldToCamera: v,
    reprojectionRMSEPixels: rmse,
    iterations,
    controlCount: pairs.length,
    limitations: ['Local calibrated pose refinement requires approximate initial pose and known 3D controls; not blind pose recovery', 'Degenerate controls or poor initial pose may fail; inspect residual and independently validate calibration']
  };
}
async function rd8Hash(a) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await a.blob.arrayBuffer()))).map(x => x.toString(16).padStart(2, '0')).join('');
}
function rd8Get(id, c, choices, packet) {
  const a = choices.find(x => x.id === id && x.blob && !x.deleted);
  if (!a || !c.evidenceIds.includes(id) || !packet.evidence.some(e => e.id === id)) throw Error('Original evidence must be selected and explicitly linked');
  return a;
}
async function rd8Asset(c, choices, packet) {
  const a = c.args,
    first = rd8Get(a.assetId, c, choices, packet);
  if (c.tool === 'asset.stereo') {
    if (a.rectified !== true) throw Error('Explicit independently established stereo rectification required');
    const second = rd8Get(a.secondAssetId, c, choices, packet),
      f = await rd7Frame(first, a.timeSeconds, 480),
      g = await rd7Frame(second, a.secondTimeSeconds, 480);
    if (f.width !== g.width || f.height !== g.height || f.originalWidth !== g.originalWidth || f.originalHeight !== g.originalHeight) throw Error('Stereo images must have identical original and decoded dimensions');
    const sx = f.width / f.originalWidth,
      sy = f.height / f.originalHeight;
    return {
      ...rd8Stereo({
        ...a,
        width: f.width,
        height: f.height,
        left: f.gray,
        right: g.gray,
        fx: a.fx * sx,
        fy: a.fy * sy,
        cx: a.cx * sx,
        cy: a.cy * sy
      }),
      pixelScale: [sx, sy],
      provenance: {
        sourceAssetIds: [first.id, second.id],
        sha256: [await rd8Hash(first), await rd8Hash(second)],
        mediaTimes: [f.time, g.time]
      }
    };
  }
  if (c.tool === 'asset.trackRegions') {
    if (!/^video\//.test(first.type || first.blob.type)) throw Error('Video required');
    const start = rdNum(a.startSeconds),
      end = rdNum(a.endSeconds),
      count = rd7Int(a.samples ?? 20, 2, 100, 'samples');
    if (start < 0 || end <= start) throw Error('Invalid time interval');
    const f0 = await rd7Frame(first, start, 480),
      sx = f0.width / f0.originalWidth,
      sy = f0.height / f0.originalHeight,
      regions = rdArray(a.regions, 1, 8, 'regions').map(p => {
        const [x, y, r] = rdVector(p, 3);
        return [Math.round(x * sx), Math.round(y * sy), rd7Int(Math.round(r * Math.min(sx, sy)), 2, 10, 'scaled patch radius')];
      });
    if (regions.some(([x, y, r]) => x - r < 0 || y - r < 0 || x + r >= f0.width || y + r >= f0.height)) throw Error('Initial tracking region outside image');
    let last = f0,
      active = regions.map(() => true),
      positions = regions.map(p => p.slice()),
      frames = [{
        time: f0.time,
        tracks: positions.map((p, i) => ({
          id: i,
          pixel: [p[0] / sx, p[1] / sy],
          score: null
        }))
      }];
    for (let k = 1; k < count; k++) {
      const f = await rd7Frame(first, start + (end - start) * k / (count - 1), 480),
        matches = rd8TrackFrame(last, f, positions, rd7Int(a.searchRadius ?? 16, 2, 30, 'search radius'));
      frames.push({
        time: f.time,
        tracks: matches.map((m, i) => {
          if (!active[i] || !m) {
            active[i] = false;
            return {
              id: i,
              pixel: null,
              score: null
            };
          }
          positions[i] = [m.x, m.y, positions[i][2]];
          return {
            id: i,
            pixel: [m.x / sx, m.y / sy],
            score: m.score
          };
        })
      });
      last = f;
      await new Promise(r => setTimeout(r, 0));
      if (!active.some(Boolean)) break;
    }
    return {
      tracks: frames,
      retainedFrames: frames.length,
      provenance: {
        sourceAssetId: first.id,
        sha256: await rd8Hash(first)
      },
      limitations: ['Region-based tracking, not semantic recognition; lost tracks remain unknown', 'Browser media time, not validated native frame timestamp; uncompensated pixels']
    };
  }
  throw Error('Unknown multimodal asset tool');
}
rd7Register('vision.refinePose', 'Calibrated camera pose refinement from known 3D control points and approximate pose; outputs camera-to-world rotation and origin', {
  fx: 800,
  fy: 800,
  cx: 320,
  cy: 240,
  controlPoints: [{
    worldMeters: [0, 0, 2],
    pixel: [320, 240]
  }, {
    worldMeters: [1, 0, 2],
    pixel: [720, 240]
  }, {
    worldMeters: [0, 1, 2],
    pixel: [320, 640]
  }, {
    worldMeters: [0, 0, 3],
    pixel: [320, 240]
  }, {
    worldMeters: [1, 0, 3],
    pixel: [586.6666666667, 240]
  }, {
    worldMeters: [0, 1, 3],
    pixel: [320, 506.6666666667]
  }],
  initialWorldToCamera: [0, 0, 0, 0, 0, 0]
}, rd8PoseFromControl);
rd7Register('asset.stereo', 'Rectified calibrated stereo semi-dense metric reconstruction. Intrinsics in original pixels; disparity search in downsampled pixels. Requires known baseline and validated rectification.', {
  assetId: 'left',
  secondAssetId: 'right',
  rectified: true,
  fx: 800,
  fy: 800,
  cx: 320,
  cy: 240,
  baselineMeters: .1,
  maxDisparity: 32,
  stride: 6
}, () => {
  throw Error('Requires linked originals');
});
rd7Register('asset.trackRegions', 'Track up to eight selected or AI-localized textured regions in a video. Original image pixel center x,y and patch half-width; lost tracks explicitly missing.', {
  assetId: 'video',
  startSeconds: 0,
  endSeconds: 2,
  samples: 20,
  regions: [[100, 100, 8]],
  searchRadius: 16
}, () => {
  throw Error('Requires linked original');
});
