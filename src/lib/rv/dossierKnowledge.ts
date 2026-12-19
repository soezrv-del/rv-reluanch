/**
 * Shared Neon coach-knowledge bridge for Facts live dossier.
 *
 * When a coach has missing specs in the static catalog / brochure pins,
 * the background internet search fills them and saves sourced, validated
 * values into Neon (rvgrok_coach_knowledge) so later searches on Vercel
 * immediately reuse them without re-searching.
 *
 * Rules:
 * - Catalog / brochure pins always win; saved knowledge only fills empty
 *   or placeholder fields ("Confirm brochure", "—", null).
 * - Only save values that have real source attribution. Never invent.
 * - Fail-soft: Neon blips never break the dossier response.
 */

import type { CoachIdentity } from "../rvgrok/coachIdentity.ts";
import {
  planCoachKnowledgeWrite,
  splitFreshKnowledgeFields,
  type CoachKnowledgeRecord,
  type CoachKnowledgeWritePlan,
} from "../rvgrok/coachKnowledge.ts";
import type { FactsCatalogCandidate } from "./factsDossierGapPlan.ts";
import type { LiveDossier } from "./liveDossier.ts";

const PLACEHOLDER_RE =
  /^(?:confirm brochure|see chassis|updating(?:\.\.\.|…)?|gap|n\/?a|tbd|unknown|null|—|-|–)?$/i;

export function isCatalogPlaceholder(v: string | number | null | undefined): boolean {
  if (v == null) return true;
  if (typeof v === "number") return !Number.isFinite(v) || v <= 0;
  const s = String(v).trim();
  return !s || PLACEHOLDER_RE.test(s);
}

/** True when sourcesNote cites at least one real source (URL, OEM brochure, or spec site). */
export function dossierHasRealSource(sourcesNote: string | null | undefined): boolean {
  const s = (sourcesNote || "").trim();
  if (!s || s.length < 6) return false;
  if (/\b(?:no\s+sources?|unsourced|not\s+found|phase-3\s+research\s+synthesis)\b/i.test(s)) {
    if (!/https?:\/\/|\b(?:brochure|rvusa|rvguide|jd\s*power|rvweb|oem|manufacturer|dealer|spec\s+sheet)\b/i.test(s)) {
      return false;
    }
  }
  return (
    /https?:\/\//i.test(s) ||
    /\b(?:brochure|rvusa|rvguide|jd\s*power|rvweb|oem|manufacturer|spec\s+sheet|freightliner|spartan|cummins|caterpillar|ford|mercedes|chassis\s+sheet)\b/i.test(
      s,
    )
  );
}

