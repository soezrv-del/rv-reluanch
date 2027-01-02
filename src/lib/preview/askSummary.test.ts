import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { snapshotFromJson } from "../rvgrok/ownLotInventory.ts";
import { lotSheetConfirms } from "../lot/lotSearch.ts";
import {
  answerPreviewLotAsk,
  formatPreviewPrice,
  previewLotFromJson,
  previewPriceKind,
  toPreviewLotUnit,
  unitMatchesPlainSubstring,
} from "./lotAsk.ts";
import {
  buildPreviewSummary,
  extractSourceUrls,
  identityFromAsk,
  summaryPdfBlocks,
} from "./askSummary.ts";
import { lookupPreviewRecalls } from "./nhtsaLookup.ts";
import { buildPreviewSummaryPdf } from "./summaryPdf.ts";

const root = dirname(fileURLToPath(import.meta.url));

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

function liveLot() {
  const json = JSON.parse(
    readFileSync(join(root, "../../../public/inventory/own-lot-latest.json"), "utf8"),
  );
  return { json, snapshot: snapshotFromJson(json) };
}

test("31Z finds 31ZW and 31ZW5 on the saved lot, same as a substring search", () => {
  const { snapshot } = liveLot();
  const answer = answerPreviewLotAsk(snapshot, "31Z");
  const stocks = answer.units.map((unit) => unit.stock_number).sort();
  assert.deepEqual(stocks, ["46609", "46639"]);
  assert.equal(answer.units.some((unit) => unit.trim === "31ZW"), true);
  assert.equal(answer.units.some((unit) => unit.trim === "31ZW5"), true);

  const substring = snapshot.units.filter((unit) => unitMatchesPlainSubstring(unit, "31Z"));
  for (const unit of substring) {
    assert.equal(
      answer.units.some((row) => row.stock_number === unit.stock_number),
      true,
      unit.stock_number,
    );
  }
});

test("lot answers match own-lot-latest.json stock, price, and status", () => {
  const { json, snapshot } = liveLot();
  const answer = answerPreviewLotAsk(snapshot, "31ZW");
  const raw = (json as Array<Record<string, unknown>>).filter((row) =>
    String(row.trim || "").toUpperCase().includes("31ZW"),
  );
  assert.equal(raw.length >= 2, true);
  for (const row of raw) {
    const hit = answer.units.find((unit) => unit.stock_number === String(row.stock_number));
    assert.ok(hit, String(row.stock_number));
    assert.equal(hit?.price, Number(row.price));
    assert.equal(hit?.lot_status, String(row.lot_status));
    assert.equal(hit?.year, String(row.year));
  }
});

test("MSRP is shown when the sheet has no sale price", () => {
  const snapshot = snapshotFromJson([
    {
      year: 2026,
      make: "Grand Design",
      model: "Lineage Series F",
      trim: "31ZW",
      stock_number: "MSRP1",
      price: null,
      price_current: null,
      price_hidden: null,
      price_lowest: null,
      price_msrp: 327286,
      lot_status: "Available",
      body_type: "Class Super C",
    },
  ]);
  const unit = snapshot.units[0]!;
  assert.equal(unit.price, 327286);
  assert.equal(previewPriceKind(unit), "msrp");
  assert.equal(formatPreviewPrice(toPreviewLotUnit(unit)), "$327,286 MSRP");
});

