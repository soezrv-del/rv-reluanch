import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const here = dirname(fileURLToPath(import.meta.url));
const panel = readFileSync(join(here, "HistoryPanel.tsx"), "utf8");

test("Last Chats sheet is portaled out of the transformed swipe pane", () => {
  assert.match(panel, /createPortal\(/);
  assert.match(panel, /document\.querySelector<HTMLElement>\("\.app-shell"\)/);
  // Above the bottom tab bar (z-80) so the dock cannot cover the list.
  assert.match(panel, /z-\[100\]/);
});

test("Last Chats list can shrink and scroll inside the sheet", () => {
  assert.match(panel, /data-history-sheet=""[\s\S]*?min-h-0[\s\S]*?overflow-hidden/);
  assert.match(panel, /data-history-list=""[\s\S]*?min-h-0 flex-1 overflow-y-auto/);
  assert.match(panel, /touchAction: "pan-y"/);
});

test("Last Chats scrim is not a button (light mode paints app-shell buttons white)", () => {
  assert.match(panel, /<div\s+aria-hidden="true"\s+className="absolute inset-0 bg-black\/70/);
});
