// Text is accepted only as a calibration record. Prose and ambiguous statements
// can be reviewed manually. The record is a supplied assumption, not calibration verification.
function rdStereoCalibration(input) {
  const text = String(input).trim();
  if (text.startsWith('{')) {
    let record;
    try {
      record = JSON.parse(text);
    } catch {
      return null;
    }
    if (record?.schema !== 'rdbg.rectified-stereo.v1' || record.rectified !== true) return null;
    const {
      fx,
      fy,
      cx,
      cy,
      baselineMeters
    } = record;
    if (![fx, fy, cx, cy, baselineMeters].every(Number.isFinite) || Math.min(fx, fy, baselineMeters) <= 0) return null;
    return {
      rectified: true,
      fx,
      fy,
      cx,
      cy,
      baselineMeters
    };
  }
  const numeric = '[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:e[+-]?[0-9]+)?';
  const fields = new Map();
  let rectified = false;
  // Match entire tokens, including units. Refuse arbitrary narrative or trailing qualifiers.
  const tokens = /(?:^|[\s,;:]+)(rectified(?:\s+stereo)?(?:\s*=\s*true)?|fx\s*=\s*fy|fx|fy|cx|cy|baseline)/iy;
  const value = new RegExp('^\\s*=\\s*(' + numeric + ')\\s*(mm|cm|m|px)?(?=$|[\\s,;:])', 'i');
  let index = 0;
  while (index < text.length) {
    tokens.lastIndex = index;
    const token = tokens.exec(text);
    if (!token) return null;
    index = tokens.lastIndex;
    const name = token[1].toLowerCase().replace(/\s/g, '');
    if (name.startsWith('rectified')) {
      if (rectified) return null;
      rectified = true;
      continue;
    }
    const m = text.slice(index).match(value);
    if (!m) return null;
    index += m[0].length;
    const v = Number(m[1]),
      unit = (m[2] || '').toLowerCase();
    if (!Number.isFinite(v)) return null;
    if (name === 'baseline' ? !['m', 'cm', 'mm'].includes(unit) : !['', 'px'].includes(unit)) return null;
    for (const key of name === 'fx=fy' ? ['fx', 'fy'] : [name]) {
      if (fields.has(key)) return null;
      fields.set(key, name === 'baseline' ? v * {
        m: 1,
        cm: .01,
        mm: .001
      }[unit] : v);
    }
  }
  const {
    fx,
    fy,
    cx,
    cy,
    baseline
  } = Object.fromEntries(fields);
  if (!rectified || fields.size !== 5 || !(fx > 0 && fy > 0 && baseline > 0)) return null;
  return {
    rectified: true,
    fx,
    fy,
    cx,
    cy,
    baselineMeters: baseline
  };
}
