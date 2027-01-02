/**
 * Catalog / brochure pins for the preview summary.
 * Missing fields stay off the sheet. Estimated UVW is omitted.
 * Distinct lot floorplans keep their own pins.
 */

import { ensureCatalogLoaded } from "../rv/catalogLoad.ts";
import { getSpec } from "../rv/catalog.ts";
import { buildBrochureSpecs, paintOrBlank } from "../rv/brochureSpecs.ts";
import type { PreviewIdentity, PreviewSpecRow } from "./askSummary.ts";
import type { PreviewLotUnit } from "./lotAsk.ts";

const SPEC_FIELDS: Array<{ key: keyof ReturnType<typeof buildBrochureSpecs>; label: string }> = [
  { key: "type", label: "Type" },
  { key: "engine", label: "Engine" },
  { key: "horsepower", label: "Horsepower" },
  { key: "torque", label: "Torque" },
  { key: "chassis", label: "Chassis" },
  { key: "transmission", label: "Transmission" },
  { key: "fuelType", label: "Fuel" },
  { key: "lengthFt", label: "Length" },
  { key: "gvwr", label: "GVWR" },
  { key: "uvw", label: "UVW" },
  { key: "sleeps", label: "Sleeps" },
  { key: "slideouts", label: "Slides" },
  { key: "freshWater", label: "Fresh water" },
  { key: "grayWater", label: "Gray water" },
  { key: "blackWater", label: "Black water" },
  { key: "fuelCapacity", label: "Fuel capacity" },
];

function rowsFromSheet(
  sheet: ReturnType<typeof buildBrochureSpecs>,
  prefix = "",
): PreviewSpecRow[] {
  const rows: PreviewSpecRow[] = [];
  for (const field of SPEC_FIELDS) {
    if (field.key === "uvw" && sheet.uvwEstimated) continue;
    const value = paintOrBlank(String(sheet[field.key] ?? ""));
    if (!value) continue;
    rows.push({
      label: prefix ? `${prefix} · ${field.label}` : field.label,
      value,
      source: "RvFOX catalog / brochure pins",
    });
  }
  return rows;
}

export async function catalogSpecsForIdentity(
  identity: PreviewIdentity | null,
): Promise<PreviewSpecRow[]> {
  if (!identity?.make || !identity.model) return [];
  await ensureCatalogLoaded();
  const spec = getSpec(identity.make, identity.model);
  if (!spec) return [];
  const sheet = buildBrochureSpecs(
    spec,
    identity.year,
    identity.make,
    identity.model,
    identity.trim,
  );
  return rowsFromSheet(sheet);
}

export async function catalogSpecsForLotOrIdentity(
  identity: PreviewIdentity | null,
  units: PreviewLotUnit[],
): Promise<PreviewSpecRow[]> {
  const keys = new Map<string, PreviewLotUnit>();
  for (const unit of units) {
    if (!unit.make || !unit.model) continue;
    const key = `${unit.year}|${unit.make}|${unit.model}|${unit.trim}`;
    if (!keys.has(key)) keys.set(key, unit);
  }
  if (keys.size <= 1) {
    const only = [...keys.values()][0];
    if (only) {
      return catalogSpecsForIdentity({
        year: only.year,
        make: only.make,
        model: only.model,
        trim: only.trim,
        label: only.title,
      });
    }
    return catalogSpecsForIdentity(identity);
  }

  await ensureCatalogLoaded();
  const rows: PreviewSpecRow[] = [];
  for (const unit of keys.values()) {
    const spec = getSpec(unit.make, unit.model);
    if (!spec) continue;
    const sheet = buildBrochureSpecs(spec, unit.year, unit.make, unit.model, unit.trim);
    rows.push(...rowsFromSheet(sheet, unit.trim || unit.title));
  }
  return rows;
}
