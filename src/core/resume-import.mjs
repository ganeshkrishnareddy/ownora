// Pure-Node resume text extractor for .txt, .md, .docx, and .pdf files.
// Zero external npm dependencies. Uses only node:fs, node:path, and node:zlib.

import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const MAX_DECOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MB safety cap

function normalizeText(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeXmlEntities(str) {
  return String(str || '').replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#[0-9]+);/g, (m, entity) => {
    switch (entity) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const code = entity.startsWith('#x')
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return m;
        return String.fromCodePoint(code);
      }
    }
  });
}

function xmlToText(xml) {
  const withBreaks = String(xml || '')
    .replace(/<w:tab\b[^>]*\/?>/gi, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*\/?>/gi, '\n')
    .replace(/<\/w:(?:p|tr)>/gi, '\n')
    .replace(/<\/w:tc>/gi, '  ')
    .replace(/<[^>]+>/g, '');
  return normalizeText(decodeXmlEntities(withBreaks));
}

function readZipEntries(buf) {
  // Locate End of Central Directory (EOCD) record signature 0x06054b50
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid DOCX archive (missing ZIP directory).');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = new Map();

  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > buf.length) break;
    if (buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Corrupt DOCX archive (invalid central directory entry).');
    }
    const compression = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const fileNameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    if (offset + 46 + fileNameLen > buf.length) break;
    const rawName = buf.subarray(offset + 46, offset + 46 + fileNameLen).toString('utf8');
    const name = rawName.replace(/\\/g, '/').toLowerCase();

    entries.set(name, { compression, compressedSize, localHeaderOffset });
    offset += 46 + fileNameLen + extraLen + commentLen;
  }

  return entries;
}

function extractZipEntry(buf, entry) {
  const lh = entry.localHeaderOffset;
  if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
    throw new Error('Corrupt DOCX archive (invalid local file header).');
  }
  const fileNameLen = buf.readUInt16LE(lh + 26);
  const extraLen = buf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + fileNameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new Error('Corrupt DOCX archive (entry extends past end of file).');
  }
  const slice = buf.subarray(dataStart, dataEnd);
  if (entry.compression === 0) {
    if (slice.length > MAX_DECOMPRESSED_BYTES) throw new Error('DOCX content exceeds safety size limit.');
    return slice;
  }
  if (entry.compression === 8) {
    return zlib.inflateRawSync(slice, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  }
  throw new Error(`Unsupported DOCX compression method (${entry.compression}).`);
}

function extractDocx(buf) {
  const entries = readZipEntries(buf);
  const docEntry = entries.get('word/document.xml');
  if (!docEntry) {
    throw new Error('DOCX file is missing word/document.xml.');
  }

  const streams = [];
  const cmap = new Map();
  const parts = [];
  // Include headers if present (resumes often put name/contact info in headers).
  const headerNames = [...entries.keys()].filter((k) => /^word\/header\d*\.xml$/.test(k)).sort();
  for (const hName of headerNames) {
    try {
      const xml = extractZipEntry(buf, entries.get(hName)).toString('utf8');
      const txt = xmlToText(xml);
      if (txt) parts.push(txt);
    } catch {
      // Skip unreadable optional headers.
    }
  }

  const mainXml = extractZipEntry(buf, docEntry).toString('utf8');
  const mainText = xmlToText(mainXml);
  if (mainText) parts.push(mainText);

  return normalizeText(parts.join('\n\n'));
}

/* ---------- Pure-Node PDF text extraction ---------- */

