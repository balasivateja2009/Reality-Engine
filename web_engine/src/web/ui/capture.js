async function openCapture() {
  if (stream) {
    show('capturePanel');
    return;
  }
  if (!isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    status('Camera and sensors require a trusted secure browser context. Use localhost on the host computer or trusted HTTPS for a phone.');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: {
          ideal: 'environment'
        },
        ...($('captureQuality').value === 'hd' ? {
          width: {
            ideal: 1280
          },
          height: {
            ideal: 720
          }
        } : {})
      },
      audio: $('rawAudio').checked ? {
        autoGainControl: false,
        noiseSuppression: false,
        echoCancellation: false
      } : true
    });
  } catch (e) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: {
            ideal: 'environment'
          }
        },
        audio: false
      });
      status('Camera opened without microphone.');
    } catch (e) {
      status('Camera unavailable: ' + e.message);
      return;
    }
  }
  $('video').srcObject = stream;
  show('capturePanel');
  $('takePhoto').disabled = false;
  $('startRecord').disabled = typeof MediaRecorder === 'undefined';
  $('sensorStatus').textContent = 'Sensor access will be requested when recording starts. Browser receipt timestamps are not guaranteed frame timestamps.';
}
function closeCapture() {
  if (recording) return;
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  $('video').srcObject = null;
  show('capturePanel', false);
}
async function takePhoto() {
  const v = $('video');
  if (!v.videoWidth || !v.videoHeight) {
    status('Camera image not ready.');
    return;
  }
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  const b = await new Promise(r => c.toBlob(r, 'image/png'));
  if (b) await uploadFiles([new File([b], `Photo_${Date.now()}.png`, {
    type: b.type
  })]);
}
function offerRecovery(reason = 'Unsaved capture remains in this tab.') {
  status(reason + ' Download the unsaved capture before leaving.');
  if (pendingRecording) {
    const b = elem('button', 'Download unsaved video', 'secondary small');
    b.onclick = () => {
      const f = pendingRecording;
      if (f) {
        downloadBlob(f, 'Unsynced_recording.' + (f.type.includes('mp4') ? 'mp4' : 'webm'));
        pendingRecording = null;
      }
      b.remove();
    };
    $('status').append(b);
  }
  if (pendingManifest) {
    const b = elem('button', 'Download unsaved sensor readings', 'secondary small');
    b.onclick = () => {
      if (pendingManifest) {
        downloadBlob(new Blob([JSON.stringify(pendingManifest.data)], {
          type: 'application/json'
        }), pendingManifest.name);
        pendingManifest = null;
      }
      b.remove();
    };
    $('status').append(b);
  }
}
async function startRecord() {
  if (!stream || recording || busy) return;
  if (pendingRecording || pendingManifest) {
    offerRecovery();
    return;
  }
  let permission = 'not requested';
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') permission = await DeviceMotionEvent.requestPermission();else permission = 'browser event availability not established';
  } catch (e) {
    permission = 'denied or unavailable';
  }
  sensorSamples = [];
  let invalidSensorEvents = 0;
  recordStart = performance.now();
  recordOrigin = new Date().toISOString();
  const safeTrack = t => ({
    kind: t.kind,
    settings: Object.fromEntries(Object.entries(t.getSettings()).filter(([k]) => !['deviceId', 'groupId', 'label'].includes(k)))
  });
  recordSettings = stream.getTracks().map(safeTrack);
  const finite = x => Number.isFinite(x) ? x : null;
  sensorListener = e => {
    if (sensorSamples.length >= 100000) return;
    const a = e.accelerationIncludingGravity,
      g = e.rotationRate,
      l = e.acceleration;
    if (![a?.x, a?.y, a?.z, g?.alpha, g?.beta, g?.gamma, l?.x, l?.y, l?.z].some(Number.isFinite)) {
      invalidSensorEvents++;
      return;
    }
    sensorSamples.push({
      source: 'devicemotion',
      t: (performance.now() - recordStart) / 1000,
      eventTimestampMs: finite(e.timeStamp),
      reportedIntervalMs: finite(e.interval),
      x: finite(a?.x),
      y: finite(a?.y),
      z: finite(a?.z),
      rx: finite(g?.beta),
      ry: finite(g?.gamma),
      rz: finite(g?.alpha),
      lx: finite(l?.x),
      ly: finite(l?.y),
      lz: finite(l?.z)
    });
  };
  window.addEventListener('devicemotion', sensorListener);
  try {
    recorder = new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = e => {
      if (e.data.size) chunks.push(e.data);
    };
    recorder.onerror = e => status('Recorder error: ' + e.error?.message);
    recorder.onstop = async () => {
      recording = false;
      window.removeEventListener('devicemotion', sensorListener);
      $('endRecord').disabled = true;
      setBusy(true);
      try {
        const blob = new Blob(chunks, {
          type: recorder.mimeType || 'video/webm'
        });
        pendingRecording = blob;
        const ext = blob.type.includes('mp4') ? 'mp4' : 'webm',
          name = `Recording_${Date.now()}.${ext}`;
        const manifest = {
          schema: 'rdbg.recording-acquisition.v1',
          projectId: project.id,
          sourceAssetId: null,
          recordedAt: recordOrigin,
          settings: recordSettings,
          finalSettings: stream.getTracks().map(safeTrack),
          units: {
            t: 's receipt elapsed',
            x: 'm/s² including gravity',
            y: 'm/s² including gravity',
            z: 'm/s² including gravity',
            rx: 'deg/s beta',
            ry: 'deg/s gamma',
            rz: 'deg/s alpha',
            lx: 'm/s² linear',
            ly: 'm/s² linear',
            lz: 'm/s² linear'
          },
          sensorPermission: permission,
          invalidSensorEvents,
          sensorSamples,
          sensorTimeBasis: 'performance.now receipt elapsed from before MediaRecorder.start; not hardware event timestamps',
          videoTimeBasis: 'MediaRecorder request-relative; exact frame offset unknown',
          sampleCap: 100000,
          truncated: sensorSamples.length >= 100000
        };
        pendingManifest = {
          name: name + '.acquisition.json',
          data: manifest
        };
        const stored = await storeOriginal(new File([blob], name, {
          type: blob.type.split(';')[0]
        }));
        manifest.sourceAssetId = stored.id;
        pendingRecording = null;
        await uploadFiles([new File([JSON.stringify(manifest)], pendingManifest.name, {
          type: 'application/json'
        })]);
        pendingManifest = null;
        $('sensorStatus').textContent = `Recording saved with ${sensorSamples.length} valid sensor events; ${invalidSensorEvents} empty events ignored. Exact video synchronization unverified.`;
        if (!sensorSamples.length) $('sensorStatus').textContent += ' No usable motion readings. Browser or device may not expose sensors.';
      } catch (e) {
        status('Recording save failed: ' + e.message);
        if (pendingRecording || pendingManifest) offerRecovery(e.message);
      } finally {
        setBusy(false);
      }
    };
    recorder.start(1000);
    recording = true;
    $('startRecord').disabled = true;
    $('endRecord').disabled = false;
    for (const id of ['openLibrary', 'activeAI', 'openMore', 'deleteReport']) $(id).disabled = true;
    $('closeCapture').disabled = true;
    $('investigate').disabled = true;
    $('files').disabled = true;
    $('projects').disabled = true;
    $('newProject').disabled = true;
    $('rename').disabled = true;
    $('prepareManual').disabled = true;
    $('runManual').disabled = true;
    $('takePhoto').disabled = true;
    $('sensorStatus').textContent = 'Recording. Sensor permission: ' + permission;
  } catch (e) {
    window.removeEventListener('devicemotion', sensorListener);
    status(String(e));
  }
}
