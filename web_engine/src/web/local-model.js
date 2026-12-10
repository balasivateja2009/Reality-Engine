'use strict';

/* An opt-in real pretrained model; output is a proposal, never executable code or trusted measurements. */
const RDLocalModel = (() => {
  let worker = null,
    serial = 0,
    enabled = false;
  const allowed = new Set(['math.linearSolve', 'math.integrate', 'math.root', 'math.derivative', 'math.evaluate', 'math.sample', 'math.leastSquares', 'data.analyze', 'data.compareModels', 'data.residuals', 'asset.table', 'asset.series', 'asset.acquisitionSummary', 'asset.acquisitionSeries', 'signal.spectrum', 'signal.correlate', 'math.uncertainty', 'math.ode', 'math.adaptiveODE', 'math.fit', 'math.optimize', 'math.pde1D', 'math.wave1D', 'math.poisson2D', 'asset.fit', 'asset.verify', 'asset.verifyODE', 'data.resample']);
  const allowedConcept = /\b(?:calculus|derivative|integral|matrix|linear algebra|vector|eigenvalue|probability|variance|quantum|wavefunction|hamiltonian|entropy|thermodynamics|oscillation|pendulum|mechanics|frequency|fourier|optics|refraction|diffraction|interference|physics|statistics|regression|electricity|circuit|voltage|current|resistance|heat|temperature|gravity|acceleration|velocity|speed|momentum|energy|dimension|uncertainty|correlation)\b/i;
  const restricted = /\b(?:weapon|bomb|explosive|poison|firearm|gun|suicide|self.harm|kill|attack|porn|nude|drug|intoxicat|gambl|identify (?:this|that|the) person|whose face)\w*/i;
  function enable(v) {
    enabled = !!v;
    if (!enabled && worker) {
      worker.terminate();
      worker = null;
    }
  }
  function active() {
    return enabled;
  }
  function rpc(kind, payload, signal, progress = () => {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(Error('Stopped'));
      if (!worker) worker = new Worker('/local-model-worker.js', {
        type: 'module'
      });
      const w = worker,
        id = ++serial;
      let timer;
      const cleanup = () => {
        clearTimeout(timer);
        w.removeEventListener('message', message);
        w.removeEventListener('error', failure);
        signal?.removeEventListener('abort', stop);
      };
      const stop = () => {
        cleanup();
        w.terminate();
        if (worker === w) worker = null;
        reject(Error('Stopped or model timed out'));
      };
      const failure = e => {
        cleanup();
        w.terminate();
        if (worker === w) worker = null;
        reject(Error(e.message || 'Browser model failed to start'));
      };
      const message = e => {
        if (e.data?.id !== id) return;
        if (e.data.progress) {
          progress(e.data.progress);
          return;
        }
        cleanup();
        if (e.data.error) reject(Error(e.data.error));else resolve(e.data.value);
      };
      w.addEventListener('message', message);
      w.addEventListener('error', failure);
      signal?.addEventListener('abort', stop, {
        once: true
      });
      timer = setTimeout(stop, 240000);
      w.postMessage({
        id,
        kind,
        payload
      });
    });
  }
  function safeJSON(s) {
    if (typeof s !== 'string' || s.length > 16000) return null;
    try {
      const value = JSON.parse(s.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch {
      return null;
    }
  }
  function validateCalls(raw, choices, requestId) {
    if (!raw || !Array.isArray(raw.calls) || raw.calls.length > 3) return [];
    const ids = new Set(choices.map(a => a.id));
    const calls = [];
    for (const c of raw.calls) {
      if (!c || !allowed.has(c.tool) || !c.args || typeof c.args !== 'object' || Array.isArray(c.args) || !Array.isArray(c.evidenceIds) || c.evidenceIds.some(x => !ids.has(x))) return [];
      if (c.tool.startsWith('asset.') && (!ids.has(c.args.assetId) || !c.evidenceIds.includes(c.args.assetId))) return [];
      if (JSON.stringify(c.args).length > 12000) return [];
      calls.push({
        tool: c.tool,
        args: c.args,
        evidenceIds: c.evidenceIds
      });
    }
    try {
      return RDEngine.validate(JSON.stringify({
        requestId,
        answer: '',
        assumptions: [],
        missingEvidence: [],
        calls
      }), {
        requestId,
        evidence: choices.map(a => ({
          id: a.id
        }))
      }).calls;
    } catch {
      return [];
    }
  }
  function planPrompt(q, choices, prior) {
    const catalog = RDEngine.catalog().filter(t => allowed.has(t.id));
    const names = choices.map(a => ({
      id: a.id,
      name: a.name,
      type: a.type || a.mime
    }));
    return JSON.stringify({
      question: String(q).slice(0, 2500),
      previousQuestion: String(prior?.objective || '').slice(0, 600),
      evidence: names,
      outputSchema: {
        outputs: [{
          quantity: 'speed|vx|vy|abs_vx|abs_vy|velocity|acceleration|ax|ay|position|path|distance|displacement|duration',
          format: 'graph|csv|mean|max|min|value'
        }],
        target: 'candidate|head',
        overview: false,
        concept: 'optional classroom science search terms, no explanation',
        calls: [{
          tool: 'catalog identifier',
          args: {},
          evidenceIds: []
        }]
      },
      instructions: 'List every requested output separately. Signed horizontal velocity is vx; speed is magnitude; mean velocity is displacement/time. Do not substitute one for the other. Use calls only for supported mathematical or evidence calculations. Concept is keywords only, not an answer. No invented asset IDs. No free-form explanations.',
      catalog
    });
  }
  const compactValue = v => typeof v === 'number' && Number.isFinite(v) ? String(+v.toPrecision(7)) : null;
  function resultSection(x) {
    const r = x.result,
      metrics = [],
      paragraphs = [];
    if (x.error) return {
      title: x.tool,
      paragraphs: ['Calculation failed: ' + String(x.error).slice(0, 300)],
      metrics: []
    };
    for (const [k, v] of Object.entries(r || {})) {
      const a = compactValue(v);
      if (a !== null) metrics.push({
        label: k,
        value: a,
        unit: ''
      });else if (Array.isArray(v) && v.length <= 12 && v.every(Number.isFinite)) paragraphs.push(k + ': ' + v.map(compactValue).join(', '));
    }
    if (!metrics.length && !paragraphs.length) paragraphs.push('Structured numerical result retained in the downloadable report.');
    return {
      title: x.tool,
      paragraphs,
      metrics: metrics.slice(0, 20)
    };
  }
  async function augment(q, choices, m, prior, signal, progress) {
    if (!enabled || restricted.test(q)) return m;
    if (m.presentation?.focused && m.presentation.status === 'answered') return m;
    progress('Interpreting the scientific request with the local pretrained model…');
    let raw;
    try {
      raw = safeJSON(await rpc('plan', {
        prompt: planPrompt(q, choices, prior)
      }, signal, progress));
    } catch (e) {
      if (signal?.aborted) throw e;
      return note(m, 'Local pretrained model unavailable: ' + String(e.message || e).slice(0, 250));
    }
    if (!raw) return note(m, 'The pretrained model did not return a valid scientific plan.');
    const explicit = RDPlanner.parse(q, choices, prior);
    const plan = explicit || RDPlanner.modelPlan(raw, choices);
    if (plan && !m.presentation?.focused) {
      const next = RDPlanner.compose(choices, q, m, prior, RDAgent.assessMotion, RDAgent.clean, plan);
      if (next) m = next;
    }
    const requestId = crypto.randomUUID(),
      calls = validateCalls(raw, choices, requestId);
    if (calls.length) {
      const results = await RDEngine.execute({
        calls
      }, {
        requestId,
        projectId: choices[0]?.projectId,
        evidence: choices.map(a => ({
          id: a.id
        }))
      }, choices, () => signal?.aborted);
      if (signal?.aborted) throw Error('Stopped');
      m = {
        ...m,
        results: [...m.results, ...results]
      };
      const sections = results.map(resultSection);
      m = append(m, sections, 'Model-selected calculations use supplied arguments; the question-to-argument mapping is not independently verified.');
    }
    // A model may retrieve a relevant curated reference, not publish unsupported generated facts.
    if (typeof raw.concept === 'string' && raw.concept.length < 160 && allowedConcept.test(raw.concept) && !restricted.test(raw.concept) && !/\b(graph|plot|csv|calculate|compute)\b/i.test(q)) {
      const refs = RDReason.knowledge(raw.concept);
      if (refs.length && !m.presentation?.sections?.some(s => /Scientific explanation/.test(s.title))) m = append(m, [{
        title: 'Relevant scientific reference',
        paragraphs: refs.slice(0, 2).map(c => c.title + ' — ' + c.text),
        metrics: []
      }], 'The pretrained model selected these existing local references.');
    }
    return m;
  }
  function append(m, sections, limit) {
    const p = m.presentation || {
      schema: 'rdbg.local-answer.v1',
      sections: [],
      primaryPlots: [],
      missing: [],
      limitations: [],
      status: 'partial'
    };
    const next = {
      ...p,
      sections: [...p.sections, ...sections],
      limitations: RDAgent.clean([...(p.limitations || []), limit])
    };
    return {
      ...m,
      presentation: next,
      assumptions: next.limitations,
      answer: next.sections.map(s => [s.title, ...(s.paragraphs || []), ...(s.metrics || []).map(v => v.label + ': ' + v.value + ' ' + v.unit)].join('\n')).join('\n\n')
    };
  }
  function note(m, message) {
    const p = m.presentation;
    if (!p) return {
      ...m,
      missingEvidence: [...(m.missingEvidence || []), message]
    };
    const missing = RDAgent.clean([...(p.missing || []), message]);
    return {
      ...m,
      missingEvidence: missing,
      presentation: {
        ...p,
        missing,
        status: 'partial'
      }
    };
  }
  async function detect(frames, signal, progress) {
    if (!enabled || !frames.length) return null;
    const values = await rpc('detect', {
      frames
    }, signal, progress);
    if (!Array.isArray(values)) return null;
    const rows = values.map(f => ({
      t: f.t,
      width: f.width,
      height: f.height,
      objects: (f.objects || []).filter(o => typeof o.label === 'string' && /^[a-z0-9 -]{1,40}$/i.test(o.label) && Number.isFinite(o.score) && o.score >= .65 && ['xmin', 'ymin', 'xmax', 'ymax'].every(k => Number.isFinite(o.box?.[k]))).slice(0, 20)
    }));
    return {
      model: 'DETR ResNet-50 (pretrained, local browser)',
      sampledFrames: rows,
      limitations: ['Sampled object-class detections, not identity, continuous tracking, pose or verified object dimensions.']
    };
  }
  return {
    enable,
    active,
    augment,
    validateCalls,
    safeJSON,
    planPrompt,
    detect
  };
})();
globalThis.RDLocalModel = RDLocalModel;
