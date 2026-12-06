const zlib = require('node:zlib');

/**
 * Extractor liviano de texto de archivos PDF en Node.js puro (sin dependencias externas).
 * Soporta flujos comprimidos (/FlateDecode), fuentes Type0 con tablas /ToUnicode (Google Docs / Keep / Skia / Chrome)
 * y cadenas literales estándar, además de detectar texto tachado por líneas horizontales.
 */

function mulMat(m1, m2) {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5]
  ];
}

function applyMat(m, x, y) {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5]
  };
}

function decodeUtf16Hex(hex) {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  let out = '';
  if (clean.length <= 2) {
    return String.fromCharCode(parseInt(clean, 16));
  }
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    if (chunk.length < 4) {
      out += String.fromCharCode(parseInt(chunk, 16));
    } else {
      const code = parseInt(chunk, 16);
      // Ignorar BOM / espacios de ancho cero insertados por Google Docs / Skia
      if (code === 0x200b || code === 0xfeff) continue;
      out += String.fromCharCode(code);
    }
  }
  return out;
}

function parseToUnicodeCMap(cmapText) {
  const map = new Map();
  let codeBytes = 2;

  const csMatch = cmapText.match(/begincodespacerange\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/i);
  if (csMatch) {
    codeBytes = Math.max(1, Math.round(csMatch[1].length / 2));
  }

  // beginbfchar ... endbfchar
  for (const block of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/gi)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const src = parseInt(pair[1], 16);
      const dst = decodeUtf16Hex(pair[2]);
      if (dst) map.set(src, dst);
      if (pair[1].length === 2) codeBytes = 1;
    }
  }

  // beginbfrange ... endbfrange
  for (const block of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/gi)) {
    const body = block[1];
    // Forma 1: <start> <end> <dstStart>
    for (const r of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      let dstCode = parseInt(r[3], 16);
      for (let code = start; code <= end && code - start < 4096; code++, dstCode++) {
        if (dstCode !== 0x200b && dstCode !== 0xfeff) {
          map.set(code, String.fromCodePoint(dstCode));
        }
      }
      if (r[1].length === 2) codeBytes = 1;
    }
    // Forma 2: <start> <end> [<d1> <d2> ...]
    for (const r of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([^\]]+)\]/g)) {
      const start = parseInt(r[1], 16);
      const end = parseInt(r[2], 16);
      const targets = [...r[3].matchAll(/<([0-9a-fA-F]+)>/g)];
      for (let i = 0; i < targets.length && start + i <= end; i++) {
        const txt = decodeUtf16Hex(targets[i][1]);
        if (txt) map.set(start + i, txt);
      }
    }
  }

  return {
    codeBytes,
    decodeHex(hexStr) {
      const clean = hexStr.replace(/\s+/g, '');
      const step = codeBytes * 2;
      let out = '';
      for (let i = 0; i + step <= clean.length; i += step) {
        const code = parseInt(clean.slice(i, i + step), 16);
        if (map.has(code)) {
          out += map.get(code);
        } else if (code >= 0x20 && code <= 0x7e && codeBytes === 1) {
          out += String.fromCharCode(code);
        }
      }
      return out;
    }
  };
}

function decodeLiteralPdfString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '(' || next === ')' || next === '\\') out += next;
    else if (/[0-7]/.test(next)) {
      let oct = next;
      if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
      if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (next !== '\r' && next !== '\n') {
      out += next;
    }
  }
  return out;
}

function inflatePdfStream(objBody) {
  const m = objBody.match(/<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\n?endstream/);
  if (!m) return null;
  const dict = m[1];
  const rawBuf = Buffer.from(m[2], 'latin1');
  if (/\/FlateDecode\b/.test(dict)) {
    try {
      return zlib.inflateSync(rawBuf).toString('latin1');
    } catch {
      try {
        return zlib.inflateRawSync(rawBuf).toString('latin1');
      } catch {
        return null;
      }
    }
  }
  return rawBuf.toString('latin1');
}

