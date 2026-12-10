function localRound(packet, m) {
  return {
    reply: {
      requestId: packet.requestId,
      answer: m.answer,
      assumptions: m.assumptions,
      missingEvidence: m.missingEvidence,
      calls: []
    },
    results: m.results
  };
}
function localContext(m) {
  const context = {
    answer: m.answer.slice(0, 20000),
    limitations: m.assumptions,
    results: m.results.map(x => {
      if (x.error) return {
        tool: x.tool,
        error: x.error,
        evidenceIds: x.evidenceIds
      };
      const {
        contactSheet,
        diagnostics,
        rows,
        series,
        speedRows,
        ...rest
      } = x.result;
      return {
        tool: x.tool,
        evidenceIds: x.evidenceIds,
        result: {
          ...rest,
          rows: rows?.filter((_, i) => i % Math.max(1, Math.ceil(rows.length / 160)) === 0),
          series: series?.map(({
            rows,
            ...s
          }) => ({
            ...s,
            rows: rows.filter((_, i) => i % Math.max(1, Math.ceil(rows.length / 120)) === 0)
          })),
          note: 'Rows may be sampled. Original evidence and full measurements retained in local report.'
        }
      };
    })
  };
  if (JSON.stringify(context).length > 180000) context.results = context.results.map(x => ({
    tool: x.tool,
    evidenceIds: x.evidenceIds,
    error: x.error,
    provenance: x.result?.provenance,
    excerpt: JSON.stringify(x.result || {}).slice(0, 10000),
    note: 'Output excerpt; use local report for full measured rows.'
  }));
  return context;
}
async function localInvestigate(q, useModel = false) {
  aborter = new AbortController();
  setBusy(true);
  closeCapture();
  try {
    const choices = await getChoices(),
      prior = shownReport?.projectId === project.id ? shownReport : null;
    let m;
    if (globalThis.RDAgent?.canReuse(q, prior, choices)) {
      const results = structuredClone((prior.rounds || []).flatMap(v => v.results || []));
      m = RDAgent.compose(choices, q, {
        results,
        answer: '',
        assumptions: prior.assumptions || [],
        missingEvidence: []
      }, prior);
    } else m = await A.run(choices, q, aborter.signal, status, prior);
    if (useModel) m = await RDLocalModel.augment(q, choices, m, prior, aborter.signal, status);
    const packet = {
        requestId: crypto.randomUUID()
      },
      round = localRound(packet, m),
      r = {
        schema: 'rdbg.standalone-report.v1',
        id: crypto.randomUUID().replaceAll('-', ''),
        projectId: project.id,
        objective: q,
        provider: 'local',
        analysisVersion: '{{VERSION}}',
        model: useModel ? 'Optional Qwen2.5-0.5B / DETR browser planner' : 'Embedded scientific planner',
        state: m.presentation?.status || (m.results.some(x => x.result) ? m.results.some(x => x.error) || m.missingEvidence.length ? 'partial' : 'answered' : !m.missingEvidence.length && m.answer.includes('Relevant scientific concepts') ? 'answered' : 'partial'),
        presentation: m.presentation,
        answer: m.answer,
        assumptions: m.assumptions,
        missingEvidence: m.missingEvidence,
        evidence: choices.map(({
          blob,
          ...a
        }) => a),
        rounds: [round],
        verification: E.verification(m.results),
        verified: false,
        createdAt: new Date().toISOString()
      };
    try {
      await saveReport(r);
    } catch (e) {
      r.storageWarning = 'Save failed. Download the report now. ' + e.message;
    }
    renderReport(r);
    $('question').value = '';
    followContext = '';
    status('Analysis complete.');
  } catch (e) {
    status(String(e));
  } finally {
    aborter = null;
    setBusy(false);
    await refreshProject().catch(e => status(String(e)));
  }
}
async function investigate() {
  if (busy || recording) return;
  const p = currentProvider(),
    q = $('question').value.trim();
  if (!p || !q) {
    status(!p ? 'Choose an analysis mode.' : 'Enter your question.');
    return;
  }
  if (p.id === 'local' || p.id === 'browser') {
    const on = p.id === 'browser';
    if (on && !RDLocalModel.active() && !confirm('Enable optional on-device pretrained models? First use can download roughly 0.8 GB or more of model files and may use substantial memory and battery. No inference API is used. Continue only on a suitable device/network.')) return;
    RDLocalModel.enable(on);
    await localInvestigate(q, on);
    return;
  }
  RDLocalModel.enable(false);
  if (p.id === 'manual') {
    if (manual && manual.base.objective !== q) manual = null;
    show('manual');
    $('manual').open = true;
    await manualPrepare();
    $('manual').scrollIntoView({
      block: 'nearest'
    });
    return;
  }
  if (p.external && !confirm('Send your question and selected evidence context to ' + p.label + '? The provider may retain data and charge for API usage.')) return;
  if (recording || busy) {
    status('Finish the active operation first.');
    return;
  }
  closeCapture();
  const consent = p.external === true,
    researchAllowed = $('researchConsent').checked,
    maxRounds = 5;
  $('researchConsent').checked = false;
  aborter = new AbortController();
  setBusy(true);
  renderEvidence();
  try {
    status('Reading and checking selected originals…');
    const choices = await getChoices();
    const context = followContext || (shownReport ? (shownReport.objective || '') + '\nPrevious answer: ' + (shownReport.answer || '') + '\nPrevious verification: ' + JSON.stringify(shownReport.verification || {}) : '');
    const measured = await A.run(choices, q, aborter.signal, status);
    const {
      packet,
      images
    } = await W.prepare(project, q, choices, p, context, researchAllowed);
    packet.localMeasurements = localContext(measured);
    packet.instructions += ' Treat any reasoningAssessment with candidateUsable=false as unvalidated. A rejected physical model is not a finding. Ask about the intended region if necessary.';
    if (aborter.signal.aborted) throw Error('Stopped');
    const r = await W.automatic({
      base: packet,
      images,
      choices,
      provider: p,
      initialRound: localRound(packet, measured),
      maxRounds,
      signal: aborter.signal,
      ask: async (packet, images, signal) => (await post('/api/ai', {
        provider: p.id,
        packet,
        images,
        consent
      }, signal)).text,
      save: saveReport,
      progress: status
    });
    renderReport(r);
    status(r.state === 'answered' ? r.storageWarning ? 'Investigation complete, but cloud save failed. Export report now.' : temporary ? 'Answer ready · not saved to cloud.' : 'Investigation complete.' : `Investigation ${r.state}. ${r.error || 'See report.'}`);
    followContext = '';
    $('question').value = '';
  } catch (e) {
    status(String(e));
  } finally {
    aborter = null;
    setBusy(false);
    await refreshProject().catch(e => status(String(e)));
  }
}
async function manualPrepare() {
  setBusy(true);
  try {
    if (manual?.reply) {
      manual.packet = W.next(manual.base, manual.report.rounds, false);
      manual.reply = null;
    } else {
      const choices = await getChoices(),
        q = $('question').value.trim(),
        m = await A.run(choices, q, null, status);
      const {
        packet
      } = await W.prepare(project, q, choices, {
        id: 'manual',
        vision: false
      }, followContext);
      packet.localMeasurements = localContext(m);
      packet.instructions += ' Local measurements are computed from original bytes. Do not demand the original media if these measurements answer the question. Identity and semantic appearance may remain unknown. The auto.* results are not callable tools.';
      const round = localRound(packet, m);
      manual = {
        base: packet,
        packet,
        choices,
        report: {
          schema: 'rdbg.standalone-report.v1',
          id: crypto.randomUUID().replaceAll('-', ''),
          projectId: project.id,
          objective: packet.objective,
          provider: 'manual',
          evidence: packet.evidence.map(({
            text,
            ...e
          }) => e),
          rounds: [round],
          state: 'partial',
          answer: m.answer,
          assumptions: m.assumptions,
          missingEvidence: m.missingEvidence,
          verified: false,
          verification: E.verification(m.results)
        }
      };
      try {
        await saveReport(manual.report);
      } catch (e) {
        manual.report.storageWarning = e.message;
      }
      renderReport(manual.report);
    }
    $('manualPacket').value = JSON.stringify(manual.packet, null, 2);
    $('manualReply').value = '';
    $('copyManual').disabled = false;
    status('Measured results included in the request. Copy only if you want additional AI interpretation.');
  } catch (e) {
    status(String(e));
  } finally {
    setBusy(false);
  }
}
async function manualRun() {
  if (!manual) return;
  setBusy(true);
  try {
    const r = E.validate($('manualReply').value, manual.packet);
    const results = await E.execute(r, manual.packet, manual.choices);
    manual.reply = r;
    manual.report.rounds.push({
      reply: r,
      results
    });
    Object.assign(manual.report, {
      answer: r.answer,
      assumptions: r.assumptions,
      missingEvidence: r.missingEvidence,
      state: r.calls.length ? 'partial' : 'answered',
      verification: E.verification(manual.report.rounds.flatMap(x => x.results))
    });
    try {
      await saveReport(manual.report);
    } catch (e) {
      manual.report.storageWarning = 'Save failed; download the report. ' + e.message;
    }
    renderReport(manual.report);
    status(r.calls.length ? 'Calculations finished. Prepare next round to send results.' : 'Manual investigation complete.');
  } catch (e) {
    status(String(e));
  } finally {
    setBusy(false);
    await refreshProject();
  }
}
