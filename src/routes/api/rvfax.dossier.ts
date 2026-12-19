import { createFileRoute } from "@tanstack/react-router";
import { denyUnlessWhitelisted } from "@/lib/access/httpGate";
import { DEFAULT_WORKER_URL } from "@/lib/rvgrok/types";
import type { LiveDossier } from "@/lib/rv/liveDossier";
import {
  findPowertrainCorrection,
  sanitizeFeaturesForPin,
  sanitizeNarrativeForPin,
  powertrainConflictsWithPin,
} from "@/lib/rv/powertrainCorrections";
import {
  FLOORPLAN_CODE_RULE,
  sanitizeUnverifiedLayout,
} from "@/lib/rv/promptRules";
import { findOemFloorplanSpec } from "@/lib/rv/floorplanSpecs";
import { dryWeightLbsFromNotes } from "@/lib/rv/factsDossierGapPlan";
import { validateLivePowertrain } from "@/lib/rv/livePowertrainGuard";
import {
  applyCoachKnowledgeToDossier,
  isCatalogPlaceholder,
  loadDossierKnowledge,
  mergeCoachKnowledgeIntoCandidate,
  persistDossierKnowledge,
} from "@/lib/rv/dossierKnowledge";
import {
  DOSSIER_EXTRACT_CALL_MAX_MS,
  DOSSIER_FAILURE_TTL_MS,
  DOSSIER_RESULT_TTL_MS,
  DOSSIER_SERVER_BUDGET_MS,
  DOSSIER_SERVER_MARGIN_MS,
  createDeadline,
  createInflightDeduper,
  createTtlCache,
  dossierRequestKey,
  withStageTimeout,
  type Deadline,
} from "@/lib/rv/dossierGuards";
import { FACTS_GAP_RESEARCH_TIMEOUT_MS } from "@/lib/rv/factsDossierResearch";

import {
  catalogPinsToLiveDossier,
  mergeSoftFieldsIntoDossier,
  pinsHaveHardFacts,
  planFactsDossierResearch,
  parseFactsSoftNotes,
  researchFactsDossierNotes,
  softFieldsHaveNarrative,
  resolveFactsCatalogPins,
  shouldServeFactsDossierCache,
  shouldStoreFactsDossierCache,
  type FactsCatalogCandidate,
  type FactsHardField,
  type FactsSoftFields,
} from "@/lib/rv/factsDossierResearch";

/**
 * POST /api/rvfax/dossier
 * Catalog / brochure pins first. One xAI web search only when a hard
 * field is still empty, and that search writes the full report.
 * No gaps means no xAI call. Soft-fail keeps catalog paint. Pins still win.
 */

const cache = new Map<string, { at: number; data: LiveDossier; model?: string }>();
const TTL_MS = 6 * 60 * 60 * 1000;
/** Bump when OEM ground-truth / prompt pipeline / pins change (Phase 4.4) */
const CACHE_VER = "v28-gap-cache-bypass";

/** JSON extract only — browse uses WEB_SEARCH_MODELS (grok-4.7). */
const DOSSIER_MODELS = [
  "grok-4.7",
  "grok-4.6",
  "grok-4-latest",
  "grok-4.5",
] as const;

const DOSSIER_PIPELINE = "web-research-then-extract";

type DossierPayload = { status: number; body: unknown };
/** 1h cache of identical requests (coach + candidate + UTC day), incl. partial results. */
const resultCache = createTtlCache<DossierPayload>({
  ttlMs: DOSSIER_RESULT_TTL_MS,
  max: 300,
});
/** Concurrent identical POSTs share one model chain. */
const dossierInflight = createInflightDeduper<DossierPayload>();
const CATALOG_PIPELINE = "catalog-pins";

export type CatalogCandidate = FactsCatalogCandidate;

