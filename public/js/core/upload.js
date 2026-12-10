import { api } from './api.js';

export const IMAGE_PROFILES = {
  avatar: { maxDimension: 512, quality: 0.85, targetMaxBytes: 120 * 1024 },
  product: { maxDimension: 1600, quality: 0.86, targetMaxBytes: 850 * 1024 },
  receipt: { maxDimension: 1800, quality: 0.85, targetMaxBytes: 550 * 1024 },
  photo: { maxDimension: 1600, quality: 0.84, targetMaxBytes: 750 * 1024 }
};

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function replaceExtension(filename, newExt) {
  const clean = String(filename || 'imagen').trim() || 'imagen';
  const dot = clean.lastIndexOf('.');
  const base = dot > 0 ? clean.slice(0, dot) : clean;
  return `${base}.${newExt}`;
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise(resolve => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    try {
      canvas.toBlob(blob => resolve(blob || null), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

async function decodeImageSource(file) {
  if ('createImageBitmap' in window) {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          if (typeof bitmap.close === 'function') bitmap.close();
        }
      };
    } catch (_) {
      // Fallback a HTMLImageElement si createImageBitmap no soporta ese formato/opción
    }
  }

  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url)
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

/**
 * Comprime y redimensiona imágenes en el cliente (WebP con respaldo JPEG)
 * preservando detalles y reduciendo peso antes de subir a SpiderWebAPI.
 */
export async function compressImageFile(file, options = {}) {
  const mime = String(file?.type || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  const skipCompression = !isImage || mime === 'image/gif' || mime === 'image/svg+xml';

  if (skipCompression) {
    const dataUrl = await readFileAsDataUrl(file);
    return {
      blob: file,
      filename: file.name,
      mimeType: mime || 'application/octet-stream',
      dataUrl,
      originalSize: file.size,
      finalSize: file.size,
      compressed: false
    };
  }

  const profileCfg = IMAGE_PROFILES[options.profile] || IMAGE_PROFILES.photo;
  const maxDimension = Number(options.maxDimension || profileCfg.maxDimension);
  const initialQuality = Number(options.quality || profileCfg.quality);
  const targetMaxBytes = Number(options.targetMaxBytes || profileCfg.targetMaxBytes);

  let decoded = null;
  try {
    decoded = await decodeImageSource(file);
    const { source, width, height } = decoded;
    if (!width || !height) {
      const dataUrl = await readFileAsDataUrl(file);
      return {
        blob: file,
        filename: file.name,
        mimeType: mime,
        dataUrl,
        originalSize: file.size,
        finalSize: file.size,
        compressed: false
      };
    }

    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    // Si ya es liviana y no necesita cambio de tamaño, evitar recomprimir sin sentido
    if (scale === 1 && file.size <= 100 * 1024 && (mime === 'image/webp' || mime === 'image/jpeg')) {
      const dataUrl = await readFileAsDataUrl(file);
      return {
        blob: file,
        filename: file.name,
        mimeType: mime,
        dataUrl,
        originalSize: file.size,
        finalSize: file.size,
        compressed: false
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) {
      const dataUrl = await readFileAsDataUrl(file);
      return {
        blob: file,
        filename: file.name,
        mimeType: mime,
        dataUrl,
        originalSize: file.size,
        finalSize: file.size,
        compressed: false
      };
    }

    ctx2d.imageSmoothingEnabled = true;
    ctx2d.imageSmoothingQuality = 'high';
    ctx2d.drawImage(source, 0, 0, targetW, targetH);

    // Preferir WebP por mejor relación detalle/peso; respaldo automático a JPEG
    let outputMime = 'image/webp';
    let bestBlob = await canvasToBlob(canvas, outputMime, initialQuality);
    if (!bestBlob || bestBlob.type !== 'image/webp') {
      outputMime = 'image/jpeg';
      bestBlob = await canvasToBlob(canvas, outputMime, initialQuality);
    }

    // Descenso adaptativo suave solo si sigue superando el peso objetivo (protege payload Vercel)
    if (bestBlob && bestBlob.size > targetMaxBytes) {
      for (const q of [0.78, 0.72]) {
        if (q >= initialQuality) continue;
        const nextBlob = await canvasToBlob(canvas, outputMime, q);
        if (nextBlob && nextBlob.size < bestBlob.size) {
          bestBlob = nextBlob;
          if (bestBlob.size <= targetMaxBytes) break;
        }
      }
    }

    // Si no redujo tamaño y tampoco hubo downscale significativo, conservar original
    if (!bestBlob || (scale === 1 && bestBlob.size >= file.size)) {
      const dataUrl = await readFileAsDataUrl(file);
      return {
        blob: file,
        filename: file.name,
        mimeType: mime,
        dataUrl,
        originalSize: file.size,
        finalSize: file.size,
        compressed: false
      };
    }

    const ext = outputMime === 'image/webp' ? 'webp' : 'jpg';
    const nextFilename = replaceExtension(file.name, ext);
    const dataUrl = await readFileAsDataUrl(bestBlob);

    return {
      blob: bestBlob,
      filename: nextFilename,
      mimeType: outputMime,
      dataUrl,
      originalSize: file.size,
      finalSize: bestBlob.size,
      compressed: true
    };
  } catch (_) {
    const dataUrl = await readFileAsDataUrl(file);
    return {
      blob: file,
      filename: file.name,
      mimeType: mime || 'application/octet-stream',
      dataUrl,
      originalSize: file.size,
      finalSize: file.size,
      compressed: false
    };
  } finally {
    decoded?.cleanup?.();
  }
}

export async function fileToCompressedDataUrl(file, options = {}) {
  const out = await compressImageFile(file, options);
  return out;
}

export async function fileToUploadedUrl(fileInput, options = {}) {
  const file = fileInput?.files?.[0];
  if (!file) return '';
  const processed = await compressImageFile(file, options);
  const res = await api('/api/upload', {
    method: 'POST',
    body: {
      filename: processed.filename,
      mimeType: processed.mimeType,
      dataUrl: processed.dataUrl
    }
  });
  return res.url || '';
}

export async function filesToUploadedMedia(fileInput, options = {}) {
  const files = Array.from(fileInput?.files || []);
  if (files.length === 0) return [];
  const uploaded = [];
  for (const file of files) {
    const processed = await compressImageFile(file, options);
    const res = await api('/api/upload', {
      method: 'POST',
      body: {
        filename: processed.filename,
        mimeType: processed.mimeType,
        dataUrl: processed.dataUrl
      }
    });
    if (res && res.url) {
      uploaded.push({
        url: res.url,
        type: String(file.type || '').startsWith('video/') ? 'video' : 'image',
        name: processed.filename
      });
    }
  }
  return uploaded;
}
