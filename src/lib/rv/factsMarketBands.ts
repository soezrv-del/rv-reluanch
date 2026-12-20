/**
 * Facts Market value field contract — display only.
 *
 * On-demand paint: fetch on user open/ask. No nightly book, no cached
 * bands, no pre-warmed catalog dollars. Does not invent prices and does
 * not use a bare J.D. Power title.
 *
 *   retailLow     → Low
 *   marketValue   → Average (else midpoint of retailLow / retailHigh)
 *   retailHigh    → High, omitted when hideRetailHigh
 *   confidence    → thin-sample when "low" (or public sample < 2)
 *   source         → Average caption: blend / JD-only / Catalog GAP on miss
 *   sourceLabel   → leftover chip; source wins when the JD ladder is set
 */

import {
  JD_POWER_BLEND_LABEL,
  JD_POWER_PUBLIC_LABEL,
  jdPowerSourceLabel,
  type JdPowerPublicEstimate,
} from "./jdPowerPublic.ts";
import {
  CATALOG_ESTIMATE_LABEL,
  PUBLIC_COMPS_MIN_SAMPLE,
  SOLD_COMPS_LABEL,
  type PublicListingComps,
} from "./publicListingComps.ts";
import type { MarketValueSource } from "./marketEstimate.ts";

export const MARKET_BAND_LOW_LABEL = "Low";
export const MARKET_BAND_AVERAGE_LABEL = "Average";
export const MARKET_BAND_HIGH_LABEL = "High";
/** Visible when sold comps are Low / thin — never a guessed High dollar. */
export const THIN_SAMPLE_FLAG_LABEL = "Thin sample";
export const FACTS_MARKET_LOADING_MESSAGE = "Loading";
export const FACTS_MARKET_ERROR_MESSAGE = "Live market lookup failed";
export const FACTS_MARKET_IDLE_HEADLINE = "Tap to check";
/** Average cue when JD missed — distinct from the gold Catalog estimate heading. */
export const CATALOG_GAP_LABEL = "Catalog GAP";
export type FactsMarketLiveStatus =
  | "idle"
  | "loading"
  | "ready"
  | "error"
  | "gap";

export type FactsMarketBandSlot = {
  label:
    | typeof MARKET_BAND_LOW_LABEL
    | typeof MARKET_BAND_AVERAGE_LABEL
    | typeof MARKET_BAND_HIGH_LABEL;
  value: string;
};

export type FactsThinSampleFlag = {
  label: typeof THIN_SAMPLE_FLAG_LABEL;
  message: string;
};

/**
 * Average dollar: `marketValue` when Facts already has one.
 * If absent, midpoint of the existing retailLow / retailHigh pair.
 * GAP (0) beats inventing a third number.
 */
export function factsMarketAverageUsd(est: {
  marketValue?: number;
  retailLow: number;
  retailHigh: number;
}): number {
  if (typeof est.marketValue === "number" && est.marketValue > 0) {
    return est.marketValue;
  }
  const lo = est.retailLow > 0 ? est.retailLow : 0;
  const hi = est.retailHigh > 0 ? est.retailHigh : 0;
  if (lo > 0 && hi > 0) return (lo + hi) / 2;
  return lo || hi || 0;
}

/** Bare paid-book title — never the Market value heading or caption. */
export function factsMarketIsBareJdPower(label?: string): boolean {
  return /^j\.?\s*d\.?\s*power$/i.test(String(label || "").trim());
}

/**
 * Average caption: locked cue from `source` when the ladder set one.
 *   jd_power_blend  → Avg of public J.D. Power estimate + asking comps
 *   jd_power_public → Public J.D. Power estimate
 *   catalog / JD miss / Low haircut → Catalog GAP (never a leftover
 *     "Catalog estimate" chip — that string is the gold Low heading)
 * Never a bare J.D. Power title. `source` wins a leftover Catalog chip.
 */
export function factsMarketAverageCaption(input: {
  confidence?: "high" | "medium" | "low";
  source?: MarketValueSource | string | null;
  sourceLabel?: string;
  thin?: boolean;
}): string | undefined {
  const thin = input.thin || input.confidence === "low";
  const fromSource = jdPowerSourceLabel(input.source);
  if (fromSource) return fromSource;
  if (input.source === "catalog") return CATALOG_GAP_LABEL;
  const label = input.sourceLabel?.trim();
  if (label === JD_POWER_BLEND_LABEL) return JD_POWER_BLEND_LABEL;
  if (label === JD_POWER_PUBLIC_LABEL) return JD_POWER_PUBLIC_LABEL;
  if (label && factsMarketIsBareJdPower(label)) {
    return thin ? CATALOG_GAP_LABEL : undefined;
  }
  if (thin) {
    return label &&
      label !== CATALOG_ESTIMATE_LABEL &&
      label !== CATALOG_GAP_LABEL
      ? label
      : CATALOG_GAP_LABEL;
  }
  if (
    label &&
    label !== SOLD_COMPS_LABEL &&
    label !== MARKET_BAND_AVERAGE_LABEL &&
    label !== CATALOG_ESTIMATE_LABEL
  ) {
    return label;
  }
  return undefined;
}

