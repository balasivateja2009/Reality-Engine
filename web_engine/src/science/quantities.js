// Universal scientific quantity, dimensional analysis, unit conversion and coordinate-frame engine.
// Dimension vector order: [L, M, T, I, Theta, N, J] (SI base dimensions).
const rdDimNames = ['L', 'M', 'T', 'I', 'Theta', 'N', 'J'];
const rdZeroDim = () => [0, 0, 0, 0, 0, 0, 0];

const rdUnitBase = {
  // Dimensionless & angles
  '1': { dim: [0,0,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'dimensionless': { dim: [0,0,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'rad': { dim: [0,0,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'deg': { dim: [0,0,0,0,0,0,0], scale: Math.PI / 180, offset: 0, kind: 'si' },
  '°': { dim: [0,0,0,0,0,0,0], scale: Math.PI / 180, offset: 0, kind: 'si' },
  '%': { dim: [0,0,0,0,0,0,0], scale: 0.01, offset: 0, kind: 'si' },
  // Pixels (explicitly uncalibrated image space — NOT physical length L)
  'px': { dim: null, scale: 1, offset: 0, kind: 'pixel', calibrated: false },
  'pixel': { dim: null, scale: 1, offset: 0, kind: 'pixel', calibrated: false },
  'pixels': { dim: null, scale: 1, offset: 0, kind: 'pixel', calibrated: false },
  // Length
  'm': { dim: [1,0,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'meter': { dim: [1,0,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'meters': { dim: [1,0,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'metre': { dim: [1,0,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'metres': { dim: [1,0,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'in': { dim: [1,0,0,0,0,0,0], scale: 0.0254, offset: 0, kind: 'si' },
  'ft': { dim: [1,0,0,0,0,0,0], scale: 0.3048, offset: 0, kind: 'si' },
  // Mass
  'g': { dim: [0,1,0,0,0,0,0], scale: 1e-3, offset: 0, kind: 'si' },
  'kg': { dim: [0,1,0,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  // Time
  's': { dim: [0,0,1,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'sec': { dim: [0,0,1,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'second': { dim: [0,0,1,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'seconds': { dim: [0,0,1,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'min': { dim: [0,0,1,0,0,0,0], scale: 60, offset: 0, kind: 'si' },
  'h': { dim: [0,0,1,0,0,0,0], scale: 3600, offset: 0, kind: 'si' },
  'hr': { dim: [0,0,1,0,0,0,0], scale: 3600, offset: 0, kind: 'si' },
  // Electric current & EM
  'A': { dim: [0,0,0,1,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'amp': { dim: [0,0,0,1,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'C': { dim: [0,0,1,1,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'V': { dim: [2,1,-3,-1,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'volt': { dim: [2,1,-3,-1,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'volts': { dim: [2,1,-3,-1,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'Ohm': { dim: [2,1,-3,-2,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'ohm': { dim: [2,1,-3,-2,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'Ω': { dim: [2,1,-3,-2,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'F': { dim: [-2,-1,4,2,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'H': { dim: [2,1,-2,-2,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'S': { dim: [-2,-1,3,2,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'T': { dim: [0,1,-2,-1,0,0,0], scale: 1, offset: 0, kind: 'si' },
  // Temperature (affine offset supported for degC / C_temp)
  'K': { dim: [0,0,0,0,1,0,0], scale: 1, offset: 0, kind: 'si' },
  'degC': { dim: [0,0,0,0,1,0,0], scale: 1, offset: 273.15, kind: 'si', affine: true },
  '°C': { dim: [0,0,0,0,1,0,0], scale: 1, offset: 273.15, kind: 'si', affine: true },
  'degF': { dim: [0,0,0,0,1,0,0], scale: 5 / 9, offset: 273.15 - 32 * 5 / 9, kind: 'si', affine: true },
  '°F': { dim: [0,0,0,0,1,0,0], scale: 5 / 9, offset: 273.15 - 32 * 5 / 9, kind: 'si', affine: true },
  // Amount & luminous intensity
  'mol': { dim: [0,0,0,0,0,1,0], scale: 1, offset: 0, kind: 'si' },
  'cd': { dim: [0,0,0,0,0,0,1], scale: 1, offset: 0, kind: 'si' },
  // Mechanics & derived
  'Hz': { dim: [0,0,-1,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'hz': { dim: [0,0,-1,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'N': { dim: [1,1,-2,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'Pa': { dim: [-1,1,-2,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'J': { dim: [2,1,-2,0,0,0,0], scale: 1, offset: 0, kind: 'si' },
  'W': { dim: [2,1,-3,0,0,0,0], scale: 1, offset: 0, kind: 'si' }
};

const rdUnitPrefixes = {
  'G': 1e9, 'M': 1e6, 'k': 1e3, 'c': 1e-2, 'd': 1e-1,
  'm': 1e-3, 'u': 1e-6, 'µ': 1e-6, 'μ': 1e-6, 'n': 1e-9, 'p': 1e-12
};

const rdPrefixableUnits = new Set(['m', 'g', 's', 'A', 'V', 'Ohm', 'ohm', 'Ω', 'F', 'H', 'Hz', 'hz', 'N', 'Pa', 'J', 'W', 'C', 'T', 'mol', 'rad']);

function rdLookupAtomicUnit(token) {
  if (Object.hasOwn(rdUnitBase, token)) return rdUnitBase[token];
  if (token.length >= 2) {
    const p = token[0], rest = token.slice(1);
    if (Object.hasOwn(rdUnitPrefixes, p) && rdPrefixableUnits.has(rest) && Object.hasOwn(rdUnitBase, rest)) {
      const b = rdUnitBase[rest];
      return { ...b, scale: b.scale * rdUnitPrefixes[p] };
    }
  }
  return null;
}

function rdParseUnit(raw) {
  if (raw == null || raw === '' || raw === 'unknown') {
    return { status: 'unknown', symbol: null, dim: null, scale: null, offset: 0, kind: 'unknown' };
  }
  const normalized = String(raw).trim()
    .replace(/²/g, '^2').replace(/³/g, '^3').replace(/⁻¹/g, '^-1').replace(/⁻²/g, '^-2')
    .replace(/·/g, '*').replace(/\s+/g, '');
  if (!normalized) return { status: 'unknown', symbol: null, dim: null, scale: null, offset: 0, kind: 'unknown' };

  // Direct atomic match (preserves affine units like degC)
  const direct = rdLookupAtomicUnit(normalized);
  if (direct) {
    return {
      status: 'declared',
      symbol: normalized,
      dim: direct.dim ? direct.dim.slice() : null,
      scale: direct.scale,
      offset: direct.offset || 0,
      affine: !!direct.affine,
      kind: direct.kind,
      calibrated: direct.calibrated !== false
    };
  }

  // Compound unit parser: numerator / denominator segments separated by '*' or '/'
  const parts = normalized.split(/([*/])/);
  let sign = 1;
  const dim = rdZeroDim();
  let scale = 1;
  let hasPixel = false;
  let pixelPower = 0;

  for (let i = 0; i < parts.length; i++) {
    const tok = parts[i];
    if (!tok) continue;
    if (tok === '*') { sign = 1; continue; }
    if (tok === '/') { sign = -1; continue; }
    const m = tok.match(/^([A-Za-zΩ°µμ%]+)(?:\^([+-]?\d+)|([+-]?\d+))?$/);
    if (!m) return { status: 'unknown', symbol: raw, dim: null, scale: null, offset: 0, kind: 'unknown', parseError: 'Unrecognized unit token: ' + tok };
    const baseName = m[1];
    const exp = (m[2] !== undefined ? Number(m[2]) : m[3] !== undefined ? Number(m[3]) : 1) * sign;
    if (!Number.isInteger(exp) || Math.abs(exp) > 8) {
      return { status: 'unknown', symbol: raw, dim: null, scale: null, offset: 0, kind: 'unknown', parseError: 'Invalid exponent in unit' };
    }
    const u = rdLookupAtomicUnit(baseName);
    if (!u || u.affine) {
      return { status: 'unknown', symbol: raw, dim: null, scale: null, offset: 0, kind: 'unknown', parseError: 'Unsupported compound unit: ' + baseName };
    }
    if (u.kind === 'pixel') {
      hasPixel = true;
      pixelPower += exp;
    } else {
      for (let k = 0; k < 7; k++) dim[k] += u.dim[k] * exp;
      scale *= Math.pow(u.scale, exp);
    }
    sign = 1;
  }

  return {
    status: 'declared',
    symbol: normalized,
    dim: hasPixel ? null : dim,
    pixelPower: hasPixel ? pixelPower : 0,
    timePower: dim[2],
    scale,
    offset: 0,
    affine: false,
    kind: hasPixel ? 'pixel' : 'si',
    calibrated: !hasPixel
  };
}

function rdDimsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== 7 || b.length !== 7) return false;
  for (let i = 0; i < 7; i++) if (a[i] !== b[i]) return false;
  return true;
}

function rdCombineUnits(u1, u2, op) {
  if (!u1 || !u2 || u1.status !== 'declared' || u2.status !== 'declared') {
    return { status: 'unknown', symbol: null, dim: null, scale: null, offset: 0, kind: 'unknown' };
  }
  if (u1.affine || u2.affine) {
    return { status: 'unknown', symbol: null, dim: null, scale: null, offset: 0, kind: 'unknown', note: 'Affine unit requires conversion to absolute scale before compounding' };
  }
  const s = op === 'div' ? -1 : 1;
  const sym = op === 'div' ? `${u1.symbol}/(${u2.symbol})` : `${u1.symbol}*${u2.symbol}`;
  if (u1.kind === 'pixel' || u2.kind === 'pixel') {
    return {
      status: 'declared',
      symbol: sym,
      dim: null,
      scale: op === 'div' ? u1.scale / u2.scale : u1.scale * u2.scale,
      offset: 0,
      kind: 'pixel',
      calibrated: false
    };
  }
  const dim = u1.dim.map((v, i) => v + s * u2.dim[i]);
  return {
    status: 'declared',
    symbol: sym,
    dim,
    scale: op === 'div' ? u1.scale / u2.scale : u1.scale * u2.scale,
    offset: 0,
    kind: 'si',
    calibrated: true
  };
}

function rdConvertUnitValue(value, fromRaw, toRaw) {
  rdNum(value, 'value');
  const from = typeof fromRaw === 'string' ? rdParseUnit(fromRaw) : fromRaw;
  const to = typeof toRaw === 'string' ? rdParseUnit(toRaw) : toRaw;
  if (!from || from.status !== 'declared' || !to || to.status !== 'declared') {
    throw Error('Both source and target units must be explicitly declared for conversion');
  }
  if (from.kind === 'pixel' || to.kind === 'pixel') {
    if (from.kind !== to.kind) throw Error('Cannot convert between uncalibrated pixels and physical SI units without spatial calibration');
    if (from.pixelPower !== to.pixelPower || from.timePower !== to.timePower) throw Error('Incompatible pixel-space unit dimensions');
    return rdNum(value * from.scale / to.scale, 'converted value');
  }
  if (!rdDimsEqual(from.dim, to.dim)) {
    throw Error(`Incompatible physical dimensions: cannot convert ${from.symbol} to ${to.symbol}`);
  }
  const siValue = value * from.scale + (from.offset || 0);
  return rdNum((siValue - (to.offset || 0)) / to.scale, 'converted value');
}

// Parse a table column header for an explicitly declared unit without guessing.
// Recognizes patterns like: "time (s)", "distance [cm]", "time_ms", "accel_x_m_s2", "voltage_V".
function rdParseColumnUnit(header) {
  const raw = String(header || '').trim();
  if (!raw) return { column: '', unit: rdParseUnit(null), basis: 'unknown' };

  // 1. Explicit parenthetical or bracketed unit: "position (cm)" or "time [ms]"
  const bracket = raw.match(/[\(\[]([^\(\)\[\]]+)[\)\]]\s*$/);
  if (bracket) {
    const parsed = rdParseUnit(bracket[1].trim());
    if (parsed.status === 'declared') {
      return { column: raw, unit: parsed, basis: 'header-bracket' };
    }
  }

  // 2. Known explicit underscore suffix conventions: _m_s2, _rad_s, _px_s, _ms, _cm, _mm, _s, _m, _V, _A, _Ohm, _Hz, _K, _kg, _N, _J, _W, _Pa
  const compoundSuffix = [
    [/_m_s2$/i, 'm/s^2'],
    [/_m_s$/i, 'm/s'],
    [/_cm_s$/i, 'cm/s'],
    [/_rad_s2$/i, 'rad/s^2'],
    [/_rad_s$/i, 'rad/s'],
    [/_deg_s$/i, 'deg/s'],
    [/_px_s2$/i, 'px/s^2'],
    [/_px_s$/i, 'px/s'],
    [/_px2$/i, 'px^2']
  ];
  for (const [re, sym] of compoundSuffix) {
    if (re.test(raw)) return { column: raw, unit: rdParseUnit(sym), basis: 'header-suffix' };
  }

  const parts = raw.split('_');
  if (parts.length >= 2) {
    const tail = parts[parts.length - 1];
    const explicitSuffixes = new Set(['s', 'ms', 'us', 'min', 'hr', 'm', 'cm', 'mm', 'km', 'kg', 'g', 'mg', 'K', 'degC', 'V', 'mV', 'A', 'mA', 'uA', 'Ohm', 'kOhm', 'Hz', 'kHz', 'MHz', 'N', 'J', 'W', 'Pa', 'rad', 'deg', 'px', 'F', 'uF', 'nF', 'pF', 'H', 'mH']);
    if (explicitSuffixes.has(tail)) {
      const parsed = rdParseUnit(tail);
      if (parsed.status === 'declared') return { column: raw, unit: parsed, basis: 'header-suffix' };
    }
  }

  return { column: raw, unit: rdParseUnit(null), basis: 'unknown' };
}

function rdIsTimeUnit(u) {
  return !!(u && u.status === 'declared' && u.kind === 'si' && rdDimsEqual(u.dim, [0, 0, 1, 0, 0, 0, 0]));
}

function rdQuantity(value, unitStr, opts = {}) {
  const unit = typeof unitStr === 'string' || unitStr == null ? rdParseUnit(unitStr) : unitStr;
  const epistemic = opts.epistemic || 'assumed';
  if (!['measured', 'inferred', 'assumed', 'simulated', 'unknown'].includes(epistemic)) {
    throw Error('Invalid epistemic status: ' + epistemic);
  }
  return {
    schema: 'rdbg.quantity.v1',
    value: value === null || value === undefined ? null : rdNum(value, 'quantity value'),
    unit: unit.symbol,
    dimension: unit.dim,
    unitStatus: unit.status,
    uncertainty: opts.uncertainty == null ? null : rdNum(opts.uncertainty, 'uncertainty'),
    epistemic,
    provenance: opts.provenance || null
  };
}

// Coordinate frame contract & rigid-body 3D transformations
function rdValidateRotation3(R) {
  const M = rdArray(R, 3, 3, 'rotation').map(r => rdVector(r, 3, 'rotation row'));
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (Math.abs(rdDot(M[i], M[j]) - (i === j ? 1 : 0)) > 1e-4) {
        throw Error('Coordinate frame rotation matrix is not orthonormal');
      }
    }
  }
  const det = M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1])
            - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0])
            + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  if (det < 0.999) throw Error('Coordinate frame rotation must be right-handed (det = +1)');
  return M;
}

function rdMakeFrame(spec = {}) {
  const id = typeof spec.id === 'string' && spec.id.trim() ? spec.id.trim() : 'unknown';
  const kind = ['world', 'camera', 'body', 'image', 'local', 'unknown'].includes(spec.kind) ? spec.kind : 'unknown';
  const calibrated = spec.calibrated === true;
  const origin = spec.origin ? rdVector(spec.origin, 3, 'frame origin') : [0, 0, 0];
  const rotation = spec.rotation ? rdValidateRotation3(spec.rotation) : [[1,0,0],[0,1,0],[0,0,1]];
  const unit = rdParseUnit(spec.unit ?? (kind === 'image' ? 'px' : calibrated ? 'm' : null));
  return {
    schema: 'rdbg.frame.v1',
    id,
    kind,
    parentFrameId: spec.parentFrameId || null,
    origin,
    rotation,
    unit: unit.symbol,
    unitStatus: unit.status,
    calibrated,
    epistemic: spec.epistemic || (calibrated ? 'assumed' : 'unknown')
  };
}

function rdTransformPoints3D(a) {
  const fromFrame = rdMakeFrame(a.fromFrame || {});
  const toFrame = rdMakeFrame(a.toFrame || {});
  if (!fromFrame.calibrated || !toFrame.calibrated) {
    throw Error('Cannot transform 3D coordinates across uncalibrated frames; supply explicit calibration');
  }
  if (fromFrame.kind === 'image' || toFrame.kind === 'image') {
    throw Error('2D image pixel frames require camera intrinsics and depth; use vision.backproject or vision.cameraRays');
  }
  const fromUnit = rdParseUnit(fromFrame.unit || 'm');
  const toUnit = rdParseUnit(toFrame.unit || 'm');
  if (!rdDimsEqual(fromUnit.dim, [1,0,0,0,0,0,0]) || !rdDimsEqual(toUnit.dim, [1,0,0,0,0,0,0])) {
    throw Error('3D spatial coordinate frames must have length units');
  }
  // Both frames are expressed relative to a shared world frame (or same parentFrameId)
  if ((fromFrame.parentFrameId || 'world') !== (toFrame.parentFrameId || 'world')) {
    throw Error('Frames do not share a common parent reference frame');
  }
  const pts = rdArray(a.points, 1, 5000, 'points').map(p => rdVector(p, 3, 'point'));
  const Rf = fromFrame.rotation, of = fromFrame.origin;
  const Rt = toFrame.rotation, ot = toFrame.origin;
  const toMeters = fromUnit.scale;
  const fromMeters = 1 / toUnit.scale;
  const transformed = pts.map(p => {
    // p_world (m) = Rf * (p * toMeters) + of * toMeters
    const pm = p.map(v => v * toMeters);
    const om = of.map(v => v * toMeters);
    const world = [0, 1, 2].map(i => rdDot(Rf[i], pm) + om[i]);
    // p_to (m) = Rt^T * (world - ot_m)
    const otm = ot.map(v => v * toUnit.scale);
    const diff = world.map((v, i) => v - otm[i]);
    return [0, 1, 2].map(i => rdNum((Rt[0][i] * diff[0] + Rt[1][i] * diff[1] + Rt[2][i] * diff[2]) * fromMeters));
  });
  return {
    points: transformed,
    fromFrameId: fromFrame.id,
    toFrameId: toFrame.id,
    unit: toUnit.symbol,
    assumptions: ['Both coordinate frames share a calibrated parent reference frame and rigid orthonormal orientations.']
  };
}

rd7Register('units.convert', 'Convert numeric values or series between dimensionally compatible units; rejects incompatible dimensions and uncalibrated pixel-to-meter conversions.', {
  value: 150,
  from: 'cm',
  to: 'm'
}, a => {
  if (Array.isArray(a.values)) {
    const vals = rdArray(a.values, 1, 5000, 'values').map(v => rdConvertUnitValue(v, a.from, a.to));
    return { values: vals, from: a.from, to: a.to, count: vals.length };
  }
  const converted = rdConvertUnitValue(a.value, a.from, a.to);
  return { value: converted, from: a.from, to: a.to };
});

rd7Register('frame.transform', 'Transform 3D points between two calibrated right-handed coordinate frames sharing a parent frame; rejects uncalibrated frames.', {
  fromFrame: { id: 'sensor', kind: 'body', calibrated: true, unit: 'm', origin: [1, 0, 0], rotation: [[1,0,0],[0,1,0],[0,0,1]] },
  toFrame: { id: 'world', kind: 'world', calibrated: true, unit: 'm', origin: [0, 0, 0], rotation: [[1,0,0],[0,1,0],[0,0,1]] },
  points: [[0, 0, 0], [1, 2, 3]]
}, rdTransformPoints3D);
