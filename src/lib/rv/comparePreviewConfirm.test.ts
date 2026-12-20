import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(root, "exportReport.ts"), "utf8");

test("only a real share-sheet dismissal (AbortError) counts as cancelled", () => {
  const fn = src.slice(src.indexOf("export function isShareAbort"), src.indexOf("export type SharePdfResult"));
  assert.match(fn, /return name === "AbortError";/);
  // The old check also matched any message containing "cancel", which swallowed
  // NotAllowedError failures as if the user had cancelled.
  assert.doesNotMatch(fn, /cancel\/i/);
  assert.doesNotMatch(fn, /message/);
});

test("preview confirm calls navigator.share synchronously (no await before it)", () => {
  const fn = src.slice(src.indexOf("export function sharePdfFile"), src.indexOf("function openHtmlPreview"));
  assert.doesNotMatch(fn, /async function sharePdfFile/);
  const beforeShare = fn.slice(0, fn.indexOf("pending = nav.share(payload)"));
  assert.doesNotMatch(beforeShare, /await /);
  // When the PDF is not built yet, wait, then show it instead of sharing late.
  assert.match(src, /if \(!pdfSettled\) \{/);
});

test("inner preview Save as PDF / Print button routes to the parent confirm handler", () => {
  assert.match(src, /postMessage\(\{type:'rvfax-export-print'\}/);
  assert.match(src, /data\.type === "rvfax-export-print"\) runConfirm\(\);/);
  assert.match(src, /printBtn\.onclick = \(\) => \{\s*runConfirm\(\);/);
});

test("share failure or missing share sheet shows a visible PDF result, never a silent no-op", () => {
  assert.match(src, /data-rvfox-pdf-ready/);
  assert.match(src, /data-rvfox-open-pdf/);
  assert.match(src, /tap Open PDF to view, print, or save it/);
  // the old silent fallback (programmatic <a download>) is gone
  assert.doesNotMatch(src, /function openPdfFile/);
  assert.doesNotMatch(src, /PDF opened - use Share or Print from the viewer/);
  // fresh frame for the PDF (WebKit won't navigate a loaded blob HTML iframe to a PDF)
  assert.match(src, /const fresh = document\.createElement\("iframe"\)/);
  // desktop popup blocked -> visible fallback too
  assert.match(src, /showPdfInPreview\(file, "PDF ready - print or save it from this viewer.", false\)/);
});

test("handler errors surface a visible message", () => {
  assert.match(src, /void handlePrint\(\)\.catch\(/);
  assert.match(src, /Could not build the PDF\. Try again\./);
});
