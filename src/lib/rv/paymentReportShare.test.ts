import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const rvCal = readFileSync(join(root, "rvCal.ts"), "utf8");

test("payment report bar is Share and opens Text / Share / Print / Copy choices", () => {
  assert.match(rvCal, /const shareBtn = mk\("Share", true\)/);
  assert.doesNotMatch(rvCal, /const printBtn = mk\("Print", true\)/);
  assert.match(rvCal, /option\("Text"/);
  assert.match(rvCal, /option\("Share"/);
  assert.match(rvCal, /option\("Print"/);
  assert.match(rvCal, /option\("Copy"/);
  assert.match(rvCal, /paymentReportHtmlToText\(html\)/);
});

test("Print no longer calls iframe print; it prints the top-level page or shares a PDF in the native app", () => {
  assert.doesNotMatch(rvCal, /iframe\.contentWindow\?\.print/);
  assert.match(rvCal, /export function printPaymentReportTopLevel/);
  assert.match(rvCal, /window\.print\(\)/);
  assert.match(rvCal, /isNativeShell\(\)/);
  assert.match(rvCal, /buildPaymentQuotePdf/);
});

test("Text opens Messages with a prefilled body; Share uses navigator.share with clipboard fallback", () => {
  assert.match(rvCal, /export function paymentQuoteSmsHref/);
  assert.match(rvCal, /sms:\$\{sep\}body=/);
  assert.match(rvCal, /navigator\.share\(data\)/);
  assert.match(rvCal, /navigator\.clipboard\.writeText/);
  assert.doesNotMatch(rvCal, /window\.open\(/);
});
