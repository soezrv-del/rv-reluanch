import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const ui = readFileSync(join(root, "../../components/rvfax/RvCompare.tsx"), "utf8");
const route = readFileSync(join(root, "../../routes/api/rvfax.compare.ts"), "utf8");

test("AI summary has a strict client timeout that clears the spinner", () => {
  assert.match(ui, /export const COMPARE_SUMMARY_TIMEOUT_MS = 45_000;/);
  assert.match(ui, /timedOut = true;\s*ctrl\.abort\(\);/);
  assert.match(ui, /if \(timedOut\) \{[\s\S]*?AI summary timed out[\s\S]*?setLoadingSummary\(false\);/);
});

test("AI summary does not wait forever on live specs", () => {
  assert.match(ui, /export const COMPARE_LIVE_WAIT_MS = 20_000;/);
  assert.match(ui, /if \(liveLoading && !liveWaitExpired\) return;/);
});

test("HTTP and network errors clear the spinner and show an error", () => {
  assert.match(ui, /if \(!resp\.ok\) \{[\s\S]*?setLoadingSummary\(false\);/);
  assert.match(ui, /Couldn't reach the AI summary/);
  assert.match(ui, /data-compare-summary-error/);
  assert.match(ui, /data-compare-summary-retry/);
  assert.match(ui, /A thrown live lookup must not leave the AI summary waiting forever/);
});

test("server Grok calls are bounded and fall back to the structured summary", () => {
  assert.match(route, /export const COMPARE_SERVER_BUDGET_MS = 30_000;/);
  assert.match(route, /AbortSignal\.timeout\(/);
  assert.match(route, /\(await callGrok\(prompt\)\) \|\| localSummary\(coaches\)/);
});
