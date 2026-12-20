/**
 * Shareable RvFAX report — the same brochure and lot helpers the
 * in-app Facts and Lot screens use. Missing values are omitted.
 */

import type { RVSpec } from "./rvTypes.ts";
import {
  buildFactsBrochureSpecs,
} from "./factsSheet.ts";
import type { BrochureSpecs } from "./brochureSpecs.ts";
import { motorhomeOmits } from "./brochureSpecs.ts";
import {
  computeTorqueToWeight,
  POWER_TO_WEIGHT_LABEL,
} from "./torqueToWeight.ts";
import {
  lotUnitPhoto,
  type LotUnit,
} from "../lot/ownLotPage.ts";
import { buildBuyerUnitReport } from "./reportFields.ts";

export const REPORT_SITE_URL = "https://rvmax.app";
/** Chrome sapphire R on a white rounded tile. Readable on the sapphire header. */
export const REPORT_MARK_URL = "/assets/brand/rvfax-mark.png";
/** 32×32 site icon for a shared /report link. */
export const REPORT_ICON_URL = "/assets/brand/rvfax-mark-32.png";
/** 180×180 apple touch icon for a shared /report link. */
export const REPORT_TOUCH_ICON_URL = "/assets/brand/rvfax-mark-180.png";

export function reportShareIconLinks(): Array<{
  rel: "icon" | "apple-touch-icon";
  href: string;
  type?: string;
  sizes: string;
}> {
  return [
    { rel: "icon", type: "image/png", sizes: "32x32", href: REPORT_ICON_URL },
    { rel: "apple-touch-icon", sizes: "180x180", href: REPORT_TOUCH_ICON_URL },
  ];
}
export const REPORT_SITE_LABEL = "rvmax.app";
export const REPORT_FOOTER_NOTE = "© RvFOX · rvmax.app";
export const REPORT_EYEBROW = "Vehicle report";

export type ReportRow = { label: string; value: string };
export type ReportSection = { title: string; rows: ReportRow[] };

export type ShareReport = {
  kind: "facts" | "unit";
  title: string;
  eyebrow: string;
  generatedLabel: string;
  photoUrl: string | null;
  headlines: ReportRow[];
  sections: ReportSection[];
  sources: string | null;
  path: string;
  shareTitle: string;
  shareText: string;
  footerNote: string;
  siteLabel: string;
  siteUrl: string;
};

/** Empty, GAP, and “confirm brochure” stand-ins are not report values. */
export function isOmittedReportValue(value: string | null | undefined): boolean {
  const t = (value ?? "").trim();
  if (!t) return true;
  if (t === "—" || t === "-" || t === "–" || t === "−") return true;
  if (/^(?:gap|n\/a)$/i.test(t)) return true;
  if (/^confirm brochure/i.test(t)) return true;
  if (/^confirm (?:door|floor) sticker/i.test(t)) return true;
  if (/typ.\s*[—–-]\s*confirm/i.test(t)) return true;
  return false;
}

/**
 * "50,000 lbs · smallest in series · confirm sticker" keeps the figure on the
 * value line. The series or confirm note drops to the line under it.
 */
export function splitHeadlineNote(value: string): { value: string; note: string | null } {
  const match = value.match(/^(.*?)\s·\s+(.+)$/);
  if (!match) return { value, note: null };
  const note = match[2]?.trim() ?? "";
  if (!/smallest in series|\bconfirm\b/i.test(note)) return { value, note: null };
  const head = match[1]?.trim() ?? "";
  return head ? { value: head, note } : { value, note: null };
}

export function formatReportDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(now);
}

/**
 * TanStack Router JSON-encodes a numeric string, so year "2026" becomes
 * the quoted query value `"2026"`. Unwrap that, and accept a real number.
 */
export function plainQueryText(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return "";
  let text = value.trim();
  for (let i = 0; i < 2; i += 1) {
    if (!(text.length >= 2 && text.startsWith('"') && text.endsWith('"'))) break;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "number" && Number.isFinite(parsed)) {
        text = String(parsed);
        continue;
      }
      if (typeof parsed === "string") {
        text = parsed.trim();
        continue;
      }
    } catch {
      text = text.slice(1, -1).trim();
      continue;
    }
    break;
  }
  return text;
}

/** Four-digit model year, or null when the link did not include one. */
export function reportYear(value: unknown): number | null {
  const text = plainQueryText(value);
  if (!/^\d{4}$/.test(text)) return null;
  return Number(text);
}

export type FactsReportSearch = {
  make: string;
  series: string;
  year?: number;
  floorplan: string;
  /** Payment carried on the link when the sharer included Payment. */
  payment?: Record<string, string>;
};