function decodePdfLiteralString(src, startIdx) {
  // src[startIdx] === '('
  let i = startIdx + 1;
  let depth = 1;
  const bytes = [];
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === '\\') {
      i++;
      if (i >= src.length) break;
      const esc = src[i];
      if (esc === 'n') bytes.push(0x0a);
      else if (esc === 'r') bytes.push(0x0d);
      else if (esc === 't') bytes.push(0x09);
      else if (esc === 'b') bytes.push(0x08);
      else if (esc === 'f') bytes.push(0x0c);
      else if (esc === '(' || esc === ')' || esc === '\\') bytes.push(esc.charCodeAt(0));
      else if (esc === '\r') {
        if (src[i + 1] === '\n') i++;
      } else if (esc === '\n') {
        // Line continuation, emit nothing.
      } else if (esc >= '0' && esc <= '7') {
        let oct = esc;
        if (i + 1 < src.length && src[i + 1] >= '0' && src[i + 1] <= '7') {
          oct += src[++i];
          if (i + 1 < src.length && src[i + 1] >= '0' && src[i + 1] <= '7') {
            oct += src[++i];
          }
        }
        bytes.push(parseInt(oct, 8) & 0xff);
      } else {
        bytes.push(esc.charCodeAt(0) & 0xff);
      }
    } else if (ch === '(') {
      depth++;
      bytes.push(0x28);
    } else if (ch === ')') {
      depth--;
      if (depth > 0) bytes.push(0x29);
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
    i++;
  }
  return { text: decodePdfBytes(Buffer.from(bytes)), nextIdx: i };
}

function parseToUnicodeCMap(src) {
  const map = new Map();
  // beginbfchar / endbfchar: <srcHex> <dstHex>
  const charBlocks = src.match(/beginbfchar([\s\S]*?)endbfchar/g) || [];
  for (const block of charBlocks) {
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let m;
    while ((m = re.exec(block)) !== null) {
      const code = m[1].toUpperCase();
      const dst = m[2];
      map.set(code, hexToUnicode(dst));
    }
  }
  // beginbfrange / endbfrange: <start> <end> <dstStart>
  const rangeBlocks = src.match(/beginbfrange([\s\S]*?)endbfrange/g) || [];
  for (const block of rangeBlocks) {
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let m;
    while ((m = re.exec(block)) !== null) {
      const start = parseInt(m[1], 16);
      const end = parseInt(m[2], 16);
      const dstStart = parseInt(m[3], 16);
      const width = m[1].length;
      if (Number.isFinite(start) && Number.isFinite(end) && Number.isFinite(dstStart) && end >= start && end - start <= 2048) {
        for (let i = 0; i <= end - start; i++) {
          const key = (start + i).toString(16).toUpperCase().padStart(width, '0');
          map.set(key, String.fromCodePoint(dstStart + i));
        }
      }
    }
  }
  return map;
}

function hexToUnicode(hex) {
  const clean = hex.replace(/\s+/g, '');
  let out = '';
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const cp = parseInt(clean.slice(i, i + 4), 16);
    if (Number.isFinite(cp) && cp > 0) out += String.fromCharCode(cp);
  }
  if (!out && clean.length === 2) {
    const cp = parseInt(clean, 16);
    if (Number.isFinite(cp) && cp > 0) out = String.fromCharCode(cp);
  }
  return out;
}

function decodePdfHexString(src, startIdx, cmap) {
  // src[startIdx] === '<'
  const endIdx = src.indexOf('>', startIdx + 1);
  if (endIdx < 0) return { text: '', nextIdx: src.length };
  let hex = src.slice(startIdx + 1, endIdx).replace(/\s+/g, '').toUpperCase();
  if (hex.length % 2 === 1) hex += '0';
  if (cmap && cmap.size > 0) {
    // Try 4-hex-digit (2-byte CID) mapping first
    if (hex.length % 4 === 0) {
      let mapped = '';
      let hits = 0;
      for (let i = 0; i < hex.length; i += 4) {
        const key = hex.slice(i, i + 4);
        if (cmap.has(key)) {
          mapped += cmap.get(key);
          hits++;
        }
      }
      if (hits > 0) return { text: mapped, nextIdx: endIdx + 1 };
    }
    // Try 2-hex-digit (1-byte) mapping
    let mapped = '';
    let hits = 0;
    for (let i = 0; i < hex.length; i += 2) {
      const key = hex.slice(i, i + 2);
      if (cmap.has(key)) {
        mapped += cmap.get(key);
        hits++;
      }
    }
    if (hits > 0) return { text: mapped, nextIdx: endIdx + 1 };
  }
  const buf = Buffer.from(hex, 'hex');
  return { text: decodePdfBytes(buf), nextIdx: endIdx + 1 };
}

