// Universal Physical World and Shared Scene Engine (rdbg.scene.v1).
// Connects Reality Debugger, Reality Reconstruction, Reality Creation and Virtual Laboratories
// through one renderer-independent typed physical representation.

function rdWorldQuantity(val, unit, epistemic = 'assumed', uncertainty = null, provenance = null) {
  if (val && typeof val === 'object' && val.schema === 'rdbg.quantity.v1') return val;
  return rdQuantity(val, unit, { epistemic, uncertainty, provenance });
}

function rdNormalizeEntity(raw, index = 0) {
  if (!raw || typeof raw !== 'object') throw Error('Entity must be an object');
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : 'entity_' + (index + 1);
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
  const kind = ['rigidBody', 'particle', 'spring', 'pendulum', 'surface', 'circuit', 'sensor', 'reconstructed', 'custom'].includes(raw.kind)
    ? raw.kind : 'rigidBody';
  const geom = raw.geometry && typeof raw.geometry === 'object' ? raw.geometry : { type: 'sphere', radius: 0.1 };
  const pose = {
    position: raw.pose?.position ? rdVector(raw.pose.position, 3, 'entity position') : [0, 0, 0],
    orientation: raw.pose?.orientation ? rdVector(raw.pose.orientation, 4, 'entity orientation') : [1, 0, 0, 0],
    frameId: raw.pose?.frameId || 'world'
  };
  const isStatic = raw.isStatic === true || kind === 'surface';
  const massVal = raw.dynamics?.mass?.schema === 'rdbg.quantity.v1'
    ? raw.dynamics.mass.value
    : (raw.dynamics?.mass ?? raw.mass ?? (isStatic ? null : 1));
  if (!isStatic && massVal !== null && !(Number.isFinite(massVal) && massVal > 0)) {
    throw Error(`Entity ${id} requires positive finite mass`);
  }
  const matRaw = raw.material || {};
  const epistemicDefault = raw.epistemic || (kind === 'reconstructed' ? 'unknown' : 'assumed');
  return {
    id,
    name,
    kind,
    isStatic,
    geometry: geom,
    pose,
    material: {
      density: rdWorldQuantity(matRaw.density ?? null, 'kg/m^3', matRaw.density != null ? (matRaw.epistemic || epistemicDefault) : 'unknown'),
      restitution: rdWorldQuantity(matRaw.restitution ?? (kind === 'reconstructed' ? null : 0.8), '1', matRaw.restitution != null ? (matRaw.epistemic || epistemicDefault) : (kind === 'reconstructed' ? 'unknown' : 'assumed')),
      friction: rdWorldQuantity(matRaw.friction ?? (kind === 'reconstructed' ? null : 0.1), '1', matRaw.friction != null ? (matRaw.epistemic || epistemicDefault) : (kind === 'reconstructed' ? 'unknown' : 'assumed')),
      color: typeof matRaw.color === 'string' ? matRaw.color : '#66e5d3'
    },
    dynamics: {
      mass: rdWorldQuantity(massVal, 'kg', massVal == null ? 'unknown' : (raw.dynamics?.mass?.epistemic || epistemicDefault)),
      velocity: raw.dynamics?.velocity ? rdVector(raw.dynamics.velocity, 3, 'velocity') : [0, 0, 0],
      angularVelocity: raw.dynamics?.angularVelocity ? rdVector(raw.dynamics.angularVelocity, 3, 'angular velocity') : [0, 0, 0],
      linearDrag: rdWorldQuantity(raw.dynamics?.linearDrag ?? 0, 'kg/s', raw.dynamics?.linearDrag != null ? epistemicDefault : 'assumed'),
      quadraticDrag: rdWorldQuantity(raw.dynamics?.quadraticDrag ?? 0, 'kg/m', raw.dynamics?.quadraticDrag != null ? epistemicDefault : 'assumed'),
      charge: rdWorldQuantity(raw.dynamics?.charge ?? 0, 'C', raw.dynamics?.charge != null ? epistemicDefault : 'assumed')
    },
    epistemic: raw.epistemic || (kind === 'reconstructed' ? 'measured' : 'assumed'),
    provenance: raw.provenance || null
  };
}

