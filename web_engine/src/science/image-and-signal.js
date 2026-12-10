const visualTools = {
  measure: {
    id: 'vision.measure.v2',
    inputSchema: {
      type: 'object',
      required: ['points'],
      properties: {
        points: {
          type: 'array',
          minItems: 2,
          maxItems: 3,
          items: {
            type: 'array',
            minItems: 2,
            maxItems: 2,
            items: {
              type: 'number'
            }
          }
        },
        calibration: {
          type: ['object', 'null']
        }
      }
    },
    run: ({
      points,
      calibration = null
    }) => {
      if (!Array.isArray(points) || ![2, 3].includes(points.length) || points.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) throw Error('Two or three finite pixel points required');
      const dx = points[1][0] - points[0][0];
      const dy = points[1][1] - points[0][1];
      const distancePixels = Math.hypot(dx, dy);
      let distanceMeters = null,
        method = 'pixels';
      let z1 = null,
        z2 = null;
      if (calibration && typeof calibration === 'object') {
        if (calibration.method === 'user scale' && Number.isFinite(calibration.metersPerPixel) && calibration.metersPerPixel > 0) {
          distanceMeters = distancePixels * calibration.metersPerPixel;
          method = 'user scale (frontoparallel plane)';
        } else if (calibration.method === 'calibrated pinhole' && Number.isFinite(calibration.focalPxX) && Number.isFinite(calibration.focalPxY) && calibration.focalPxX > 0 && calibration.focalPxY > 0) {
          const cx = calibration.cx ?? 0;
          const cy = calibration.cy ?? 0;
          const fx = calibration.focalPxX;
          const fy = calibration.focalPxY;
          z1 = calibration.depth1 ?? calibration.depthMeters;
          z2 = calibration.depth2 ?? calibration.depthMeters;
          if (Number.isFinite(z1) && Number.isFinite(z2) && z1 > 0 && z2 > 0 && Number.isFinite(cx) && Number.isFinite(cy)) {
            const X1 = (points[0][0] - cx) * z1 / fx;
            const Y1 = (points[0][1] - cy) * z1 / fy;
            const X2 = (points[1][0] - cx) * z2 / fx;
            const Y2 = (points[1][1] - cy) * z2 / fy;
            distanceMeters = Math.hypot(X2 - X1, Y2 - Y1, z2 - z1);
            method = '3D back-projection';
          }
        }
      }
      let angleDegrees = null;
      if (points.length === 3) {
        const a = points[0].map((v, i) => v - points[1][i]),
          b = points[2].map((v, i) => v - points[1][i]);
        if (Math.hypot(...a) && Math.hypot(...b)) angleDegrees = Math.atan2(Math.abs(a[0] * b[1] - a[1] * b[0]), a[0] * b[0] + a[1] * b[1]) * 180 / Math.PI;
      }
      return {
        distancePixels,
        distanceMeters,
        method,
        angleDegrees,
        uncertainty: null,
        coordinateSystem: 'decoded image pixels; origin top left',
        limitations: ['Lens distortion assumed corrected or negligible', distanceMeters === null ? 'Scale unknown, physical measurement unavailable' : 'Requires independent validation of assumed depth/scale', 'Uncertainty not quantified']
      };
    }
  }
};
function nccMatch(tData, tW, tH, sData, sW, sH) {
  let maxNcc = -Infinity,
    bestX = 0,
    bestY = 0;
  let tSum = 0,
    tSqSum = 0,
    count = 0;
  for (let ty = 0; ty < tH; ty += 2) {
    for (let tx = 0; tx < tW; tx += 2) {
      const v = tData[ty * tW + tx];
      tSum += v;
      tSqSum += v * v;
      count++;
    }
  }
  if (count === 0) return {
    x: 0,
    y: 0,
    score: 0
  };
  const tMean = tSum / count;
  const tStd = Math.sqrt(Math.max(0, tSqSum - count * tMean * tMean));
  if (tStd === 0) return {
    x: 0,
    y: 0,
    score: 0
  };
  for (let y = 0; y <= sH - tH; y += 2) {
    for (let x = 0; x <= sW - tW; x += 2) {
      let iSum = 0,
        iSqSum = 0;
      for (let ty = 0; ty < tH; ty += 2) {
        for (let tx = 0; tx < tW; tx += 2) {
          const sVal = sData[(y + ty) * sW + (x + tx)];
          iSum += sVal;
          iSqSum += sVal * sVal;
        }
      }
      const iMean = iSum / count;
      const iStd = Math.sqrt(Math.max(0, iSqSum - count * iMean * iMean));
      if (iStd <= 0) continue;
      let ncc = 0;
      for (let ty = 0; ty < tH; ty += 2) {
        for (let tx = 0; tx < tW; tx += 2) {
          const sVal = sData[(y + ty) * sW + (x + tx)];
          const tVal = tData[ty * tW + tx];
          ncc += (sVal - iMean) * (tVal - tMean);
        }
      }
      ncc /= iStd * tStd;
      if (ncc > maxNcc) {
        maxNcc = ncc;
        bestX = x;
        bestY = y;
      }
    }
  }
  return {
    x: bestX,
    y: bestY,
    score: maxNcc
  };
}
function computeFFT(real, imag) {
  let n = real.length;
  for (let j = 0, i = 0; i < n; i++) {
    if (j > i) {
      let t = real[j];
      real[j] = real[i];
      real[i] = t;
      t = imag[j];
      imag[j] = imag[i];
      imag[i] = t;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const wReal = Math.cos(-2 * Math.PI / size);
    const wImag = Math.sin(-2 * Math.PI / size);
    for (let i2 = 0; i2 < n; i2 += size) {
      let wr = 1,
        wi = 0;
      for (let j = 0; j < half; j++) {
        const k = i2 + j + half;
        const tr = wr * real[k] - wi * imag[k];
        const ti = wr * imag[k] + wi * real[k];
        real[k] = real[i2 + j] - tr;
        imag[k] = imag[i2 + j] - ti;
        real[i2 + j] += tr;
        imag[i2 + j] += ti;
        const nextWr = wr * wReal - wi * wImag;
        const nextWi = wr * wImag + wi * wReal;
        wr = nextWr;
        wi = nextWi;
      }
    }
  }
  return {
    real,
    imag
  };
}