const EXTRACT_SYSTEM = `You are Grok converting live WEB RESEARCH notes into an RVFAX Pro OEM dossier JSON.

OUTPUT RULE (absolute):
Your entire reply must be ONE JSON object. No markdown fences. No preamble. First character = { last character = }.

FLOORPLAN RULE:
- The floorplan field in the JSON MUST equal the requested floorplan (or null only if none was requested).
- overallLength, gvwrLbs, engine, horsepower, torqueLbFt, chassis must reflect THAT floorplan when one was requested.
- Do not output model-line ranges as if they were a single plan (e.g. do not set overallLength to a "34-44" style value).
- ${FLOORPLAN_CODE_RULE}
- overview/keyFeatures must not invent bunks or a half-bath from the floorplan code. Only include those if the research notes explicitly found them.

CATALOG CANDIDATE TRUTH:
The user message includes a year+floorplan catalog candidate for powertrain/dims.
- Use catalog candidate engine/HP/chassis/fuel as the default hard facts for this year+floorplan.
- Do NOT override catalog candidate hard powertrain. Catalog year-band and brochure pins are the stored truth. If research disagrees, note it in overview/sourcesNote — never replace engine / HP / chassis / fuel.
- If research is uncertain, keep catalog candidate values (or null) — never invent 450 HP or sibling engines / sibling floorplans.
- Hard powertrain you output is never written to cache. Only pin/year-band is persisted.

SOFT FIELDS (overview, issues, sentiment, market): fill freely from research notes; mention the floorplan in overview when known.

tradeInUsd < retailLowUsd < retailHighUsd for USED USD.
confidence "high" only if powertrain + major dimensions are OEM-certain for this floorplan; else "medium" or "low".

ANTI-SIBLING:
- Never copy powertrain from a different model in the brand.
- Entegra Vision = gas F-53 only. Discovery (not LXE) = ISB/B6.7 class not ISL 8.9. Allegro RED = ISB/B6.7 not V10 and not Bus ISL/L9. Kountry Star = Cummins diesel pusher not Ford 7.3 gas. Thor Vegas/Axis = Ford cutaway RUV not F53 ACE.

Required keys:
year,make,model,floorplan,rvType,engine,horsepower,torqueLbFt,transmission,chassis,fuelType,towingCapacityLbs,fuelCapacityGal,overallLength,exteriorWidth,exteriorHeight,interiorHeight,gvwrLbs,uvwLbs,cccLbs,slideouts,sleeps,freshWaterGal,grayWaterGal,blackWaterGal,generator,mpgHighwayEst,warranty,floorplansThisYear,overview,keyFeatures,reliabilitySummary,commonIssues,servicePriorities,ownerSentiment,ratingEstimate,marketNotes,tradeInUsd,retailLowUsd,retailHighUsd,msrpLowUsd,msrpHighUsd,confidence,sourcesNote

Types: numbers for numeric fields; string[] for arrays; confidence "high"|"medium"|"low".
overview ≤ 2 sentences. keyFeatures/commonIssues/servicePriorities ≤ 5 each.
sourcesNote must name OEM/chassis/listing-style cites from the research notes (not empty fluff).`;

function workerBase() {
  return (
    process.env.CLOUDFLARE_WORKER_URL ||
    process.env.VITE_CLOUDFLARE_WORKER_URL ||
    DEFAULT_WORKER_URL
  ).replace(/\/$/, "");
}

function extractText(data: unknown): string {
  const d = data as {
    choices?: Array<{ message?: { content?: string }; text?: string }>;
    content?: string;
    message?: string;
    model?: string;
  };
  return String(
    d?.choices?.[0]?.message?.content ||
      d?.choices?.[0]?.text ||
      d?.content ||
      d?.message ||
      "",
  );
}

function stripFences(s: string) {
  let t = s.trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  }
  return t.trim();
}

/** Pull first JSON object from model text (handles preamble / fences). */
function extractJsonObject(raw: string): string | null {
  const s = stripFences(raw);
  if (!s) return null;
  if (s.startsWith("{") && s.endsWith("}")) return s;
  const start = s.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

function hasRealSources(note: string | null | undefined): boolean {
  if (!note || note.trim().length < 12) return false;
  return /oem|brochure|chassis|freightliner|spartan|cummins|ford\.com|newmar|tiffin|winnebago|forestriver|forest\s*river|nhtsa|rvusa|rv\.com|\.pdf|http|https|listing|door\s*sticker|build\s*sheet|torqshift|allison/i.test(
    note,
  );
}

function parseHpCandidate(v: string | number | null | undefined): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return Math.round(v);
  const m = String(v).replace(/,/g, "").match(/(\d{2,4})/);
  if (!m) return null;
  // ignore "varies" ranges as single override HP
  if (/varies|confirm/i.test(String(v)) && !/^\s*\d{2,4}\s*HP\s*$/i.test(String(v)))
    return null;
  const n = parseInt(m[1]!, 10);
  return n > 0 && n < 900 ? n : null;
}

function formatCandidateBlock(c: CatalogCandidate | undefined, year: string): string {
  if (!c) {
    return `CATALOG CANDIDATE: (none provided — use research carefully; do not invent HP)`;
  }
  const band =
    c.bandFrom && c.bandTo
      ? `year-band ${c.bandFrom}–${c.bandTo}`
      : c.dataSource === "oem-year"
        ? "year-banded OEM"
        : c.dataSource || "catalog";
  const fpLine = c.floorplan
    ? `- floorplan (REQUIRED identity): ${c.floorplan}`
    : `- floorplan: (not selected — do not invent a plan; keep model-year defaults)`;
  return `CATALOG CANDIDATE TRUTH for model year ${year} (${band}):
${fpLine}
- length (catalog): ${c.lengthFt || c.overallLength || c.length || c.length_ft || "null"}
- gvwr (catalog): ${(c.gvwrLbs ?? c.gvwr) || "null"}
- uvw (catalog): ${c.uvwEstimated ? "null (estimated — not a pin)" : (c.uvwLbs ?? c.uvw) || "null"}
- fresh/gray/black (catalog): ${c.freshWater ?? c.freshWaterGal ?? "null"} / ${c.grayWater ?? c.grayWaterGal ?? "null"} / ${c.blackWater ?? c.blackWaterGal ?? "null"}
- engine: ${c.engine || "null"}
- horsepower: ${c.horsepower ?? "null"}
- torque: ${c.torque ?? c.torqueLbFt ?? "null"}
- chassis: ${c.chassis || "null"}
- transmission: ${c.transmission || "null"}
- fuelType: ${c.fuelType || "null"}
- type: ${c.type || "null"}
- note: ${c.accuracyNote || "none"}

CRITICAL: Powertrain + dimensions are YEAR + MAKE + MODEL + FLOORPLAN specific.
Do not apply a sibling floorplan's HP option (e.g. Phaeton 44OH 450 option ≠ 37BH; Ventana 4037 L9 ≠ Ventana 3436 B6.7).
If the floorplan only had 380 HP, never invent 450.
Hard powertrain defaults to this candidate. Override only with high confidence + OEM-style sources for THIS year AND floorplan.`;
}