function rdNormalizeScene(spec = {}) {
  const frame = rdMakeFrame(spec.coordinateFrame || {
    id: 'world',
    kind: 'world',
    unit: 'm',
    calibrated: spec.calibrated !== false,
    epistemic: spec.calibrated === false ? 'unknown' : 'assumed'
  });
  const entities = rdArray(spec.entities || [], 0, 64, 'scene entities').map((e, i) => rdNormalizeEntity(e, i));
  const constraints = rdArray(spec.constraints || [], 0, 64, 'scene constraints').map((c, i) => {
    if (!c || typeof c !== 'object') throw Error('Constraint must be an object');
    return { id: c.id || 'constraint_' + (i + 1), ...c };
  });
  const gravityVec = spec.fields?.gravity?.vector
    ? rdVector(spec.fields.gravity.vector, 3, 'gravity vector')
    : [0, -9.80665, 0];
  return {
    schema: 'rdbg.scene.v1',
    id: spec.id || 'scene_' + Math.random().toString(36).slice(2, 10),
    name: typeof spec.name === 'string' && spec.name.trim() ? spec.name.trim() : 'Physical Scene',
    description: typeof spec.description === 'string' ? spec.description : '',
    coordinateFrame: frame,
    fields: {
      gravity: {
        vector: gravityVec,
        unit: 'm/s^2',
        epistemic: spec.fields?.gravity?.epistemic || 'assumed'
      },
      electric: spec.fields?.electric || null,
      magnetic: spec.fields?.magnetic || null,
      ambientTemperatureK: rdWorldQuantity(spec.fields?.ambientTemperatureK ?? 293.15, 'K', spec.fields?.ambientTemperatureK != null ? 'assumed' : 'assumed')
    },
    entities,
    constraints,
    equations: Array.isArray(spec.equations) ? spec.equations.slice(0, 16) : [],
    circuits: Array.isArray(spec.circuits) ? spec.circuits.slice(0, 8) : [],
    temporalStates: Array.isArray(spec.temporalStates) ? spec.temporalStates : [],
    limitations: [
      'Generated and assumed properties are explicitly tagged; simulation is deterministic under stated physical laws, not experimental validation.'
    ]
  };
}