export type FactsMarketLiveResult =
  | {
      status: "ready";
      comps: PublicListingComps;
      jdPower: JdPowerPublicEstimate | null;
    }
  | {
      status: "gap";
      comps: null;
      jdPower: JdPowerPublicEstimate | null;
    }
  | { status: "error"; comps: null; jdPower: null; error: string };

/**
 * Live comps + free public path — user open/ask only.
 * `fresh: true` so this open is not a nightly/cached band.
 */
export async function fetchFactsMarketLive(
  input: {
    year: string;
    make: string;
    model: string;
    floorplan?: string;
  },
  signal?: AbortSignal,
): Promise<FactsMarketLiveResult> {
  if (!input.year.trim() || !input.make.trim() || !input.model.trim()) {
    return { status: "gap", comps: null, jdPower: null };
  }
  try {
    // Approved-phone header: /api/rvfax/public-comps is whitelist-gated.
    // Dynamic import keeps the access client out of any server chunk.
    const { accessHeaders } = await import("../access/client.ts");
    const resp = await fetch("/api/rvfax/public-comps", {
      method: "POST",
      cache: "no-store",
      headers: accessHeaders({
        "Content-Type": "application/json",
        Accept: "application/json",
      }),
      body: JSON.stringify({
        year: input.year.trim(),
        make: input.make.trim(),
        model: input.model.trim(),
        floorplan: input.floorplan?.trim() || undefined,
        fresh: true,
      }),
      signal,
    });
    if (!resp.ok) {
      let error = FACTS_MARKET_ERROR_MESSAGE;
      try {
        const json = (await resp.json()) as { error?: string };
        if (json?.error?.trim()) error = json.error.trim();
      } catch {
        /* keep default */
      }
      return { status: "error", comps: null, jdPower: null, error };
    }
    const json = (await resp.json()) as {
      data?: PublicListingComps;
      jdPower?: JdPowerPublicEstimate | null;
      ok?: boolean;
    };
    const jd = json?.jdPower;
    const jdPower =
      jd &&
      jd.source === "jd_power_public" &&
      jd.lowRetail > 0 &&
      jd.averageRetail > 0
        ? jd
        : null;
    if (json?.data?.source === "public_listings" && json.data.medianAsk > 0) {
      return { status: "ready", comps: json.data, jdPower };
    }
    return { status: "gap", comps: null, jdPower };
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") throw e;
    return {
      status: "error",
      comps: null,
      jdPower: null,
      error:
        e instanceof Error && e.message.trim()
          ? e.message
          : FACTS_MARKET_ERROR_MESSAGE,
    };
  }
}

export function factsMarketIsThinSample(input: {
  confidence?: "high" | "medium" | "low";
  soldSampleSize?: number;
  sampleSize?: number;
}): boolean {
  if (input.confidence === "low") return true;
  const n =
    typeof input.soldSampleSize === "number"
      ? input.soldSampleSize
      : input.sampleSize;
  return typeof n === "number" && n < PUBLIC_COMPS_MIN_SAMPLE;
}

/**
 * Map already-formatted desk fields onto Low / Average / High.
 * High is omitted only when `hideRetailHigh` is set — do not invent High.
 * Thin-sample flag is separate (confidence low / sample < 2).
 */
export function factsMarketBandSlots(input: {
  retailLow: string;
  average: string;
  retailHigh: string;
  hideRetailHigh: boolean;
  confidence?: "high" | "medium" | "low";
  soldSampleSize?: number;
  sampleSize?: number;
  thinSampleMessage: string;
}): {
  low: FactsMarketBandSlot;
  average: FactsMarketBandSlot;
  high: FactsMarketBandSlot | null;
  thinSample: FactsThinSampleFlag | null;
} {
  const thinSample = factsMarketIsThinSample({
    confidence: input.confidence,
    soldSampleSize: input.soldSampleSize,
    sampleSize: input.sampleSize,
  });
  return {
    low: { label: MARKET_BAND_LOW_LABEL, value: input.retailLow },
    average: { label: MARKET_BAND_AVERAGE_LABEL, value: input.average },
    high: input.hideRetailHigh
      ? null
      : { label: MARKET_BAND_HIGH_LABEL, value: input.retailHigh },
    thinSample: thinSample
      ? {
          label: THIN_SAMPLE_FLAG_LABEL,
          message: input.thinSampleMessage,
        }
      : null,
  };
}
