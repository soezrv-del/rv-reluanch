/**
 * Search-to-summary for the Grok-style preview.
 *
 * Lot stock / price / status come only from PreviewLotAnswer.
 * Specs, recalls, ratings, and reviews may use catalog pins, NHTSA,
 * the owner-review seed, and web notes. Missing facts stay missing.
 */

import { parseCoachFromText } from "../rvgrok/parseCoach.ts";
import { formatPreviewPrice, type PreviewLotAnswer, type PreviewLotUnit } from "./lotAsk.ts";

export type PreviewSpecRow = { label: string; value: string; source: string };

export type PreviewRecall = {
  campaignNumber: string;
  component: string;
  summary: string;
};

export type PreviewRatings = {
  quality: string;
  satisfaction: string;
  caption: string;
  sourceName: string;
  sourceUrl: string;
  asOf: string;
};

export type PreviewResearch = {
  ok: boolean;
  notes: string;
  reason: string;
  sources: string[];
};

export type PreviewIdentity = {
  year: string;
  make: string;
  model: string;
  trim: string;
  label: string;
};

export type PreviewSummary = {
  query: string;
  headline: string;
  overview: string;
  identity: PreviewIdentity | null;
  lot: PreviewLotAnswer;
  specs: PreviewSpecRow[];
  recalls: PreviewRecall[];
  recallNote: string;
  ratings: PreviewRatings | null;
  research: PreviewResearch;
  sources: string[];
  gaps: string[];
  calPrice: number | null;
  calLabel: string;
};

const URL_RE = /https?:\/\/[^\s)>\]]+/g;

