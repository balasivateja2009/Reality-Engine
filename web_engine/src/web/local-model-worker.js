/* Optional browser-only pretrained inference. No evidence or questions are sent to a remote inference service. */
let runtime, language, detector;
async function load(id) {
  if (!runtime) {
    runtime = await import(LIB);
    runtime.env.allowLocalModels = false;
    runtime.env.useBrowserCache = true;
    if (runtime.env.backends?.onnx?.wasm) {
      runtime.env.backends.onnx.wasm.numThreads = 1;
      runtime.env.backends.onnx.wasm.proxy = false;
    }
  }
  return runtime;
}
function progress(id, p) {
  if (p.status === 'progress' && Number.isFinite(p.progress)) self.postMessage({
    id,
    progress: `Loading model: ${Math.round(p.progress)}% of current file`
  });
}
async function generate(id, p) {
  const R = await load(id);
  if (!language) {
    let device = 'wasm';
    try {
      if (self.navigator?.gpu && (await self.navigator.gpu.requestAdapter())) device = 'webgpu';
    } catch {}
    const settings = {
      revision: REVISION,
      dtype: 'q4',
      device,
      progress_callback: x => progress(id, x)
    };
    try {
      language = await R.pipeline('text-generation', LANGUAGE, settings);
    } catch (e) {
      if (device === 'wasm') throw e;
      language = await R.pipeline('text-generation', LANGUAGE, {
        ...settings,
        device: 'wasm'
      });
    }
  }
  const messages = [{
    role: 'system',
    content: 'You are a bounded classroom science request planner. Return only one JSON object in the supplied schema. No prose or code. Never supply harmful, personal identification, or unsafe experimental instructions. Do not invent observed quantities, calibration, evidence IDs or facts. Uncertain requests should have empty outputs and calls.'
  }, {
    role: 'user',
    content: p.prompt
  }];
  const out = await language(messages, {
    max_new_tokens: 384,
    do_sample: false,
    return_full_text: false
  });
  const value = out?.[0]?.generated_text;
  return typeof value === 'string' ? value : Array.isArray(value) ? String(value.at(-1)?.content || '') : '';
}
async function detect(id, p) {
  const R = await load(id);
  if (!detector) detector = await R.pipeline('object-detection', VISION, {
    revision: VISION_REVISION,
    dtype: 'q8',
    device: 'wasm',
    progress_callback: x => progress(id, x)
  });
  const rows = [];
  for (const frame of p.frames.slice(0, 6)) {
    const image = new R.RawImage(new Uint8ClampedArray(frame.rgba), frame.width, frame.height, 4);
    const result = await detector(image, {
      threshold: .65,
      percentage: false
    });
    rows.push({
      t: frame.t,
      width: frame.width,
      height: frame.height,
      objects: result.slice(0, 20).map(x => ({
        label: String(x.label),
        score: Number(x.score),
        box: x.box
      }))
    });
  }
  return rows;
}
self.onmessage = async e => {
  const {
    id,
    kind,
    payload
  } = e.data || {};
  try {
    const value = kind === 'plan' ? await generate(id, payload) : kind === 'detect' ? await detect(id, payload) : null;
    self.postMessage({
      id,
      value
    });
  } catch (err) {
    self.postMessage({
      id,
      error: String(err?.message || err)
    });
  }
};
