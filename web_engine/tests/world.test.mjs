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

test('scene.simulate matches analytical free-fall trajectory y(t) = y0 + v0*t - 0.5*g*t^2', () => {
  const g = 9.80665;
  const scene = {
    name: 'Free Fall Benchmark',
    fields: { gravity: { vector: [0, -g, 0] } },
    entities: [{ id: 'ball', kind: 'rigidBody', pose: { position: [0, 20, 0] }, dynamics: { mass: 2, velocity: [3, 4, 0] } }]
  };
  const sim = E.run('scene.simulate', { scene, durationSeconds: 1.5, stepSeconds: 0.005 });
  const last = sim.rows.at(-1);
  const t = last[0];
  const expectedX = 3 * t;
  const expectedY = 20 + 4 * t - 0.5 * g * t * t;
  assert.ok(Math.abs(last[1] - expectedX) < 1e-8);
  assert.ok(Math.abs(last[2] - expectedY) < 1e-6);
  assert.ok(sim.diagnostics.maxEnergyDriftJ < 1e-6);
});

test('Reality Creation builds harmonic oscillator matching analytical x(t) = x0*cos(omega*t)', () => {
  const created = E.run('scene.create', { description: 'A 1 kg mass on a spring with stiffness 16 N/m stretched by 1 m' });
  const sim = E.run('scene.simulate', { scene: created.scene, durationSeconds: Math.PI / 2, stepSeconds: 0.002 });
  // omega = sqrt(k/m) = 4 rad/s; at t = pi/2, cos(2*pi) = 1
  const last = sim.rows.at(-1);
  assert.ok(Math.abs(last[1] - Math.cos(4 * last[0])) < 1e-4);
  assert.ok(sim.diagnostics.maxEnergyDriftJ < 1e-4);
});

test('scene.fromReconstruction preserves measured vs unknown properties and exports Unreal adapter', () => {
  const rec = E.run('scene.fromReconstruction', {
    points: [{ pointMeters: [0, 0, 2] }, { pointMeters: [0.5, 0, 2] }, { pointMeters: [0, 0.5, 2] }],
    calibrated: true
  });
  const ent = rec.scene.entities[0];
  assert.equal(ent.epistemic, 'measured');
  assert.equal(ent.material.density.epistemic, 'unknown');
  assert.equal(ent.dynamics.mass.epistemic, 'unknown');

  const ue = E.run('scene.exportAdapter', { scene: rec.scene, target: 'unreal' });
  assert.equal(ue.schema, 'rdbg.unreal-adapter.v1');
  // 1 m -> 100 cm
  assert.ok(Math.abs(ue.actors[0].locationCm[1] - (-200)) < 1e-9);
});
