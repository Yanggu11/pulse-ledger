/**
 * PulseLedger XLSX Reader — Zero-Dependency Pure-JS .xlsx Parser (~5 KB)
 * Parses Office Open XML (.xlsx) directly in browser using native DecompressionStream('deflate-raw').
 * Handles:
 * - ZIP Central Directory (compatible with Apache POI / WeChat Pay / Excel / WPS / Numbers)
 * - STORED (method 0) and DEFLATE (method 8) entries
 * - xl/sharedStrings.xml (including multi-run rich text, ignoring phonetic <rPh>)
 * - xl/styles.xml date/time number formats + Excel 1900 serial date conversion
 * - Sparse cells via A1 column references (e.g. C17)
 */
(function (global) {
  const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

  function findEocd(view) {
    const minPos = Math.max(0, view.byteLength - 65557);
    for (let pos = view.byteLength - 22; pos >= minPos; pos--) {
      if (view.getUint32(pos, true) === 0x06054b50) {
        return pos;
      }
    }
    return -1;
  }

  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("当前浏览器不支持 DecompressionStream，请升级浏览器或使用 scripts/ledger_cli.py 导入 xlsx");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const chunks = [];
    const reader = ds.readable.getReader();
    let totalLen = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      totalLen += value.byteLength;
    }
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }

  async function unzipEntries(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);

    // Check ZIP magic or OLE2 encrypted/legacy .xls magic
    if (bytes.length < 22) throw new Error("文件为空或已损坏");
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
      throw new Error("该文件为加密文档或旧版 .xls 二进制格式；若为加密账单请先用 Excel/WPS 另存为无密码 .xlsx 或 .csv");
    }

    const eocdPos = findEocd(view);
    if (eocdPos < 0) {
      throw new Error("无法识别的 .xlsx 压缩结构，请确认文件未损坏");
    }

    const totalEntries = view.getUint16(eocdPos + 10, true);
    const cdOffset = view.getUint32(eocdPos + 16, true);
    const decoder = new TextDecoder("utf-8");
    const entries = new Map();

    let pos = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
      if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) break;
      const flags = view.getUint16(pos + 8, true);
      const method = view.getUint16(pos + 10, true);
      const compSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localOffset = view.getUint32(pos + 42, true);
      const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));

      entries.set(name, { name, flags, method, compSize, localOffset });
      pos += 46 + nameLen + extraLen + commentLen;
    }

    async function readEntryText(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      if (entry.flags & 0x01) {
        throw new Error("该 .xlsx 文件已加密，请先解密后再导入");
      }
      const lo = entry.localOffset;
      if (view.getUint32(lo, true) !== 0x04034b50) return null;
      const localNameLen = view.getUint16(lo + 26, true);
      const localExtraLen = view.getUint16(lo + 28, true);
      const dataStart = lo + 30 + localNameLen + localExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + entry.compSize);

      let raw;
      if (entry.method === 0) {
        raw = slice;
      } else if (entry.method === 8) {
        raw = await inflateRaw(slice);
      } else {
        throw new Error(`不支持的 ZIP 压缩方式 (${entry.method})`);
      }
      return decoder.decode(raw);
    }

    return { entries, readEntryText };
  }

  function colLettersToIndex(ref) {
    const m = /^([A-Z]+)/i.exec(ref || "");
    if (!m) return -1;
    const letters = m[1].toUpperCase();
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
      idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function excelSerialToDateTime(serial) {
    // Excel 1900 epoch: serial 1 = 1900-01-01, with Lotus 1-2-3 leap-year bug (serial 60 = 1900-02-29)
    const n = Number(serial);
    if (!isFinite(n) || n <= 0) return String(serial);
    const wholeDays = Math.floor(n);
    const fracDay = n - wholeDays;
    const epochMs = Date.UTC(1899, 11, 30);
    const totalSeconds = Math.round(fracDay * 86400);
    const dt = new Date(epochMs + wholeDays * 86400000 + totalSeconds * 1000);
    const y = dt.getUTCFullYear();
    const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    const hh = String(dt.getUTCHours()).padStart(2, "0");
    const mm = String(dt.getUTCMinutes()).padStart(2, "0");
    const ss = String(dt.getUTCSeconds()).padStart(2, "0");
    return totalSeconds > 0 ? `${y}-${mo}-${d} ${hh}:${mm}:${ss}` : `${y}-${mo}-${d}`;
  }

  function isDateFormatCode(code) {
    if (!code) return false;
    // Strip quoted literals and bracketed tokens like [Red] or [$-409]
    const cleaned = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").toLowerCase();
    if (/[¥￥$€£%]/.test(cleaned)) return false;
    return /[ymdhs]/.test(cleaned) && !/^0+(\.0+)?$/.test(cleaned.trim());
  }

  function parseStylesDateSet(stylesXml) {
    const dateStyleIndices = new Set();
    if (!stylesXml) return dateStyleIndices;
    const doc = new DOMParser().parseFromString(stylesXml, "application/xml");
    const customFmts = new Map();
    doc.querySelectorAll("numFmts numFmt").forEach((el) => {
      const id = parseInt(el.getAttribute("numFmtId"), 10);
      const code = el.getAttribute("formatCode") || "";
      if (!isNaN(id)) customFmts.set(id, code);
    });

    const cellXfs = doc.querySelector("cellXfs");
    if (!cellXfs) return dateStyleIndices;
    const xfs = Array.from(cellXfs.children).filter((el) => el.localName === "xf");
    xfs.forEach((xf, idx) => {
      const fmtId = parseInt(xf.getAttribute("numFmtId"), 10);
      if (BUILTIN_DATE_FMTS.has(fmtId)) {
        dateStyleIndices.add(idx);
      } else if (customFmts.has(fmtId) && isDateFormatCode(customFmts.get(fmtId))) {
        dateStyleIndices.add(idx);
      }
    });
    return dateStyleIndices;
  }

  function parseSharedStrings(ssXml) {
    const list = [];
    if (!ssXml) return list;
    const doc = new DOMParser().parseFromString(ssXml, "application/xml");
    const sis = doc.getElementsByTagName("si");
    for (let i = 0; i < sis.length; i++) {
      const si = sis[i];
      // Concatenate all <t> nodes that are NOT inside <rPh> (phonetic ruby)
      let text = "";
      const ts = si.getElementsByTagName("t");
      for (let j = 0; j < ts.length; j++) {
        let p = ts[j].parentNode;
        let inPhonetic = false;
        while (p && p !== si) {
          if (p.localName === "rPh") { inPhonetic = true; break; }
          p = p.parentNode;
        }
        if (!inPhonetic) text += ts[j].textContent || "";
      }
      list.push(text);
    }
    return list;
  }

  async function resolveFirstSheetPath(zip) {
    const wbXml = await zip.readEntryText("xl/workbook.xml");
    const relsXml = await zip.readEntryText("xl/_rels/workbook.xml.rels");
    if (wbXml && relsXml) {
      const wbDoc = new DOMParser().parseFromString(wbXml, "application/xml");
      const relsDoc = new DOMParser().parseFromString(relsXml, "application/xml");
      const relMap = new Map();
      Array.from(relsDoc.getElementsByTagName("Relationship")).forEach((rel) => {
        const id = rel.getAttribute("Id");
        const target = rel.getAttribute("Target") || "";
        if (id && target) relMap.set(id, target);
      });
      const sheets = Array.from(wbDoc.getElementsByTagName("sheet"));
      for (const sh of sheets) {
        const rId = sh.getAttribute("r:id") || sh.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
        if (rId && relMap.has(rId)) {
          let target = relMap.get(rId).replace(/^\/+/, "");
          if (!target.startsWith("xl/")) target = "xl/" + target;
          if (zip.entries.has(target)) return target;
        }
      }
    }
    if (zip.entries.has("xl/worksheets/sheet1.xml")) return "xl/worksheets/sheet1.xml";
    const fallback = Array.from(zip.entries.keys())
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort();
    return fallback[0] || null;
  }

  async function parseXlsxToRows(arrayBuffer) {
    const zip = await unzipEntries(arrayBuffer);
    const sheetPath = await resolveFirstSheetPath(zip);
    if (!sheetPath) throw new Error("未在 .xlsx 文件中找到工作表");

    const [sheetXml, ssXml, stylesXml] = await Promise.all([
      zip.readEntryText(sheetPath),
      zip.readEntryText("xl/sharedStrings.xml"),
      zip.readEntryText("xl/styles.xml"),
    ]);

    const sharedStrings = parseSharedStrings(ssXml);
    const dateStyles = parseStylesDateSet(stylesXml);
    const doc = new DOMParser().parseFromString(sheetXml, "application/xml");
    const rowEls = doc.getElementsByTagName("row");

    const rows = [];
    for (let r = 0; r < rowEls.length; r++) {
      const cells = rowEls[r].getElementsByTagName("c");
      const outRow = [];
      let nextCol = 0;
      for (let c = 0; c < cells.length; c++) {
        const cell = cells[c];
        const ref = cell.getAttribute("r");
        let colIdx = colLettersToIndex(ref);
        if (colIdx < 0) colIdx = nextCol;
        nextCol = colIdx + 1;

        const t = cell.getAttribute("t") || "";
        const sAttr = cell.getAttribute("s");
        const styleIdx = sAttr != null ? parseInt(sAttr, 10) : -1;

        let val = "";
        if (t === "s") {
          const vEl = cell.getElementsByTagName("v")[0];
          const idx = vEl ? parseInt(vEl.textContent, 10) : -1;
          val = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
        } else if (t === "inlineStr") {
          const ts = cell.getElementsByTagName("t");
          for (let k = 0; k < ts.length; k++) val += ts[k].textContent || "";
        } else if (t === "b") {
          const vEl = cell.getElementsByTagName("v")[0];
          val = vEl && vEl.textContent === "1" ? "TRUE" : "FALSE";
        } else {
          const vEl = cell.getElementsByTagName("v")[0];
          const raw = vEl ? (vEl.textContent || "").trim() : "";
          if (raw !== "" && t !== "str" && dateStyles.has(styleIdx)) {
            val = excelSerialToDateTime(raw);
          } else {
            val = raw;
          }
        }
        outRow[colIdx] = String(val).trim();
      }
      // Fill sparse holes with empty strings
      for (let k = 0; k < outRow.length; k++) {
        if (outRow[k] === undefined) outRow[k] = "";
      }
      if (outRow.some((x) => x !== "")) rows.push(outRow);
    }
    return rows;
  }

  global.PulseXlsx = {
    parseXlsxToRows,
    excelSerialToDateTime,
  };
})(window);
