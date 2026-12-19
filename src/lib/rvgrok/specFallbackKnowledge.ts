/**
 * Spec-fallback ↔ shared Neon coach knowledge.
 *
 * Lean on purpose. The spec-fallback SSR route imports this module and
 * calls planCoachKnowledgeWrite directly. It must not import the research
 * telemetry module: that static import split the SSR router and crashed
 * Production loadEntries with TypeError: __exportAll is not a function
 * (#494 / #495). Neon load/upsert stays a dynamic import, same as research.
 */

import type { CoachIdentity } from "./coachIdentity.ts";
import {
  planCoachKnowledgeWrite,
  splitFreshKnowledgeFields,
  type CoachKnowledgeRecord,
  type CoachKnowledgeWritePlan,
} from "./coachKnowledge.ts";
import type {
  SpecFallbackSource,
  SpecFieldFill,
  SpecFieldKey,
} from "../rv/specFieldFallback.ts";

/** Field-only scrape rows that may be persisted to shared coach knowledge. */
export type SpecFallbackKnowledgeFill = {
  field: string;
  value: number;
  unit: "lbs" | "gal";
  sourceUrl?: string;
};

/**
 * Notes the existing research write planner can parse.
 * Weight rows become GVWR / UVW / CCC. Tank fills share one `tanks` field.
 * Fuel capacity is not a storeable knowledge field — omit it so it cannot
 * land in `fuel` as "capacity …".
 */
