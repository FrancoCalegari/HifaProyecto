/* Cliente perezoso para ejecutar OCRia-nano-1 en Web Worker (WASM/ONNX) sin bloquear la UI */

const MODEL_CACHE_NAME = 'hifa-ocria-models-v1';
let workerInstance = null;
let requestCounter = 0;

export function supportsClientOcr() {
  return (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof WebAssembly !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined'
  );
}

export async function clearCachedOcrModels() {
  if (typeof caches === 'undefined') return false;
  return caches.delete(MODEL_CACHE_NAME);
}

function getWorker() {
  if (!workerInstance) {
    workerInstance = new Worker('/js/workers/ocria-worker.js', { type: 'module' });
  }
  return workerInstance;
}

function runWorkerForSinglePhoto(photo, { onProgress, modelBaseUrl, timeoutMs = 25000 } = {}) {
  return new Promise(resolve => {
    let settled = false;
    const reqId = ++requestCounter;
    let worker = null;

    try {
      worker = getWorker();
    } catch (err) {
      resolve({ ok: false, reason: err?.message || 'No se pudo iniciar Web Worker' });
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        workerInstance?.terminate();
        workerInstance = null;
      } catch (_) {}
      resolve({ ok: false, reason: 'Tiempo de espera agotado en OCR local' });
    }, timeoutMs);

    const onMessage = e => {
      const msg = e.data || {};
      if (msg.id !== reqId) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.message);
        return;
      }
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      if (msg.type === 'result') {
        resolve({ ok: true, lines: Array.isArray(msg.lines) ? msg.lines : [] });
      } else {
        resolve({ ok: false, reason: msg.reason || 'Error en OCRia-nano' });
      }
    };

    const onError = err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve({ ok: false, reason: err?.message || 'Error cargando worker OCR' });
    };

    function cleanup() {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    }

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage({
      id: reqId,
      type: 'ocr',
      dataUrl: photo.dataUrl,
      modelBaseUrl
    });
  });
}

export async function runClientReceiptOcr(photoQueue = [], { onProgress, modelBaseUrl } = {}) {
  if (!supportsClientOcr()) {
    return { ok: false, reason: 'Navegador sin soporte Worker/WASM/OffscreenCanvas', ocrPages: [] };
  }
  if (!Array.isArray(photoQueue) || photoQueue.length === 0) {
    return { ok: false, reason: 'Sin fotos para analizar', ocrPages: [] };
  }

  const ocrPages = [];
  for (let idx = 0; idx < photoQueue.length; idx++) {
    onProgress?.(`OCRia-nano local: procesando foto ${idx + 1} de ${photoQueue.length}...`);
    const res = await runWorkerForSinglePhoto(photoQueue[idx], { onProgress, modelBaseUrl });
    if (!res.ok) {
      return { ok: false, reason: res.reason || 'Fallo OCR local', ocrPages: [] };
    }
    ocrPages.push({
      photoIndex: idx,
      lines: res.lines || []
    });
  }

  return { ok: true, ocrPages };
}