type GrokCallResult = { text: string; model: string; upstream: string };

async function callXaiChat(
  system: string,
  user: string,
  opts?: { temperature?: number; jsonMode?: boolean; deadline?: Deadline },
): Promise<GrokCallResult | null> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) return null;

  for (const model of DOSSIER_MODELS) {
    // Each model gets its own budget; stop walking fallbacks when time is up.
    const budget = opts?.deadline
      ? opts.deadline.stageMs(DOSSIER_EXTRACT_CALL_MAX_MS)
      : DOSSIER_EXTRACT_CALL_MAX_MS;
    if (budget <= 0) return null;
    try {
      const body: Record<string, unknown> = {
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: opts?.temperature ?? 0.1,
        max_tokens: 4000,
        stream: false,
      };
      // Some models accept response_format; ignore if rejected via next model
      if (opts?.jsonMode) {
        body.response_format = { type: "json_object" };
      }
      const resp = await fetch("https://api.x.ai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(budget),
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const text = extractText(data).trim();
      if (!text) continue;
      const used =
        (data as { model?: string })?.model || model;
      return { text, model: String(used), upstream: "xai-direct" };
    } catch {
      /* try next model */
    }
  }
  return null;
}

async function callWorkerChat(
  system: string,
  user: string,
  preferModel: string,
  deadline?: Deadline,
): Promise<GrokCallResult | null> {
  const base = workerBase();
  const urls = [`${base}/chat`, `${base}/rvgrok-chat`, `${base}/`];
  for (const url of urls) {
    const budget = deadline
      ? deadline.stageMs(DOSSIER_EXTRACT_CALL_MAX_MS)
      : DOSSIER_EXTRACT_CALL_MAX_MS;
    if (budget <= 0) return null;
    try {
      const resp = await fetch(url, {
        signal: AbortSignal.timeout(budget),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          // Keep false so worker returns content not agent "I need to research" loops
          agentMode: false,
          stream: false,
          model: preferModel,
          preferredModel: preferModel,
        }),
      });
      if (resp.status === 404 || resp.status === 405) continue;
      if (!resp.ok) continue;
      const modelHdr =
        resp.headers.get("X-Model-Used") ||
        resp.headers.get("x-model-used") ||
        preferModel;
      const ctype = resp.headers.get("content-type") || "";
      if (ctype.includes("text/event-stream")) {
        const text = await resp.text();
        let acc = "";
        for (const line of text.split("\n")) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (!raw || raw === "[DONE]") continue;
          try {
            const p = JSON.parse(raw) as {
              choices?: Array<{ delta?: { content?: string } }>;
              content?: string;
            };
            acc += p?.choices?.[0]?.delta?.content || p?.content || "";
          } catch {
            /* */
          }
        }
        if (acc.trim())
          return {
            text: acc.trim(),
            model: modelHdr,
            upstream: "cloudflare-worker",
          };
        continue;
      }
      const data = await resp.json();
      const text = extractText(data).trim();
      if (text) {
        return {
          text,
          model:
            (data as { model?: string })?.model || modelHdr,
          upstream: "cloudflare-worker",
        };
      }
    } catch {
      /* try next */
    }
  }
  return null;
}

async function callGrok(
  system: string,
  user: string,
  opts?: { temperature?: number; jsonMode?: boolean; deadline?: Deadline },
): Promise<GrokCallResult | null> {
  // Prefer direct xAI with latest models when key present; else worker
  const direct = await callXaiChat(system, user, opts);
  if (direct) return direct;
  if (opts?.deadline?.expired()) return null;
  return callWorkerChat(system, user, DOSSIER_MODELS[0], opts?.deadline);
}

type DossierBuild =
  | {
      kind: "catalog";
      data: LiveDossier;
      model: string;
      soft: FactsSoftFields | null;
      gaps: FactsHardField[];
      skipLive: boolean;
    }
  | {
      kind: "researched";
      rawJson: string;
      model: string;
      research: string;
      soft: FactsSoftFields | null;
      gaps: FactsHardField[];
      skipLive: boolean;
    };

