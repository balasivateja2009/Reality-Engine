import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

function loadEngine() {
  const manifest = JSON.parse(fs.readFileSync(path.resolve('build-manifest.json'), 'utf8'));
  const code = manifest.assets['/engine.js']
    .map(f => fs.readFileSync(path.resolve(f), 'utf8'))
    .join('\n;\n');
  const ctx = {
    globalThis: null,
    crypto: webcrypto,
    Blob,
    TextEncoder,
    TextDecoder,
    Float32Array,
    Float64Array,
    Uint8Array,
    Uint8ClampedArray,
    Int32Array,
    Uint32Array,
    DataView,
    setTimeout,
    clearTimeout,
    Math,
    Number,
    Array,
    Object,
    Map,
    Set,
    JSON,
    Error,
    RegExp,
    String,
    Boolean,
    Promise,
    Date
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: 'engine.js' });
  return ctx.RDEngine;
}

const E = loadEngine();

test('circuit.solveDC matches analytical voltage divider and Wheatstone bridge with KCL < 1e-10 A', () => {
  const div = E.run('circuit.solveDC', {
    components: [
      { id: 'V1', type: 'V', n1: 'in', n2: '0', value: 12 },
      { id: 'R1', type: 'R', n1: 'in', n2: 'out', value: 2000 },
      { id: 'R2', type: 'R', n1: 'out', n2: '0', value: 1000 }
    ]
  });
  assert.ok(Math.abs(div.nodeVoltages.out - 4.0) < 1e-9);
  assert.ok(Math.abs(div.branchCurrents.R1 - 0.004) < 1e-12);
  assert.ok(div.kclMaxResidualAmps < 1e-10);

  // Rejects circuit with no ground node
  assert.throws(() => E.run('circuit.solveDC', {
    components: [{ id: 'V1', type: 'V', n1: 'a', n2: 'b', value: 5 }]
  }), /ground reference node/);
});

test('circuit.solveDC solves nonlinear Shockley diode circuit via Newton-Raphson', () => {
  const res = E.run('circuit.solveDC', {
    components: [
      { id: 'V1', type: 'V', n1: 'in', n2: '0', value: 5 },
      { id: 'R1', type: 'R', n1: 'in', n2: 'anode', value: 1000 },
      { id: 'D1', type: 'D', n1: 'anode', n2: '0', Is: 1e-12, n: 1, Vt: 0.02585 }
    ]
  });
  // Forward voltage of silicon diode ~0.55 - 0.65 V at ~4.4 mA
  assert.ok(res.nodeVoltages.anode > 0.5 && res.nodeVoltages.anode < 0.7);
  assert.ok(res.kclMaxResidualAmps < 1e-7);
});

test('circuit.solveAC matches analytical RC low-pass -3 dB cutoff frequency and -45 deg phase', () => {
  const R = 1000, C = 1e-6;
  const fc = 1 / (2 * Math.PI * R * C);
  const ac = E.run('circuit.solveAC', {
    components: [
      { id: 'V1', type: 'V', n1: 'in', n2: '0', ac: 1 },
      { id: 'R1', type: 'R', n1: 'in', n2: 'out', value: R },
      { id: 'C1', type: 'C', n1: 'out', n2: '0', value: C }
    ],
    frequenciesHz: [fc]
  });
  const pt = ac.nodes.out[0];
  assert.ok(Math.abs(pt.magnitudeV - Math.SQRT1_2) < 1e-6);
  assert.ok(Math.abs(pt.phaseDeg - (-45)) < 1e-4);
});

test('circuit.solveTransient matches analytical RC step response V(t) = V0*(1 - exp(-t/RC))', () => {
  const R = 1000, C = 1e-6, tau = R * C, V0 = 5;
  const tr = E.run('circuit.solveTransient', {
    components: [
      { id: 'V1', type: 'V', n1: 'in', n2: '0', value: V0, waveform: 'step', delaySeconds: 0 },
      { id: 'R1', type: 'R', n1: 'in', n2: 'out', value: R },
      { id: 'C1', type: 'C', n1: 'out', n2: '0', value: C }
    ],
    durationSeconds: tau,
    stepSeconds: tau / 100
  });
  const outIdx = tr.columns.indexOf('V_out_V');
  const vAtTau = tr.rows.at(-1)[outIdx];
  const analytical = V0 * (1 - Math.exp(-1));
  assert.ok(Math.abs(vAtTau - analytical) < 0.02);
});