function decodePdfBytes(buf) {
  if (!buf.length) return '';
  // UTF-16BE BOM
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < buf.length; i += 2) {
      out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
    }
    return out;
  }
  // Latin-1 / WinAnsi fallback for standard ASCII/European characters
  return buf.toString('latin1');
}

function parsePdfContentStream(content, cmap) {
  const chunks = [];
  let lastY = null;
  const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
  let btMatch;

  while ((btMatch = btRe.exec(content)) !== null) {
    const block = btMatch[1];
    let i = 0;
    let stack = [];
    const len = block.length;

    const pushText = (t) => {
      if (t) chunks.push(t);
    };
    const pushNewline = () => {
      if (chunks.length && !chunks[chunks.length - 1].endsWith('\n')) {
        chunks.push('\n');
      }
    };

    while (i < len) {
      const ch = block[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f') {
        i++;
        continue;
      }
      if (ch === '%') {
        const nl = block.indexOf('\n', i);
        i = nl < 0 ? len : nl + 1;
        continue;
      }
      if (ch === '(') {
        const { text, nextIdx } = decodePdfLiteralString(block, i);
        stack.push({ type: 'str', value: text });
        i = nextIdx;
        continue;
      }
      if (ch === '<' && block[i + 1] !== '<') {
        const { text, nextIdx } = decodePdfHexString(block, i, cmap);
        stack.push({ type: 'str', value: text });
        i = nextIdx;
        continue;
      }
      if (ch === '[') {
        i++;
        const arr = [];
        while (i < len && block[i] !== ']') {
          const c = block[i];
          if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
            i++;
          } else if (c === '(') {
            const { text, nextIdx } = decodePdfLiteralString(block, i);
            arr.push({ type: 'str', value: text });
            i = nextIdx;
          } else if (c === '<' && block[i + 1] !== '<') {
            const { text, nextIdx } = decodePdfHexString(block, i, cmap);
            arr.push({ type: 'str', value: text });
            i = nextIdx;
          } else {
            let j = i;
            while (j < len && !/[\s\]\(\)<>]/.test(block[j])) j++;
            const num = Number(block.slice(i, j));
            if (Number.isFinite(num)) arr.push({ type: 'num', value: num });
            i = j > i ? j : i + 1;
          }
        }
        if (block[i] === ']') i++;
        stack.push({ type: 'arr', value: arr });
        continue;
      }
      if (ch === '/' || (ch === '<' && block[i + 1] === '<')) {
        // Skip name or inline dictionary token
        if (ch === '/') {
          i++;
          while (i < len && !/[\s\/<>\[\]\(\)]/.test(block[i])) i++;
        } else {
          const close = block.indexOf('>>', i + 2);
          i = close < 0 ? len : close + 2;
        }
        continue;
      }

      // Read number or operator token
      let j = i;
      while (j < len && !/[\s\/<>\[\]\(\)%]/.test(block[j])) j++;
      const tok = block.slice(i, j);
      i = j > i ? j : i + 1;

      if (!tok) continue;
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(tok)) {
        stack.push({ type: 'num', value: Number(tok) });
        continue;
      }

      if (tok === 'Tj') {
        const arg = stack.pop();
        if (arg?.type === 'str') pushText(arg.value);
        stack = [];
      } else if (tok === 'TJ') {
        const arg = stack.pop();
        if (arg?.type === 'arr') {
          let line = '';
          for (const item of arg.value) {
            if (item.type === 'str') line += item.value;
            else if (item.type === 'num' && item.value < -120) line += ' ';
          }
          pushText(line);
        }
        stack = [];
      } else if (tok === 'T*') {
        pushNewline();
        stack = [];
      } else if (tok === "'" || tok === '"') {
        const arg = stack.pop();
        pushNewline();
        if (arg?.type === 'str') pushText(arg.value);
        stack = [];
      } else if (tok === 'Td' || tok === 'TD') {
        const ty = stack.pop();
        const tx = stack.pop();
        if (ty?.type === 'num' && Math.abs(ty.value) > 0.5) {
          pushNewline();
        } else if (tx?.type === 'num' && tx.value > 1) {
          pushText(' ');
        }
        stack = [];
      } else if (tok === 'Tm') {
        const f = stack.pop();
        stack = [];
        if (f?.type === 'num') {
          if (lastY !== null && Math.abs(f.value - lastY) > 1.5) pushNewline();
          else if (lastY !== null) pushText(' ');
          lastY = f.value;
        }
      } else {
        stack = [];
      }
    }
    pushNewline();
  }

  return chunks.join('');
}

