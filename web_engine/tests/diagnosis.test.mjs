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

test('diagnose.discrepancy identifies systematic offset vs multiplicative scale error', () => {
  const xs = Array.from({ length: 20 }, (_, i) => i * 0.5);
  const expected = xs.map(x => [x, 2 * x * x + 1]);
  const obsOffset = xs.map((x, i) => [x, expected[i][1] + 3.5]);
  const resOff = E.run('diagnose.discrepancy', { observed: obsOffset, expected });
  assert.equal(resOff.leadingHypothesis, 'constant_offset');
  assert.equal(resOff.structuredDiscrepancyDetected, true);

  const obsScale = xs.map((x, i) => [x, expected[i][1] * 1.25]);
  const resScale = E.run('diagnose.discrepancy', { observed: obsScale, expected });
  assert.equal(resScale.leadingHypothesis, 'scale_calibration');
});

test('scene.compareObservation detects discrepancy between simulated free fall and biased observation', () => {
  const scene = {
    name: 'Free Fall',
    entities: [{ id: 'ball', pose: { position: [0, 10, 0] }, dynamics: { mass: 1, velocity: [0, 0, 0] } }]
  };
  const observed = Array.from({ length: 12 }, (_, i) => {
    const t = i * 0.08;
    return [t, 10 - 0.5 * 9.80665 * t * t + 0.75]; // +0.75 m offset
  });
  const cmp = E.run('scene.compareObservation', { scene, durationSeconds: 1.0, stepSeconds: 0.01, axis: 'y', observed });
  assert.equal(cmp.diagnosis.leadingHypothesis, 'constant_offset');
});
