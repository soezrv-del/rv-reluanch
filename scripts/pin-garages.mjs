#!/usr/bin/env node
/**
 * Pin garage length once per floorplan.
 *
 *   node scripts/pin-garages.mjs
 *   node scripts/pin-garages.mjs --dry-run
 *   node scripts/pin-garages.mjs --max 10
 *   node scripts/pin-garages.mjs --refresh-all
 *
 * Tiers, in order: spec-sheet Garage Length, other cargo-length fields,
 * brochure or window-sticker text already on the unit, floorplan vision,
 * then one manufacturer web lookup. Vision and web run only when a client
 * is passed in. A missing client skips that tier. The CLI builds those
 * clients from XAI_API_KEY. --dry-run never calls them.
 *
 * Never calls inventory.coasttechnology.org or an rvcountry.com API.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_SNAPSHOT = join(ROOT, "public/inventory/own-lot-latest.json");
export const DEFAULT_OUT = join(ROOT, "public/inventory/garage-pins.json");
export const SPEC_FIELD = "Garage Length";
export const FEED_FIELDS = ["Cargo Area Length"];

const MM_PER_IN = 25.4;

export function normalizeToken(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Year + make + model + floorplan code. Blank when the floorplan cannot be named. */
export function floorplanKey(unit) {
  const year = String(unit?.year ?? "").replace(/\.0$/, "").trim();
  const make = normalizeToken(unit?.make);
  const model = normalizeToken(unit?.model);
  const plan = normalizeToken(unit?.trim);
  if (!year || !make || !plan) return "";
  return [year, make, model, plan].join("|");
}

export function isToyHauler(unit) {
  return /toy hauler/i.test(String(unit?.body_type || ""));
}

function attribute(unit, name) {
  const attrs = unit?.raw?.attributes;
  if (!attrs || typeof attrs !== "object") return "";
  const value = attrs[name];
  return value == null ? "" : String(value).trim();
}

