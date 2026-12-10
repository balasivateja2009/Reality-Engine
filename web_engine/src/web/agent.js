'use strict';

/* Local statistical intent recognition and evidence-grounded answer planner. No network, eval, or generative-model claim. */
const RDAgent = (() => {
  const examples = RDIntentExamples;
  const stop = new Set('a an the is are was were of to in at by for it its this that these those me my you your can could would should do does did be and or on with please i we how what'.split(' '));
  const synonyms = {
    moving: 'move',
    movement: 'move',
    moves: 'move',
    moved: 'move',
    velocities: 'velocity',
    accelerating: 'acceleration',
    accelerated: 'acceleration',
    frequencies: 'frequency',
    oscillating: 'oscillation',
    oscillations: 'oscillation',
    predictions: 'predict',
    prediction: 'predict',
    forecasting: 'forecast',
    explain: 'explain',
    explaining: 'explain',
    understand: 'understand',
    analyses: 'analyze',
    analyse: 'analyze',
    analyzing: 'analyze',
    analysing: 'analyze',
    recording: 'video',
    recordings: 'video',
    clip: 'video',
    footage: 'video',
    three: '3',
    dimensional: 'dimension',
    uncertain: 'uncertainty',
    reliability: 'reliable',
    slipping: 'slip',
    rolling: 'roll',
    positions: 'position',
    measurements: 'measurement',
    equations: 'equation',
    models: 'model',
    values: 'value',
    numbers: 'numerical',
    errors: 'error',
    sounds: 'sound',
    harmonics: 'harmonic',
    waves: 'wave',
    turning: 'turn',
    tilting: 'tilt',
    observations: 'observation'
  };
  function words(s) {
    return (String(s).toLowerCase().match(/[a-z0-9]+/g) || []).map(w => synonyms[w] || w).filter(w => !stop.has(w));
  }
  function features(s) {
    const w = words(s),
      a = [...w];
    for (let i = 1; i < w.length; i++) a.push(w[i - 1] + ' ' + w[i]);
    return [...new Set(a)];
  }
  const docs = Object.entries(examples).flatMap(([label, items]) => items.map(text => ({
      label,
      features: features(text)
    }))),
    idf = new Map();
  for (const d of docs) for (const t of d.features) idf.set(t, (idf.get(t) || 0) + 1);
  const weight = t => Math.log(1 + docs.length / (1 + (idf.get(t) || 0)));
  for (const d of docs) d.norm = Math.hypot(...d.features.map(weight));
  function understand(q, types = [], previous = '') {
    const terms = features(q),
      set = new Set(terms),
      norm = Math.hypot(...terms.map(weight)) || 1,
      scores = {};
    for (const d of docs) {
      let s = 0;
      for (const t of d.features) if (set.has(t)) s += weight(t) ** 2;
      s /= norm * (d.norm || 1);
      scores[d.label] = Math.max(scores[d.label] || 0, s);
    }
    const text = String(q).toLowerCase();
    const explicit = {
      motion: /\b(speed|velocity|acceleration|trajectory|displacement|track|path|move|moving|movement|motion|head|turn|tilt|quickly)\b/,
      dynamics: /\b(equation|pendulum|damping|force|energy|oscillation|rolling|slip|random|periodic)\b/,
      forecast: /\b(predict|forecast|extrapolate|future|after the end|next position)\b/,
      geometry: /\b(depth|3d|stereo|disparity|point cloud|dimension|size|length|calibration)\b/,
      audio: /\b(audio|sound|hear|pitch|speech|frequency spectrum|harmonics)\b/,
      data: /\b(dataset|csv|variance|probability|normalize|expectation|regression|correlation)\b/,
      quality: /\b(uncertainty|accuracy|reliable|trust|limitations|prove|confidence|error|missing)\b/
    };
    for (const [k, re] of Object.entries(explicit)) if (re.test(text)) scores[k] = Math.max(scores[k] || 0, .65);
    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    let intents = ranked.filter(([k, v]) => v >= .28 && v >= ranked[0][1] * .55).map(x => x[0]).slice(0, 4);
    const known = globalThis.RDReason?.knowledge(q) || [];
    const follow = /^(why|how|what does|what about|explain|elaborate|tell me more|is that|can you explain)\b/i.test(q.trim()) && !!previous;
    if (!intents.length && follow) intents = ['concept'];
    if (!intents.length && types.length && /^(analy[sz]e|investigate|explain|describe|what.*happen|what.*see|tell me)/i.test(q)) intents = ['overview'];
    if (known.length && /^(explain|define|teach|what is|what are|why|how does)\b/i.test(q.trim()) && !intents.includes('concept')) intents.unshift('concept');
    if (!intents.length && known.length) intents = ['concept'];
    if (intents.includes('calculation') && globalThis.RDReason?.evaluateQuestion(q) == null) intents = intents.filter(x => x !== 'calculation');
    if (!intents.length && globalThis.RDReason?.evaluateQuestion(q)) intents = ['calculation'];
    if (!intents.length && globalThis.RDRequest) {
      const p = RDRequest.classify(q),
        top = p[0],
        map = {
          audio: 'audio',
          geometry: 'geometry',
          probability: 'data',
          quality: 'quality',
          dynamics: 'dynamics',
          forecast: 'forecast',
          overview: 'overview',
          concept: 'concept',
          speed: 'motion',
          velocity: 'motion',
          acceleration: 'motion',
          acceleration_components: 'motion',
          position: 'motion',
          path: 'motion',
          head: 'motion',
          body: 'motion',
          distance: 'motion',
          displacement: 'motion'
        };
      if (top.score >= .75 && top.score - p[1].score >= .35 && map[top.label] && (top.label !== 'concept' || known.length)) intents = [map[top.label]];
    }
    return {
      intents,
      primary: intents[0] || 'unknown',
      matchScore: ranked[0]?.[1] || 0,
      method: 'TF-IDF nearest-example intent model with explicit scientific cues; score is similarity, not probability',
      followUp: follow,
      unknown: !intents.length
    };
  }
  const fmt = (x, n = 4) => Number.isFinite(x) ? Number(x.toPrecision(n)).toString() : 'not available';
  const clean = v => Array.isArray(v) ? [...new Set(v.filter(x => typeof x === 'string').map(x => x.trim().replace(/^[-*•]\s+/, '')).filter(x => x && !/^[-*•_\s]+$/.test(x)))] : [];
  // Independent motion saliency in the image. No face recognition or inference of personal attributes.
  function sceneMotion(frames, w, h, diagnostics) {
    const cols = 8,
      rows = 6,
      grid = Array(cols * rows).fill(0),
      counts = [],
      centers = [],
      agreements = [];
    let broad = 0,
      usable = 0;
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1],
        b = frames[i];
      if (a.skip || b.skip) continue;
      const hist = new Uint32Array(256);
      let samples = 0;
      for (let y = 1; y < h; y += 3) for (let x = 1; x < w; x += 3) {
        hist[Math.abs(b.gray[y * w + x] - a.gray[y * w + x])]++;
        samples++;
      }
      let acc = 0,
        noise = 0;
      for (; noise < 255; noise++) {
        acc += hist[noise];
        if (acc >= samples * .75) break;
      }
      const threshold = Math.max(15, noise * 3 + 5),
        local = Array(cols * rows).fill(0),
        box = diagnostics?.[i]?.box;
      let sx = 0,
        sy = 0,
        weight = 0,
        changed = 0,
        inside = 0;
      const pad = box ? Math.max(5, Math.sqrt(box[2] * box[3]) * .45) : 0;
      for (let y = 1; y < h; y += 2) for (let x = 1; x < w; x += 2) {
        const d = Math.abs(b.gray[y * w + x] - a.gray[y * w + x]);
        if (d < threshold) continue;
        const v = d - threshold + 1;
        changed++;
        weight += v;
        sx += x * v;
        sy += y * v;
        local[Math.min(rows - 1, Math.floor(y * rows / h)) * cols + Math.min(cols - 1, Math.floor(x * cols / w))] += v;
        if (box && x >= box[0] - pad && x <= box[0] + box[2] + pad && y >= box[1] - pad && y <= box[1] + box[3] + pad) inside += v;
      }
      const fraction = changed / (Math.ceil(w / 2) * Math.ceil(h / 2));
      if (fraction > .35) {
        broad++;
        continue;
      }
      counts.push(fraction);
      if (weight > 0 && fraction > .0007) {
        usable++;
        for (let k = 0; k < grid.length; k++) grid[k] += local[k] / weight;
        centers.push([b.t, sx / weight / w, sy / weight / h]);
        if (box) agreements.push(inside / weight);
      }
    }
    const total = grid.reduce((s, x) => s + x, 0),
      ranked = grid.map((v, i) => ({
        column: i % cols,
        row: Math.floor(i / cols),
        share: total ? v / total : 0
      })).sort((a, b) => b.share - a.share);
    const top = ranked[0],
      mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
    return {
      gridColumns: cols,
      gridRows: rows,
      activityGrid: grid.map(v => total ? v / total : 0),
      activeIntervals: usable,
      examinedIntervals: frames.length - 1,
      broadIntervals: broad,
      meanChangedFraction: mean(counts),
      dominantRegion: total ? {
        horizontal: top.column < 3 ? 'left' : top.column > 4 ? 'right' : 'center',
        vertical: top.row < 2 ? 'upper' : top.row > 3 ? 'lower' : 'middle',
        ...top
      } : null,
      activityCenters: centers,
      candidateMotionAgreement: mean(agreements),
      agreementIntervals: agreements.length,
      limitations: ['Frame differences measure changing luminance, not semantic object identity. Lighting, occlusion, camera motion and internal movement can contribute. Agreement is a diagnostic, not a probability.']
    };
  }
  function assessMotion(r, q) {
    const s = r.sceneMotion,
      agreement = s?.candidateMotionAgreement,
      quality = r.status === 'candidate trajectory' && r.coverage >= .7;
    const mismatch = Number.isFinite(agreement) && s.agreementIntervals >= 5 && agreement < .38;
    const recurring = r.visualRegions?.recurringRegions || [];
    const separateSubject = recurring.some(g => {
      const samples = g.samples.map(f => {
        const d = r.diagnostics?.reduce((best, d) => !best || Math.abs(d.t - f.t) < Math.abs(best.t - f.t) ? d : best, null);
        if (!d?.box) return null;
        const [x, y, w, h] = f.box,
          [a, b, c, e] = d.box;
        return Math.hypot(x + w / 2 - a - c / 2, y + h / 2 - b - e / 2) > Math.max(w, h, c, e);
      }).filter(v => v !== null);
      return samples.length >= 3 && samples.filter(Boolean).length / samples.length >= .75;
    });
    const valid = r.rows.filter(p => Number.isFinite(p[1]) && Number.isFinite(p[2]));
    const c = r.circularGeometry;
    const centerAbove = c && valid.length && valid.filter(p => p[2] > c.centerPixels[1]).length / valid.length > .95;
    const fits = c?.dynamics?.candidates || [],
      positive = fits.filter(v => v.restoringPerSecondSquared > 0 && v.dampingPerSecond >= 0);
    const goodArc = c && c.radialRMSEPixels / Math.max(c.radiusPixels, 1) < .025 && c.angularRangeRad > .35;
    const pendulum = !!(quality && !mismatch && !separateSubject && goodArc && centerAbove && positive.length);
    const personTarget = /\b(head|face|person|human|body|neck|eyes|look|gesture)\b/i.test(q);
    const reasons = [];
    if (!quality) reasons.push('Not enough reliable candidate positions to establish continuous motion.');
    if (mismatch) reasons.push('The detected candidate accounts for little of the independently observed changing image activity. It may not be the intended target.');
    if (separateSubject) reasons.push('A recurring face-like region is separate from the generic motion candidate; they must not be treated as the same target.');
    if (personTarget) reasons.push('This tracker does not identify anatomical landmarks or people; head or body angles cannot be measured from its centroid.');
    if (c && !pendulum) reasons.push('A circular fit alone does not establish pendulum dynamics. Fixed pivot, restoring-force signs and target consistency are not sufficiently supported.');
    return {
      candidateUsable: quality && !mismatch && !personTarget && !separateSubject,
      candidateIdentityVerified: false,
      sceneMismatch: mismatch,
      separateSubject,
      personTarget,
      pendulumCandidate: pendulum,
      acceptedDynamics: pendulum ? positive.sort((a, b) => a.holdoutAccelerationRMSE - b.holdoutAccelerationRMSE) : [],
      reasons
    };
  }
  const section = (title, paragraphs = [], metrics = []) => ({
    title,
    paragraphs: clean(paragraphs),
    metrics: metrics.filter(m => m && m.value != null)
  });
  const metric = (label, value, unit = '') => ({
    label,
    value: fmt(value),
    unit
  });
  function modelText(m, axis, units) {
    if (!m?.selected) return null;
    const s = m.selected,
      base = m.models?.find(x => x.name === 'Constant');
    if (base && s.name !== 'Constant' && s.holdoutRMSE >= base.holdoutRMSE * .98) return `${axis}: no convincing improvement over a constant baseline on held-out data.`;
    const out = [`${axis}: ${s.name.toLowerCase()} candidate; held-out error ${fmt(s.holdoutRMSE)} ${units}.`];
    if (s.angularFrequencies) out.push('Angular frequencies: ' + s.angularFrequencies.map(x => fmt(x)).join(', ') + ' rad per input time unit.');
    if (s.period) out.push('Estimated period: ' + fmt(s.period) + ' input time units.');
    if (s.decayPerUnit > 0) out.push('Estimated decay coefficient: ' + fmt(s.decayPerUnit) + ' per input time unit.');
    return out.join(' ');
  }
  function compose(choices, q, m, prior) {
    const multi = globalThis.RDPlanner?.compose(choices, q, m, prior, assessMotion, clean);
    if (multi) return multi;
    const focused = globalThis.RDRequest?.compose(choices, q, m, prior, assessMotion, clean);
    if (focused) return focused;
    const data = globalThis.RDPlanner?.dataCompose(choices, q, m, clean);
    if (data) return data;
    const plan = understand(q, choices.map(a => a.type), prior?.objective),
      intent = new Set(plan.intents),
      overview = intent.has('overview') || plan.unknown,
      sections = [],
      missing = clean(m.missingEvidence),
      limits = clean(m.assumptions),
      computed = m.results.filter(x => x.result);
    const byId = new Map(choices.map(a => [a.id, a]));
    const sourceName = x => byId.get(x.evidenceIds?.[0])?.name || '';
    let answered = false;
    const add = (t, p, ms) => {
      const s = section(t, p, ms);
      if (s.paragraphs.length || s.metrics.length) sections.push(s);
    };
    for (const x of computed) {
      const r = x.result,
        name = sourceName(x);
      if (x.tool === 'auto.motion') {
        const a = assessMotion(r, q);
        r.reasoningAssessment = a;
        const s = r.sceneMotion,
          obs = [];
        if (s?.dominantRegion) obs.push(`Changing image detail is most concentrated in the ${s.dominantRegion.vertical} ${s.dominantRegion.horizontal} of the frame. This locates motion, not what is moving.`);
        if (s && s.activeIntervals === 0) obs.push('No substantial changing region was found at the selected sampling resolution.');
        if (!s) obs.push('A candidate image trajectory was extracted; independent scene-motion verification is unavailable.');
        if (r.visualRegions?.recurringRegions?.length) {
          const v = r.visualRegions.recurringRegions[0];
          obs.push(`A trained local detector found a recurring face-like region in ${v.sampleCount} of ${r.visualRegions.sampledFrames} sampled frames. It cannot identify the person or infer head angle. Missed detections do not prove disappearance.`);
        }
        if (r.semanticRegions?.sampledFrames) {
          const labels = [...new Set(r.semanticRegions.sampledFrames.flatMap(f => f.objects.map(o => o.label)))];
          if (labels.length) obs.push('Sampled object detections: ' + labels.join(', ') + '. These are model candidates, not verified identities.');
        }
        if (a.separateSubject) obs.push('The recurring face-like region and the generic motion candidate occupy different parts of the image. I cannot assume the latter measures the intended subject.');
        if (a.sceneMismatch) obs.push('The tracked candidate may not represent the main moving subject. I would not use its fitted equations to explain the whole recording.');
        if (a.personTarget) obs.push('I can locate changing image regions, but cannot reliably identify or measure the requested anatomical feature.');
        if (a.candidateUsable) obs.push('A candidate track was recovered, but its identity is not verified. Review the replay before interpreting it as the intended object.');
        const ms = [metric('Accepted samples', r.acceptedFrames), {
          label: 'Tracking coverage',
          value: fmt(r.coverage * 100),
          unit: '%'
        }, metric('Duration', r.durationSeconds, 's')].filter(v => v.value !== 'not available');
        if (Number.isFinite(s?.candidateMotionAgreement)) ms.push({
          label: 'Activity agreement',
          value: fmt(s.candidateMotionAgreement * 100),
          unit: '%'
        });
        add(name ? 'Observations · ' + name : 'Video observations', obs, ms);
        answered = answered || overview || intent.has('quality') || intent.has('motion');
        if (a.candidateUsable && (overview || intent.has('motion') || intent.has('dynamics') || intent.has('forecast'))) {
          add('Measured candidate motion', [r.registration ? 'Coordinates are conditionally corrected for 2D translation.' : 'Coordinates are uncalibrated image pixels; camera motion was not corrected.', 'Path is summed only between adjacent accepted samples.'], [metric('Observed path', r.observedAdjacentPathPixels, 'px'), metric('Median adjacent speed', r.medianAdjacentSpeedPixelsPerSecond, 'px/s')]);
          if (intent.has('dynamics') || intent.has('forecast')) {
            const p = [modelText(r.scientificModels?.x, 'Horizontal', 'px'), modelText(r.scientificModels?.y, 'Vertical', 'px')];
            if (a.pendulumCandidate) {
              const d = a.acceptedDynamics[0];
              p.push(`A planar pendulum is a conditional candidate, not established identity. Estimated restoring coefficient ${fmt(d.restoringPerSecondSquared)} s⁻²; damping ${fmt(d.dampingPerSecond)} s⁻¹. Held-out acceleration error ${fmt(d.holdoutAccelerationRMSE)} rad/s².`);
            } else if (r.circularGeometry) p.push('Pendulum dynamics are not established; unsupported equations are excluded from the conclusion.');
            if (intent.has('forecast')) {
              const mx = r.scientificModels?.x,
                my = r.scientificModels?.y,
                last = r.rows.at(-1)?.[0],
                t = RDReason.targetTime(q, last);
              const good = m => m?.selected && m.models?.some(b => b.name === 'Constant' && m.selected.holdoutRMSE < b.holdoutRMSE * .7);
              if (Number.isFinite(t) && good(mx) && good(my) && t >= last && t - last <= mx.timeScale * .5) p.push(`Conditional short-horizon forecast at ${fmt(t)} s: (${fmt(RDReason.predict(mx, t))}, ${fmt(RDReason.predict(my, t))}) px. No calibrated prediction interval.`);else missing.push('A reliable forecast requires a specified short time horizon and models that clearly outperform baselines.');
            }
            add('Model interpretation', p);
            answered = true;
          }
        }
        if (overview && r.visualRegions?.recurringRegions?.length) missing.push('The local vision model detects regions but does not interpret actions, speech or scene semantics.');
        if (a.reasons.length) {
          limits.push(...a.reasons);
          if (!a.candidateUsable) missing.push('Confirm the intended moving region using the video replay; current measurements cannot establish its exact path.');
        }
        if (intent.has('audio') && !computed.some(y => y.tool === 'asset.audio' && y.evidenceIds?.includes(x.evidenceIds?.[0]))) missing.push('Audio from this video was not decoded successfully.');
        if (intent.has('dynamics') && !a.pendulumCandidate && /\b(pendulum|force|energy|mass|cause|derive|equation)\b/i.test(q)) missing.push('A governing physical equation requires a justified target, geometry and force model; a curve fit alone is not sufficient.');
        if (intent.has('geometry')) missing.push('Absolute dimensions or 3D position require independent calibration or suitable multiple views.');
        if (intent.has('dynamics') && /\b(roll|rolling|slip|rotation)\b/i.test(q)) missing.push('Rotation/no-slip requires tracking a visible orientation marker; center motion is insufficient.');
      } else if (x.tool === 'auto.table') {
        for (const s of r.series || []) {
          if (s.interpretationError) {
            add(s.columns[1], [s.interpretationError], []);
            missing.push(s.interpretationError);
            continue;
          }
          if (s.probability) {
            const p = s.probability;
            add(s.columns[1] + ' · probability', ['Piecewise-linear density integrated over the supplied interval.'], [metric('Input integral', p.integral), metric('Mean', p.mean), metric('Variance', p.variance), metric('Standard deviation', p.standardDeviation)]);
          } else {
            const m = s.scientificModel,
              sel = m?.selected,
              lines = [`${s.rows.length} valid numerical pairs.`, modelText(m, 'Fitted relation', 'input units')];
            const ms = [];
            if (sel?.name === 'Offset exponential') {
              ms.push(metric('Asymptote', sel.coefficients[0]), metric('Decay coefficient', sel.decayPerUnit), metric('Time constant', 1 / sel.decayPerUnit));
            }
            if (sel?.name === 'Damped sinusoid') {
              ms.push(metric('Amplitude', sel.amplitude), metric('Angular frequency', sel.angularFrequency), metric('Phase', sel.phaseRad, 'rad'), metric('Damping', sel.decayPerUnit));
            }
            if (intent.has('forecast') && m) {
              const t = RDReason.targetTime(q, s.rows.at(-1)[0]);
              if (Number.isFinite(t) && Math.abs(t - m.timeOrigin) <= 1.5 * m.timeScale && m.models?.some(b => b.name === 'Constant' && m.selected.holdoutRMSE < b.holdoutRMSE * .7)) lines.push(`Conditional prediction at ${fmt(t)}: ${fmt(RDReason.predict(m, t))}. Not a measured value.`);else missing.push('Requested prediction is unspecified or beyond the conservative local extrapolation horizon.');
            }
            add(s.columns[1] + ' vs ' + s.columns[0], lines, ms);
          }
        }
        answered = true;
      } else if (x.tool === 'asset.audio') {
        const a = r.spectralInterpretation,
          peaks = a?.peaks || r.analysis?.peaks || [];
        add('Sound analysis' + (name ? ' · ' + name : ''), [peaks.length ? 'Prominent frequency peaks were measured in a finite audio window.' : 'No prominent peaks were found.', a?.fundamental ? `Possible harmonic spacing: ${fmt(a.fundamental.frequencyHz)} Hz (${a.fundamental.observed ? 'observed' : 'not among prominent peaks'}).` : null, 'This is not speech recognition or identification of a sound source.'], peaks.slice(0, 6).map((p, i) => metric('Peak ' + (i + 1), p.frequencyHz, 'Hz')));
        if (intent.has('audio') || overview) answered = true;
        if (/\b(speech|said|saying|words|transcribe|hear)\b/i.test(q)) missing.push('Local audio analysis does not transcribe speech.');
      } else if (x.tool === 'auto.sensors') {
        const count = (r.rows || []).filter(row => row.slice(1).some(Number.isFinite)).length;
        add('Motion sensors', ['Sensor event receipt times are not verified hardware timestamps. Absolute position is not inferred.'], [metric('Usable retained rows', count), metric('Receipt rate', r.meanSamplingHz, 'Hz')]);
        answered = true;
      } else if (x.tool === 'asset.stereo') {
        const zs = (r.points || []).map(p => p.pointMeters?.[2]).filter(Number.isFinite);
        add('Calibrated depth', ['Depth is conditional on the supplied stereo calibration and rectification.'], [metric('Reconstructed points', zs.length), metric('Nearest depth', Math.min(...zs), 'm'), metric('Farthest depth', Math.max(...zs), 'm')]);
        answered = true;
      } else if (x.tool === 'asset.imageFeatures') {
        const labels = [...new Set((r.semanticRegions?.sampledFrames || []).flatMap(f => f.objects.map(o => o.label)))];
        add('Image observations', [labels.length ? 'Sampled object-class candidates: ' + labels.join(', ') + '. Not verified identity or physical dimensions.' : 'Local luminance features were extracted. Object identity and physical size are not inferred.'], [metric('Detected features', r.corners?.length || 0)]);
        answered = true;
      } else if (x.tool === 'local.expression') {
        add('Calculated answer', [`${r.expression} = ${fmt(r.value, 10)}`]);
        answered = true;
      }
    }
    const knowledge = !choices.length || intent.has('concept') && /^(explain|define|teach|what (?:is|are) (?:the meaning|a |an ))/i.test(q.trim()) ? RDReason.knowledge(q) : [];
    if (knowledge.length) {
      add('Scientific explanation', knowledge.map(c => c.title + ' — ' + c.text));
      if (!choices.length) answered = true;
    } else if (prior && plan.followUp && intent.has('concept')) {
      add('Context from previous investigation', [`Previous question: ${prior.objective}. The previous measurement is available below, but this follow-up has no matching local explanation.`]);
    }
    if (!answered || plan.unknown) {
      missing.push('The exact question is not understood by the local intent model. These are bounded observations, not a complete answer. Ask about a specific measurement or use optional authorized AI for broader reasoning.');
    }
    if (!sections.length) add('What I can establish', ['No supported calculation or local concept match. No answer has been invented.']);
    const motionResults = computed.filter(x => x.tool === 'auto.motion');
    if (motionResults.length) {
      const unresolved = motionResults.some(x => !x.result.reasoningAssessment?.candidateUsable);
      const visual = motionResults.some(x => x.result.visualRegions?.recurringRegions?.length);
      const lead = unresolved ? visual ? 'The video contains a recurring face-like region and separate changing image activity. The current measurements do not establish the intended subject’s complete motion.' : 'There is measurable image activity, but the available track is not reliable enough for the requested physical interpretation.' : 'A candidate image trajectory is measurable. Its physical interpretation is conditional on target identity and calibration.';
      sections.unshift(section('In short', [lead]));
    }
    const presentation = {
      schema: 'rdbg.local-answer.v1',
      plan,
      sections,
      missing: clean(missing),
      limitations: clean(limits),
      status: !answered || plan.unknown || missing.length || m.results.some(x => x.error) ? 'partial' : 'answered'
    };
    const answer = sections.map(s => s.title + '\n' + s.paragraphs.join('\n\n') + (s.metrics.length ? '\n' + s.metrics.map(v => v.label + ': ' + v.value + (v.unit ? ' ' + v.unit : '')).join('\n') : '')).join('\n\n');
    return {
      ...m,
      answer,
      assumptions: presentation.limitations,
      missingEvidence: presentation.missing,
      presentation
    };
  }
  function canReuse(q, prior, choices) {
    if (!prior || prior.analysisVersion !== '{{VERSION}}' || prior.provider !== 'local' || !prior.presentation || !prior.evidence?.length || choices.length !== prior.evidence.length) return false;
    const p = understand(q, choices.map(a => a.type), prior.objective);
    const focus = globalThis.RDRequest?.plan(q, choices.map(a => a.type), prior);
    if (focus?.focus && focus.target === 'candidate' && prior.rounds?.some(z => z.results?.some(x => x.tool === 'auto.motion' && x.result))) {
      return choices.every(a => prior.evidence.some(b => b.id === a.id && b.sha256 === a.sha256));
    }
    if (!p.followUp || !p.intents.length || p.intents.some(x => !['quality', 'concept'].includes(x))) return false;
    return choices.every(a => prior.evidence.some(b => b.id === a.id && b.sha256 === a.sha256));
  }
  return {
    understand,
    sceneMotion,
    assessMotion,
    compose,
    canReuse,
    clean
  };
})();
globalThis.RDAgent = RDAgent;