function decodeAscii85(input) {
  const str = Buffer.isBuffer(input) ? input.toString('latin1') : String(input || '');
  const end = str.indexOf('~>');
  const body = end >= 0 ? str.slice(0, end) : str;
  const out = [];
  let group = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch <= ' ') continue;
    if (ch === 'z' && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 33 || code > 117) continue;
    group.push(code - 33);
    if (group.length === 5) {
      let val = 0;
      for (let j = 0; j < 5; j++) val = val * 85 + group[j];
      out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
      group = [];
    }
  }
  if (group.length > 1) {
    const pad = 5 - group.length;
    for (let j = 0; j < pad; j++) group.push(84);
    let val = 0;
    for (let j = 0; j < 5; j++) val = val * 85 + group[j];
    const bytes = [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
    for (let j = 0; j < 4 - pad; j++) out.push(bytes[j]);
  }
  return Buffer.from(out);
}

function inflateStream(slice) {
  try {
    return zlib.inflateSync(slice, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  } catch {
    return zlib.inflateRawSync(slice, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  }
}

function isReadableRatio(text) {
  if (!text) return false;
  let printable = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126) || code >= 160) {
      printable++;
    }
  }
  return printable / text.length >= 0.7;
}

function extractPdf(buf) {
  const warnings = [];
  const raw = buf.toString('latin1');
  if (!raw.startsWith('%PDF-')) {
    warnings.push('File does not start with a standard %PDF- header.');
  }
  if (/\/Encrypt\b/.test(raw)) {
    return {
      text: '',
      warnings: ['This PDF appears to be encrypted or password-protected. Export an unencrypted PDF or paste the text directly.'],
      error: 'PDF is encrypted.',
    };
  }

  const streams = [];
  const cmap = new Map();
  const parts = [];
  const streamToken = 'stream';
  const endToken = 'endstream';
  let pos = 0;

  while (pos < buf.length) {
    const sIdx = raw.indexOf(streamToken, pos);
    if (sIdx < 0) break;

    // Ensure "stream" is not part of "endstream" or another word
    const prevCh = sIdx > 0 ? raw[sIdx - 1] : '\n';
    let dataStart = sIdx + streamToken.length;
    if (!/[\s>]/.test(prevCh)) {
      pos = dataStart;
      continue;
    }
    if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') dataStart += 2;
    else if (raw[dataStart] === '\n' || raw[dataStart] === '\r') dataStart += 1;
    else {
      pos = dataStart;
      continue;
    }

    const eIdx = raw.indexOf(endToken, dataStart);
    if (eIdx < 0) break;

    let dataEnd = eIdx;
    if (raw[dataEnd - 2] === '\r' && raw[dataEnd - 1] === '\n') dataEnd -= 2;
    else if (raw[dataEnd - 1] === '\n' || raw[dataEnd - 1] === '\r') dataEnd -= 1;

    // Inspect preceding object dictionary
    const dictRegion = raw.slice(Math.max(0, sIdx - 1024), sIdx);
    const dictStart = dictRegion.lastIndexOf('<<');
    const dict = dictStart >= 0 ? dictRegion.slice(dictStart) : '';

    pos = eIdx + endToken.length;

    // Skip image/embedded font binary streams
    if (/\/Subtype\s*\/Image\b/i.test(dict) || /\/Length1\b/.test(dict)) continue;

    const isAscii85 = /\/Filter\s*(?:\[[^\]]*)?\/(?:ASCII85Decode|A85)\b/.test(dict);
    const isFlate = /\/Filter\s*(?:\[[^\]]*)?\/(?:FlateDecode|Fl)\b/.test(dict);
    const hasOtherFilter = /\/Filter\s*\/(?!FlateDecode\b|Fl\b|ASCII85Decode\b|A85\b)/.test(dict);
    if (hasOtherFilter && !isFlate && !isAscii85) continue;

    let decoded = '';
    const slice = buf.subarray(dataStart, Math.max(dataStart, dataEnd));
    if (!slice.length) continue;

    try {
      let streamBuf = isAscii85 ? decodeAscii85(slice) : slice;
      if (isFlate) streamBuf = inflateStream(streamBuf);
      decoded = streamBuf.toString('latin1');
    } catch {
      continue;
    }

    if (/beginbfchar|beginbfrange/.test(decoded)) {
      const found = parseToUnicodeCMap(decoded);
      for (const [k, v] of found) {
        if (!cmap.has(k)) cmap.set(k, v);
      }
    }

    if (/\bBT\b/.test(decoded) && /\bET\b/.test(decoded)) {
      streams.push(decoded);
    }
  }

  for (const decoded of streams) {
    const txt = parsePdfContentStream(decoded, cmap);
    if (txt && txt.trim()) parts.push(txt);
  }

  const text = normalizeText(parts.join('\n\n'));
  if (!text || !isReadableRatio(text)) {
    warnings.push(
      'Could not extract readable text from this PDF. It may be scanned (image-only), encrypted, or use unsupported font encoding. Try pasting your resume text or importing a DOCX/TXT file.',
    );
    return { text: '', warnings, error: 'No extractable text found in PDF.' };
  }

  return { text, warnings, error: '' };
}

