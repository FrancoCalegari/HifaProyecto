/* Web Worker perezoso para OCR local en navegador con OCRia-nano-1 (ONNX Runtime Web) */

const MODEL_CACHE_NAME = 'hifa-ocria-models-v1';
const DEFAULT_ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.mjs';
const DEFAULT_ORT_WASM_DIR = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
const DEFAULT_MODEL_BASE = 'https://huggingface.co/llamaindex/OCRia-nano-1/resolve/main';

let ortModule = null;
let detSession = null;
let recSession = null;
let recCharset = null;
let loadedBaseUrl = '';

function notifyProgress(id, message) {
  self.postMessage({ id, type: 'progress', message });
}

async function fetchWithCache(url, cache) {
  if (cache) {
    const hit = await cache.match(url);
    if (hit) return hit;
  }
  const resp = await fetch(url, { mode: 'cors' });
  if (!resp.ok) {
    throw new Error(`No se pudo descargar ${url} (HTTP ${resp.status})`);
  }
  if (cache) {
    try {
      await cache.put(url, resp.clone());
    } catch (_) {
      // CacheStorage puede estar restringido en modo incógnito
    }
  }
  return resp;
}

async function ensureRuntimeAndModels(id, modelBaseUrl = DEFAULT_MODEL_BASE) {
  const cleanBase = String(modelBaseUrl || DEFAULT_MODEL_BASE).replace(/\/+$/, '');
  if (!ortModule) {
    notifyProgress(id, 'Cargando motor ONNX WebAssembly...');
    ortModule = await import(DEFAULT_ORT_CDN);
    if (ortModule?.env?.wasm) {
      ortModule.env.wasm.wasmPaths = DEFAULT_ORT_WASM_DIR;
      ortModule.env.wasm.numThreads = 1;
    }
  }

  if (detSession && recSession && recCharset && loadedBaseUrl === cleanBase) {
    return;
  }

  const cache = typeof caches !== 'undefined' ? await caches.open(MODEL_CACHE_NAME).catch(() => null) : null;
  notifyProgress(id, 'Descargando/cargando modelos OCRia-nano (det + rec_latin)...');

  const [detResp, recResp, charsetResp] = await Promise.all([
    fetchWithCache(`${cleanBase}/det.onnx`, cache),
    fetchWithCache(`${cleanBase}/rec_latin.onnx`, cache),
    fetchWithCache(`${cleanBase}/rec_latin.charset.json`, cache)
  ]);

  const [detBuf, recBuf, charsetJson] = await Promise.all([
    detResp.arrayBuffer(),
    recResp.arrayBuffer(),
    charsetResp.json()
  ]);

  notifyProgress(id, 'Inicializando sesiones ONNX...');
  detSession = await ortModule.InferenceSession.create(new Uint8Array(detBuf), { executionProviders: ['wasm'] });
  recSession = await ortModule.InferenceSession.create(new Uint8Array(recBuf), { executionProviders: ['wasm'] });
  recCharset = Array.isArray(charsetJson) ? charsetJson : Object.values(charsetJson || {});
  loadedBaseUrl = cleanBase;
}

function imageDataToNormalizedNchw(imgData, width, height, mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225]) {
  const planeSize = width * height;
  const out = new Float32Array(3 * planeSize);
  const px = imgData.data;
  for (let i = 0; i < planeSize; i++) {
    const base = i * 4;
    out[i] = (px[base] / 255 - mean[0]) / std[0];
    out[planeSize + i] = (px[base + 1] / 255 - mean[1]) / std[1];
    out[2 * planeSize + i] = (px[base + 2] / 255 - mean[2]) / std[2];
  }
  return out;
}

function extractBoxesFromProbMap(probData, outW, outH, scaleX, scaleY, origW, origH, threshold = 0.3) {
  const visited = new Uint8Array(outW * outH);
  const boxes = [];
  const stack = new Int32Array(outW * outH);

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const startIdx = y * outW + x;
      if (visited[startIdx] || probData[startIdx] < threshold) continue;

      let sp = 0;
      stack[sp++] = startIdx;
      visited[startIdx] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;
      let sumScore = 0;

      while (sp > 0) {
        const cur = stack[--sp];
        const cy = (cur / outW) | 0;
        const cx = cur - cy * outW;
        count++;
        sumScore += probData[cur];
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          cx > 0 ? cur - 1 : -1,
          cx + 1 < outW ? cur + 1 : -1,
          cy > 0 ? cur - outW : -1,
          cy + 1 < outH ? cur + outW : -1
        ];
        for (const nb of neighbors) {
          if (nb >= 0 && !visited[nb] && probData[nb] >= threshold) {
            visited[nb] = 1;
            stack[sp++] = nb;
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (count < 12 || bw < 4 || bh < 3) continue;

      const padX = Math.max(4, Math.round(bh * 0.25));
      const padY = Math.max(2, Math.round(bh * 0.2));
      const x1 = Math.max(0, Math.round((minX - padX) * scaleX));
      const y1 = Math.max(0, Math.round((minY - padY) * scaleY));
      const x2 = Math.min(origW, Math.round((maxX + 1 + padX) * scaleX));
      const y2 = Math.min(origH, Math.round((maxY + 1 + padY) * scaleY));
      if (x2 - x1 < 8 || y2 - y1 < 6) continue;

      boxes.push({
        bbox: [x1, y1, x2, y2],
        detScore: sumScore / count
      });
    }
  }
  return boxes;
}