export function formatSpecFallbackKnowledgeNotes(
  fills: readonly SpecFallbackKnowledgeFill[],
): string {
  const lines: string[] = [];
  const tanks: string[] = [];
  const urls: string[] = [];
  for (const fill of fills) {
    if (!Number.isFinite(fill.value) || fill.value <= 0) continue;
    const n = Math.round(fill.value).toLocaleString("en-US");
    if (fill.field === "gvwr" || fill.field === "uvw" || fill.field === "ccc") {
      lines.push(`${fill.field.toUpperCase()} ${n} lb`);
    } else if (fill.field === "freshWater") tanks.push(`fresh ${n} gal`);
    else if (fill.field === "grayWater") tanks.push(`gray ${n} gal`);
    else if (fill.field === "blackWater") tanks.push(`black ${n} gal`);
    const url = (fill.sourceUrl || "").trim();
    if (/^https?:\/\//i.test(url) && !urls.includes(url)) urls.push(url);
  }
  if (tanks.length) lines.push(`holding tanks: ${tanks.join(", ")}`);
  if (!lines.length) return "";
  return ["CONFIRMED: yes.", ...lines, ...urls].join("\n");
}

/** Same planner Facts/Grok research uses, fed by spec-fallback fills. */
export function planSpecFallbackKnowledgeWrite(opts: {
  identity: Pick<CoachIdentity, "year" | "make" | "model" | "floorplan"> | null;
  query: string;
  fills: readonly SpecFallbackKnowledgeFill[];
}): CoachKnowledgeWritePlan | null {
  const notes = formatSpecFallbackKnowledgeNotes(opts.fills);
  if (!notes) return null;
  const query = (opts.query || "").trim() || "gvwr uvw tanks";
  return planCoachKnowledgeWrite({
    identity: opts.identity,
    query,
    result: {
      ok: true,
      notes,
      model: "spec-fallback",
      confirmed: true,
    },
  });
}

function inferSourceFromUrl(url: string): SpecFallbackSource {
  const u = url.toLowerCase();
  if (u.endsWith(".pdf") || u.includes("brochure")) return "oem-brochure";
  if (u.includes("rvusa.com")) return "rvusa";
  if (u.includes("rvguide.com")) return "rvguide";
  return "dealer";
}

function parseIntField(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = raw.replace(/,/g, "").match(/(\d{2,6})/);
  if (!m) return null;
  const n = parseInt(m[1]!, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseTankGal(raw: string | undefined, re: RegExp): number | null {
  if (!raw) return null;
  const m = raw.match(re);
  if (!m) return null;
  const n = parseInt(m[1]!, 10);
  return Number.isFinite(n) && n >= 8 && n <= 300 ? n : null;
}

/**
 * Convert fresh, sourced fields from a Neon CoachKnowledgeRecord into
 * SpecFieldFill rows for the requested empty fields.
 */
export function specFillsFromCoachKnowledgeRecord(opts: {
  record: CoachKnowledgeRecord | null | undefined;
  empty: readonly SpecFieldKey[];
  now?: number;
}): SpecFieldFill[] {
  const { record, empty } = opts;
  if (!record || !record.sources?.length || !empty.length) return [];
  const sourceUrl =
    record.sources.find((s) => /^https?:\/\//i.test(s)) || record.sources[0] || "";
  if (!sourceUrl) return [];

  const { fresh } = splitFreshKnowledgeFields(
    record.fields,
    opts.now,
    record.schemaVersion,
  );
  const source = inferSourceFromUrl(sourceUrl);
  const wanted = new Set(empty);
  const out: SpecFieldFill[] = [];

  const maybeWeight = (field: "gvwr" | "uvw" | "ccc") => {
    if (!wanted.has(field)) return;
    const val = parseIntField(fresh[field]?.value);
    if (val != null && val >= 2_000 && val <= 60_000) {
      out.push({ field, value: val, unit: "lbs", source, sourceUrl });
    }
  };
  maybeWeight("gvwr");
  maybeWeight("uvw");
  maybeWeight("ccc");

  const tanksRaw = fresh.tanks?.value;
  if (tanksRaw) {
    if (wanted.has("freshWater")) {
      const v = parseTankGal(tanksRaw, /fresh[^0-9]{0,12}(\d{1,3})/i);
      if (v != null) out.push({ field: "freshWater", value: v, unit: "gal", source, sourceUrl });
    }
    if (wanted.has("grayWater")) {
      const v = parseTankGal(tanksRaw, /gr[ae]y[^0-9]{0,12}(\d{1,3})/i);
      if (v != null) out.push({ field: "grayWater", value: v, unit: "gal", source, sourceUrl });
    }
    if (wanted.has("blackWater")) {
      const v = parseTankGal(tanksRaw, /black[^0-9]{0,12}(\d{1,3})/i);
      if (v != null) out.push({ field: "blackWater", value: v, unit: "gal", source, sourceUrl });
    }
  }

  return out;
}

/** Server-side Neon read before scraping external pages. Fail-soft. */
export async function loadSpecFallbackKnowledge(opts: {
  identity: Pick<CoachIdentity, "year" | "make" | "model" | "floorplan"> | null;
  empty: readonly SpecFieldKey[];
  load?: (
    identity: Pick<CoachIdentity, "year" | "make" | "model" | "floorplan">,
  ) => Promise<CoachKnowledgeRecord | null>;
}): Promise<SpecFieldFill[]> {
  if (!opts.identity || !opts.empty.length) return [];
  let record: CoachKnowledgeRecord | null = null;
  if (opts.load) {
    try {
      record = (await opts.load(opts.identity)) ?? null;
    } catch {
      return [];
    }
  } else {
    if (process.env.NODE_TEST_CONTEXT) return [];
    try {
      const { loadCoachKnowledge } = await import("./coachKnowledgeStore.ts");
      record = await loadCoachKnowledge(opts.identity);
    } catch {
      return [];
    }
  }
  return specFillsFromCoachKnowledgeRecord({ record, empty: opts.empty });
}

/** Server-side pin. Fail-soft, same upsert as a confirmed research write. */
export async function persistSpecFallbackKnowledge(opts: {
  identity: Pick<CoachIdentity, "year" | "make" | "model" | "floorplan"> | null;
  query: string;
  fills: readonly SpecFallbackKnowledgeFill[];
}): Promise<void> {
  const write = planSpecFallbackKnowledgeWrite(opts);
  if (!write) return;
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    const { upsertCoachKnowledgePlan } = await import("./coachKnowledgeStore.ts");
    await upsertCoachKnowledgePlan(write);
  } catch {
    /* fail-soft — desk fills already succeeded */
  }
}
