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

test('units.convert handles SI prefixes, compound units and affine temperatures', () => {
  assert.ok(Math.abs(E.run('units.convert', { value: 250, from: 'cm', to: 'm' }).value - 2.5) < 1e-12);
  assert.ok(Math.abs(E.run('units.convert', { value: 100, from: 'degC', to: 'K' }).value - 373.15) < 1e-9);
  assert.ok(Math.abs(E.run('units.convert', { value: 32, from: 'degF', to: 'degC' }).value) < 1e-9);
  assert.ok(Math.abs(E.run('units.convert', { value: 36, from: 'km/hr', to: 'm/s' }).value - 10) < 1e-9);
});

test('units.convert rejects incompatible dimensions and uncalibrated pixel-to-meter conversions', () => {
  assert.throws(() => E.run('units.convert', { value: 10, from: 'm', to: 's' }), /Incompatible physical dimensions/);
  assert.throws(() => E.run('units.convert', { value: 100, from: 'px', to: 'm' }), /uncalibrated pixels/);
  assert.throws(() => E.run('units.convert', { value: 5, from: 'unknown', to: 'm' }), /explicitly declared/);
});

test('frame.transform handles origin shift, 90-deg rotation, and rejects uncalibrated frames', () => {
  const world = { id: 'world', kind: 'world', calibrated: true, unit: 'm', origin: [0, 0, 0], rotation: [[1,0,0],[0,1,0],[0,0,1]] };
  const shifted = { id: 'rig', kind: 'body', calibrated: true, unit: 'm', origin: [2, -1, 0.5], rotation: [[0,-1,0],[1,0,0],[0,0,1]] };
  const res = E.run('frame.transform', { fromFrame: shifted, toFrame: world, points: [[1, 0, 0]] });
  // R*[1,0,0] = [0,1,0] + [2,-1,0.5] = [2, 0, 0.5]
  assert.ok(Math.hypot(res.points[0][0] - 2, res.points[0][1] - 0, res.points[0][2] - 0.5) < 1e-12);

  // Round-trip back to shifted frame recovers [1, 0, 0]
  const back = E.run('frame.transform', { fromFrame: world, toFrame: shifted, points: res.points });
  assert.ok(Math.hypot(back.points[0][0] - 1, back.points[0][1], back.points[0][2]) < 1e-12);

  // Withholding calibration must reject
  assert.throws(() => E.run('frame.transform', {
    fromFrame: { ...shifted, calibrated: false },
    toFrame: world,
    points: [[1, 0, 0]]
  }), /uncalibrated/);
});

test('graph boundary propagates units from asset.series to data.analyze and auto-converts ms -> s in data.resample', async () => {
  const csv = 'time_ms,position_cm\n0,0\n100,20\n200,40\n300,60\n';
  const blob = new Blob([csv], { type: 'text/csv' });
  const asset = { id: 'a1', name: 'motion.csv', blob };
  const packet = { projectId: 'p1', requestId: 'r1', evidence: [{ id: 'a1' }] };

  const reply = {
    calls: [
      { id: 's1', tool: 'asset.series', args: { assetId: 'a1', xColumn: 0, yColumn: 1 }, evidenceIds: ['a1'] },
      { id: 'an', tool: 'data.analyze', args: { pairs: { $from: 's1', path: ['pairs'] } }, evidenceIds: [] },
      { id: 'rs', tool: 'data.resample', args: { rows: { $from: 's1', path: ['pairs'] }, stepSeconds: 0.05, maxGapSeconds: 0.15 }, evidenceIds: [] }
    ]
  };
  const out = await E.execute(reply, packet, [asset]);
  assert.equal(out[0].node.state, 'succeeded');
  assert.equal(out[1].node.state, 'succeeded');
  assert.equal(out[2].node.state, 'succeeded');
  assert.equal(out[1].result.quantityMetadata.derivedUnits.slope, 'cm/(ms)');
  assert.equal(out[2].node.boundary.conversions[0].from, 'ms');
  assert.equal(out[2].node.boundary.conversions[0].to, 's');
  // 0..300 ms = 0..0.3 s at step 0.05 s -> 7 samples
  assert.equal(out[2].result.rows.length, 7);
});

test('graph boundary rejects non-time axis into data.resample and preserves explicit unknown state', async () => {
  const csvBad = 'length_m,force_N\n0,0\n1,5\n2,10\n3,15\n';
  const assetBad = { id: 'a2', name: 'hooke.csv', blob: new Blob([csvBad], { type: 'text/csv' }) };
  const packetBad = { projectId: 'p1', requestId: 'r2', evidence: [{ id: 'a2' }] };
  const outBad = await E.execute({
    calls: [
      { id: 's1', tool: 'asset.series', args: { assetId: 'a2', xColumn: 0, yColumn: 1 }, evidenceIds: ['a2'] },
      { id: 'rs', tool: 'data.resample', args: { rows: { $from: 's1', path: ['pairs'] }, stepSeconds: 0.5 }, evidenceIds: [] }
    ]
  }, packetBad, [assetBad]);
  assert.equal(outBad[0].node.state, 'succeeded');
  assert.equal(outBad[1].node.state, 'failed');
  assert.match(outBad[1].error, /Dimensional mismatch/);

  const csvUnk = 'colA,colB\n0,1\n1,3\n2,5\n3,7\n';
  const assetUnk = { id: 'a3', name: 'unknown.csv', blob: new Blob([csvUnk], { type: 'text/csv' }) };
  const outUnk = await E.execute({
    calls: [
      { id: 's1', tool: 'asset.series', args: { assetId: 'a3', xColumn: 0, yColumn: 1 }, evidenceIds: ['a3'] },
      { id: 'an', tool: 'data.analyze', args: { pairs: { $from: 's1', path: ['pairs'] } }, evidenceIds: [] }
    ]
  }, { projectId: 'p1', requestId: 'r3', evidence: [{ id: 'a3' }] }, [assetUnk]);
  assert.equal(outUnk[1].result.quantityMetadata.derivedUnits.slope, 'unknown');
});