/** Route search for /report/facts. Year is a number so the URL stays year=2026. */
export function factsReportSearch(search: Record<string, unknown>): FactsReportSearch {
  const year = reportYear(search.year);
  const next: FactsReportSearch = {
    make: plainQueryText(search.make),
    series: plainQueryText(search.series),
    floorplan: plainQueryText(search.floorplan),
  };
  if (year != null) next.year = year;
  if (String(search.pay ?? "") === "1") {
    const payment: Record<string, string> = { pay: "1" };
    for (const k of ["pprice", "pdown", "pdownamt", "papr", "pterm", "pmo", "pfin", "ptax", "preg", "pint", "ptotal"]) {
      if (search[k] != null) payment[k] = String(search[k]);
    }
    next.payment = payment;
  }
  return next;
}

export function factsReportPath(q: {
  year: string | number;
  make: string;
  series: string;
  floorplan?: string;
}): string {
  const params = new URLSearchParams();
  params.set("make", plainQueryText(q.make));
  params.set("series", plainQueryText(q.series));
  params.set("year", plainQueryText(q.year));
  const floorplan = plainQueryText(q.floorplan);
  if (floorplan) params.set("floorplan", floorplan);
  return `/report/facts?${params.toString()}`;
}

export function unitReportId(unit: Pick<LotUnit, "stock_number" | "vin">): string {
  const stock = unit.stock_number.trim();
  if (stock) return stock;
  return unit.vin.trim();
}

export function unitReportPath(id: string): string {
  return `/report/unit/${encodeURIComponent(id.trim())}`;
}

export function findLotUnit(units: readonly LotUnit[], id: string): LotUnit | null {
  const want = decodeURIComponent(id).trim().toLowerCase();
  if (!want) return null;
  const byStock = units.find(
    (unit) => unit.stock_number.trim().toLowerCase() === want,
  );
  if (byStock) return byStock;
  return (
    units.find((unit) => unit.vin.trim().toLowerCase() === want) ?? null
  );
}

function pushRow(
  rows: ReportRow[],
  label: string,
  value: string | null | undefined,
) {
  if (isOmittedReportValue(value)) return;
  rows.push({ label, value: String(value).trim() });
}

function section(title: string, rows: ReportRow[]): ReportSection | null {
  if (!rows.length) return null;
  return { title, rows };
}

function takeHeadlines(candidates: Array<ReportRow | null>, max = 4): ReportRow[] {
  const out: ReportRow[] = [];
  for (const row of candidates) {
    if (!row || isOmittedReportValue(row.value)) continue;
    out.push({ label: row.label, value: row.value.trim() });
    if (out.length >= max) break;
  }
  return out;
}

function finishReport(
  partial: Omit<
    ShareReport,
    "eyebrow" | "shareTitle" | "shareText" | "footerNote" | "siteLabel" | "siteUrl"
  >,
): ShareReport {
  return {
    ...partial,
    eyebrow: REPORT_EYEBROW,
    shareTitle: partial.title,
    shareText: `${partial.title} — RvFOX vehicle report`,
    footerNote: REPORT_FOOTER_NOTE,
    siteLabel: REPORT_SITE_LABEL,
    siteUrl: REPORT_SITE_URL,
  };
}

function powerToWeightValue(specs: BrochureSpecs): string | null {
  const result = computeTorqueToWeight({
    torqueRaw: specs.torque,
    gvwrRaw: specs.gvwr,
    gvwrLbs: specs.gvwrLbs,
    uvwRaw: specs.uvwEstimated ? null : specs.uvw,
    uvwLbs: specs.uvwEstimated ? null : specs.uvwLbs,
    rvType: specs.type,
    fuelType: specs.fuelType,
    chassis: specs.chassis,
  });
  if (result.na || result.gap || result.ratio == null) return null;
  return result.ratio.toFixed(1);
}

function factsSources(specs: BrochureSpecs): string | null {
  if (specs.dataSource === "estimated") return null;
  const note = specs.accuracyNote.trim();
  if (!note || isOmittedReportValue(note)) return null;
  return note;
}

