// A single registry dispatches both legacy flat calls and dependency graphs.
const rdOriginalReaders = {
  'asset.table': rdRunAssetTool, 'asset.audio': rdRunAssetTool,
  'asset.series': rd7Asset, 'asset.fit': rd7Asset, 'asset.verify': rd7Asset, 'asset.verifyODE': rd7Asset,
  'asset.imageFeatures': rd7Media, 'asset.matchFrames': rd7Media, 'asset.attitude': rd7AttitudeAsset,
  'asset.recordingAttitude': rd8RecordingAttitude, 'asset.stereo': rd8Asset, 'asset.trackRegions': rd8Asset,
  'asset.twoView': rd9TwoView, 'asset.acquisitionSummary': rdAcquisition,
  'asset.acquisitionOrientation': rdAcquisition, 'asset.acquisitionSeries': rdAcquisition,
  'research.crossref': rdResearch
};
for (const [id, handler] of Object.entries(rdOriginalReaders)) rdTools[id].execute = handler;
async function rdExecuteOne(call, packet, choices) {
  const tool = rdTools[call.tool];
  const result = tool.execute ? await tool.execute(call, choices, packet) : tool.run(call.args);
  const p = result?.provenance;
  if (p?.sha256) {
    const ids = p.sourceAssetIds ?? [p.sourceAssetId];
    const digests = Array.isArray(p.sha256) ? p.sha256 : [p.sha256];
    if (ids.length !== digests.length) throw Error('Incomplete evidence hash mapping');
    for (const [index, id] of ids.entries()) {
      if (!call.evidenceIds.includes(id)) throw Error('Result refers to an undeclared original');
      const expected = packet.evidence.find(e => e.id === id)?.sha256;
      if (expected && expected !== digests[index]) throw Error('Original evidence hash differs from the investigation packet');
    }
  }
  return result;
}
function rdValidateGraph(text, packet) {
  const reply = rd7Validate(text, packet);
  rdCompileCalls(reply.calls, packet);
  return reply;
}
globalThis.RDEngine = {
  tools: rdTools,
  catalog: rdCatalog,
  evidence: rdEvidenceSummary,
  previews: rd8Previews,
  validate: rdValidateGraph,
  execute: rdExecuteGraph,
  verification: rd7Verification,
  run: rdRunTool,
  relative: rd9Relative,
  normalizeAcquisition: rd10Normalize,
  csv: rdCsv,
  callProtocol: rdCallProtocol,
  quantities: {
    parseUnit: rdParseUnit,
    parseColumnUnit: rdParseColumnUnit,
    convert: rdConvertUnitValue,
    combine: rdCombineUnits,
    quantity: rdQuantity,
    makeFrame: rdMakeFrame,
    transformPoints3D: rdTransformPoints3D
  },
  world: {
    normalizeScene: rdNormalizeScene,
    createFromDescription: rdCreateSceneFromDescription,
    fromReconstruction: rdSceneFromReconstruction,
    simulate: rdSimulateScene,
    exportAdapter: rdExportSceneAdapter
  },
  circuits: {
    parseNetlist: rdParseNetlist,
    solveDC: rdCircuitSolveDC,
    solveAC: rdCircuitSolveAC,
    solveTransient: rdCircuitSolveTransient,
    toScene: rdCircuitToScene
  },
  diagnosis: {
    discrepancy: rdDiagnoseDiscrepancy,
    compareScene: rdSceneCompareObservation
  }
};