/**
 * Catalog / brochure pins first. One xAI web search only when a hard
 * field is still empty. That search is the full report. No gaps, no call.
 * Skip the extract LLM when the browse was skipped or notes are empty.
 */
async function runTwoStepDossier(opts: {
  year: string;
  make: string;
  model: string;
  floorplan: string;
  candidate?: CatalogCandidate;
  deadline?: Deadline;
}): Promise<DossierBuild | null> {
  const deadline =
    opts.deadline ??
    createDeadline(DOSSIER_SERVER_BUDGET_MS, DOSSIER_SERVER_MARGIN_MS);
  const yNum = parseInt(opts.year, 10) || 0;
  const pins = resolveFactsCatalogPins({
    year: opts.year,
    make: opts.make,
    model: opts.model,
    floorplan: opts.floorplan,
    candidate: opts.candidate,
  });
  const plan = planFactsDossierResearch({
    year: opts.year,
    make: opts.make,
    model: opts.model,
    floorplan: opts.floorplan,
    pins,
  });
  const catalogData = () =>
    catalogPinsToLiveDossier({
      year: yNum,
      make: opts.make,
      model: opts.model,
      floorplan: opts.floorplan,
      pins,
    });

  const coach = `${opts.year} ${opts.make} ${opts.model}${opts.floorplan ? ` floorplan ${opts.floorplan}` : " (NO FLOORPLAN SELECTED)"}`;
  const candidateBlock = formatCandidateBlock(opts.candidate, opts.year);
  const fpRule = opts.floorplan
    ? `FLOORPLAN LOCK: Research floorplan "${opts.floorplan}" first. A saved pin for this plan is the best available answer. If none, use the closest saved pin for this model and year, otherwise web search. Aim for 85 to 90 percent accuracy. Do not present another floorplan's number as this plan. Do not average the model line. Keep the model year and fuel type (gas vs diesel).`
    : `NO FLOORPLAN: No plan is selected. Use the closest saved pin for this model, otherwise web search. Aim for 85 to 90 percent accuracy. Do not invent a floorplan code.`;

  if (plan.skipLive) {
    return {
      kind: "catalog",
      data: catalogData(),
      model: "catalog-pin",
      soft: null,
      gaps: [],
      skipLive: true,
    };
  }

  // Hard stop on the browse stage (its own 90s budget + 5s slack) so a hung
  // web_search can never push the chain toward Vercel's 300s limit.
  const research = await withStageTimeout(
    deadline.stageMs(FACTS_GAP_RESEARCH_TIMEOUT_MS + 5_000),
    () =>
      researchFactsDossierNotes({
        year: opts.year,
        make: opts.make,
        model: opts.model,
        floorplan: opts.floorplan,
        candidate: opts.candidate,
        catalogBlock: candidateBlock,
      }),
  );
  const parsedSoft = research?.text ? parseFactsSoftNotes(research.text) : null;
  const soft =
    parsedSoft && softFieldsHaveNarrative(parsedSoft) ? parsedSoft : null;

  if (!research || research.skipped || !research.text.trim()) {
    if (research?.skipped || pinsHaveHardFacts(pins)) {
      return {
        kind: "catalog",
        data: catalogData(),
        model: research?.model || "catalog-pin",
        soft,
        gaps: plan.gaps,
        skipLive: plan.skipLive,
      };
    }
    return null;
  }

  const extractUser = `Coach: ${coach}
${fpRule}

${candidateBlock}

MISSING / GAP FIELDS ONLY: ${(research.gaps || []).join(", ") || "none"}
Do not replace catalog / brochure pins that already have a number.

RESEARCH NOTES:
${research.text.slice(0, 6000)}

Convert to the required RVFAX dossier JSON only.
JSON floorplan field must be ${opts.floorplan ? JSON.stringify(opts.floorplan) : "null"}.
Never replace catalog candidate hard powertrain. If research disagrees, note it in overview/sourcesNote only.
sourcesNote must include real OEM/chassis/listing-style cites from the notes.`;

  const extracted = await callGrok(EXTRACT_SYSTEM, extractUser, {
    temperature: 0.1,
    jsonMode: true,
    deadline,
  });
  if (!extracted?.text) {
    // Optional second pass only if time remains; else return catalog partial.
    const fallback = deadline.expired()
      ? null
      : await callGrok(EXTRACT_SYSTEM, extractUser, {
          temperature: 0.1,
          jsonMode: false,
          deadline,
        });
    if (!fallback?.text) {
      if (pinsHaveHardFacts(pins)) {
        return {
          kind: "catalog",
          data: catalogData(),
          model: research.model,
          soft,
          gaps: plan.gaps,
          skipLive: plan.skipLive,
        };
      }
      return null;
    }
    return {
      kind: "researched",
      rawJson: fallback.text,
      model: `${research.model}→${fallback.model}`,
      research: research.text,
      soft,
      gaps: plan.gaps,
      skipLive: plan.skipLive,
    };
  }

  return {
    kind: "researched",
    rawJson: extracted.text,
    model: `${research.model}→${extracted.model}`,
    research: research.text,
    soft,
    gaps: plan.gaps,
    skipLive: plan.skipLive,
  };
}

