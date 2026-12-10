// Machine-readable scientific contracts including unit, dimensional and coordinate-frame rules.
const rdPairSchema = {
  type: 'array', minItems: 2, maxItems: 5000,
  items: {type: 'array', minItems: 2, maxItems: 2, items: {type: 'number'}}
};
const rdObjectSchema = (properties, required = Object.keys(properties)) => ({type: 'object', properties, required});

const rdContracts = {
  'asset.series': {
    version: 2,
    inputSchema: rdObjectSchema({
      assetId: {type: 'string'},
      xColumn: {type: 'integer', minimum: 0},
      yColumn: {type: 'integer', minimum: 0},
      delimiter: {enum: [',', ';', '\t']},
      xUnit: {type: 'string'},
      yUnit: {type: 'string'}
    }, ['assetId', 'xColumn', 'yColumn']),
    outputSchema: rdObjectSchema({pairs: rdPairSchema, seriesMetadata: {type: 'object'}, provenance: {type: 'object'}}),
    units: 'Explicitly parsed from column headers or caller declaration; undeclared units stay explicitly unknown.',
    coordinateFrame: 'Local table frame unless calibrated frame is explicitly supplied.',
    preconditions: 'Selected original delimited table with distinct columns.',
    assumptions: 'One observation per numeric row. Incomplete numeric pairs are excluded and counted.',
    applicability: 'Read paired numeric observations in file order.',
    budget: '10 MiB, 2–5000 valid rows',
    failure: 'Missing original, invalid columns or row count.',
    verification: 'SHA-256 of original bytes, original data-row indexes and excluded count.'
  },
  'data.analyze': {
    version: 2,
    inputSchema: rdObjectSchema({pairs: rdPairSchema}),
    outputSchema: rdObjectSchema({n: {type: 'integer'}, slope: {type: 'number'}, intercept: {type: 'number'}, rmse: {type: 'number'}}),
    boundary: {
      seriesArg: 'pairs',
      acceptUnknownUnits: true,
      deriveOutputUnits: (meta) => {
        const ux = rdParseUnit(meta?.x?.unit);
        const uy = rdParseUnit(meta?.y?.unit);
        return {
          x: ux.status === 'declared' ? ux.symbol : 'unknown',
          y: uy.status === 'declared' ? uy.symbol : 'unknown',
          slope: rdCombineUnits(uy, ux, 'div').symbol || 'unknown',
          intercept: uy.status === 'declared' ? uy.symbol : 'unknown',
          integral: rdCombineUnits(uy, ux, 'mul').symbol || 'unknown',
          derivativeY: rdCombineUnits(uy, ux, 'div').symbol || 'unknown'
        };
      }
    },
    units: 'Derived from input series units (slope y/x, intercept y, integral y*x); unknown when either input unit is unknown.',
    preconditions: 'At least 3 finite [x, y] pairs with non-constant x.',
    assumptions: 'Linear regression is descriptive; finite differences require distinct sorted x.',
    applicability: 'General paired numeric series.',
    budget: '3–5000 pairs, linear time.',
    failure: 'Constant x, nonfinite values, or fewer than 3 pairs.',
    verification: 'Unit propagation checked at graph boundary; analytical linear/quadratic references.'
  },
  'data.resample': {
    version: 2,
    inputSchema: rdObjectSchema({
      rows: rdPairSchema,
      stepSeconds: {type: 'number'},
      maxGapSeconds: {type: 'number'}
    }, ['rows', 'stepSeconds']),
    outputSchema: rdObjectSchema({columns: {type: 'array'}, rows: {type: 'array'}, missing: {type: 'integer'}}),
    boundary: {
      seriesArg: 'rows',
      requireXDimension: [0, 0, 1, 0, 0, 0, 0], // Time [T]
      convertXToUnit: 's',
      rejectUncalibratedPixelX: true,
      acceptUnknownUnits: true,
      deriveOutputUnits: (meta) => ({
        x: 's',
        y: meta?.y?.status === 'declared' ? meta.y.unit : 'unknown'
      })
    },
    units: 'Independent axis must have time dimension [T] (auto-converted to seconds when compatible, e.g. ms -> s) or be explicitly unknown; non-time axes are rejected.',
    preconditions: 'Strictly increasing time coordinates and positive stepSeconds.',
    assumptions: 'Linear interpolation within maxGapSeconds; no extrapolation or anti-alias filtering.',
    applicability: 'Uniform resampling of scalar time series.',
    budget: '2–5000 input rows, max 5000 output samples.',
    failure: 'Non-time declared x-unit, non-increasing times, or budget exceeded.',
    verification: 'Dimensional boundary check + exact linear interpolation tests.'
  },
  'data.densityMoments': {
    version: 2,
    requiresCompleteSeries: true,
    inputSchema: rdObjectSchema({pairs: rdPairSchema}),
    outputSchema: rdObjectSchema({integral: {type: 'number'}, mean: {type: 'number'}, variance: {type: 'number'}, standardDeviation: {type: 'number'}, rows: rdPairSchema}),
    boundary: {
      seriesArg: 'pairs',
      acceptUnknownUnits: true,
      deriveOutputUnits: (meta) => {
        const ux = rdParseUnit(meta?.x?.unit);
        const uy = rdParseUnit(meta?.y?.unit);
        return {
          coordinate: ux.status === 'declared' ? ux.symbol : 'unknown',
          integral: rdCombineUnits(ux, uy, 'mul').symbol || 'unknown',
          mean: ux.status === 'declared' ? ux.symbol : 'unknown',
          variance: ux.status === 'declared' ? rdCombineUnits(ux, ux, 'mul').symbol : 'unknown',
          standardDeviation: ux.status === 'declared' ? ux.symbol : 'unknown'
        };
      }
    },
    units: 'For coordinate U and ordinate V, integral U·V, mean U, variance U², normalized density 1/U.',
    assumptions: 'Explicit continuous-density interpretation. Linear interpolation on each interval.',
    applicability: 'Conditional moments over the finite sampled support.',
    preconditions: 'Strictly increasing coordinates, nonnegative ordinates and positive area. Resolve missing samples before use.',
    budget: '2–5000 knots, linear time and space.',
    failure: 'Invalid grid or unrepresentable moments.',
    verification: 'Finite outputs, positive integrated mass. Analytical triangular and uniform references in tests.'
  },
  'units.convert': {
    version: 1,
    inputSchema: rdObjectSchema({from: {type: 'string'}, to: {type: 'string'}}, ['from', 'to']),
    outputSchema: rdObjectSchema({from: {type: 'string'}, to: {type: 'string'}}),
    units: 'SI base/derived units, prefixes, affine temperatures (degC/degF/K), and explicit pixel-space separation.',
    preconditions: 'Compatible physical dimensions; pixel-to-meter requires calibration.',
    assumptions: 'Exact SI scale factors.',
    applicability: 'Scalar or array unit conversions.',
    budget: 'Up to 5000 values.',
    failure: 'Incompatible dimensions or undeclared units.',
    verification: 'Round-trip and dimensional rejection tests.'
  },
  'frame.transform': {
    version: 1,
    inputSchema: rdObjectSchema({fromFrame: {type: 'object'}, toFrame: {type: 'object'}, points: {type: 'array'}}, ['fromFrame', 'toFrame', 'points']),
    outputSchema: rdObjectSchema({points: {type: 'array'}, unit: {type: 'string'}}),
    units: 'Length units in calibrated 3D right-handed frames.',
    preconditions: 'Both frames calibrated, orthonormal right-handed rotations, common parent frame.',
    assumptions: 'Rigid transformation without scale distortion.',
    applicability: '3D point transformations across calibrated frames.',
    budget: 'Up to 5000 3D points.',
    failure: 'Uncalibrated frame, image frame, non-orthonormal rotation, or mismatched parent frame.',
    verification: 'Inversion identity, origin-shift, and uncalibrated rejection tests.'
  },
  'scene.create': {
    version: 1,
    inputSchema: rdObjectSchema({description: {type: 'string'}, scene: {type: 'object'}}, []),
    outputSchema: rdObjectSchema({scene: {type: 'object'}}),
    units: 'SI metric world frame (m, kg, s, N, J).',
    preconditions: 'Structured scene specification or natural-language physical description.',
    assumptions: 'Generated properties not grounded in evidence are explicitly tagged assumed or unknown.',
    applicability: 'Reality Creation into editable rdbg.scene.v1 physical environments.',
    budget: 'Up to 64 entities and 64 constraints.',
    failure: 'Invalid geometry, nonpositive mass, or unparseable specification.',
    verification: 'Schema validation and epistemic provenance checks.'
  },
  'scene.fromReconstruction': {
    version: 1,
    inputSchema: rdObjectSchema({points: {type: 'array'}}, ['points']),
    outputSchema: rdObjectSchema({scene: {type: 'object'}}),
    units: 'Metric meters when calibrated; explicitly marked uncalibrated/relative otherwise.',
    preconditions: '3D point cloud or mesh from stereo/multiview reconstruction.',
    assumptions: 'Material properties are marked unknown unless independently supplied.',
    applicability: 'Convert Reality Reconstruction outputs into editable physical scene objects.',
    budget: 'Up to 15000 points.',
    failure: 'Empty or malformed point set.',
    verification: 'Coordinate frame preservation and epistemic status tests.'
  },
  'scene.simulate': {
    version: 1,
    inputSchema: rdObjectSchema({scene: {type: 'object'}, durationSeconds: {type: 'number'}}, ['scene', 'durationSeconds']),
    outputSchema: rdObjectSchema({temporalStates: {type: 'array'}, diagnostics: {type: 'object'}}),
    units: 'SI units (m, m/s, s, J).',
    preconditions: 'Valid rdbg.scene.v1 scene with positive duration and step size.',
    assumptions: 'Classical Newtonian rigid-particle / constraint dynamics with explicit contact/spring/drag laws.',
    applicability: 'Deterministic simulation of created or reconstructed scenes.',
    budget: 'Up to 5000 integration steps, 64 entities.',
    failure: 'Unstable step size, nonfinite state, or budget exceeded.',
    verification: 'Analytical free-fall, harmonic oscillator, and energy conservation benchmarks.'
  },
  'circuit.solveDC': {
    version: 1,
    inputSchema: rdObjectSchema({components: {type: 'array'}}, ['components']),
    outputSchema: rdObjectSchema({nodeVoltages: {type: 'object'}, branchCurrents: {type: 'object'}, kclMaxResidualAmps: {type: 'number'}}),
    units: 'SI electrical units (V, A, Ohm, W).',
    preconditions: 'Connected netlist with explicit ground node "0" and valid positive R values.',
    assumptions: 'Lumped-element Kirchhoff laws; Shockley diode model for nonlinear elements.',
    applicability: 'Arbitrary linear and diode DC circuits via Modified Nodal Analysis.',
    budget: 'Up to 64 nodes/sources, 100 Newton-Raphson iterations.',
    failure: 'Missing ground, floating node, voltage-source loop, or non-convergence.',
    verification: 'KCL residual check at every non-ground node + analytical divider/bridge/diode tests.'
  },
  'circuit.solveAC': {
    version: 1,
    inputSchema: rdObjectSchema({components: {type: 'array'}, frequenciesHz: {type: 'array'}}, ['components', 'frequenciesHz']),
    outputSchema: rdObjectSchema({frequenciesHz: {type: 'array'}, nodes: {type: 'object'}}),
    units: 'Hz, V (magnitude), dB, degrees (phase).',
    preconditions: 'Linear RLC/source netlist with ground node "0" and positive frequencies.',
    assumptions: 'Small-signal sinusoidal steady-state phasor analysis.',
    applicability: 'Frequency response and Bode analysis of arbitrary RLC networks.',
    budget: 'Up to 256 frequency points, 48 MNA unknowns.',
    failure: 'Missing ground, singular impedance matrix, or nonpositive frequency.',
    verification: 'Analytical RC/RLC cutoff frequency and phase benchmarks.'
  },
  'circuit.solveTransient': {
    version: 1,
    inputSchema: rdObjectSchema({components: {type: 'array'}, durationSeconds: {type: 'number'}, stepSeconds: {type: 'number'}}, ['components', 'durationSeconds', 'stepSeconds']),
    outputSchema: rdObjectSchema({columns: {type: 'array'}, rows: {type: 'array'}}),
    units: 's, V, A.',
    preconditions: 'Valid netlist with ground node "0", positive duration and stepSeconds.',
    assumptions: 'Implicit Backward Euler / Trapezoidal companion models for capacitors and inductors.',
    applicability: 'Time-domain transient simulation of arbitrary RLC/diode circuits.',
    budget: 'Up to 2000 time steps.',
    failure: 'Singular matrix, missing ground, or step budget exceeded.',
    verification: 'Analytical RC step response and RLC damped oscillation benchmarks.'
  },
  'diagnose.discrepancy': {
    version: 1,
    inputSchema: rdObjectSchema({observed: rdPairSchema, expected: rdPairSchema}, ['observed', 'expected']),
    outputSchema: rdObjectSchema({hypotheses: {type: 'array'}, recommendedMeasurement: {type: 'object'}}),
    units: 'Inherited from observed and expected series.',
    preconditions: 'Aligned or overlapping [x, y] observed and expected series (at least 6 points).',
    assumptions: 'Compares offset, scale, linear drift, and lag/damping discrepancy families with parsimony.',
    applicability: 'Generalized discrepancy diagnosis without a hardcoded fault catalog.',
    budget: '6–5000 points.',
    failure: 'Insufficient overlap or nonfinite values.',
    verification: 'Randomized discrepancy injection and ambiguity detection tests.'
  }
};

const rdCallProtocol = {
  schema: 'rdbg.call-graph.v1', maxCalls: 6,
  description: 'Optionally name a call with id. Inside another call’s args use {"$from":"id","path":["field",0]} for a value from its result. References are scoped to this reply. Put explicit source asset IDs on asset calls. A failed parent blocks its descendants. Dimensional and coordinate-frame contracts are checked across graph edges; undeclared units remain explicitly unknown.'
};

function rdCatalog() {
  return rdToolCatalog().map(tool => ({
    ...tool,
    contract: rdContracts[tool.id] || {version: '10.6', coverage: 'legacy runtime validation; inspect description and example'}
  }));
}