function tokenizeContentStream(src) {
  const tokens = [];
  let i = 0;
  const len = src.length;

  while (i < len) {
    const ch = src[i];
    if (ch <= ' ') {
      i++;
      continue;
    }
    if (ch === '%') {
      while (i < len && src[i] !== '\n' && src[i] !== '\r') i++;
      continue;
    }
    if (ch === '<' && src[i + 1] === '<') {
      // Diccionario inline (ej: /Span <<...>>) -> saltar balanceado
      let depth = 1;
      i += 2;
      while (i < len && depth > 0) {
        if (src[i] === '<' && src[i + 1] === '<') { depth++; i += 2; }
        else if (src[i] === '>' && src[i + 1] === '>') { depth--; i += 2; }
        else i++;
      }
      tokens.push({ type: 'dict' });
      continue;
    }
    if (ch === '<') {
      const end = src.indexOf('>', i + 1);
      if (end === -1) break;
      tokens.push({ type: 'hex', value: src.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if (ch === '(') {
      let depth = 1;
      let val = '';
      i++;
      while (i < len && depth > 0) {
        const c = src[i];
        if (c === '\\') {
          val += c + (src[i + 1] || '');
          i += 2;
          continue;
        }
        if (c === '(') depth++;
        else if (c === ')') {
          depth--;
          if (depth === 0) { i++; break; }
        }
        val += c;
        i++;
      }
      tokens.push({ type: 'str', value: decodeLiteralPdfString(val) });
      continue;
    }
    if (ch === '[' || ch === ']') {
      tokens.push({ type: ch });
      i++;
      continue;
    }
    if (ch === '/') {
      let end = i + 1;
      while (end < len && src[end] > ' ' && !'()<>[]{}/%'.includes(src[end])) end++;
      tokens.push({ type: 'name', value: src.slice(i + 1, end) });
      i = end;
      continue;
    }
    let end = i;
    while (end < len && src[end] > ' ' && !'()<>[]{}/%'.includes(src[end])) end++;
    const word = src.slice(i, end);
    const num = Number(word);
    if (word && !Number.isNaN(num) && /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      tokens.push({ type: 'num', value: num });
    } else if (word) {
      tokens.push({ type: 'op', value: word });
    }
    i = end;
  }

  return tokens;
}

function parsePageContent(contentStr, fontMaps) {
  const tokens = tokenizeContentStream(contentStr);
  const gStack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let inText = false;
  let tm = [1, 0, 0, 1, 0, 0];
  let lm = [1, 0, 0, 1, 0, 0];
  let currentFont = '';
  let currentFontSize = 12;

  const pieces = [];
  const strikeSegments = [];
  let pathPoints = [];
  let pendingRect = null;
  const operands = [];

  function decodeTextToken(tok) {
    if (!tok) return '';
    if (tok.type === 'str') return tok.value;
    if (tok.type === 'hex') {
      const cmap = fontMaps[currentFont];
      if (cmap) return cmap.decodeHex(tok.value);
      return decodeUtf16Hex(tok.value);
    }
    return '';
  }

  function pushTextString(text, approxAdvance = 0) {
    if (!text) return;
    const combined = mulMat(tm, ctm);
    const pos = applyMat(combined, 0, 0);
    const scale = Math.hypot(combined[0], combined[1]) || 1;
    const effSize = Math.abs(currentFontSize * scale) || 10;
    pieces.push({
      text,
      x: pos.x,
      y: pos.y,
      fontSize: effSize
    });
    const advance = approxAdvance || text.length * currentFontSize * 0.45;
    tm = mulMat([1, 0, 0, 1, advance, 0], tm);
  }

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === '[') {
      const arr = [];
      i++;
      while (i < tokens.length && tokens[i].type !== ']') {
        arr.push(tokens[i]);
        i++;
      }
      operands.push({ type: 'array', value: arr });
      continue;
    }
    if (tok.type !== 'op') {
      operands.push(tok);
      continue;
    }

    const op = tok.value;
    if (op === 'q') {
      gStack.push({ ctm: [...ctm] });
    } else if (op === 'Q') {
      const prev = gStack.pop();
      if (prev) ctm = prev.ctm;
    } else if (op === 'cm' && operands.length >= 6) {
      const vals = operands.slice(-6).map(o => o.value);
      ctm = mulMat(vals, ctm);
    } else if (op === 'BT') {
      inText = true;
      tm = [1, 0, 0, 1, 0, 0];
      lm = [1, 0, 0, 1, 0, 0];
    } else if (op === 'ET') {
      inText = false;
    } else if (op === 'Tf' && operands.length >= 2) {
      const sz = operands[operands.length - 1];
      const fn = operands[operands.length - 2];
      if (fn?.type === 'name') currentFont = fn.value;
      if (sz?.type === 'num') currentFontSize = sz.value;
    } else if (op === 'Tm' && inText && operands.length >= 6) {
      const vals = operands.slice(-6).map(o => o.value);
      tm = [...vals];
      lm = [...vals];
    } else if ((op === 'Td' || op === 'TD') && inText && operands.length >= 2) {
      const tx = Number(operands[operands.length - 2]?.value || 0);
      const ty = Number(operands[operands.length - 1]?.value || 0);
      lm = mulMat([1, 0, 0, 1, tx, ty], lm);
      tm = [...lm];
    } else if (op === 'T*' && inText) {
      lm = mulMat([1, 0, 0, 1, 0, -currentFontSize * 1.2], lm);
      tm = [...lm];
    } else if ((op === 'Tj' || op === "'") && inText && operands.length >= 1) {
      if (op === "'") lm = mulMat([1, 0, 0, 1, 0, -currentFontSize * 1.2], lm), (tm = [...lm]);
      const strTok = operands[operands.length - 1];
      pushTextString(decodeTextToken(strTok));
    } else if (op === 'TJ' && inText && operands.length >= 1) {
      const arrTok = operands[operands.length - 1];
      if (arrTok?.type === 'array') {
        for (const el of arrTok.value) {
          if (el.type === 'num') {
            if (el.value < -180) pushTextString(' ', 0.1);
          } else {
            pushTextString(decodeTextToken(el));
          }
        }
      }
    } else if ((op === 'm' || op === 'l') && operands.length >= 2) {
      const px = Number(operands[operands.length - 2]?.value || 0);
      const py = Number(operands[operands.length - 1]?.value || 0);
      if (op === 'm') pathPoints = [{ x: px, y: py }];
      else pathPoints.push({ x: px, y: py });
    } else if (op === 're' && operands.length >= 4) {
      const [rx, ry, rw, rh] = operands.slice(-4).map(o => Number(o.value || 0));
      pendingRect = { rx, ry, rw, rh };
    } else if (op === 'S' || op === 's' || op === 'B' || op === 'b' || op === 'f' || op === 'F') {
      if ((op === 'S' || op === 's' || op === 'B' || op === 'b') && pathPoints.length >= 2) {
        const p1 = applyMat(ctm, pathPoints[0].x, pathPoints[0].y);
        const p2 = applyMat(ctm, pathPoints[pathPoints.length - 1].x, pathPoints[pathPoints.length - 1].y);
        if (Math.abs(p2.y - p1.y) <= 2.5 && Math.abs(p2.x - p1.x) >= 10) {
          strikeSegments.push({
            y: (p1.y + p2.y) / 2,
            xMin: Math.min(p1.x, p2.x),
            xMax: Math.max(p1.x, p2.x)
          });
        }
      } else if ((op === 'f' || op === 'F') && pendingRect) {
        const p1 = applyMat(ctm, pendingRect.rx, pendingRect.ry);
        const p2 = applyMat(ctm, pendingRect.rx + pendingRect.rw, pendingRect.ry + pendingRect.rh);
        const h = Math.abs(p2.y - p1.y);
        const w = Math.abs(p2.x - p1.x);
        if (h > 0 && h <= 2.5 && w >= 10) {
          strikeSegments.push({
            y: (p1.y + p2.y) / 2,
            xMin: Math.min(p1.x, p2.x),
            xMax: Math.max(p1.x, p2.x)
          });
        }
      }
      pathPoints = [];
      pendingRect = null;
    }

    operands.length = 0;
  }

  // Agrupar piezas de texto en líneas por coordenada Y (de arriba hacia abajo: Y mayor primero)
  pieces.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lines = [];
  for (const p of pieces) {
    let line = lines.find(l => Math.abs(l.y - p.y) <= 3.5);
    if (!line) {
      line = { y: p.y, fontSize: p.fontSize, pieces: [] };
      lines.push(line);
    }
    line.pieces.push(p);
  }

  const outLines = [];
  for (const line of lines) {
    line.pieces.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEndX = null;
    let minX = Infinity;
    let maxX = -Infinity;

    for (const p of line.pieces) {
      if (p.x < minX) minX = p.x;
      const pieceWidth = p.text.length * p.fontSize * 0.45;
      if (p.x + pieceWidth > maxX) maxX = p.x + pieceWidth;

      if (prevEndX !== null && p.x - prevEndX > p.fontSize * 0.45 && !text.endsWith(' ') && !p.text.startsWith(' ')) {
        text += ' ';
      }
      text += p.text;
      prevEndX = Math.max(prevEndX || 0, p.x + pieceWidth);
    }

    const cleanLine = text.replace(/\s+/g, ' ').trim();
    if (!cleanLine) continue;

    // Detectar tachado horizontal sobre el texto de la línea
    const isStruck = strikeSegments.some(
      s =>
        s.y >= line.y - 2 &&
        s.y <= line.y + line.fontSize * 0.9 &&
        s.xMax > minX + 10 &&
        s.xMin < maxX
    );

    outLines.push(isStruck ? `[x] ${cleanLine}` : cleanLine);
  }

  return outLines.join('\n');
}

function collectOrderedPageIds(objs) {
  const pagesRoots = [];
  for (const [id, body] of Object.entries(objs)) {
    if (/\/Type\s*\/Pages\b/.test(body) && !/\/Parent\s+\d+\s+\d+\s+R/.test(body)) {
      pagesRoots.push(id);
    }
  }

  const ordered = [];
  const visited = new Set();

  function walk(nodeId) {
    if (visited.has(nodeId) || !objs[nodeId]) return;
    visited.add(nodeId);
    const body = objs[nodeId];
    if (/\/Type\s*\/Page\b(?!s)/.test(body)) {
      ordered.push(nodeId);
      return;
    }
    const kidsMatch = body.match(/\/Kids\s*\[([\s\S]*?)\]/);
    if (kidsMatch) {
      for (const ref of kidsMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
        walk(ref[1]);
      }
    }
  }

  for (const rootId of pagesRoots) walk(rootId);

  if (ordered.length === 0) {
    for (const [id, body] of Object.entries(objs)) {
      if (/\/Type\s*\/Page\b(?!s)/.test(body)) ordered.push(id);
    }
  }
  return ordered;
}

/**
 * Extrae el texto de un Buffer o string base64/dataUrl de un PDF.
 * @param {Buffer|string} input
 * @returns {{ text: string, pageCount: number }}
 */
function extractTextFromPdf(input) {
  let buf;
  if (Buffer.isBuffer(input)) {
    buf = input;
  } else if (typeof input === 'string') {
    const clean = input.trim();
    const base64 = clean.includes(',') && clean.startsWith('data:') ? clean.split(',')[1] : clean;
    buf = Buffer.from(base64, 'base64');
  } else {
    throw new Error('Formato de archivo PDF inválido.');
  }

  if (!buf || buf.length < 8 || !buf.subarray(0, 5).toString('latin1').startsWith('%PDF-')) {
    throw new Error('El archivo subido no es un PDF válido.');
  }

  const str = buf.toString('latin1');
  const objs = {};
  for (const m of str.matchAll(/(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g)) {
    objs[m[1]] = m[2];
  }

  // Pre-parsear CMaps /ToUnicode de objetos Font
  const fontIdToCMap = {};
  for (const [id, body] of Object.entries(objs)) {
    const tuMatch = body.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    if (tuMatch && objs[tuMatch[1]]) {
      const cmapRaw = inflatePdfStream(objs[tuMatch[1]]);
      if (cmapRaw) {
        fontIdToCMap[id] = parseToUnicodeCMap(cmapRaw);
      }
    }
  }

  const pageIds = collectOrderedPageIds(objs);
  const pagesText = [];

  for (const pageId of pageIds) {
    const pageBody = objs[pageId] || '';

    // Resolver diccionario /Font local o heredado
    const fontMaps = {};
    const fontBlock = pageBody.match(/\/Font\s*<<([\s\S]*?)>>/);
    if (fontBlock) {
      for (const fm of fontBlock[1].matchAll(/\/([A-Za-z0-9_]+)\s+(\d+)\s+\d+\s+R/g)) {
        if (fontIdToCMap[fm[2]]) fontMaps[fm[1]] = fontIdToCMap[fm[2]];
      }
    } else {
      // Fallback: mapear todos los CMap disponibles por orden si no está en /Font directo
      for (const [fid, cmap] of Object.entries(fontIdToCMap)) {
        fontMaps[`F${fid}`] = cmap;
      }
    }

    // Obtener streams de /Contents (uno solo o arreglo)
    const contentIds = [];
    const arrMatch = pageBody.match(/\/Contents\s*\[([\s\S]*?)\]/);
    if (arrMatch) {
      for (const ref of arrMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)) contentIds.push(ref[1]);
    } else {
      const singleMatch = pageBody.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
      if (singleMatch) contentIds.push(singleMatch[1]);
    }

    let combinedStream = '';
    for (const cid of contentIds) {
      if (!objs[cid]) continue;
      const dec = inflatePdfStream(objs[cid]);
      if (dec) combinedStream += `${dec}\n`;
    }

    const txt = parsePageContent(combinedStream, fontMaps);
    if (txt) pagesText.push(txt);
  }

  return {
    text: pagesText.join('\n').trim(),
    pageCount: pageIds.length
  };
}

module.exports = {
  extractTextFromPdf,
  parseToUnicodeCMap
};