function applyBrochurePin(d: LiveDossier): LiveDossier {
  const pin = findPowertrainCorrection(
    d.year,
    d.make,
    d.model,
    d.floorplan || undefined,
  );
  if (!pin) return d;
  const needsFix =
    !d.engine ||
    powertrainConflictsWithPin(pin, d.engine, d.horsepower) ||
    (pin.horsepower > 0 &&
      d.horsepower != null &&
      Math.abs(d.horsepower - pin.horsepower) >= 40);
  if (!needsFix && d.engine) {
    // still normalize narrative
    return {
      ...d,
      engine: pin.engine,
      horsepower: pin.horsepower,
      torqueLbFt: pin.torqueLbFt ?? d.torqueLbFt,
      chassis: pin.chassis ?? d.chassis,
      transmission: pin.transmission ?? d.transmission,
      fuelType: pin.fuelType ?? d.fuelType,
      overview: sanitizeNarrativeForPin(pin, d.overview),
      keyFeatures: sanitizeFeaturesForPin(pin, d.keyFeatures),
      reliabilitySummary: sanitizeNarrativeForPin(pin, d.reliabilitySummary),
      marketNotes: sanitizeNarrativeForPin(pin, d.marketNotes),
    };
  }
  return {
    ...d,
    engine: pin.engine,
    horsepower: pin.horsepower,
    torqueLbFt: pin.torqueLbFt ?? d.torqueLbFt,
    chassis: pin.chassis ?? d.chassis,
    transmission: pin.transmission ?? d.transmission,
    fuelType: pin.fuelType ?? d.fuelType,
    overview: sanitizeNarrativeForPin(pin, d.overview),
    keyFeatures: sanitizeFeaturesForPin(pin, d.keyFeatures),
    reliabilitySummary: sanitizeNarrativeForPin(pin, d.reliabilitySummary),
    marketNotes: sanitizeNarrativeForPin(pin, d.marketNotes),
    sourcesNote: [d.sourcesNote, pin.note].filter(Boolean).join(" · "),
  };
}

/**
 * Phase 3.2 — candidate truth wins unless Live is high-confidence + real sources
 * and does not conflict with fuel/engine family.
 */
function applyCatalogCandidateTruth(
  d: LiveDossier,
  candidate: CatalogCandidate | undefined,
): LiveDossier {
  if (!candidate) return d;
  const pin = findPowertrainCorrection(
    d.year,
    d.make,
    d.model,
    d.floorplan || undefined,
  );
  // Pin applied separately; still use candidate when no pin
  if (pin) return d;

  // Catalog values always win over Live; Live may only fill genuinely empty or
  // placeholder ("Confirm brochure" / "—") fields after passing validation.
  const canOverride = false;

  const catEngine = !isCatalogPlaceholder(candidate.engine)
    ? candidate.engine!.trim()
    : null;
  const catHp = parseHpCandidate(candidate.horsepower);
  const catChassis = !isCatalogPlaceholder(candidate.chassis)
    ? candidate.chassis!.trim()
    : null;
  const catTrans = !isCatalogPlaceholder(candidate.transmission)
    ? candidate.transmission!.trim()
    : null;
  const catFuel = !isCatalogPlaceholder(candidate.fuelType)
    ? candidate.fuelType!.trim()
    : null;

  let engine = !isCatalogPlaceholder(d.engine) ? d.engine!.trim() : null;
  let horsepower = d.horsepower;
  let torqueLbFt = d.torqueLbFt;
  let chassis = !isCatalogPlaceholder(d.chassis) ? d.chassis!.trim() : null;
  let transmission = !isCatalogPlaceholder(d.transmission)
    ? d.transmission!.trim()
    : null;
  let fuelType = !isCatalogPlaceholder(d.fuelType) ? d.fuelType!.trim() : null;
  let notes = d.sourcesNote;

  const liveConflictsCandidate =
    catEngine &&
    engine &&
    ((/diesel|cummins|isb|b6/i.test(catEngine) &&
      /godzilla|triton|v10|f-?53/i.test(engine) &&
      !/cummins|diesel|isb|b6/i.test(engine)) ||
      (/godzilla|triton|v10|f-?53|gas/i.test(catEngine) &&
        /cummins|l9|isl|diesel/i.test(engine) &&
        !/godzilla|triton|v10|gas/i.test(engine)));

  if (catEngine) {
    if (!engine || liveConflictsCandidate || !canOverride) {
      engine = catEngine;
      if (catHp != null) horsepower = catHp;
      if (catChassis) chassis = catChassis;
      if (catTrans) transmission = catTrans;
      if (catFuel) fuelType = catFuel;
      if (liveConflictsCandidate) {
        notes = [
          notes,
          "Hard powertrain held to year-band catalog candidate (Live conflicted with catalog fuel/engine family).",
        ]
          .filter(Boolean)
          .join(" ");
      }
    }
  } else {
    // Catalog engine is empty or placeholder — validate Live powertrain before keeping it.
    const liveReasons = validateLivePowertrain({
      year: d.year,
      make: d.make,
      model: d.model,
      floorplan: d.floorplan || undefined,
      catalogFuelType: catFuel,
      catalogType: candidate.type,
      catalogEngine: null,
      catalogHp: catHp,
      live: {
        engine,
        horsepower,
        chassis,
        transmission,
        fuelType,
        torqueLbFt,
        confidence: d.confidence,
      },
      pin: null,
    });
    if (liveReasons.length > 0) {
      engine = null;
      horsepower = catHp;
      torqueLbFt = null;
      notes = [notes, `Rejected unvalidated live powertrain (${liveReasons[0]})`]
        .filter(Boolean)
        .join(" · ");
    } else if (catHp != null && (horsepower == null || horsepower <= 0)) {
      horsepower = catHp;
    }
  }

  // Always fill empties from non-placeholder catalog candidate
  if (!engine && catEngine) engine = catEngine;
  if ((horsepower == null || horsepower <= 0) && catHp != null)
    horsepower = catHp;
  if (!chassis && catChassis) chassis = catChassis;
  if (!transmission && catTrans) transmission = catTrans;
  if (!fuelType && catFuel) fuelType = catFuel;

  return {
    ...d,
    engine,
    horsepower,
    torqueLbFt,
    chassis,
    transmission,
    fuelType,
    sourcesNote: notes,
  };
}