test("feature counts only include units whose spec-sheet field confirms the feature", () => {
  const snapshot = snapshotFromJson([
    {
      year: 2024,
      make: "Jayco",
      model: "Redhawk",
      trim: "24B",
      stock_number: "SHEET1",
      price: 100000,
      lot_status: "Available",
      raw: { attributes: { refrigerator: "Residential refrigerator" } },
    },
    {
      year: 2024,
      make: "Jayco",
      model: "Redhawk",
      trim: "24B",
      stock_number: "TAG1",
      price: 99000,
      lot_status: "Available",
      features: "Residential refrigerator",
      raw: { attributes: { refrigerator: "Gas / electric" } },
    },
  ]);
  const answer = answerPreviewLotAsk(snapshot, "Redhawk residential refrigerator");
  const confirmed = snapshot.units.filter((unit) =>
    lotSheetConfirms(unit, "refrigerator") || lotSheetConfirms(unit, "residential"),
  );
  if (answer.featureConfirmed != null) {
    assert.equal(answer.featureConfirmed <= confirmed.length, true);
    assert.equal(
      snapshot.units
        .filter((unit) => answer.units.some((row) => row.stock_number === unit.stock_number))
        .filter((unit) =>
          (answer.featureWords.length
            ? answer.featureWords
            : ["refrigerator"]
          ).every((word) => lotSheetConfirms(unit, word)),
        ).length,
      answer.featureConfirmed,
    );
  }
  assert.equal(lotSheetConfirms(snapshot.units[1]!, "residential"), false);
});

test("summary lot section keeps saved-lot price and ignores web price text", () => {
  const lot = previewLotFromJson(
    [
      {
        year: 2026,
        make: "Grand Design",
        model: "Lineage Series F",
        trim: "31ZW",
        stock_number: "46639",
        price: 249995,
        lot_status: "Available",
        body_type: "Class Super C",
      },
    ],
    "31ZW",
  );
  const summary = buildPreviewSummary({
    query: "31ZW",
    lot,
    specs: [{ label: "Engine", value: "Ford 6.7L Power Stroke", source: "RvFOX catalog / brochure pins" }],
    recalls: [],
    recallNote: "NHTSA returned no recalls for this coach.",
    ratings: null,
    research: {
      ok: true,
      notes: "A listing site says this coach sells for $1. See https://example.com/lineage",
      reason: "",
      sources: extractSourceUrls("See https://example.com/lineage"),
    },
  });
  assert.equal(summary.lot.units[0]?.price, 249995);
  assert.match(summary.overview, /\$249,995/);
  assert.doesNotMatch(summary.overview, /\$1\b/);
  assert.equal(summary.calPrice, 249995);
  assert.equal(summary.sources.includes("https://example.com/lineage"), true);
  assert.equal(summary.gaps.some((gap) => /owner-review/i.test(gap)), true);
});

test("a broad lot ask does not inherit the first unit identity", () => {
  const lot = {
    ok: true,
    unavailable: false,
    reason: "",
    query: "diesel",
    matched: 2,
    units: [
      {
        year: "2026",
        make: "Grand Design",
        model: "Lineage Series F",
        trim: "31ZW",
        title: "2026 Grand Design Lineage Series F 31ZW",
        stock_number: "46639",
        vin: "",
        body_type: "Class Super C",
        condition: "New",
        lot_status: "Available",
        location: "Mt. Vernon WA",
        price: 249995,
        priceKind: "sale" as const,
        lengthFt: null,
        miles: null,
        slides: null,
      },
      {
        year: "2024",
        make: "Jayco",
        model: "Redhawk",
        trim: "24B",
        title: "2024 Jayco Redhawk 24B",
        stock_number: "JH1",
        vin: "",
        body_type: "Class C",
        condition: "Used",
        lot_status: "Available",
        location: "Fife WA",
        price: 99995,
        priceKind: "sale" as const,
        lengthFt: null,
        miles: null,
        slides: null,
      },
    ],
    summary: "",
    featureWords: [],
    featureConfirmed: null,
    asOf: "",
    dealer: "RV Country",
  };
  const identity = identityFromAsk("diesel", lot);
  assert.equal(identity?.make || "", "");
  assert.equal(identity?.model || "", "");
  assert.equal(identity?.trim || "", "");
  assert.notEqual(identity?.label, lot.units[0]?.title);
});

