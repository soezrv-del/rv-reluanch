/**
 * Preview ask → own-lot search.
 *
 * Stock, price, and on-lot status come only from the saved snapshot via
 * the same searchLot / query_lot path. A plain substring pass is unioned
 * so a short code like "31Z" still finds "31ZW".
 */

import { searchLot, type LotQueryResult, type LotQueryUnit } from "../lot/lotQuery.ts";
import { lotSheetConfirms } from "../lot/lotSearch.ts";
import {
  parseOwnLotPrice,
  snapshotFromJson,
  type OwnLotSnapshot,
  type OwnLotUnit,
} from "../rvgrok/ownLotInventory.ts";

export type PreviewPriceKind = "sale" | "msrp" | "listed" | "none";

export type PreviewLotUnit = {
  year: string;
  make: string;
  model: string;
  trim: string;
  title: string;
  stock_number: string;
  vin: string;
  body_type: string;
  condition: string;
  lot_status: string;
  location: string;
  price: number | null;
  priceKind: PreviewPriceKind;
  lengthFt: number | null;
  miles: number | null;
  slides: number | null;
};

export type PreviewLotAnswer = {
  ok: boolean;
  unavailable: boolean;
  reason: string;
  query: string;
  matched: number;
  units: PreviewLotUnit[];
  summary: string;
  featureWords: string[];
  featureConfirmed: number | null;
  asOf: string;
  dealer: string;
};

const SALE_PRICE_KEYS = ["price", "price_current", "price_hidden", "price_lowest"] as const;

export function previewUnitTitle(unit: OwnLotUnit): string {
  return [unit.year, unit.make, unit.model, unit.trim].filter(Boolean).join(" ");
}

export function previewPriceKind(unit: OwnLotUnit): PreviewPriceKind {
  if (unit.price == null || unit.price <= 0) return "none";
  const printed = unit.printed ?? {};
  const sale = SALE_PRICE_KEYS.some((key) => parseOwnLotPrice(printed[key]) != null);
  if (sale) return "sale";
  if (parseOwnLotPrice(printed.price_msrp) != null) return "msrp";
  return "listed";
}

export function formatPreviewPrice(unit: PreviewLotUnit): string {
  if (unit.price == null || unit.price <= 0) return "Price not listed on the lot sheet";
  const money = `$${Math.round(unit.price).toLocaleString("en-US")}`;
  if (unit.priceKind === "msrp") return `${money} MSRP`;
  return money;
}

function identityText(unit: OwnLotUnit): string {
  return [unit.year, unit.make, unit.model, unit.series, unit.trim, unit.stock_number, unit.body_type, unit.location]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Plain substring on coach identity. Stock matches the printed number, not a VIN slice. */
export function unitMatchesPlainSubstring(unit: OwnLotUnit, query: string): boolean {
  const raw = (query || "").trim().toLowerCase();
  if (raw.length < 2) return false;
  const text = identityText(unit);
  if (text.includes(raw)) return true;
  const compactQuery = raw.replace(/[\s-]+/g, "");
  const compactText = text.replace(/[\s-]+/g, "");
  return compactQuery.length >= 2 && compactText.includes(compactQuery);
}

export function toPreviewLotUnit(unit: OwnLotUnit): PreviewLotUnit {
  return {
    year: unit.year || "",
    make: unit.make || "",
    model: unit.model || "",
    trim: unit.trim || "",
    title: previewUnitTitle(unit),
    stock_number: unit.stock_number || "",
    vin: unit.vin || "",
    body_type: unit.body_type || "",
    condition: unit.condition || "",
    lot_status: unit.lot_status || "",
    location: unit.location || "",
    price: unit.price,
    priceKind: previewPriceKind(unit),
    lengthFt: unit.lengthFt,
    miles: unit.miles ?? null,
    slides: unit.slides ?? null,
  };
}

function featureWordsFrom(result: LotQueryResult): string[] {
  return result.feature_words?.length ? [...result.feature_words] : [];
}

/**
 * Search the saved lot. query_lot / searchLot runs first. Any unit whose
 * identity contains the raw ask as a substring is added if searchLot missed it.
 */
export function answerPreviewLotAsk(
  snapshot: OwnLotSnapshot,
  query: string,
): PreviewLotAnswer {
  const asked = (query || "").trim();
  if (!snapshot.ok) {
    return {
      ok: false,
      unavailable: true,
      reason: snapshot.reason || "Lot snapshot unavailable",
      query: asked,
      matched: 0,
      units: [],
      summary: "The lot snapshot is unavailable. No stock count is invented.",
      featureWords: [],
      featureConfirmed: null,
      asOf: snapshot.asOf || "",
      dealer: snapshot.dealer || "",
    };
  }

  const units = snapshot.units;
  const result = searchLot(units as LotQueryUnit[], {
    query: asked,
    utterance: asked,
    limit: 24,
  });

  const byStock = new Map<string, OwnLotUnit>();
  for (const unit of units) {
    if (unit.stock_number) byStock.set(unit.stock_number, unit);
  }

  const ordered: OwnLotUnit[] = [];
  const seen = new Set<string>();
  const push = (unit: OwnLotUnit | undefined) => {
    if (!unit) return;
    const key = unit.stock_number || `${unit.year}|${unit.make}|${unit.model}|${unit.trim}|${unit.vin}`;
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(unit);
  };

  for (const row of result.units) push(byStock.get(row.stock_number));

  // Never worse than a plain substring search on the saved sheet.
  if (asked.length >= 2) {
    for (const unit of units) {
      if (unitMatchesPlainSubstring(unit, asked)) push(unit);
    }
  }

  const featureWords = featureWordsFrom(result);
  const featureConfirmed = featureWords.length
    ? ordered.filter((unit) => featureWords.every((word) => lotSheetConfirms(unit, word))).length
    : null;

  const matched = Math.max(result.matched, ordered.length);
  const shown = ordered.slice(0, 24).map(toPreviewLotUnit);

  let summary = result.summary;
  if (!result.matched && shown.length) {
    summary = `${shown.length} unit${shown.length === 1 ? "" : "s"} on the saved lot match "${asked}".`;
  }
  if (featureWords.length && featureConfirmed != null) {
    const label = featureWords.join(" ");
    summary = `${summary.replace(/\s+$/, "").replace(/\.$/, "")}. Spec sheet confirms ${label} on ${featureConfirmed} of ${ordered.length}.`;
  }

  return {
    ok: true,
    unavailable: false,
    reason: "",
    query: asked,
    matched: shown.length ? matched : 0,
    units: shown,
    summary,
    featureWords,
    featureConfirmed,
    asOf: snapshot.asOf || "",
    dealer: snapshot.dealer || "RV Country",
  };
}

export function previewLotFromJson(json: unknown, query: string): PreviewLotAnswer {
  return answerPreviewLotAsk(snapshotFromJson(json), query);
}