export function buildFactsShareReport(input: {
  year: string | number;
  make: string;
  series: string;
  floorplan?: string;
  spec: RVSpec;
  now?: Date;
}): ShareReport {
  const year = plainQueryText(input.year);
  const make = plainQueryText(input.make);
  const series = plainQueryText(input.series);
  const floorplan = plainQueryText(input.floorplan);
  const specs = buildFactsBrochureSpecs(
    input.spec,
    year,
    make,
    series,
    floorplan,
  );
  const omits = motorhomeOmits({
    type: specs.type,
    fuelType: specs.fuelType,
  });
  const title = [year, make, series, floorplan].filter(Boolean).join(" ");
  const power = powerToWeightValue(specs);

  const dimensions: ReportRow[] = [];
  pushRow(dimensions, "Length", specs.lengthFt);
  pushRow(dimensions, "Width", specs.exteriorWidth);
  pushRow(dimensions, "Height", specs.exteriorHeight);
  pushRow(dimensions, "Ceiling", specs.interiorHeight);
  pushRow(dimensions, "Slideouts", specs.slideouts);
  pushRow(dimensions, "Sleeps", specs.sleeps);

  const garage: ReportRow[] = [];
  if (specs.isToyHauler) {
    pushRow(garage, "Garage depth", specs.garageLength);
    pushRow(garage, "Garage width", specs.garageWidth);
    pushRow(garage, "Garage height", specs.garageHeight);
    pushRow(garage, "Ramp door", specs.rampWidth);
    pushRow(garage, "Cargo rating", specs.garageCapacity);
    pushRow(garage, "Fits", specs.garageFits);
    pushRow(garage, "Fuel station", specs.fuelStation);
  }

  const chassis: ReportRow[] = [];
  pushRow(chassis, "Fuel", specs.fuelType);
  pushRow(chassis, "Engine", specs.engine);
  pushRow(chassis, "Horsepower", specs.horsepower);
  pushRow(chassis, "Torque", specs.torque);
  pushRow(chassis, "Transmission", specs.transmission);
  pushRow(chassis, "Chassis", specs.chassis);
  pushRow(chassis, "Tow capacity", specs.hitchOrPin);
  if (!omits.mpg) pushRow(chassis, "Highway MPG", specs.mpgHighway);

  const weights: ReportRow[] = [];
  pushRow(weights, "GVWR", specs.gvwr);
  if (!specs.uvwEstimated) pushRow(weights, "UVW", specs.uvw);
  pushRow(weights, "CCC", specs.ccc);
  pushRow(weights, "Fuel capacity", specs.fuelCapacity);
  pushRow(weights, "Fresh water", specs.freshWater);
  pushRow(weights, "Gray water", specs.grayWater);
  pushRow(weights, "Black water", specs.blackWater);
  if (!omits.propane) pushRow(weights, "Propane", specs.propane);

  const systems: ReportRow[] = [];
  pushRow(systems, "Generator", specs.generator);
  pushRow(systems, "A/C", specs.acUnits);
  pushRow(systems, "Tires", specs.tireSize);
  pushRow(systems, "Warranty", specs.warranty);

  const sections = [
    section("Dimensions", dimensions),
    section("Garage", garage),
    section("Chassis and Engine", chassis),
    section("Weights and Capacities", weights),
    section("Systems", systems),
  ].filter((item): item is ReportSection => item != null);

  return finishReport({
    kind: "facts",
    title,
    generatedLabel: formatReportDate(input.now),
    photoUrl: null,
    headlines: takeHeadlines([
      valueRow("GVWR", specs.gvwr),
      valueRow("Length", specs.lengthFt),
      valueRow("Horsepower", specs.horsepower),
      power ? { label: POWER_TO_WEIGHT_LABEL, value: power } : null,
      valueRow("Engine", specs.engine),
      valueRow("Sleeps", specs.sleeps),
    ]),
    sections,
    sources: factsSources(specs),
    path: factsReportPath({ year, make, series, floorplan }),
  });
}

function valueRow(label: string, value: string | null | undefined): ReportRow | null {
  if (isOmittedReportValue(value)) return null;
  return { label, value: String(value).trim() };
}

export function buildUnitShareReport(
  unit: LotUnit,
  now: Date = new Date(),
): ShareReport {
  const title =
    [unit.year, unit.make, unit.model, unit.trim]
      .map((part) => part.trim())
      .filter((part) => part && !isOmittedReportValue(part))
      .join(" ") || unit.title.trim();
  const buyer = buildBuyerUnitReport(unit);
  const id = unitReportId(unit);

  return finishReport({
    kind: "unit",
    title,
    generatedLabel: formatReportDate(now),
    photoUrl: lotUnitPhoto(unit),
    headlines: buyer.headlines,
    sections: buyer.sections,
    sources: null,
    path: id ? unitReportPath(id) : "/report/unit",
  });
}

export function reportDescription(report: ShareReport): string {
  const bits = report.headlines.slice(0, 3).map((row) => `${row.label} ${row.value}`);
  const lead = bits.join(" · ");
  return lead ? `${report.title}. ${lead}.` : `${report.title}. RvFOX vehicle report.`;
}

export type ReportPill = { label: string; value: string; tone: "neutral" | "warn" | "good" };

/**
 * Highlight pills built only from rows the report already carries
 * (condition, status, warranty). Nothing is invented: no row, no pill.
 */
export function reportHighlightPills(report: ShareReport): ReportPill[] {
  const pills: ReportPill[] = [];
  const seen = new Set<string>();
  for (const section of report.sections) {
    for (const row of section.rows) {
      const label = row.label.trim();
      const value = row.value.trim();
      if (!value || isOmittedReportValue(value)) continue;
      if (/^(condition|status|warranty)$/i.test(label) && !seen.has(label.toLowerCase())) {
        seen.add(label.toLowerCase());
        const tone: ReportPill["tone"] = /^condition$/i.test(label) ? "good" : "neutral";
        pills.push({ label, value, tone });
      }
    }
  }
  return pills.slice(0, 4);
}