test("31Z keeps the shared Lineage model and does not pick one floorplan", () => {
  const { snapshot } = liveLot();
  const lot = answerPreviewLotAsk(snapshot, "31Z");
  const identity = identityFromAsk("31Z", lot);
  assert.equal(identity?.make, "Grand Design");
  assert.match(identity?.model || "", /Lineage/);
  assert.notEqual(identity?.trim, "31ZW");
  assert.notEqual(identity?.trim, "31ZW5");
});

test("preview PDF still builds when research notes contain Unicode marks", async () => {
  const lot = previewLotFromJson(
    [
      {
        year: 2026,
        make: "Grand Design",
        model: "Lineage Series F",
        trim: "31ZW",
        stock_number: "46639",
        price: 249995,
        lot_status: "Available",
      },
    ],
    "31ZW",
  );
  const summary = buildPreviewSummary({
    query: "31ZW",
    lot,
    specs: [],
    recalls: [],
    recallNote: "",
    ratings: null,
    research: {
      ok: true,
      notes: "Confirmed ✓ engine → diesel",
      reason: "",
      sources: [],
    },
  });
  const bytes = await buildPreviewSummaryPdf(summary);
  assert.equal(String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!), "%PDF");
});

test("NHTSA HTTP errors are a failed lookup, not zero recalls", async () => {
  const failed = await lookupPreviewRecalls("2026", "Grand Design", "Lineage", async () => {
    return new Response("nope", { status: 503 });
  });
  assert.equal(failed.recalls.length, 0);
  assert.equal(failed.note, "NHTSA recall lookup failed.");

  const empty = await lookupPreviewRecalls("2026", "Grand Design", "Lineage", async () => {
    return Response.json({ results: [] });
  });
  assert.equal(empty.note, "NHTSA returned no recalls for this coach.");
});

test("preview summary PDF builds from the existing report PDF helper", async () => {
  const lot = previewLotFromJson(
    [
      {
        year: 2026,
        make: "Grand Design",
        model: "Lineage Series F",
        trim: "31ZW",
        stock_number: "46639",
        price: 249995,
        lot_status: "Available",
      },
    ],
    "31ZW",
  );
  const summary = buildPreviewSummary({
    query: "31ZW",
    lot,
    specs: [],
    recalls: [],
    recallNote: "Need year, make, and model to look up NHTSA recalls.",
    ratings: null,
    research: { ok: false, notes: "", reason: "no XAI_API_KEY", sources: [] },
  });
  const blocks = summaryPdfBlocks(summary);
  assert.equal(blocks.some((block) => block.kind === "heading" && block.text === "On the lot"), true);
  const bytes = await buildPreviewSummaryPdf(summary);
  assert.equal(bytes.byteLength > 200, true);
  assert.equal(String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!), "%PDF");
});

test("preview route stays separate and reuses lot, PDF, calculator, and voice helpers", () => {
  const route = read("../../routes/preview.tsx");
  const api = read("../../routes/api/preview.ask.ts");
  const ui = read("../../components/preview/PreviewAskApp.tsx");
  const pdf = read("./summaryPdf.ts");
  const home = read("../../routes/index.tsx");
  assert.match(route, /PreviewAskApp/);
  assert.match(api, /answerPreviewLotAsk/);
  assert.match(api, /catalogSpecsForLotOrIdentity/);
  assert.match(api, /loadOwnLotSnapshot/);
  assert.match(api, /Do not report dealer stock, sale price/);
  assert.match(ui, /sharePreviewSummaryPdf/);
  assert.match(ui, /RvCalApp/);
  assert.match(ui, /createPushToTalkRecognition/);
  assert.match(pdf, /buildReportPdf/);
  assert.doesNotMatch(home, /PreviewAskApp/);
  assert.doesNotMatch(api, /rvcountry\.com/);
  const nhtsa = read("./nhtsaLookup.ts");
  assert.match(api, /lookupPreviewRecalls/);
  assert.match(nhtsa, /api\.nhtsa\.gov\/recalls\/recallsByVehicle/);
  assert.doesNotMatch(api, /\/api\/nhtsa\/recalls/);
});