function extractUrls(text: string | null | undefined): string[] {
  const hits = String(text || "").match(/https?:\/\/[^\s)>,;"']+/gi) || [];
  const out: string[] = [];
  for (const raw of hits) {
    const clean = raw.replace(/[.,;]+$/, "");
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out.slice(0, 8);
}

/** Format validated dossier fields into labeled notes for planCoachKnowledgeWrite. */
export function formatDossierKnowledgeNotes(opts: {
  dossier: LiveDossier;
  researchNotes?: string;
}): string {
  const d = opts.dossier;
  const lines: string[] = [];

  if (d.engine && !isCatalogPlaceholder(d.engine)) {
    lines.push("engine: " + d.engine.trim());
  }
  if (d.horsepower != null && Number.isFinite(d.horsepower) && d.horsepower > 0) {
    lines.push("horsepower: " + Math.round(d.horsepower) + " HP");
  }
  if (d.torqueLbFt != null && Number.isFinite(d.torqueLbFt) && d.torqueLbFt > 0) {
    lines.push("torque: " + Math.round(d.torqueLbFt).toLocaleString("en-US") + " lb-ft");
  }
  if (d.chassis && !isCatalogPlaceholder(d.chassis)) {
    lines.push("chassis: " + d.chassis.trim());
  }
  if (d.transmission && !isCatalogPlaceholder(d.transmission)) {
    lines.push("transmission: " + d.transmission.trim());
  }
  if (d.fuelType && !isCatalogPlaceholder(d.fuelType)) {
    lines.push("fuel: " + d.fuelType.trim());
  }
  if (d.gvwrLbs != null && Number.isFinite(d.gvwrLbs) && d.gvwrLbs > 0) {
    lines.push("GVWR " + Math.round(d.gvwrLbs).toLocaleString("en-US") + " lb");
  }
  if (d.uvwLbs != null && Number.isFinite(d.uvwLbs) && d.uvwLbs > 0) {
    lines.push("UVW " + Math.round(d.uvwLbs).toLocaleString("en-US") + " lb");
  }
  if (d.cccLbs != null && Number.isFinite(d.cccLbs) && d.cccLbs > 0) {
    lines.push("CCC " + Math.round(d.cccLbs).toLocaleString("en-US") + " lb");
  }
  if (d.overallLength && !isCatalogPlaceholder(d.overallLength)) {
    lines.push("length: " + d.overallLength.trim());
  }

  const tanks: string[] = [];
  if (d.freshWaterGal != null && d.freshWaterGal > 0) {
    tanks.push("fresh " + Math.round(d.freshWaterGal) + " gal");
  }
  if (d.grayWaterGal != null && d.grayWaterGal > 0) {
    tanks.push("gray " + Math.round(d.grayWaterGal) + " gal");
  }
  if (d.blackWaterGal != null && d.blackWaterGal > 0) {
    tanks.push("black " + Math.round(d.blackWaterGal) + " gal");
  }
  if (tanks.length) {
    lines.push("holding tanks: " + tanks.join(", "));
  }

  if (!lines.length) return "";

  const urls = [
    ...extractUrls(d.sourcesNote),
    ...extractUrls(opts.researchNotes),
  ];
  const uniqueUrls = [...new Set(urls)].slice(0, 8);
  const sourceLine =
    uniqueUrls.length > 0
      ? uniqueUrls.join("\n")
      : (d.sourcesNote || "").trim();

  return ["CONFIRMED: yes.", ...lines, sourceLine].filter(Boolean).join("\n");
}

/**
 * Plan a Neon rvgrok_coach_knowledge write from a validated LiveDossier.
 * Returns null if the dossier has no real source attribution or no storeable fields.
 */
export function planDossierKnowledgeWrite(opts: {
  identity: Pick<CoachIdentity, "year" | "make" | "model" | "floorplan">;
  dossier: LiveDossier;
  researchNotes?: string;
}): CoachKnowledgeWritePlan | null {
  const hasUrls =
    extractUrls(opts.dossier.sourcesNote).length > 0 ||
    extractUrls(opts.researchNotes).length > 0;
  if (!hasUrls && !dossierHasRealSource(opts.dossier.sourcesNote)) {
    return null;
  }
  const notes = formatDossierKnowledgeNotes({
    dossier: opts.dossier,
    researchNotes: opts.researchNotes,
  });
  if (!notes) return null;

  const query = [
    opts.identity.year,
    opts.identity.make,
    opts.identity.model,
    opts.identity.floorplan || "",
    "engine horsepower torque chassis transmission gvwr uvw tanks",
  ]
    .filter(Boolean)
    .join(" ");

  const plan = planCoachKnowledgeWrite({
    identity: opts.identity,
    query,
    result: {
      ok: true,
      notes,
      model: "facts-dossier",
      confirmed: true,
    },
  });
  if (!plan) return null;

  if (!plan.sources.length && opts.dossier.sourcesNote?.trim()) {
    plan.sources = [opts.dossier.sourcesNote.trim().slice(0, 200)];
  }
  if (!plan.sources.length) return null;
  return plan;
}

function parseFirstInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = raw.replace(/,/g, "").match(/(\d{2,6})/);
  if (!m) return null;
  const n = parseInt(m[1]!, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseTanks(raw: string | undefined): {
  fresh: number | null;
  gray: number | null;
  black: number | null;
} {
  if (!raw) return { fresh: null, gray: null, black: null };
  const pick = (re: RegExp): number | null => {
    const m = raw.match(re);
    if (!m) return null;
    const n = parseInt(m[1]!, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  return {
    fresh: pick(/fresh[^0-9]{0,12}(\d{1,3})/i),
    gray: pick(/gr[ae]y[^0-9]{0,12}(\d{1,3})/i),
    black: pick(/black[^0-9]{0,12}(\d{1,3})/i),
  };
}

/**
 * Merge fresh saved Neon coach-knowledge fields into a FactsCatalogCandidate.
 * Only fills empty / placeholder fields — never overwrites real catalog/pin data.
 */
export function mergeCoachKnowledgeIntoCandidate(
  candidate: FactsCatalogCandidate | undefined,
  record: CoachKnowledgeRecord | null | undefined,
  now = Date.now(),
): {
  candidate: FactsCatalogCandidate;
  appliedFields: string[];
  sources: string[];
} {
  const base: FactsCatalogCandidate = { ...(candidate || {}) };
  if (!record || !record.sources?.length) {
    return { candidate: base, appliedFields: [], sources: [] };
  }
  const { fresh } = splitFreshKnowledgeFields(
    record.fields,
    now,
    record.schemaVersion,
  );
  if (!Object.keys(fresh).length) {
    return { candidate: base, appliedFields: [], sources: [] };
  }

  const applied: string[] = [];

  if (isCatalogPlaceholder(base.engine) && fresh.engine?.value) {
    base.engine = fresh.engine.value;
    applied.push("engine");
  }
  const hp = parseFirstInt(fresh.horsepower?.value);
  if (isCatalogPlaceholder(base.horsepower) && hp != null) {
    base.horsepower = hp;
    applied.push("horsepower");
  }
  const tq = parseFirstInt(fresh.torque?.value);
  if (isCatalogPlaceholder(base.torque) && isCatalogPlaceholder(base.torqueLbFt) && tq != null) {
    base.torque = tq.toLocaleString("en-US") + " lb-ft";
    base.torqueLbFt = tq;
    applied.push("torque");
  }
  if (isCatalogPlaceholder(base.chassis) && fresh.chassis?.value) {
    base.chassis = fresh.chassis.value;
    applied.push("chassis");
  }
  if (isCatalogPlaceholder(base.transmission) && fresh.transmission?.value) {
    base.transmission = fresh.transmission.value;
    applied.push("transmission");
  }
  if (isCatalogPlaceholder(base.fuelType) && fresh.fuel?.value) {
    base.fuelType = fresh.fuel.value;
    applied.push("fuel");
  }
  const gvwr = parseFirstInt(fresh.gvwr?.value);
  if ((base.gvwrLbs == null || base.gvwrLbs <= 0) && isCatalogPlaceholder(base.gvwr) && gvwr != null) {
    base.gvwrLbs = gvwr;
    base.gvwr = gvwr.toLocaleString("en-US") + " lbs";
    applied.push("gvwr");
  }
  const uvw = parseFirstInt(fresh.uvw?.value);
  if (
    ((base.uvwLbs == null || base.uvwLbs <= 0) || base.uvwEstimated) &&
    uvw != null
  ) {
    base.uvwLbs = uvw;
    base.uvw = uvw.toLocaleString("en-US") + " lbs";
    base.uvwEstimated = false;
    applied.push("uvw");
  }
  const ccc = parseFirstInt(fresh.ccc?.value);
  if ((base.cccLbs == null || base.cccLbs <= 0) && isCatalogPlaceholder(base.ccc) && ccc != null) {
    base.cccLbs = ccc;
    base.ccc = ccc.toLocaleString("en-US") + " lbs";
    applied.push("ccc");
  }
  if (isCatalogPlaceholder(base.lengthFt) && isCatalogPlaceholder(base.overallLength) && fresh.length?.value) {
    base.lengthFt = fresh.length.value;
    base.overallLength = fresh.length.value;
    applied.push("length");
  }

  const tanks = parseTanks(fresh.tanks?.value);
  if (isCatalogPlaceholder(base.freshWater) && isCatalogPlaceholder(base.freshWaterGal) && tanks.fresh != null) {
    base.freshWaterGal = tanks.fresh;
    base.freshWater = tanks.fresh + " gal";
    applied.push("freshWater");
  }
  if (isCatalogPlaceholder(base.grayWater) && isCatalogPlaceholder(base.grayWaterGal) && tanks.gray != null) {
    base.grayWaterGal = tanks.gray;
    base.grayWater = tanks.gray + " gal";
    applied.push("grayWater");
  }
  if (isCatalogPlaceholder(base.blackWater) && isCatalogPlaceholder(base.blackWaterGal) && tanks.black != null) {
    base.blackWaterGal = tanks.black;
    base.blackWater = tanks.black + " gal";
    applied.push("blackWater");
  }

  return {
    candidate: base,
    appliedFields: applied,
    sources: applied.length ? record.sources : [],
  };
}

/**
 * Fill empty fields on a LiveDossier from a fresh Neon CoachKnowledgeRecord.
 */
export function applyCoachKnowledgeToDossier(
  dossier: LiveDossier,
  record: CoachKnowledgeRecord | null | undefined,
  now = Date.now(),
): LiveDossier {
  if (!record || !record.sources?.length) return dossier;
  const { fresh } = splitFreshKnowledgeFields(
    record.fields,
    now,
    record.schemaVersion,
  );
  if (!Object.keys(fresh).length) return dossier;

  let changed = false;
  const next: LiveDossier = { ...dossier };

  if (isCatalogPlaceholder(next.engine) && fresh.engine?.value) {
    next.engine = fresh.engine.value;
    changed = true;
  }
  const hp = parseFirstInt(fresh.horsepower?.value);
  if ((next.horsepower == null || next.horsepower <= 0) && hp != null) {
    next.horsepower = hp;
    changed = true;
  }
  const tq = parseFirstInt(fresh.torque?.value);
  if ((next.torqueLbFt == null || next.torqueLbFt <= 0) && tq != null) {
    next.torqueLbFt = tq;
    changed = true;
  }
  if (isCatalogPlaceholder(next.chassis) && fresh.chassis?.value) {
    next.chassis = fresh.chassis.value;
    changed = true;
  }
  if (isCatalogPlaceholder(next.transmission) && fresh.transmission?.value) {
    next.transmission = fresh.transmission.value;
    changed = true;
  }
  if (isCatalogPlaceholder(next.fuelType) && fresh.fuel?.value) {
    next.fuelType = fresh.fuel.value;
    changed = true;
  }
  const gvwr = parseFirstInt(fresh.gvwr?.value);
  if ((next.gvwrLbs == null || next.gvwrLbs <= 0) && gvwr != null) {
    next.gvwrLbs = gvwr;
    changed = true;
  }
  const uvw = parseFirstInt(fresh.uvw?.value);
  if ((next.uvwLbs == null || next.uvwLbs <= 0) && uvw != null) {
    next.uvwLbs = uvw;
    changed = true;
  }
  const ccc = parseFirstInt(fresh.ccc?.value);
  if ((next.cccLbs == null || next.cccLbs <= 0) && ccc != null) {
    next.cccLbs = ccc;
    changed = true;
  }
  if (isCatalogPlaceholder(next.overallLength) && fresh.length?.value) {
    next.overallLength = fresh.length.value;
    changed = true;
  }
  const tanks = parseTanks(fresh.tanks?.value);
  if ((next.freshWaterGal == null || next.freshWaterGal <= 0) && tanks.fresh != null) {
    next.freshWaterGal = tanks.fresh;
    changed = true;
  }
  if ((next.grayWaterGal == null || next.grayWaterGal <= 0) && tanks.gray != null) {
    next.grayWaterGal = tanks.gray;
    changed = true;
  }
  if ((next.blackWaterGal == null || next.blackWaterGal <= 0) && tanks.black != null) {
    next.blackWaterGal = tanks.black;
    changed = true;
  }

  if (changed && record.sources.length) {
    const srcText = "Saved catalog knowledge (" + record.sources.slice(0, 3).join(", ") + ")";
    next.sourcesNote = [next.sourcesNote, srcText].filter(Boolean).join(" · ");
  }
  return next;
}

export async function loadDossierKnowledge(
  identity: Pick<CoachIdentity, "year" | "make" | "model" | "floorplan">,
  hooks?: {
    load?: (
      id: Pick<CoachIdentity, "year" | "make" | "model" | "floorplan">,
    ) => Promise<CoachKnowledgeRecord | null>;
  },
): Promise<CoachKnowledgeRecord | null> {
  if (hooks?.load) {
    try {
      return (await hooks.load(identity)) ?? null;
    } catch {
      return null;
    }
  }
  if (process.env.NODE_TEST_CONTEXT) return null;
  try {
    const { loadCoachKnowledge } = await import(
      "../rvgrok/coachKnowledgeStore.ts"
    );
    return await loadCoachKnowledge(identity);
  } catch {
    return null;
  }
}

export async function persistDossierKnowledge(
  opts: {
    identity: Pick<CoachIdentity, "year" | "make" | "model" | "floorplan">;
    dossier: LiveDossier;
    researchNotes?: string;
  },
  hooks?: {
    upsert?: (plan: CoachKnowledgeWritePlan) => Promise<unknown>;
  },
): Promise<CoachKnowledgeWritePlan | null> {
  const plan = planDossierKnowledgeWrite(opts);
  if (!plan) return null;
  if (hooks?.upsert) {
    try {
      await hooks.upsert(plan);
    } catch {
      /* fail-soft */
    }
    return plan;
  }
  if (process.env.NODE_TEST_CONTEXT) return plan;
  try {
    const { upsertCoachKnowledgePlan } = await import(
      "../rvgrok/coachKnowledgeStore.ts"
    );
    await upsertCoachKnowledgePlan(plan);
  } catch {
    /* fail-soft */
  }
  return plan;
}