// Reality Creation: parse natural-language physical descriptions into editable rdbg.scene.v1 scenes.
function rdCreateSceneFromDescription(description) {
  const text = String(description || '').trim();
  if (!text) throw Error('Provide a physical scene description or structured scene object');
  const lower = text.toLowerCase();

  const extractNum = (re, fallback) => {
    const m = lower.match(re);
    if (!m) return { value: fallback, explicit: false };
    const v = Number(m[1]);
    return Number.isFinite(v) ? { value: v, explicit: true } : { value: fallback, explicit: false };
  };

  const gMatch = extractNum(/gravity\s*(?:=|of|is)?\s*([+-]?\d+(?:\.\d+)?)\s*(?:m\/s\^?2|m\/s²)?/, 9.80665);
  const zeroG = /\b(zero gravity|microgravity|no gravity|weightless|g\s*=\s*0)\b/.test(lower);
  const gravityY = zeroG ? 0 : -Math.abs(gMatch.value);

  const massM = extractNum(/(?:mass|m)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)\s*(kg|g)\b/, 1);
  let massKg = massM.value;
  if (massM.explicit && /\bg\b/.test(lower.match(/(?:mass|m)\s*(?:=|of|is)?\s*\d+(?:\.\d+)?\s*(kg|g)\b/)?.[1] || '')) {
    massKg = massM.value * 1e-3;
  }
  const heightM = extractNum(/(?:height|dropped from|at y\s*=|elevation)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)\s*(m|cm)\b/, 5);
  const y0 = heightM.explicit && /cm\b/.test(lower.match(/(?:height|dropped from|at y\s*=|elevation)\s*(?:=|of|is)?\s*\d+(?:\.\d+)?\s*(m|cm)\b/)?.[2] || '')
    ? heightM.value * 0.01 : heightM.value;

  const speedM = extractNum(/(?:initial velocity|velocity|speed|v0|launched at)\s*(?:=|of|is)?\s*([+-]?\d+(?:\.\d+)?)\s*(?:m\/s)?/, 0);
  const angleM = extractNum(/(?:angle|at)\s*(?:=|of)?\s*(\d+(?:\.\d+)?)\s*(?:deg|degrees|°)/, 45);
  const kM = extractNum(/(?:spring constant|stiffness|k)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)\s*(?:n\/m)?/, 10);
  const dampM = extractNum(/(?:damping|drag|friction|c|b)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)/, 0);
  const lenM = extractNum(/(?:length|string|rod|L)\s*(?:=|of|is)?\s*(\d+(?:\.\d+)?)\s*(m|cm)\b/, 1);
  const lengthMeters = lenM.explicit && /cm\b/.test(lower.match(/(?:length|string|rod|L)\s*(?:=|of|is)?\s*\d+(?:\.\d+)?\s*(m|cm)\b/)?.[2] || '')
    ? lenM.value * 0.01 : lenM.value;
  const restM = extractNum(/(?:restitution|bounce|elasticity|e)\s*(?:=|of|is)?\s*(0(?:\.\d+)?|1(?:\.0+)?)/, 0.8);

  const entities = [];
  const constraints = [];
  const equations = [];
  const generatedAssumptions = [];

  if (/\b(spring|harmonic|oscillator|mass-spring)\b/.test(lower)) {
    const x0 = extractNum(/(?:displacement|stretched|compressed|x0|amplitude)\s*(?:=|of|by)?\s*([+-]?\d+(?:\.\d+)?)\s*(m|cm)?/, 1).value;
    entities.push({
      id: 'anchor',
      name: 'Spring Anchor',
      kind: 'surface',
      isStatic: true,
      geometry: { type: 'box', size: [0.2, 0.2, 0.2] },
      pose: { position: [0, 0, 0] },
      material: { color: '#82939e' }
    });
    entities.push({
      id: 'mass_1',
      name: 'Oscillating Mass',
      kind: 'rigidBody',
      geometry: { type: 'box', size: [0.3, 0.3, 0.3] },
      pose: { position: [x0, 0, 0] },
      dynamics: { mass: massKg, velocity: [speedM.value, 0, 0], linearDrag: dampM.value },
      material: { color: '#66e5d3' }
    });
    constraints.push({
      id: 'spring_1',
      type: 'spring',
      bodyA: 'anchor',
      bodyB: 'mass_1',
      stiffness: kM.value,
      restLength: 0,
      damping: dampM.value
    });
    equations.push({
      name: 'Damped harmonic oscillator',
      expression: 'm * x_tt + c * x_t + k * x = 0',
      parameters: { m: massKg, k: kM.value, c: dampM.value }
    });
    if (!zeroG && !/vertical/.test(lower)) {
      generatedAssumptions.push('Horizontal 1D oscillator assumed with gravity set to 0 unless vertical motion is specified.');
    }
    return rdNormalizeScene({
      name: 'Mass-Spring Oscillator',
      description: text,
      fields: { gravity: { vector: /vertical/.test(lower) ? [0, gravityY, 0] : [0, 0, 0], epistemic: 'assumed' } },
      entities,
      constraints,
      equations
    });
  }

  if (/\b(pendulum)\b/.test(lower)) {
    const thetaDeg = extractNum(/(?:angle|released from|theta)\s*(?:=|of)?\s*([+-]?\d+(?:\.\d+)?)\s*(?:deg|degrees|°)/, 30).value;
    const theta = thetaDeg * Math.PI / 180;
    entities.push({
      id: 'pivot',
      name: 'Fixed Pivot',
      kind: 'surface',
      isStatic: true,
      geometry: { type: 'sphere', radius: 0.05 },
      pose: { position: [0, lengthMeters + 0.5, 0] },
      material: { color: '#82939e' }
    });
    entities.push({
      id: 'bob',
      name: 'Pendulum Bob',
      kind: 'pendulum',
      geometry: { type: 'sphere', radius: 0.1 },
      pose: { position: [lengthMeters * Math.sin(theta), lengthMeters + 0.5 - lengthMeters * Math.cos(theta), 0] },
      dynamics: { mass: massKg, velocity: [0, 0, 0], linearDrag: dampM.value },
      material: { color: '#e9bc72' }
    });
    constraints.push({
      id: 'rod_1',
      type: 'distance',
      bodyA: 'pivot',
      bodyB: 'bob',
      length: lengthMeters
    });
    equations.push({
      name: 'Planar pendulum',
      expression: 'theta_tt + (c/m)*theta_t + (g/L)*sin(theta) = 0',
      parameters: { g: Math.abs(gravityY), L: lengthMeters, m: massKg, c: dampM.value }
    });
    return rdNormalizeScene({
      name: 'Planar Pendulum',
      description: text,
      fields: { gravity: { vector: [0, gravityY, 0], epistemic: gMatch.explicit ? 'assumed' : 'assumed' } },
      entities,
      constraints,
      equations
    });
  }

  // General projectile / falling / bouncing rigid-body environment
  const isProjectile = /\b(projectile|launch|throw|cannon|trajectory|angle)\b/.test(lower);
  const v0 = isProjectile && !speedM.explicit ? 10 : speedM.value;
  const rad = angleM.value * Math.PI / 180;
  const vx = isProjectile ? v0 * Math.cos(rad) : speedM.value;
  const vy = isProjectile ? v0 * Math.sin(rad) : 0;

  if (!/\b(no floor|no ground|space|free space)\b/.test(lower)) {
    entities.push({
      id: 'ground',
      name: 'Ground Plane',
      kind: 'surface',
      isStatic: true,
      geometry: { type: 'plane', normal: [0, 1, 0], offset: 0 },
      pose: { position: [0, 0, 0] },
      material: { restitution: restM.value, friction: 0.2, color: '#34383f' }
    });
  }
  entities.push({
    id: 'body_1',
    name: isProjectile ? 'Projectile' : 'Body 1',
    kind: 'rigidBody',
    geometry: { type: /\b(box|block|cube)\b/.test(lower) ? 'box' : 'sphere', radius: 0.15, size: [0.3, 0.3, 0.3] },
    pose: { position: [0, isProjectile && !heightM.explicit ? 0.15 : y0, 0] },
    dynamics: { mass: massKg, velocity: [vx, vy, 0], linearDrag: dampM.value },
    material: { restitution: restM.value, color: '#66e5d3' }
  });
  equations.push({
    name: 'Newtonian point-mass dynamics',
    expression: 'm * r_tt = m * g - c * r_t',
    parameters: { m: massKg, g: gravityY, c: dampM.value }
  });
  return rdNormalizeScene({
    name: isProjectile ? 'Projectile Motion' : 'Gravity & Contact Scene',
    description: text,
    fields: { gravity: { vector: [0, gravityY, 0], epistemic: 'assumed' } },
    entities,
    constraints,
    equations
  });
}