export function extractSourceUrls(text: string): string[] {
  const found = text.match(URL_RE) ?? [];
  const out: string[] = [];
  for (const raw of found) {
    const url = raw.replace(/[.,;:]+$/, "");
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

export function identityFromAsk(
  query: string,
  lot: PreviewLotAnswer,
): PreviewIdentity | null {
  const parsed = parseCoachFromText(query);
  const units = lot.units;
  const first = units[0];
  if (!units.length) {
    if (!parsed.make && !parsed.model) return null;
    const label = [parsed.year, parsed.make, parsed.model, parsed.floorplan]
      .filter(Boolean)
      .join(" ");
    return {
      year: parsed.year,
      make: parsed.make,
      model: parsed.model,
      trim: parsed.floorplan,
      label: label || query,
    };
  }
  if (units.length === 1 && first) {
    return {
      year: first.year,
      make: first.make,
      model: first.model,
      trim: first.trim,
      label: first.title,
    };
  }

  const sameMake = units.every((unit) => unit.make === first?.make);
  const sameModel = sameMake && units.every((unit) => unit.model === first?.model);
  const sameYear = units.every((unit) => unit.year === first?.year);
  const sameTrim = units.every((unit) => unit.trim === first?.trim);

  // A broad lot ask can match several coaches. Do not borrow the first
  // unit's year, model, or trim for the headline, recalls, or research.
  if (!sameModel) {
    const year = parsed.year || "";
    const make = parsed.make || (sameMake ? first?.make || "" : "");
    const model = parsed.model || "";
    const trim = parsed.floorplan || "";
    const label = [year, make, model, trim].filter(Boolean).join(" ") || query;
    return { year, make, model, trim, label };
  }

  const year = parsed.year || (sameYear ? first?.year || "" : "");
  const make = first?.make || parsed.make || "";
  const model = first?.model || parsed.model || "";
  const trim = sameTrim ? first?.trim || "" : parsed.floorplan || "";
  const label = [year, make, model, trim].filter(Boolean).join(" ") || query;
  return { year, make, model, trim, label };
}

export function pickCalTarget(lot: PreviewLotAnswer): { price: number | null; label: string } {
  const priced = lot.units.find((unit) => unit.price != null && unit.price > 0);
  if (!priced || priced.price == null) return { price: null, label: "" };
  return { price: priced.price, label: priced.title };
}

function lotOverview(lot: PreviewLotAnswer): string {
  if (lot.unavailable) return lot.summary;
  if (!lot.units.length) {
    return `No unit on the saved lot matches "${lot.query}".`;
  }
  if (lot.units.length === 1) {
    const unit = lot.units[0]!;
    const status = unit.lot_status || "status not listed";
    return `${unit.title} is on the saved lot as stock ${unit.stock_number || "not listed"}, ${formatPreviewPrice(unit)}, ${status}.`;
  }
  return `${lot.matched} units on the saved lot match this ask. Prices and status below are from the saved lot sheet only.`;
}

export function buildPreviewSummary(input: {
  query: string;
  lot: PreviewLotAnswer;
  specs: PreviewSpecRow[];
  recalls: PreviewRecall[];
  recallNote: string;
  ratings: PreviewRatings | null;
  research: PreviewResearch;
}): PreviewSummary {
  const identity = identityFromAsk(input.query, input.lot);

  const sources = [
    "Saved own-lot snapshot (query_lot)",
    ...input.specs.map((row) => row.source).filter(Boolean),
    input.ratings?.sourceName || "",
    input.ratings?.sourceUrl || "",
    input.recalls.length ? "NHTSA recalls" : "",
    ...input.research.sources,
  ].filter((value, index, all) => value && all.indexOf(value) === index);

  const gaps: string[] = [];
  if (input.lot.unavailable) gaps.push("Lot snapshot unavailable.");
  if (!input.specs.length) gaps.push("No catalog specs were pinned for this coach.");
  if (!input.recalls.length && input.recallNote) gaps.push(input.recallNote);
  if (!input.ratings) gaps.push("No owner-review rating cleared the sample floor.");
  if (!input.research.ok) {
    gaps.push(input.research.reason || "Web research did not return notes.");
  }

  const cal = pickCalTarget(input.lot);
  const headline = identity?.label || input.query;
  const overview = [
    lotOverview(input.lot),
    input.specs.length
      ? `Catalog specs are listed below from brochure pins.`
      : `Catalog specs were not found for this ask.`,
    input.recalls.length
      ? `NHTSA lists ${input.recalls.length} recall${input.recalls.length === 1 ? "" : "s"}.`
      : input.recallNote || "Recall lookup did not run.",
  ].join(" ");

  return {
    query: input.query,
    headline,
    overview,
    identity,
    lot: input.lot,
    specs: input.specs,
    recalls: input.recalls,
    recallNote: input.recallNote,
    ratings: input.ratings,
    research: input.research,
    sources,
    gaps,
    calPrice: cal.price,
    calLabel: cal.label,
  };
}

export function summaryPdfBlocks(summary: PreviewSummary): Array<
  | { kind: "heading"; text: string }
  | { kind: "text"; text: string }
  | { kind: "row"; cells: string[] }
> {
  const blocks: Array<
    | { kind: "heading"; text: string }
    | { kind: "text"; text: string }
    | { kind: "row"; cells: string[] }
  > = [];
  blocks.push({ kind: "heading", text: "Summary" });
  blocks.push({ kind: "text", text: summary.overview });

  blocks.push({ kind: "heading", text: "On the lot" });
  blocks.push({ kind: "text", text: "Stock, price, and status are from the saved lot sheet only." });
  if (!summary.lot.units.length) {
    blocks.push({ kind: "text", text: lotOverview(summary.lot) });
  } else {
    blocks.push({ kind: "row", cells: ["Unit", "Stock", "Price", "Status"] });
    for (const unit of summary.lot.units) {
      blocks.push({
        kind: "row",
        cells: [
          unit.title,
          unit.stock_number || "—",
          formatPreviewPrice(unit),
          unit.lot_status || "—",
        ],
      });
    }
  }

  blocks.push({ kind: "heading", text: "Specs" });
  if (!summary.specs.length) {
    blocks.push({ kind: "text", text: "No catalog specs were found." });
  } else {
    for (const row of summary.specs) {
      blocks.push({ kind: "row", cells: [row.label, row.value] });
    }
  }

  blocks.push({ kind: "heading", text: "Recalls" });
  if (!summary.recalls.length) {
    blocks.push({ kind: "text", text: summary.recallNote || "No NHTSA recalls were returned." });
  } else {
    for (const recall of summary.recalls) {
      blocks.push({
        kind: "text",
        text: `${recall.campaignNumber} · ${recall.component}: ${recall.summary}`,
      });
    }
  }

  blocks.push({ kind: "heading", text: "Ratings and reviews" });
  if (!summary.ratings) {
    blocks.push({ kind: "text", text: "No owner-review rating cleared the sample floor." });
  } else {
    blocks.push({
      kind: "text",
      text: `Quality ${summary.ratings.quality}. Satisfaction ${summary.ratings.satisfaction}. ${summary.ratings.caption}`,
    });
  }

  if (summary.research.notes) {
    blocks.push({ kind: "heading", text: "Research notes" });
    blocks.push({ kind: "text", text: summary.research.notes });
  }

  blocks.push({ kind: "heading", text: "Sources" });
  for (const source of summary.sources) {
    blocks.push({ kind: "text", text: source });
  }
  if (summary.gaps.length) {
    blocks.push({ kind: "heading", text: "Not found" });
    for (const gap of summary.gaps) blocks.push({ kind: "text", text: gap });
  }
  return blocks;
}