function applyOemGroundTruth(d: LiveDossier): LiveDossier {
  // Keep existing specialized rules from prior versions by re-importing logic
  // via brochure pin + light Discovery/RED/Vision guards already in corrections.
  let out = { ...d };

  // Vision gas guard
  if (/vision/i.test(out.model || "") && !/xl|diesel/i.test(out.model || "")) {
    const blob = `${out.engine || ""} ${out.chassis || ""} ${out.fuelType || ""}`;
    if (/cummins|l9|isl|diesel/i.test(blob) && !/godzilla|f-?53|gas/i.test(blob)) {
      out = {
        ...out,
        engine: "Ford 7.3L V8 Godzilla",
        horsepower: 350,
        chassis: out.chassis || "Ford F53",
        fuelType: "Gas",
        sourcesNote: [out.sourcesNote, "Vision gas F53 guard"].filter(Boolean).join(" · "),
      };
    }
  }

  out = applyBrochurePin(out);
  const oem = findOemFloorplanSpec(
    out.year,
    out.make,
    out.model,
    out.floorplan || "",
  );
  const verified = [oem?.layoutNote, oem?.note];
  out = {
    ...out,
    overview: sanitizeUnverifiedLayout(out.overview, verified) || out.overview,
    reliabilitySummary:
      sanitizeUnverifiedLayout(out.reliabilitySummary, verified) ||
      out.reliabilitySummary,
    marketNotes:
      sanitizeUnverifiedLayout(out.marketNotes, verified) || out.marketNotes,
    keyFeatures: (out.keyFeatures || []).map((f) =>
      sanitizeUnverifiedLayout(f, verified),
    ),
  };
  return out;
}

