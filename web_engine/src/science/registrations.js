function rd7Register(id, description, example, run) {
  rdTools[id] = {
    description,
    example,
    run
  };
}
rd7Register('math.fit', 'Damped nonlinear least squares with ordered holdout, convergence and local rank diagnostics; prefer asset.fit for measured data', {
  expression: ['add', ['mul', 'p0', 'x'], 'p1'],
  initial: [1, 0],
  pairs: [[0, 1], [1, 3], [2, 5], [3, 7], [4, 9], [5, 11], [6, 13], [7, 15]]
}, rd7Fit);
rd7Register('math.derivative', 'Symbolic first partial derivative of supported real expression tree; optional numeric evaluation', {
  expression: ['sin', ['pow', 'x', 2]],
  variable: 'x',
  at: {
    x: 1
  }
}, rd7Symbolic);
rd7Register('math.leastSquares', 'Overdetermined linear least squares with QR and residuals', {
  A: [[1, 0], [1, 1], [1, 2]],
  b: [1, 3, 5]
}, rd7LeastSquares);
rd7Register('math.pde1D', 'Explicit 1D advection diffusion reaction PDE with arbitrary expression source and Dirichlet boundaries, CFL check', {
  x0: 0,
  x1: 1,
  t1: .1,
  nodes: 21,
  steps: 100,
  diffusivity: .1,
  initial: ['sin', ['mul', 3.141592653589793, 'x']]
}, rd7PDE);
rd7Register('math.wave1D', '1D wave equation fixed ends with supplied initial displacement and velocity', {
  x0: 0,
  x1: 1,
  t1: 1,
  speed: 1,
  nodes: 51,
  steps: 100,
  initial: ['sin', ['mul', 3.141592653589793, 'x']]
}, rd7Wave);
rd7Register('math.sample', 'Sample a general real expression for plotting or simulation', {
  expression: ['exp', ['neg', 'x']],
  lo: 0,
  hi: 5
}, rd7Sample);
rd7Register('data.verify', 'Compute residual metrics for model and supplied pairs (not direct evidence)', {
  expression: ['mul', 2, 'x'],
  pairs: [[1, 2], [2, 4]]
}, rd7Verify);
rd7Register('vision.cameraRays', 'Calibrated pixels to world rays, camera-to-world rotation and origin', {
  rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  origin: [0, 0, 0],
  fx: 100,
  fy: 100,
  cx: 50,
  cy: 50,
  pixels: [[50, 50]]
}, rd7Pose);
rd7Register('vision.reconstruct', 'Sparse 3D from matched pixels and calibrated camera poses; null for invisible points', {
  cameras: [{
    rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    origin: [0, 0, 0],
    fx: 100,
    fy: 100,
    cx: 50,
    cy: 50
  }, {
    rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    origin: [1, 0, 0],
    fx: 100,
    fy: 100,
    cx: 50,
    cy: 50
  }],
  observations: [[[50, 50], [25, 50]]]
}, rd7Cloud);
for (const [id, desc, ex] of [['asset.fit', 'Fit directly from original numeric table columns; never transcribe observations', {
  expression: ['add', ['mul', 'p0', 'x'], 'p1'],
  initial: [1, 0]
}], ['asset.verify', 'Validate model expression against original table rows', {
  expression: ['mul', 2, 'x']
}], ['asset.verifyODE', 'Integrate ODE and compare a state with original timestamp/value rows; no extrapolation', {
  initial: [1],
  t0: 0,
  t1: 10,
  steps: 500,
  rhs: [['neg', 'y0']],
  stateColumn: 0
}], ['asset.series', 'Read original numeric pairs, row indexes and hash for traceable data', {}]]) rd7Register(id, desc, {
  assetId: 'selected asset id',
  xColumn: 0,
  yColumn: 1,
  ...ex
}, () => {
  throw Error('Requires original asset');
});