export function extractResumeTextFromBuffer(buffer, fileName = '') {
  const baseName = path.basename(String(fileName || ''));
  const ext = path.extname(baseName).toLowerCase();
  const warnings = [];

  if (!buffer) {
    return { ok: false, text: '', fileName: baseName, ext, warnings, error: 'No file data provided.' };
  }
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

  try {
    if (ext === '.txt' || ext === '.md') {
      const text = normalizeText(buf.toString('utf8'));
      if (!text) warnings.push('The selected file appears to be empty.');
      return { ok: Boolean(text), text, fileName: baseName, ext, warnings, error: text ? '' : 'File contains no readable text.' };
    }

    if (ext === '.docx') {
      const text = extractDocx(buf);
      if (!text) warnings.push('No readable text found inside this DOCX file.');
      return { ok: Boolean(text), text, fileName: baseName, ext, warnings, error: text ? '' : 'No readable text found in DOCX.' };
    }

    if (ext === '.pdf') {
      const res = extractPdf(buf);
      return {
        ok: Boolean(res.text),
        text: res.text,
        fileName: baseName,
        ext,
        warnings: res.warnings,
        error: res.error,
      };
    }

    return {
      ok: false,
      text: '',
      fileName: baseName,
      ext,
      warnings,
      error: `Unsupported file type "${ext || 'unknown'}". Supported formats: .pdf, .docx, .txt, .md.`,
    };
  } catch (err) {
    return {
      ok: false,
      text: '',
      fileName: baseName,
      ext,
      warnings,
      error: err?.message || 'Failed to parse resume file.',
    };
  }
}

export async function extractResumeText(filePath) {
  const baseName = path.basename(String(filePath || ''));
  const ext = path.extname(baseName).toLowerCase();
  try {
    const buf = await fs.readFile(filePath);
    return extractResumeTextFromBuffer(buf, baseName);
  } catch (err) {
    return {
      ok: false,
      text: '',
      fileName: baseName,
      ext,
      warnings: [],
      error: err?.message || 'Could not read resume file.',
    };
  }
}