function decodeCtcLogits(logitsData, dims, charset) {
  if (!dims || dims.length < 3) return { text: '', confidence: 0 };
  const steps = Number(dims[1] || 0);
  const classes = Number(dims[2] || 0);
  if (!steps || !classes) return { text: '', confidence: 0 };

  let prevIdx = -1;
  let text = '';
  let confSum = 0;
  let charCount = 0;

  for (let t = 0; t < steps; t++) {
    const offset = t * classes;
    let bestIdx = 0;
    let bestVal = logitsData[offset];
    for (let c = 1; c < classes; c++) {
      if (logitsData[offset + c] > bestVal) {
        bestVal = logitsData[offset + c];
        bestIdx = c;
      }
    }
    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      const ch = charset[bestIdx - 1] ?? charset[bestIdx] ?? '';
      if (ch) {
        text += ch;
        confSum += Math.min(1, Math.max(0, 1 / (1 + Math.exp(-bestVal))));
        charCount++;
      }
    }
    prevIdx = bestIdx;
  }

  return {
    text: text.trim(),
    confidence: charCount > 0 ? Math.round((confSum / charCount) * 100) / 100 : 0
  };
}

async function runOcrOnImageDataUrl(id, dataUrl, modelBaseUrl) {
  if (typeof OffscreenCanvas === 'undefined') {
    throw new Error('OffscreenCanvas no soportado en este navegador');
  }
  await ensureRuntimeAndModels(id, modelBaseUrl);

  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  const origW = bitmap.width;
  const origH = bitmap.height;

  const maxSide = 1280;
  const scale = Math.min(1, maxSide / Math.max(origW, origH));
  const detW = Math.max(32, Math.ceil((origW * scale) / 32) * 32);
  const detH = Math.max(32, Math.ceil((origH * scale) / 32) * 32);

  const detCanvas = new OffscreenCanvas(detW, detH);
  const detCtx = detCanvas.getContext('2d');
  detCtx.drawImage(bitmap, 0, 0, detW, detH);
  const detInputData = imageDataToNormalizedNchw(detCtx.getImageData(0, 0, detW, detH), detW, detH);

  const detInputName = detSession.inputNames?.[0] || 'input';
  const detTensor = new ortModule.Tensor('float32', detInputData, [1, 3, detH, detW]);
  const detOutMap = await detSession.run({ [detInputName]: detTensor });
  const detOutput = detOutMap[detSession.outputNames?.[0] || Object.keys(detOutMap)[0]];
  const outH = Number(detOutput.dims?.[detOutput.dims.length - 2] || detH);
  const outW = Number(detOutput.dims?.[detOutput.dims.length - 1] || detW);

  const rawBoxes = extractBoxesFromProbMap(
    detOutput.data,
    outW,
    outH,
    origW / outW,
    origH / outH,
    origW,
    origH
  );

  const recInputName = recSession.inputNames?.[0] || 'input';
  const lines = [];
  for (const box of rawBoxes) {
    const [x1, y1, x2, y2] = box.bbox;
    const bw = Math.max(1, x2 - x1);
    const bh = Math.max(1, y2 - y1);
    const targetH = 48;
    const targetW = Math.max(32, Math.min(1024, Math.ceil((bw * (targetH / bh)) / 8) * 8));

    const cropCanvas = new OffscreenCanvas(targetW, targetH);
    const cropCtx = cropCanvas.getContext('2d');
    cropCtx.fillStyle = '#ffffff';
    cropCtx.fillRect(0, 0, targetW, targetH);
    cropCtx.drawImage(bitmap, x1, y1, bw, bh, 0, 0, targetW, targetH);

    const cropData = imageDataToNormalizedNchw(
      cropCtx.getImageData(0, 0, targetW, targetH),
      targetW,
      targetH,
      [0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5]
    );
    const recTensor = new ortModule.Tensor('float32', cropData, [1, 3, targetH, targetW]);
    const recOutMap = await recSession.run({ [recInputName]: recTensor });
    const recOut = recOutMap[recSession.outputNames?.[0] || Object.keys(recOutMap)[0]];
    const decoded = decodeCtcLogits(recOut.data, recOut.dims, recCharset);
    if (decoded.text) {
      lines.push({
        text: decoded.text,
        bbox: box.bbox,
        confidence: decoded.confidence || box.detScore
      });
    }
  }

  if (typeof bitmap.close === 'function') bitmap.close();
  return lines;
}

self.addEventListener('message', async event => {
  const { id, type, dataUrl, modelBaseUrl } = event.data || {};
  if (type !== 'ocr') return;
  try {
    const lines = await runOcrOnImageDataUrl(id, dataUrl, modelBaseUrl);
    self.postMessage({ id, type: 'result', lines });
  } catch (err) {
    self.postMessage({ id, type: 'error', reason: err?.message || 'Error ejecutando OCRia-nano en navegador' });
  }
});