// Convert Reality Reconstruction outputs (stereo, multiview, meshGrid) into an editable rdbg.scene.v1.
function rdSceneFromReconstruction(a) {
  const pts = rdArray(a.points, 1, 15000, 'reconstructed points');
  const calibrated = a.calibrated === true || pts.some(p => Array.isArray(p.pointMeters));
  const coords = pts.map(p => {
    const v = p.pointMeters || p.pointRelative || (Array.isArray(p) ? p : null);
    if (!v) throw Error('Each point must have pointMeters, pointRelative or [x,y,z]');
    return rdVector(v, 3, 'reconstructed point');
  });
  const centroid = [0, 1, 2].map(j => coords.reduce((s, p) => s + p[j], 0) / coords.length);
  const mins = [0, 1, 2].map(j => Math.min(...coords.map(p => p[j])));
  const maxs = [0, 1, 2].map(j => Math.max(...coords.map(p => p[j])));
  const size = [0, 1, 2].map(j => Math.max(1e-4, maxs[j] - mins[j]));

  const entity = {
    id: a.entityId || 'reconstructed_object_1',
    name: a.name || 'Reconstructed Geometry',
    kind: 'reconstructed',
    isStatic: a.isStatic !== false,
    geometry: {
      type: Array.isArray(a.faces) && a.faces.length ? 'mesh' : 'pointCloud',
      vertices: coords.slice(0, 4000),
      faces: Array.isArray(a.faces) ? a.faces.slice(0, 8000) : [],
      boundingBox: { min: mins, max: maxs, size }
    },
    pose: { position: centroid, orientation: [1, 0, 0, 0], frameId: a.frameId || 'camera_left' },
    material: {
      density: null,
      restitution: null,
      friction: null,
      color: '#e9bc72'
    },
    dynamics: {
      mass: a.assumedMassKg ?? null,
      velocity: [0, 0, 0]
    },
    epistemic: calibrated ? 'measured' : 'inferred',
    provenance: a.provenance || { source: 'reconstruction', pointCount: coords.length, calibrated }
  };

  return {
    scene: rdNormalizeScene({
      name: a.sceneName || 'Reconstructed Physical Scene',
      description: calibrated
        ? 'Metric geometry reconstructed from calibrated observations. Material properties remain unknown unless supplied.'
        : 'Relative uncalibrated geometry reconstructed from observations. Metric scale and material properties are unknown.',
      calibrated,
      coordinateFrame: {
        id: a.frameId || 'camera_left',
        kind: 'camera',
        unit: calibrated ? 'm' : null,
        calibrated,
        epistemic: calibrated ? 'measured' : 'unknown'
      },
      entities: [entity]
    }),
    summary: {
      pointCount: coords.length,
      faceCount: Array.isArray(a.faces) ? a.faces.length : 0,
      calibrated,
      boundingBoxSize: size,
      centroid,
      unknownProperties: ['material.density', 'material.restitution', 'material.friction', ...(a.assumedMassKg == null ? ['dynamics.mass'] : [])]
    }
  };
}