function parseDossier(
  raw: string,
  year: number,
  make: string,
  model: string,
  floorplan?: string,
  researchNotes?: string,
): LiveDossier | null {
  try {
    const jsonText = extractJsonObject(raw) ?? stripFences(raw);
    const j = JSON.parse(jsonText) as Record<string, unknown>;
    const pick = (...keys: string[]) => {
      for (const k of keys) {
        if (j[k] != null && j[k] !== "") return j[k];
      }
      return null;
    };
    const num = (...keys: string[]) => {
      const v = pick(...keys);
      if (v == null || v === "") return null;
      if (typeof v === "number" && Number.isFinite(v)) return v;
      const m = String(v).replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
      if (!m) return null;
      const n = Number(m[0]);
      return Number.isFinite(n) ? n : null;
    };
    const str = (...keys: string[]) => {
      const v = pick(...keys);
      if (v == null) return null;
      const s = String(v).trim();
      return s || null;
    };
    const list = (k: string) => {
      const v = j[k];
      if (!Array.isArray(v)) return [] as string[];
      return v.map((x) => String(x)).filter(Boolean);
    };
    const arr = (k: string) => list(k).slice(0, 8);
    const conf = String(j.confidence || "medium").toLowerCase();
    const confidence =
      conf === "high" || conf === "low" ? conf : ("medium" as const);

    let sourcesNote = str("sourcesNote");
    if (!hasRealSources(sourcesNote) && researchNotes) {
      const srcLine = researchNotes
        .split(/\n/)
        .find((l) => /source/i.test(l));
      if (srcLine) {
        sourcesNote = [sourcesNote, srcLine.trim()].filter(Boolean).join(" · ");
      } else if (!sourcesNote) {
        sourcesNote =
          "Research notes synthesis — verify against OEM brochure / chassis sheet";
      }
    }

    let d: LiveDossier = {
      year: num("year") ?? year,
      make: str("make") || make,
      model: str("model") || model,
      floorplan: str("floorplan") || floorplan || null,
      rvType: str("rvType", "type", "class"),
      engine: str("engine", "powerplant"),
      horsepower: num("horsepower", "hp"),
      torqueLbFt: num("torqueLbFt", "torque", "torque_lb_ft"),
      transmission: str("transmission"),
      chassis: str("chassis"),
      fuelType: str("fuelType", "fuel"),
      towingCapacityLbs: num("towingCapacityLbs", "towCapacity", "tow_capacity"),
      fuelCapacityGal: num("fuelCapacityGal", "fuel_capacity", "fuelCapacity"),
      overallLength: str("overallLength", "length", "length_ft"),
      exteriorWidth: str("exteriorWidth", "width"),
      exteriorHeight: str("exteriorHeight", "height"),
      interiorHeight: str("interiorHeight", "ceiling"),
      gvwrLbs: num("gvwrLbs", "gvwr"),
      uvwLbs: num(
        "uvwLbs",
        "uvw",
        "dryWeight",
        "dryWeightLbs",
        "unloadedVehicleWeight",
        "unloadedWeight",
      ),
      cccLbs: num("cccLbs", "ccc"),
      propaneLbs: num("propaneLbs", "propane", "propaneCapacity"),
      slideouts: num("slideouts", "slides", "slideoutsCount"),
      sleeps: num("sleeps"),
      freshWaterGal: num("freshWaterGal", "fresh_water", "freshWater"),
      grayWaterGal: num("grayWaterGal", "gray_water", "grayWater"),
      blackWaterGal: num("blackWaterGal", "black_water", "blackWater"),
      generator: str("generator"),
      mpgHighwayEst: num("mpgHighwayEst", "mpg", "highwayMpg"),
      warranty: str("warranty"),
      floorplansThisYear: list("floorplansThisYear"),
      overview: str("overview"),
      keyFeatures: (() => {
        const a = arr("keyFeatures");
        return a.length ? a : arr("features");
      })(),
      reliabilitySummary: str("reliabilitySummary"),
      commonIssues: arr("commonIssues"),
      servicePriorities: arr("servicePriorities"),
      ownerSentiment: str("ownerSentiment"),
      ratingEstimate: num("ratingEstimate"),
      marketNotes: str("marketNotes"),
      tradeInUsd: num("tradeInUsd", "tradeIn"),
      retailLowUsd: num("retailLowUsd", "retailLow"),
      retailHighUsd: num("retailHighUsd", "retailHigh"),
      msrpLowUsd: num("msrpLowUsd", "msrpLow"),
      msrpHighUsd: num("msrpHighUsd", "msrpHigh"),
      confidence,
      sourcesNote,
      fetchedAt: new Date().toISOString(),
      live: true,
    };

    if (d.uvwLbs == null && researchNotes) {
      const fromNotes = dryWeightLbsFromNotes(researchNotes);
      if (fromNotes != null && fromNotes !== d.gvwrLbs) d.uvwLbs = fromNotes;
    }
    d = applyOemGroundTruth(d);
    return d;
  } catch {
    return null;
  }
}

