function rd7Validate(text, packet) {
  const p = rdParseReply(text, packet.requestId),
    ids = new Set(packet.evidence.map(e => e.id));
  if (p.calls.some(c => c.evidenceIds.some(id => !ids.has(id)))) throw Error('Tool call refers to evidence outside request');
  return p;
}
function rd7Next(packet, reply, results) {
  const next = {
    ...packet,
    requestId: crypto.randomUUID(),
    previousRounds: [...(packet.previousRounds || []), {
      reply,
      results
    }]
  };
  if (JSON.stringify(next).length > 950000) throw Error('Context budget reached. Save report and start a focused follow-up.');
  return next;
}
function rd7Verification(results) {
  return {
    originalLinked: results.filter(r => r.result?.provenance).length,
    modelComparisons: results.filter(r => ['asset.verify', 'asset.verifyODE', 'asset.fit'].includes(r.tool) && r.result?.provenance).map(r => ({
      tool: r.tool,
      metrics: r.result.metrics || r.result.holdout,
      sha256: r.result.provenance.sha256
    })),
    failed: results.filter(r => r.error).length,
    overall: 'Not a certification of scientific truth; evidence linkage and numerical comparisons are distinct.'
  };
}
