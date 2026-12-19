/**
 * Server-only PDF text extractor with zero external dependencies.
 * Inflates FlateDecode streams with node:zlib and extracts PDF text
 * operators ((...) Tj / [...] TJ) so OEM brochure PDFs can be parsed
 * by parseSpecFieldsFromHtml / parseSpecFieldsFromPdf.
 */

import { inflateSync } from "node:zlib";

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_STREAM_INFLATE_BYTES = 4 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 500_000;

function unescapePdfLiteral(raw: string): string {
  return raw
    .replace(/\\([nrtbf()\\])/g, (_, ch: string) => {
      switch (ch) {
        case "n": return "\n";
        case "r": return "\r";
        case "t": return "\t";
        case "b": return "\b";
        case "f": return "\f";
        default: return ch;
      }
    })
    .replace(/\\([0-7]{1,3})/g, (_, oct: string) =>
      String.fromCharCode(parseInt(oct, 8)),
    );
}

function cleanPdfRun(s: string): string {
  return s.replace(/[^\x20-\x7e\n\t]/g, " ");
}

/** Pull readable text runs from decompressed PDF content stream operators. */
function extractOperatorsText(content: string): string {
  const parts: string[] = [];
  let total = 0;

  // Match either a TJ array [...] TJ or a single literal (...) Tj / ' / "
  const opRe =
    /\[((?:\((?:\\.|[^\\()])*\)|[^\]])*)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")/g;
  let m: RegExpExecArray | null;
  while ((m = opRe.exec(content))) {
    let chunk = "";
    if (m[1] != null) {
      // TJ array: concatenate literal strings; insert space only on large negative kerning (word gap)
      const arr = m[1];
      const itemRe = /\(((?:\\.|[^\\()])*)\)|(-?\d+(?:\.\d+)?)/g;
      let it: RegExpExecArray | null;
      let buf = "";
      while ((it = itemRe.exec(arr))) {
        if (it[1] != null) {
          buf += cleanPdfRun(unescapePdfLiteral(it[1]));
        } else if (it[2] != null) {
          const kern = Number(it[2]);
          if (Number.isFinite(kern) && kern <= -120 && buf && !buf.endsWith(" ")) {
            buf += " ";
          }
        }
      }
      chunk = buf.trim();
    } else if (m[2] != null) {
      chunk = cleanPdfRun(unescapePdfLiteral(m[2])).trim();
    }
    if (!chunk) continue;
    parts.push(chunk);
    total += chunk.length + 1;
    if (total >= MAX_OUTPUT_CHARS) break;
  }

  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Extract readable text from a PDF buffer (inflating FlateDecode streams).
 * Falls back to ASCII scan if no compressed text streams yield readable text.
 */
export function extractPdfTextFromBuffer(input: ArrayBuffer | Uint8Array): string {
  const bytes =
    input instanceof Uint8Array
      ? input
      : new Uint8Array(input);
  if (!bytes.byteLength || bytes.byteLength > MAX_PDF_BYTES) return "";

  const latin = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  const chunks: string[] = [];
  let total = 0;

  let pos = 0;
  while (pos < latin.length && total < MAX_OUTPUT_CHARS) {
    const streamIdx = latin.indexOf("stream", pos);
    if (streamIdx === -1) break;
    let dataStart = streamIdx + 6;
    if (latin[dataStart] === "\r" && latin[dataStart + 1] === "\n") dataStart += 2;
    else if (latin[dataStart] === "\n" || latin[dataStart] === "\r") dataStart += 1;
    else {
      pos = dataStart;
      continue;
    }
    const endIdx = latin.indexOf("endstream", dataStart);
    if (endIdx === -1) break;
    pos = endIdx + 9;

    const rawSlice = bytes.subarray(dataStart, endIdx);
    if (rawSlice.byteLength < 8 || rawSlice.byteLength > MAX_STREAM_INFLATE_BYTES) {
      continue;
    }

    let decoded = "";
    try {
      const inflated = inflateSync(rawSlice, {
        maxOutputLength: MAX_STREAM_INFLATE_BYTES,
      });
      decoded = inflated.toString("latin1");
    } catch {
      if (rawSlice.byteLength < 256_000) {
        decoded = Buffer.from(rawSlice).toString("latin1");
      }
    }

    if (!decoded || (!decoded.includes("Tj") && !decoded.includes("TJ") && !decoded.includes("BT"))) {
      continue;
    }
    const text = extractOperatorsText(decoded);
    if (text) {
      chunks.push(text);
      total += text.length + 1;
    }
  }

  if (chunks.length) {
    return chunks.join(" ").replace(/\s+/g, " ").trim();
  }

  return latin
    .replace(/[^\x09\x0a\x0d\x20-\x7e]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_OUTPUT_CHARS);
}