// Deterministic Physics Simulator for rdbg.scene.v1 (RK4 + spring + drag + distance constraints + ground contact)
function rdSimulateScene(a) {
  const scene = rdNormalizeScene(a.scene || {});
  const duration = rdPositive(a.durationSeconds ?? 5, 'durationSeconds');
  const dt = rdPositive(a.stepSeconds ?? 0.01, 'stepSeconds');
  const steps = Math.min(5000, Math.ceil(duration / dt));
  if (duration / dt > 5000.5) throw Error('Simulation exceeds 5000 step budget; increase stepSeconds or shorten duration');
  const sampleStride = Math.max(1, Math.ceil(steps / rd7Int(a.maxSamples ?? 250, 2, 1000, 'maxSamples')));

  const g = scene.fields.gravity.vector;
  const bodies = scene.entities.map(e => ({
    id: e.id,
    isStatic: e.isStatic,
    mass: e.isStatic ? Infinity : (e.dynamics.mass.value ?? 1),
    pos: e.pose.position.slice(),
    vel: e.dynamics.velocity.slice(),
    drag1: e.dynamics.linearDrag.value ?? 0,
    drag2: e.dynamics.quadraticDrag.value ?? 0,
    restitution: e.material.restitution.value ?? 0.8,
    friction: e.material.friction.value ?? 0.1,
    radius: e.geometry?.type === 'sphere' ? (e.geometry.radius ?? 0.1) : (e.geometry?.type === 'box' ? (e.geometry.size?.[1] ?? 0.2) / 2 : 0)
  }));
  const byId = new Map(bodies.map(b => [b.id, b]));
  const planes = scene.entities.filter(e => e.geometry?.type === 'plane').map(e => ({
    normal: rd9Unit(e.geometry.normal || [0, 1, 0]),
    offset: rdNum(e.geometry.offset ?? 0),
    restitution: e.material.restitution.value ?? 0.8
  }));
  const springs = scene.constraints.filter(c => c.type === 'spring');
  const rods = scene.constraints.filter(c => c.type === 'distance');

  const computeAccel = (statePos, stateVel) => {
    const acc = bodies.map(b => b.isStatic ? [0, 0, 0] : g.slice());
    // Drag
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.isStatic) continue;
      const v = stateVel[i];
      const speed = Math.hypot(...v);
      for (let k = 0; k < 3; k++) {
        acc[i][k] -= (b.drag1 * v[k] + b.drag2 * speed * v[k]) / b.mass;
      }
    }
    // Springs
    for (const s of springs) {
      const ia = bodies.findIndex(b => b.id === s.bodyA);
      const ib = bodies.findIndex(b => b.id === s.bodyB);
      if (ia < 0 || ib < 0) continue;
      const d = [0, 1, 2].map(k => statePos[ib][k] - statePos[ia][k]);
      const dist = Math.hypot(...d);
      const kVal = rdNum(s.stiffness ?? 10);
      const rest = rdNum(s.restLength ?? 0);
      const cVal = rdNum(s.damping ?? 0);
      const dir = dist > 1e-12 ? d.map(x => x / dist) : [1, 0, 0];
      const relVel = [0, 1, 2].map(k => stateVel[ib][k] - stateVel[ia][k]);
      const forceMag = -kVal * (dist - rest) - cVal * rdDot(relVel, dir);
      for (let k = 0; k < 3; k++) {
        const f = forceMag * dir[k];
        if (!bodies[ib].isStatic) acc[ib][k] += f / bodies[ib].mass;
        if (!bodies[ia].isStatic) acc[ia][k] -= f / bodies[ia].mass;
      }
    }
    // Rigid distance constraints (Lagrange multiplier projection for pendulum/rods)
    for (const rod of rods) {
      const ia = bodies.findIndex(b => b.id === rod.bodyA);
      const ib = bodies.findIndex(b => b.id === rod.bodyB);
      if (ia < 0 || ib < 0 || bodies[ib].isStatic) continue;
      const r = [0, 1, 2].map(k => statePos[ib][k] - statePos[ia][k]);
      const r2 = rdDot(r, r);
      if (r2 < 1e-12) continue;
      const v = [0, 1, 2].map(k => stateVel[ib][k] - stateVel[ia][k]);
      const aRel = [0, 1, 2].map(k => acc[ib][k] - acc[ia][k]);
      const lambda = -(rdDot(aRel, r) + rdDot(v, v)) / r2;
      for (let k = 0; k < 3; k++) acc[ib][k] += lambda * r[k];
    }
    return acc;
  };

  const totalEnergy = (statePos, stateVel) => {
    let kinetic = 0, potential = 0;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.isStatic) continue;
      kinetic += 0.5 * b.mass * rdDot(stateVel[i], stateVel[i]);
      potential -= b.mass * rdDot(g, statePos[i]);
    }
    for (const s of springs) {
      const ia = bodies.findIndex(b => b.id === s.bodyA);
      const ib = bodies.findIndex(b => b.id === s.bodyB);
      if (ia < 0 || ib < 0) continue;
      const dist = Math.hypot(...[0, 1, 2].map(k => statePos[ib][k] - statePos[ia][k]));
      potential += 0.5 * (s.stiffness ?? 10) * (dist - (s.restLength ?? 0)) ** 2;
    }
    return { kinetic, potential, total: kinetic + potential };
  };

  let pos = bodies.map(b => b.pos.slice());
  let vel = bodies.map(b => b.vel.slice());
  const e0 = totalEnergy(pos, vel);
  const temporalStates = [{
    t: 0,
    energy: e0,
    entities: bodies.map((b, i) => ({ id: b.id, position: pos[i].slice(), velocity: vel[i].slice() }))
  }];

  let minE = e0.total, maxE = e0.total, contacts = 0;
  for (let step = 1; step <= steps; step++) {
    const t = step * dt;
    // RK4 integration
    const a1 = computeAccel(pos, vel);
    const p2 = pos.map((p, i) => p.map((x, k) => x + 0.5 * dt * vel[i][k]));
    const v2 = vel.map((v, i) => v.map((x, k) => x + 0.5 * dt * a1[i][k]));
    const a2 = computeAccel(p2, v2);
    const p3 = pos.map((p, i) => p.map((x, k) => x + 0.5 * dt * v2[i][k]));
    const v3 = vel.map((v, i) => v.map((x, k) => x + 0.5 * dt * a2[i][k]));
    const a3 = computeAccel(p3, v3);
    const p4 = pos.map((p, i) => p.map((x, k) => x + dt * v3[i][k]));
    const v4 = vel.map((v, i) => v.map((x, k) => x + dt * a3[i][k]));
    const a4 = computeAccel(p4, v4);

    for (let i = 0; i < bodies.length; i++) {
      if (bodies[i].isStatic) continue;
      for (let k = 0; k < 3; k++) {
        pos[i][k] = rdNum(pos[i][k] + (dt / 6) * (vel[i][k] + 2 * v2[i][k] + 2 * v3[i][k] + v4[i][k]));
        vel[i][k] = rdNum(vel[i][k] + (dt / 6) * (a1[i][k] + 2 * a2[i][k] + 2 * a3[i][k] + a4[i][k]));
      }
    }

    // Enforce distance constraint position & velocity projection (eliminates drift)
    for (const rod of rods) {
      const ia = bodies.findIndex(b => b.id === rod.bodyA);
      const ib = bodies.findIndex(b => b.id === rod.bodyB);
      if (ia < 0 || ib < 0 || bodies[ib].isStatic) continue;
      const r = [0, 1, 2].map(k => pos[ib][k] - pos[ia][k]);
      const dist = Math.hypot(...r);
      const L = rdPositive(rod.length ?? 1, 'rod length');
      if (dist > 1e-12) {
        const dir = r.map(x => x / dist);
        pos[ib] = [0, 1, 2].map(k => pos[ia][k] + dir[k] * L);
        const vn = rdDot(vel[ib], dir);
        vel[ib] = vel[ib].map((v, k) => v - vn * dir[k]);
      }
    }

    // Plane contact resolution
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (b.isStatic) continue;
      for (const pl of planes) {
        const signed = rdDot(pos[i], pl.normal) - pl.offset - b.radius;
        if (signed < 0) {
          pos[i] = pos[i].map((x, k) => x - signed * pl.normal[k]);
          const vn = rdDot(vel[i], pl.normal);
          if (vn < 0) {
            const eCoeff = Math.min(b.restitution, pl.restitution);
            vel[i] = vel[i].map((v, k) => v - (1 + eCoeff) * vn * pl.normal[k]);
            contacts++;
          }
        }
      }
    }

    if (step % sampleStride === 0 || step === steps) {
      const en = totalEnergy(pos, vel);
      minE = Math.min(minE, en.total);
      maxE = Math.max(maxE, en.total);
      temporalStates.push({
        t,
        energy: en,
        entities: bodies.map((b, i) => ({ id: b.id, position: pos[i].slice(), velocity: vel[i].slice() }))
      });
    }
  }

  // Extract convenient trajectory table for first dynamic entity
  const primary = bodies.find(b => !b.isStatic) || bodies[0];
  const primaryTrajectory = primary ? temporalStates.map(s => {
    const ent = s.entities.find(e => e.id === primary.id);
    return [s.t, ent.position[0], ent.position[1], ent.position[2], ent.velocity[0], ent.velocity[1], ent.velocity[2]];
  }) : [];

  return {
    sceneId: scene.id,
    method: 'RK4 with Lagrange constraint projection and impulsive plane contact',
    stepSeconds: dt,
    steps,
    temporalStates,
    primaryEntityId: primary?.id || null,
    columns: ['time_s', 'x_m', 'y_m', 'z_m', 'vx_m_s', 'vy_m_s', 'vz_m_s'],
    rows: primaryTrajectory,
    diagnostics: {
      initialEnergyJ: e0.total,
      finalEnergyJ: temporalStates.at(-1).energy.total,
      maxEnergyDriftJ: maxE - minE,
      contactEvents: contacts
    },
    limitations: [
      'Deterministic classical mechanics simulation under stated scene assumptions; not physical proof.',
      'Rigid-body rotational inertia coupling and deformable bodies are not modeled in this solver.'
    ]
  };
}