function roundInches(n) {
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/**
 * Read a printed length. Bare numbers are not a length.
 * A feed pair "168 | 4267" is inches and millimeters.
 */
export function parseGarageInches(raw) {
  if (raw == null) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const lower = text.toLowerCase().replace(/inches/g, "in").replace(/feet/g, "ft");

  const labeledIn = lower.match(/(\d+(?:\.\d+)?)\s*in\b/);
  if (labeledIn) return roundInches(Number(labeledIn[1]));

  const feet = lower.match(
    /(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(?:-\s*|\s+)?(\d+(?:\.\d+)?)?\s*(?:"|in\b)?/,
  );
  if (feet) {
    const extra = feet[2] ? Number(feet[2]) : 0;
    return roundInches(Number(feet[1]) * 12 + extra);
  }

  const inchesMark = lower.match(/(\d+(?:\.\d+)?)\s*"/);
  if (inchesMark) return roundInches(Number(inchesMark[1]));

  const pair = lower.match(/(\d+(?:\.\d+)?)\s*\|\s*(\d+(?:\.\d+)?)/);
  if (pair) {
    const a = Number(pair[1]);
    const b = Number(pair[2]);
    const small = Math.min(a, b);
    const big = Math.max(a, b);
    if (small > 0 && Math.abs(big / small - MM_PER_IN) <= 0.5) return roundInches(small);
  }
  return null;
}

/** A printed, labeled garage dimension. An unlabeled number is not a garage. */
export function extractLabeledGarageInches(text) {
  const raw = String(text || "");
  if (!/garage/i.test(raw)) return null;
  const feetThenWord =
    /(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(?:-\s*)?(\d+(?:\.\d+)?)?\s*(?:"|in)?\s*garage/i;
  const wordThenFeet =
    /garage[^0-9]{0,24}(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(?:-\s*)?(\d+(?:\.\d+)?)?\s*(?:"|in)?/i;
  const inchesThenWord = /(\d+(?:\.\d+)?)\s*(?:"|in)\s*garage/i;
  const feetHit = raw.match(feetThenWord) || raw.match(wordThenFeet);
  if (feetHit) {
    const extra = feetHit[2] ? Number(feetHit[2]) : 0;
    return roundInches(Number(feetHit[1]) * 12 + extra);
  }
  const inchesHit = raw.match(inchesThenWord);
  if (inchesHit) return roundInches(Number(inchesHit[1]));
  return null;
}

function pdfKind(key) {
  if (/window|sticker|monroney/i.test(key)) return "window_sticker_pdf";
  if (/brochure/i.test(key)) return "brochure_pdf";
  return "";
}

function collectPdfSources(unit, into, prefix = "") {
  if (!unit || typeof unit !== "object") return;
  if (Array.isArray(unit)) {
    unit.forEach((item, index) => collectPdfSources(item, into, `${prefix}[${index}]`));
    return;
  }
  for (const [key, value] of Object.entries(unit)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") {
      collectPdfSources(value, into, path);
      continue;
    }
    if (value == null) continue;
    const text = String(value).trim();
    if (!text) continue;
    const named = pdfKind(path) || pdfKind(text);
    const kind = named || (/\.pdf(?:\?|$)/i.test(text) ? "brochure_pdf" : "");
    if (kind) into.push({ kind, text });
  }
}

/** Hosts this script must not fetch. */
export function isBlockedFetchUrl(raw) {
  let url;
  try {
    url = new URL(String(raw || ""));
  } catch {
    return true;
  }
  const host = url.hostname.toLowerCase();
  if (host === "inventory.coasttechnology.org") return true;
  if (host === "rvcountry.com" || host.endsWith(".rvcountry.com")) {
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return true;
  }
  return url.protocol !== "https:" && url.protocol !== "http:";
}

/** Pull literal strings out of a PDF. Image-only pages come back empty. */
export function extractPdfText(buf) {
  const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || "");
  const latin = raw.toString("latin1");
  const chunks = [latin];
  const streams = /stream\r?\n([\s\S]*?)endstream/g;
  let stream;
  while ((stream = streams.exec(latin))) {
    const slice = Buffer.from(stream[1], "latin1");
    try {
      chunks.push(inflateSync(slice).toString("latin1"));
    } catch {
      chunks.push(stream[1]);
    }
  }
  const parts = [];
  const literals = /\((?:\\.|[^\\)])*\)/g;
  for (const chunk of chunks) {
    let hit;
    while ((hit = literals.exec(chunk))) {
      parts.push(
        hit[0]
          .slice(1, -1)
          .replace(/\\([nrt\\()])/g, (_, ch) => ({ n: "\n", r: "\r", t: "\t" })[ch] || ch),
      );
    }
  }
  return parts.join(" ");
}

export async function fetchPdfText(url) {
  if (isBlockedFetchUrl(url)) return "";
  const resp = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!resp.ok) return "";
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length > 12_000_000) return "";
  return extractPdfText(buf);
}

function parseModelJson(text) {
  const raw = String(text || "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

function responsesText(data) {
  if (typeof data?.output_text === "string" && data.output_text.trim()) return data.output_text.trim();
  const parts = [];
  for (const item of data?.output || []) {
    if (item?.type === "message" && Array.isArray(item.content)) {
      for (const part of item.content) if (part?.text) parts.push(part.text);
    } else if (item?.text) parts.push(item.text);
  }
  if (parts.length) return parts.join("\n").trim();
  const chat = data?.choices?.[0]?.message?.content;
  return chat ? String(chat).trim() : "";
}

async function imageDataUrl(imageUrl) {
  if (isBlockedFetchUrl(imageUrl)) return "";
  const resp = await fetch(imageUrl, { signal: AbortSignal.timeout(20_000) });
  if (!resp.ok) return "";
  const buf = Buffer.from(await resp.arrayBuffer());
  if (!buf.length || buf.length > 8_000_000) return "";
  const type = String(resp.headers.get("content-type") || "image/jpeg").split(";")[0];
  if (!/^image\//i.test(type)) return "";
  return `data:${type};base64,${buf.toString("base64")}`;
}

/**
 * Vision and web clients for the existing xAI key. One call each.
 * The model may only return a printed, labeled garage dimension.
 */
export function createXaiGarageClients(apiKey, calls = { vision: 0, web: 0 }) {
  const key = String(apiKey || "").trim();
  if (!key) return { vision: null, web: null };

  async function vision(args) {
    calls.vision += 1;
    const dataUrl = await imageDataUrl(args.imageUrl);
    if (!dataUrl) return { labeled: false, note: "floorplan image could not be read" };
    const resp = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: "grok-4.7",
        temperature: 0,
        messages: [
          {
            role: "system",
            content:
              "Read the floorplan image. Reply with JSON only: {\"labeled\":boolean,\"raw\":string|null,\"note\":string}. labeled is true only when a dimension is printed next to the word GARAGE or CARGO, such as \"14' GARAGE\". A linear length only. Never an area. Never the overall coach length. If a dimension is printed without that label, labeled is false, raw is null, and note quotes the unlabeled dimension. Do not invent a number.",
          },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `Floorplan for ${args.year} ${args.make} ${args.model} ${args.floorplan}.`,
              },
              { type: "image_url", image_url: { url: dataUrl, detail: "high" } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!resp.ok) return { labeled: false, note: `vision http ${resp.status}` };
    const data = await resp.json();
    const text = responsesText(data);
    const parsed = parseModelJson(text) || {};
    const raw = String(parsed.raw || text);
    const inches = parsed.labeled ? extractLabeledGarageInches(raw) : null;
    if (inches != null) return { labeled: true, inches, note: raw };
    const note = String(parsed.note || raw || "no labeled garage dimension").slice(0, 240);
    return { labeled: false, note };
  }

  async function web(args) {
    calls.web += 1;
    const resp = await fetch("https://api.x.ai/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: "grok-4.7",
        input: [
          {
            role: "system",
            content:
              "Find the manufacturer spec page for this exact year, make, model, and floorplan. Reply with JSON only: {\"raw\":string|null,\"source_url\":string|null,\"note\":string}. raw must be a printed garage or cargo length from that page, such as \"14' garage\". Do not use overall length. Do not guess. If the page does not label a garage length, raw is null.",
          },
          {
            role: "user",
            content: `Garage length for ${args.year} ${args.make} ${args.model} floorplan ${args.floorplan}.`,
          },
        ],
        tools: [{ type: "web_search" }],
        temperature: 0.1,
        max_output_tokens: 500,
      }),
      signal: AbortSignal.timeout(45_000),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const text = responsesText(data);
    const parsed = parseModelJson(text) || {};
    const raw = String(parsed.raw || "");
    const inches = extractLabeledGarageInches(raw) ?? extractLabeledGarageInches(text);
    const sourceUrl = String(parsed.source_url || "").trim();
    if (inches == null || !/^https?:\/\//i.test(sourceUrl)) return null;
    return { inches, source_url: sourceUrl, note: raw };
  }

  return { vision, web };
}

function firstUrl(unit) {
  const url = String(unit?.url || "").trim();
  return url;
}

function blankPin(extra) {
  return {
    garage_length_in: null,
    source: extra.source,
    source_url: extra.source_url || "",
    confidence: extra.confidence,
    notes: extra.notes || "",
    checked_at: extra.checked_at,
  };
}

function sameLength(values) {
  const nums = values.filter((n) => n != null);
  return nums.every((n) => n === nums[0]);
}

/**
 * @param {object[]} units
 * @param {{
 *   existing?: Record<string, object>,
 *   refreshAll?: boolean,
 *   max?: number,
 *   checkedAt?: string,
 *   vision?: Function|null,
 *   web?: Function|null,
 *   pdfText?: Function|null,
 * }} [opts]
 */
export async function pinFloorplans(units, opts = {}) {
  const existing = opts.existing || {};
  const refreshAll = Boolean(opts.refreshAll);
  const max = opts.max ?? Infinity;
  const checkedAt = opts.checkedAt || new Date().toISOString().slice(0, 10);
  const vision = opts.vision || null;
  const web = opts.web || null;
  const pdfText = opts.pdfText || null;

  const toys = units.filter(isToyHauler);
  const groups = new Map();
  for (const unit of toys) {
    const key = floorplanKey(unit);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(unit);
  }

  const pins = {};
  const byTier = {
    spec_field: { floorplans: 0, units: 0 },
    feed: { floorplans: 0, units: 0 },
    brochure_pdf: { floorplans: 0, units: 0 },
    window_sticker_pdf: { floorplans: 0, units: 0 },
    floorplan_label: { floorplans: 0, units: 0 },
    manufacturer_web: { floorplans: 0, units: 0 },
  };
  const conflicts = [];
  const needsVision = [];
  const needsWeb = [];
  const unknown = [];
  const unparsed = [];
  let remoteBudget = max;
  const fieldUnits = { [SPEC_FIELD]: 0, [FEED_FIELDS[0]]: 0 };

  for (const unit of toys) {
    if (attribute(unit, SPEC_FIELD)) fieldUnits[SPEC_FIELD] += 1;
    if (FEED_FIELDS.some((name) => attribute(unit, name))) fieldUnits[FEED_FIELDS[0]] += 1;
  }

  const keys = [...groups.keys()].filter(Boolean).sort();
  for (const blank of groups.get("") || []) {
    unknown.push({
      stock_number: blank.stock_number || "",
      reason: "floorplan cannot be named",
    });
  }

  for (const key of keys) {
    const group = groups.get(key);
    const prior = existing[key];
    if (prior && !refreshAll) {
      pins[key] = prior;
      const source = prior.source;
      if (byTier[source]) {
        byTier[source].floorplans += 1;
        byTier[source].units += group.length;
      }
      continue;
    }

    const specInches = group.map((unit) => parseGarageInches(attribute(unit, SPEC_FIELD)));
    const specHit = specInches.find((n) => n != null);
    const feedInches = group.flatMap((unit) =>
      FEED_FIELDS.map((name) => parseGarageInches(attribute(unit, name))),
    );
    const feedHit = feedInches.find((n) => n != null);
    const printedSpec = group.some((unit) => attribute(unit, SPEC_FIELD));
    const printedFeed = group.some((unit) => FEED_FIELDS.some((name) => attribute(unit, name)));
    if ((printedSpec && specHit == null) || (printedFeed && feedHit == null && specHit == null)) {
      unparsed.push(key);
    }

    const pdfNotes = [];
    let pdfPin = null;
    if (specHit == null && feedHit == null) {
      for (const unit of group) {
        const sources = [];
        collectPdfSources(unit, sources);
        for (const source of sources) {
          let text = source.text;
          if (/^https?:\/\//i.test(text)) {
            if (!pdfText || isBlockedFetchUrl(text)) continue;
            try {
              text = (await pdfText(text)) || "";
            } catch {
              text = "";
            }
          }
          const inches = extractLabeledGarageInches(text);
          if (inches == null) continue;
          pdfPin = {
            garage_length_in: inches,
            source: source.kind,
            source_url: /^https?:\/\//i.test(source.text) ? source.text : firstUrl(unit),
            confidence: "high",
            notes: "",
            checked_at: checkedAt,
          };
          pdfNotes.push(`${source.kind} ${inches}`);
          break;
        }
        if (pdfPin) break;
      }
    }

    let pin = null;
    const notes = [];
    if (specHit != null) {
      pin = blankPin({
        source: "spec_field",
        source_url: firstUrl(group.find((unit) => parseGarageInches(attribute(unit, SPEC_FIELD)) != null) || group[0]),
        confidence: "high",
        checked_at: checkedAt,
      });
      pin.garage_length_in = specHit;
      const specValues = [...new Set(specInches.filter((n) => n != null))];
      if (specValues.length > 1) {
        pin.confidence = "low";
        notes.push(`spec field disagrees: ${specValues.join(" vs ")} in`);
      }
      if (feedHit != null && feedHit !== specHit) {
        pin.confidence = "low";
        notes.push(`feed says ${feedHit} in`);
      }
      if (pdfPin && pdfPin.garage_length_in !== specHit) {
        pin.confidence = "low";
        notes.push(`${pdfPin.source} says ${pdfPin.garage_length_in} in`);
      }
    } else if (feedHit != null) {
      pin = blankPin({
        source: "feed",
        source_url: firstUrl(group[0]),
        confidence: "high",
        checked_at: checkedAt,
      });
      pin.garage_length_in = feedHit;
      const feedValues = [...new Set(feedInches.filter((n) => n != null))];
      if (!sameLength(feedValues)) {
        pin.confidence = "low";
        notes.push(`feed disagrees: ${feedValues.join(" vs ")} in`);
      }
    } else if (pdfPin) {
      pin = pdfPin;
    }

    const image = group.map((unit) => String(unit.floorplan_image || "").trim()).find(Boolean) || "";
    let unlabeledNote = "";
    let remoteOpen = false;
    const openRemote = () => {
      if (remoteOpen) return true;
      if (remoteBudget <= 0) return false;
      remoteBudget -= 1;
      remoteOpen = true;
      return true;
    };

    if (!pin && image && vision && openRemote()) {
      let seen = null;
      try {
        seen = await vision({
          imageUrl: image,
          year: group[0].year,
          make: group[0].make,
          model: group[0].model,
          floorplan: group[0].trim,
        });
      } catch (err) {
        seen = { labeled: false, note: `vision failed: ${err?.message || err}` };
      }
      if (seen && seen.labeled && seen.inches != null) {
        pin = blankPin({
          source: "floorplan_label",
          source_url: image,
          confidence: "high",
          notes: "",
          checked_at: checkedAt,
        });
        pin.garage_length_in = seen.inches;
      } else if (seen && !seen.labeled) {
        unlabeledNote = seen.note || "unlabeled dimension";
      }
    }

    if (!pin && web && openRemote()) {
      let found = null;
      try {
        found = await web({
          year: group[0].year,
          make: group[0].make,
          model: group[0].model,
          floorplan: group[0].trim,
        });
      } catch {
        found = null;
      }
      if (found && found.inches != null && found.source_url) {
        pin = blankPin({
          source: "manufacturer_web",
          source_url: found.source_url,
          confidence: "high",
          notes: unlabeledNote,
          checked_at: checkedAt,
        });
        pin.garage_length_in = found.inches;
      }
    }

    const transient = /vision http|vision failed|could not be read/i.test(unlabeledNote);
    if (!pin && unlabeledNote && !transient) {
      pin = blankPin({
        source: "floorplan_label",
        source_url: image,
        confidence: "low",
        notes: unlabeledNote,
        checked_at: checkedAt,
      });
    } else if (!pin && remoteOpen && (vision || web) && !transient) {
      pin = blankPin({
        source: image ? "floorplan_label" : "manufacturer_web",
        source_url: image || firstUrl(group[0]),
        confidence: "low",
        notes: "no labeled garage length",
        checked_at: checkedAt,
      });
    }

    if (pin) {
      pin.notes = [pin.notes, ...notes].filter(Boolean).join("; ");
      pins[key] = pin;
      if (byTier[pin.source]) {
        byTier[pin.source].floorplans += 1;
        byTier[pin.source].units += group.length;
      }
      if (/disagrees|feed says|says \d+ in/i.test(pin.notes || "")) {
        conflicts.push({ key, notes: pin.notes });
      }
      continue;
    }

    if (image) needsVision.push(key);
    else needsWeb.push(key);
  }

  const sample = [];
  for (const key of Object.keys(pins).sort()) {
    if (sample.length >= 10) break;
    const pin = pins[key];
    if (pin.garage_length_in == null) continue;
    sample.push({ key, ...pin });
  }

  let lowNoNumber = 0;
  let pinnedFloorplans = 0;
  let addedUnits = 0;
  const missing = [];
  for (const key of keys) {
    const pin = pins[key];
    const group = groups.get(key) || [];
    if (!pin) {
      missing.push(key);
      continue;
    }
    if (pin.garage_length_in == null) lowNoNumber += 1;
    else pinnedFloorplans += 1;
    if (
      pin.garage_length_in != null &&
      (pin.source === "floorplan_label" ||
        pin.source === "manufacturer_web" ||
        pin.source === "brochure_pdf" ||
        pin.source === "window_sticker_pdf")
    ) {
      addedUnits += group.length;
    }
  }

  return {
    pins,
    report: {
      toyUnits: toys.length,
      uniqueFloorplans: keys.length,
      fieldUnits,
      byTier,
      conflicts,
      pinnedFloorplans,
      lowNoNumber,
      addedUnits,
      needsVisionFloorplans: needsVision.length,
      needsVisionUnits: needsVision.reduce((sum, key) => sum + groups.get(key).length, 0),
      needsWebFloorplans: needsWeb.length,
      needsWebUnits: needsWeb.reduce((sum, key) => sum + groups.get(key).length, 0),
      unknownFloorplans: missing.length + unknown.length,
      unknown,
      missing,
      unparsed,
      sample,
      calls: opts.calls || { vision: 0, web: 0, pdf: 0 },
    },
  };
}

export function formatPinReport(report) {
  const lines = [
    `toy-hauler units: ${report.toyUnits}`,
    `unique floorplans: ${report.uniqueFloorplans}`,
    `field ${SPEC_FIELD}: ${report.fieldUnits[SPEC_FIELD]} units`,
    `field ${FEED_FIELDS[0]}: ${report.fieldUnits[FEED_FIELDS[0]]} units`,
  ];
  for (const [tier, count] of Object.entries(report.byTier)) {
    if (!count.floorplans) continue;
    lines.push(`${tier}: ${count.floorplans} floorplans, ${count.units} units`);
  }
  lines.push(`pinned floorplans: ${report.pinnedFloorplans}`);
  lines.push(`low confidence, no number: ${report.lowNoNumber}`);
  lines.push(`units added past spec and feed: ${report.addedUnits}`);
  lines.push(`conflicts: ${report.conflicts.length}`);
  lines.push(
    `needs vision: ${report.needsVisionFloorplans} floorplans, ${report.needsVisionUnits} units`,
  );
  lines.push(`needs web: ${report.needsWebFloorplans} floorplans, ${report.needsWebUnits} units`);
  lines.push(`unknown: ${report.unknownFloorplans}`);
  lines.push(
    `calls: vision ${report.calls?.vision || 0}, web ${report.calls?.web || 0}, pdf ${report.calls?.pdf || 0}`,
  );
  for (const row of report.sample || []) {
    lines.push(
      `sample ${row.key}: ${row.garage_length_in} in, ${row.source}, ${row.confidence}`,
    );
  }
  return lines.join("\n");
}

export async function loadAndPin(opts = {}) {
  const snapshotPath = opts.snapshotPath || DEFAULT_SNAPSHOT;
  const units = JSON.parse(readFileSync(snapshotPath, "utf8"));
  let existing = {};
  if (!opts.refreshAll && opts.outPath) {
    try {
      existing = JSON.parse(readFileSync(opts.outPath, "utf8"));
    } catch {
      existing = {};
    }
  }
  const scraped = units.find((unit) => unit?.scraped_at)?.scraped_at || "";
  const checkedAt = opts.checkedAt || String(scraped).slice(0, 10) || undefined;
  return pinFloorplans(units, { ...opts, existing, checkedAt });
}

function argValue(argv, flag) {
  const index = argv.indexOf(flag);
  if (index < 0) return "";
  return argv[index + 1] || "";
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes("--dry-run");
  const refreshAll = argv.includes("--refresh-all");
  const maxRaw = argValue(argv, "--max");
  const max = maxRaw ? Number(maxRaw) : undefined;
  const outPath = argValue(argv, "--out") || DEFAULT_OUT;
  const snapshotPath = argValue(argv, "--snapshot") || DEFAULT_SNAPSHOT;
  const calls = { vision: 0, web: 0, pdf: 0 };
  const apiKey = dryRun ? "" : String(process.env.XAI_API_KEY || "").trim();
  const clients = dryRun ? { vision: null, web: null } : createXaiGarageClients(apiKey, calls);
  const { pins, report } = await loadAndPin({
    snapshotPath,
    outPath: refreshAll ? "" : outPath,
    refreshAll,
    max,
    calls,
    vision: clients.vision,
    web: clients.web,
    pdfText: dryRun
      ? null
      : async (url) => {
          calls.pdf += 1;
          return fetchPdfText(url);
        },
  });
  console.log(formatPinReport(report));
  if (!dryRun && !apiKey) console.log("vision and web skipped: no XAI_API_KEY");
  if (dryRun) return;
  const ordered = Object.fromEntries(Object.entries(pins).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(outPath, `${JSON.stringify(ordered, null, 2)}\n`);
  console.log(`wrote ${Object.keys(ordered).length} pins`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(`[pin-garages] ${err?.message || err}`);
    process.exitCode = 1;
  });
}
