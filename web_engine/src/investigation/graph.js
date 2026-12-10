// Calls are data. References can select only own data members of completed results.
// Graph edges enforce declared unit, dimensional and coordinate-frame contracts.
const rdBlockedNames = new Set(['__proto__', 'constructor', 'prototype']);
const rdNodeId = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;

function rdVisitArguments(value, onReference, budget, depth = 0) {
  if (++budget.count > 160000 || depth > 40) throw Error('Argument structure exceeds graph budget');
  if (value === null || ['string', 'boolean'].includes(typeof value)) return value;
  if (typeof value === 'number') return rdNum(value);
  if (!value || typeof value !== 'object') throw Error('Expected JSON arguments');
  if (Array.isArray(value)) return value.map(v => rdVisitArguments(v, onReference, budget, depth + 1));
  if (Object.hasOwn(value, '$from')) {
    const {$from, path} = value;
    if (Object.keys(value).length !== 2 || typeof $from !== 'string' || !rdNodeId.test($from) ||
        !Array.isArray(path) || !path.length || path.length > 16 ||
        path.some(k => !(Number.isSafeInteger(k) && k >= 0) &&
          !(typeof k === 'string' && k.length > 0 && k.length <= 96 && !rdBlockedNames.has(k)))) {
      throw Error('Invalid result reference');
    }
    return onReference($from, path);
  }
  const copy = Object.create(null);
  for (const [k, v] of Object.entries(value)) {
    if (rdBlockedNames.has(k)) throw Error('Unsupported argument key');
    copy[k] = rdVisitArguments(v, onReference, budget, depth + 1);
  }
  return copy;
}

function rdCompileCalls(calls, packet) {
  if (!Array.isArray(calls) || calls.length > 6) throw Error('At most six calls per round');
  const evidence = new Set(packet.evidence.map(e => e.id));
  const byId = new Map(), budget = {count: 0};
  for (const [index, call] of calls.entries()) {
    const id = call?.id === undefined ? '@' + (index + 1) : call.id;
    if (call?.id !== undefined && (typeof id !== 'string' || !rdNodeId.test(id))) throw Error('Invalid node ID');
    if (byId.has(id)) throw Error('Duplicate node ID: ' + id);
    if (!call || !Object.hasOwn(rdTools, call.tool) || !call.args || typeof call.args !== 'object' || Array.isArray(call.args) ||
        !Array.isArray(call.evidenceIds) || call.evidenceIds.some(k => !evidence.has(k))) throw Error('Unknown tool, invalid arguments or unselected evidence');
    const parents = new Set();
    rdVisitArguments(call.args, parent => {parents.add(parent);}, budget);
    if (call.tool === 'research.crossref' && (parents.size || !packet.researchAllowed)) throw Error('Research requires permission and an explicit independent topic');
    byId.set(id, {id, call, parents: [...parents]});
  }
  const ordered = [], seen = new Set(), visiting = new Set();
  function visit(node) {
    if (seen.has(node.id)) return;
    if (visiting.has(node.id)) throw Error('Cyclic result references');
    visiting.add(node.id);
    for (const id of node.parents) {
      if (!byId.has(id)) throw Error('Unknown result reference: ' + id);
      visit(byId.get(id));
    }
    visiting.delete(node.id);
    seen.add(node.id);
    ordered.push(node);
  }
  for (const node of byId.values()) visit(node);
  return {ordered, byId};
}

function rdReadResult(result, path) {
  let value = result;
  for (const key of path) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, key) ||
        (Array.isArray(value) && !Number.isSafeInteger(key))) throw Error('Result path is unavailable');
    value = value[key];
  }
  return value;
}