export const Route = createFileRoute("/api/rvfax/dossier")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await denyUnlessWhitelisted(request);
        if (denied) return denied;
        try {
          const body = (await request.json()) as {
            year?: string | number;
            make?: string;
            model?: string;
            floorplan?: string;
            catalogCandidate?: CatalogCandidate;
          };
          const year = String(body.year ?? "").trim();
          const make = String(body.make ?? "").trim();
          const model = String(body.model ?? "").trim();
          const floorplan = String(body.floorplan ?? "").trim();
          const catalogCandidate = body.catalogCandidate;

          if (!year || !make || !model) {
            return Response.json(
              { error: "year, make, and model are required" },
              { status: 400 },
            );
          }

          const reqKey = dossierRequestKey({
            year,
            make,
            model,
            floorplan,
            candidate: catalogCandidate ?? null,
          });
          const recent = resultCache.get(reqKey);
          if (recent) {
            const body = recent.body as { meta?: Record<string, unknown> };
            return Response.json(
              {
                ...body,
                meta: { ...(body.meta || {}), cached: true, cache: "result-1h" },
              },
              { status: recent.status },
            );
          }

          const payload = await dossierInflight.run(reqKey, async () => {
            const resp = await computeDossier();
            let body: unknown = null;
            try {
              body = await resp.json();
            } catch {
              body = { error: "Live dossier failed — catalog remains." };
            }
            const out = { status: resp.status, body };
            // Success (incl. catalog partial) caches 1h; failures 2 min so a
            // looping client can't re-burn the model chain.
            resultCache.set(
              reqKey,
              out,
              resp.ok ? DOSSIER_RESULT_TTL_MS : DOSSIER_FAILURE_TTL_MS,
            );
            return out;
          });
          return Response.json(payload.body, { status: payload.status });

          async function computeDossier(): Promise<Response> {
            const yNum = parseInt(year, 10) || 0;
            const key =
              `${CACHE_VER}|${year}|${make}|${model}|${floorplan}`.toLowerCase();
            const hit = cache.get(key);
            const savedKnowledge = await loadDossierKnowledge({
              year,
              make,
              model,
              floorplan,
            });
            const mergedKnowledge = mergeCoachKnowledgeIntoCandidate(
              catalogCandidate,
              savedKnowledge,
            );
            const effectiveCandidate = mergedKnowledge.candidate;
            const cachedPlan = planFactsDossierResearch({
              year,
              make,
              model,
              floorplan,
              candidate: effectiveCandidate,
            });
            if (
              hit &&
              Date.now() - hit.at < TTL_MS &&
              shouldServeFactsDossierCache(cachedPlan)
            ) {
              let data = applyOemGroundTruth({ ...hit.data, cached: true });
              data = applyCatalogCandidateTruth(data, effectiveCandidate);
              data = applyBrochurePin(data);
              data = applyCoachKnowledgeToDossier(data, savedKnowledge);
              return Response.json({
                data,
                meta: {
                  model: hit.model || "cache",
                  cached: true,
                  pipeline: DOSSIER_PIPELINE,
                  skipLive: cachedPlan.skipLive,
                  gaps: cachedPlan.gaps,
                },
              });
            }

            const twoStep = await runTwoStepDossier({
              year,
              make,
              model,
              floorplan,
              candidate: effectiveCandidate,
            });

            if (!twoStep) {
              const failPlan = planFactsDossierResearch({
                year,
                make,
                model,
                floorplan,
                candidate: catalogCandidate,
              });
              return Response.json(
                {
                  error:
                    "Live dossier unavailable — catalog year-band remains on screen.",
                  meta: {
                    pipeline: DOSSIER_PIPELINE,
                    model: null,
                    skipLive: failPlan.skipLive,
                    gaps: failPlan.gaps,
                  },
                },
                { status: 502 },
              );
            }

            let parsed: LiveDossier | null = null;
            let pipeline = DOSSIER_PIPELINE;
            if (twoStep.kind === "catalog") {
              parsed = twoStep.data;
              pipeline = CATALOG_PIPELINE;
            } else {
              parsed = parseDossier(
                twoStep.rawJson,
                yNum,
                make,
                model,
                floorplan,
                twoStep.research,
              );
            }
            if (!parsed) {
              return Response.json(
                {
                  error:
                    "Live dossier returned unreadable data — catalog year-band remains.",
                  meta: {
                    model: twoStep.model,
                    pipeline,
                    skipLive: twoStep.skipLive,
                    gaps: twoStep.gaps,
                  },
                },
                { status: 502 },
              );
            }

            parsed = applyOemGroundTruth(parsed);
            parsed = applyCatalogCandidateTruth(parsed, effectiveCandidate);
            parsed = applyBrochurePin(parsed);
            parsed = applyCoachKnowledgeToDossier(parsed, savedKnowledge);
            if (twoStep.soft) {
              parsed = mergeSoftFieldsIntoDossier(parsed, twoStep.soft);
              parsed = applyBrochurePin(parsed);
            }
            if (twoStep.kind !== "catalog" && !hasRealSources(parsed.sourcesNote)) {
              parsed = {
                ...parsed,
                sourcesNote: [
                  parsed.sourcesNote,
                  "Phase-3 research synthesis — confirm OEM brochure / chassis sheet for transactions",
                ]
                  .filter(Boolean)
                  .join(" · "),
                confidence:
                  parsed.confidence === "high" ? "medium" : parsed.confidence,
              };
            }

            // Persist validated, sourced findings to Neon rvgrok_coach_knowledge
            // so future lookups on Vercel immediately reuse them.
            if (twoStep.kind !== "catalog") {
              await persistDossierKnowledge({
                identity: { year, make, model, floorplan },
                dossier: parsed,
                researchNotes: twoStep.research,
              });
            }

            const remainingHardGaps = planFactsDossierResearch({
              year,
              make,
              model,
              floorplan,
              candidate: parsed,
            }).gaps;
            if (
              shouldStoreFactsDossierCache({
                skipLive: twoStep.skipLive,
                remainingHardGaps,
              })
            ) {
              cache.set(key, {
                at: Date.now(),
                data: parsed,
                model: twoStep.model,
              });
            }

            return Response.json({
              data: parsed,
              meta: {
                model: twoStep.model,
                cached: false,
                pipeline,
                preferredModels: DOSSIER_MODELS,
                skippedBrowse: twoStep.kind === "catalog",
                skipLive: twoStep.skipLive,
                gaps: twoStep.gaps,
                softPass: twoStep.soft ? "ok" : "empty",
              },
            });
          }
        } catch (e) {
          return Response.json(
            {
              error:
                e instanceof Error
                  ? e.message
                  : "Live dossier request failed — catalog remains.",
            },
            { status: 500 },
          );
        }
      },
    },
  },
});