// Renderer-independent scene adapter export (Three.js descriptor & Unreal Engine actor descriptor)
function rdExportSceneAdapter(a) {
  const scene = rdNormalizeScene(a.scene || {});
  const target = a.target === 'unreal' ? 'unreal' : 'threejs';
  if (target === 'unreal') {
    // Unreal Engine uses left-handed Z-up centimeters: (x_m, y_m, z_m) -> (x*100, -z*100, y*100)
    return {
      schema: 'rdbg.unreal-adapter.v1',
      coordinateConvention: 'Unreal Engine left-handed Z-up centimeters (1 m = 100 cm)',
      worldGravityCmS2: [
        scene.fields.gravity.vector[0] * 100,
        -scene.fields.gravity.vector[2] * 100,
        scene.fields.gravity.vector[1] * 100
      ],
      actors: scene.entities.map(e => ({
        actorId: e.id,
        label: e.name,
        mobility: e.isStatic ? 'Static' : 'Movable',
        locationCm: [e.pose.position[0] * 100, -e.pose.position[2] * 100, e.pose.position[1] * 100],
        geometry: e.geometry,
        physics: {
          simulatePhysics: !e.isStatic,
          massKg: e.dynamics.mass.value,
          massEpistemic: e.dynamics.mass.epistemic
        },
        epistemic: e.epistemic
      })),
      constraints: scene.constraints
    };
  }
  return {
    schema: 'rdbg.threejs-adapter.v1',
    coordinateConvention: 'Right-handed Y-up meters',
    nodes: scene.entities.map(e => ({
      id: e.id,
      name: e.name,
      geometry: e.geometry,
      position: e.pose.position,
      quaternion: e.pose.orientation,
      color: e.material.color,
      epistemic: e.epistemic
    })),
    constraints: scene.constraints
  };
}