function rdEnforceBoundaryContract(callTool, args, rawArgs, records) {
  const contract = rdContracts[callTool];
  const boundarySpec = contract?.boundary;
  if (!boundarySpec) return null;

  const argKey = boundarySpec.seriesArg;
  const rawRef = rawArgs?.[argKey];
  if (!rawRef || typeof rawRef !== 'object' || !Object.hasOwn(rawRef, '$from')) return null;

  const parentRecord = records.get(rawRef.$from);
  const meta = parentRecord?.result?.seriesMetadata || parentRecord?.node?.boundary?.seriesMetadata || null;
  if (!meta) return null;

  const xUnit = rdParseUnit(meta.x?.unit);
  const yUnit = rdParseUnit(meta.y?.unit);
  const conversions = [];
  const warnings = [];

  if (boundarySpec.rejectUncalibratedPixelX && xUnit.kind === 'pixel') {
    throw Error(`Unit contract violation for ${callTool}: independent axis "${meta.x.column}" is in uncalibrated pixels (${xUnit.symbol}), not time`);
  }

  if (boundarySpec.requireXDimension) {
    if (xUnit.status === 'declared') {
      if (!rdDimsEqual(xUnit.dim, boundarySpec.requireXDimension)) {
        throw Error(`Dimensional mismatch at graph boundary for ${callTool}: "${meta.x.column}" has unit "${xUnit.symbol}" which is incompatible with required time dimension [T]`);
      }
      if (boundarySpec.convertXToUnit && xUnit.symbol !== boundarySpec.convertXToUnit && Array.isArray(args[argKey])) {
        const targetUnit = rdParseUnit(boundarySpec.convertXToUnit);
        args[argKey] = args[argKey].map(row => [rdConvertUnitValue(row[0], xUnit, targetUnit), row[1]]);
        conversions.push({
          axis: 'x',
          column: meta.x.column,
          from: xUnit.symbol,
          to: targetUnit.symbol
        });
      }
    } else if (!boundarySpec.acceptUnknownUnits) {
      throw Error(`Unit contract violation for ${callTool}: independent axis "${meta.x.column}" has unknown units`);
    } else {
      warnings.push(`Independent axis "${meta.x.column}" has undeclared units; assumed compatible only as unverified input.`);
    }
  }

  if (xUnit.status === 'unknown') warnings.push(`x-axis "${meta.x?.column || 'x'}" unit is explicitly unknown.`);
  if (yUnit.status === 'unknown') warnings.push(`y-axis "${meta.y?.column || 'y'}" unit is explicitly unknown.`);

  const derivedUnits = typeof boundarySpec.deriveOutputUnits === 'function'
    ? boundarySpec.deriveOutputUnits(meta)
    : null;

  return {
    schema: 'rdbg.boundary.v1',
    sourceNodeId: rawRef.$from,
    inputUnits: {
      x: xUnit.status === 'declared' ? xUnit.symbol : 'unknown',
      y: yUnit.status === 'declared' ? yUnit.symbol : 'unknown'
    },
    coordinateFrame: meta.coordinateFrame || null,
    conversions,
    derivedUnits,
    warnings,
    seriesMetadata: {
      schema: 'rdbg.series-meta.v1',
      x: conversions.length
        ? { ...meta.x, unit: boundarySpec.convertXToUnit, dimension: boundarySpec.requireXDimension, status: 'declared', basis: 'boundary-converted' }
        : meta.x,
      y: meta.y,
      coordinateFrame: meta.coordinateFrame || null
    }
  };
}

async function rdExecuteGraph(reply, packet, choices, stop = () => false) {
  const {ordered, byId} = rdCompileCalls(reply.calls, packet);
  const records = new Map();
  for (const {id, call, parents} of ordered) {
    const inputs = parents.map(parent => records.get(parent));
    const evidenceIds = [...new Set([...call.evidenceIds, ...inputs.flatMap(r => r.evidenceIds)])];
    const record = {tool: call.tool, args: call.args, evidenceIds, node: {
      schema: 'rdbg.call-node.v1', id, dependsOn: parents, declaredEvidenceIds: call.evidenceIds,
      state: 'pending'
    }};
    records.set(id, record);
    try {
      // Yield to the UI before each unit of synchronous solver work.
      await new Promise(resolve => setTimeout(resolve, 0));
      if (stop()) {record.node.state = 'stopped'; throw Error('Stopped before execution');}
      if (inputs.some(r => r.node.state !== 'succeeded')) {
        record.node.state = 'blocked'; throw Error('Required parent result unavailable');
      }
      const gaps = inputs.flatMap(r => r.node.incompleteSourceIds ?? []);
      if (rdContracts[call.tool]?.requiresCompleteSeries && gaps.length) throw Error('Input lineage has excluded observations. Supply a complete interval.');
      let referenceBytes = 0;
      const args = rdVisitArguments(call.args, (parent, path) => {
        const selected = rdReadResult(records.get(parent).result, path);
        referenceBytes += JSON.stringify(selected).length;
        if (referenceBytes > 800000) throw Error('Resolved reference budget exceeded');
        return selected;
      }, {count: 0});
      if (JSON.stringify(args).length > 1000000) throw Error('Resolved argument budget exceeded');

      // Enforce dimensional & coordinate-frame contracts across graph boundaries
      const boundary = rdEnforceBoundaryContract(call.tool, args, call.args, records);
      if (boundary) record.node.boundary = boundary;

      const result = await rdExecuteOne({...call, args}, packet, choices);
      if (stop()) {record.node.state = 'stopped'; throw Error('Stopped during execution');}
      if (boundary) {
        result.quantityMetadata = {
          inputUnits: boundary.inputUnits,
          derivedUnits: boundary.derivedUnits,
          conversions: boundary.conversions,
          coordinateFrame: boundary.coordinateFrame,
          warnings: boundary.warnings
        };
      }
      record.result = rdBoundResult(result);
      const provenance = record.result.provenance;
      if (provenance?.excludedRows > 0 && provenance.sourceAssetId) gaps.push(provenance.sourceAssetId);
      if (gaps.length) record.node.incompleteSourceIds = [...new Set(gaps)];
      record.node.state = 'succeeded';
      record.status = call.tool === 'research.crossref' ? 'bibliographic metadata only'
        : result.provenance ? 'original data linked; model validity not established'
        : call.tool.startsWith('asset.') ? 'original asset processed; scientific interpretation conditional'
        : parents.length ? 'derived from recorded parent results; validity conditional'
        : evidenceIds.length ? 'calculated; argument evidence linkage unverified'
        : 'calculated from supplied model assumptions';
    } catch (error) {
      if (record.node.state === 'pending') record.node.state = 'failed';
      record.status = record.node.state;
      record.error = String(error);
    }
  }
  return [...byId.keys()].map(id => records.get(id));
}
