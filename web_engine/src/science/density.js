// The declared quantity role determines which integration rule is meaningful.
function rdDensityDeclaration(series, siblings, question) {
  const header = series.columns[1].trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (/^(probability density(?: function)?|pdf)(?:\s*\([^()]*\)|\s*\[[^\[\]]*\])?$/.test(header)) {
    return 'column header';
  }
  // Accept short, affirmative declarations. A mere mention in a question is ambiguous.
  for (const part of String(question).toLowerCase().split(/[.;\n]/)) {
    const match = part.trim().match(/^(the second column|column (\d+)|these values|this series) (?:is|are|represents?|contains?) (?:a |the )?probability density$/);
    if (!match) continue;
    const index = match[1] === 'the second column' ? 1 : Number(match[2]) - 1;
    if (index === series.columnIndex || !Number.isFinite(index) && siblings.length === 1) {
      return 'user declaration';
    }
  }
  return null;
}

// Exact first two moments of a piecewise-linear density on a finite interval.
// On each segment the interpolant is the sum of two triangular densities.
function rdDensityMoments({
  pairs
}) {
  rdArray(pairs, 2, 5000, 'density samples');
  let peak = 0;
  for (const [i, pair] of pairs.entries()) {
    const [x, y] = rdVector(pair, 2, 'coordinate and density');
    if (y < 0 || i && x <= pairs[i - 1][0]) {
      throw Error('Density must be nonnegative on strictly increasing coordinates.');
    }
    peak = Math.max(peak, y);
  }
  if (!peak) throw Error('Density has zero mass.');
  const origin = pairs[0][0];
  const span = rdPositive(pairs.at(-1)[0] - origin, 'coordinate span');
  const segments = [];
  let mass = 0;
  let firstMoment = 0;
  for (let i = 1; i < pairs.length; i++) {
    const [a, left] = pairs[i - 1],
      [b, right] = pairs[i];
    const h = (b - a) / span,
      start = (a - origin) / span;
    const leftMass = 0.5 * h * (left / peak);
    const rightMass = 0.5 * h * (right / peak);
    for (const [weight, center] of [[leftMass, start + h / 3], [rightMass, start + 2 * h / 3]]) {
      segments.push({
        weight,
        center,
        variance: h * h / 18
      });
      mass += weight;
      firstMoment += weight * center;
    }
  }
  const center = firstMoment / rdPositive(mass, 'scaled mass');
  const scaledVariance = segments.reduce((sum, s) => sum + s.weight / mass * (s.variance + (s.center - center) ** 2), 0);
  const standardDeviation = rdPositive(Math.sqrt(scaledVariance) * span, 'standard deviation');
  const integral = rdPositive(peak * mass * span, 'integrated mass');
  return {
    integral,
    mean: rdNum(origin + center * span),
    variance: rdPositive(standardDeviation ** 2, 'variance'),
    standardDeviation,
    rows: pairs.map(([x, y]) => [x, rdNum(y / integral)]),
    columns: ['coordinate', 'normalized_density'],
    assumptions: ['Supplied values are samples of a continuous probability density, linear between adjacent knots.'],
    limitations: ['Moments apply to the normalized density on the supplied interval. Tail mass and measurement uncertainty are unknown.']
  };
}
rd7Register('data.densityMoments', 'Normalize and integrate a declared nonnegative piecewise-linear probability density on its supplied support.', {
  pairs: [[0, 0], [1, 2]]
}, rdDensityMoments);