rd7Register('scene.create', 'Create an editable rdbg.scene.v1 physical world from a natural-language description or structured specification.', {
  description: 'A 2 kg mass on a spring with stiffness 20 N/m stretched by 0.5 m'
}, a => {
  const scene = a.scene ? rdNormalizeScene(a.scene) : rdCreateSceneFromDescription(a.description);
  return { scene };
});

rd7Register('scene.fromReconstruction', 'Convert reconstructed 3D point clouds or meshes into an editable rdbg.scene.v1 physical scene, preserving measured vs unknown properties.', {
  points: [{ pointMeters: [0, 0, 2] }, { pointMeters: [0.1, 0, 2] }, { pointMeters: [0, 0.1, 2] }],
  calibrated: true
}, rdSceneFromReconstruction);

rd7Register('scene.simulate', 'Run deterministic RK4 Newtonian physics simulation on an rdbg.scene.v1 scene; returns temporal states and energy diagnostics.', {
  scene: {
    name: 'Free Fall',
    entities: [{ id: 'ball', kind: 'rigidBody', pose: { position: [0, 5, 0] }, dynamics: { mass: 1, velocity: [0, 0, 0] } }]
  },
  durationSeconds: 1,
  stepSeconds: 0.01
}, rdSimulateScene);

rd7Register('scene.exportAdapter', 'Export a renderer-independent rdbg.scene.v1 scene to a Three.js or Unreal Engine descriptor.', {
  scene: { name: 'Demo', entities: [{ id: 'b1', pose: { position: [1, 2, 0] } }] },
  target: 'unreal'
}, rdExportSceneAdapter);
