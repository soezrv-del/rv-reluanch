import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";
import {
  resolveHardPowertrain,
} from "./livePowertrainGuard.ts";
import {
  applyCoachKnowledgeToDossier,
  mergeCoachKnowledgeIntoCandidate,
  planDossierKnowledgeWrite,
} from "./dossierKnowledge.ts";
import { planFactsDossierResearch } from "./factsDossierGapPlan.ts";
import { extractPdfTextFromBuffer } from "./pdfTextExtract.ts";
import {
  parseSpecFieldsFromHtml,
  specFallbackUrls,
} from "./specFieldFallback.ts";
import {
  planSpecFallbackKnowledgeWrite,
  specFillsFromCoachKnowledgeRecord,
} from "../rvgrok/specFallbackKnowledge.ts";
import {
  COACH_KNOWLEDGE_SCHEMA_VERSION,
  type CoachKnowledgeRecord,
} from "../rvgrok/coachKnowledge.ts";
import type { LiveDossier } from "./liveDossier.ts";

function makeBaseDossier(overrides: Partial<LiveDossier> = {}): LiveDossier {
  return {
    year: 2006,
    make: "Fleetwood",
    model: "Expedition",
    floorplan: "38N",
    rvType: "Class A Diesel",
    engine: "Caterpillar C7 330 HP",
    horsepower: 330,
    torqueLbFt: 860,
    transmission: "Allison 3000 MH",
    chassis: "Freightliner XC-Series",
    fuelType: "Diesel",
    towingCapacityLbs: 10000,
    fuelCapacityGal: 90,
    overallLength: "39' 2\"",
    exteriorWidth: null,
    exteriorHeight: null,
    interiorHeight: null,
    gvwrLbs: 31000,
    uvwLbs: 24500,
    cccLbs: 6500,
    slideouts: 3,
    sleeps: 6,
    freshWaterGal: 86,
    grayWaterGal: 50,
    blackWaterGal: 50,
    generator: "Onan 7.5kW Quiet Diesel",
    mpgHighwayEst: null,
    warranty: null,
    floorplansThisYear: [],
    overview: "Class A diesel pusher on Freightliner XC with Cat C7 330 HP.",
    keyFeatures: [],
    reliabilitySummary: null,
    commonIssues: [],
    servicePriorities: [],
    ownerSentiment: null,
    ratingEstimate: null,
    marketNotes: null,
    tradeInUsd: null,
    retailLowUsd: null,
    retailHighUsd: null,
    msrpLowUsd: null,
    msrpHighUsd: null,
    confidence: "high",
    sourcesNote: "https://library.rvusa.com/brochure/Fleetwood2006_expedition.pdf",
    fetchedAt: new Date().toISOString(),
    live: true,
    ...overrides,
  };
}

test("resolveHardPowertrain accepts validated, sourced Live values when catalog has Confirm brochure / empty cells", () => {
  const live = makeBaseDossier();
  const res = resolveHardPowertrain({
    year: 2006,
    make: "Fleetwood",
    model: "Expedition",
    floorplan: "38N",
    catalog: {
      engine: "Confirm brochure",
      horsepower: null,
      torque: "—",
      chassis: null,
      transmission: null,
      fuelType: "Diesel",
      type: "Class A Diesel",
    },
    live,
  });

  assert.equal(res.trust, "live-validated");
  assert.equal(res.liveAccepted, true);
  assert.equal(res.hard.engine, "Caterpillar C7 330 HP");
  assert.equal(res.hard.horsepower, 330);
  assert.equal(res.hard.torqueLbFt, 860);
  assert.equal(res.hard.chassis, "Freightliner XC-Series");
  assert.equal(res.hard.transmission, "Allison 3000 MH");
});

test("resolveHardPowertrain rejects unsourced or conflicting Live powertrain and never overwrites real catalog values", () => {
  // Unsourced live is rejected
  const unsourced = resolveHardPowertrain({
    year: 2006,
    make: "Fleetwood",
    model: "Expedition",
    floorplan: "38N",
    catalog: {
      engine: "Confirm brochure",
      horsepower: null,
      torque: null,
      chassis: null,
      transmission: null,
      fuelType: "Diesel",
      type: "Class A Diesel",
    },
    live: makeBaseDossier({ sourcesNote: "" }),
  });
  assert.equal(unsourced.liveAccepted, false);
  assert.equal(unsourced.hard.engine, null);

  // Real catalog values are never overwritten by Live
  const keepCatalog = resolveHardPowertrain({
    year: 2006,
    make: "Fleetwood",
    model: "Expedition",
    floorplan: "38N",
    catalog: {
      engine: "Cummins ISB 6.7L 340HP",
      horsepower: 340,
      torque: "700 lb-ft",
      chassis: "Freightliner XC",
      transmission: "Allison 2500 MH",
      fuelType: "Diesel",
      type: "Class A Diesel",
    },
    live: makeBaseDossier({
      engine: "Caterpillar C7 330 HP",
      horsepower: 330,
      torqueLbFt: 860,
    }),
  });
  assert.equal(keepCatalog.hard.engine, "Cummins ISB 6.7L 340HP");
  assert.equal(keepCatalog.hard.horsepower, 340);
  assert.equal(keepCatalog.hard.torqueLbFt, 700);
});

test("dossier knowledge round-trip: sourced search #1 persists to Neon format and search #2 reuses it without re-searching", () => {
  const identity = {
    year: "2006",
    make: "Fleetwood",
    model: "Expedition",
    floorplan: "38N",
  };
  const emptyCatalog = {
    engine: "Confirm brochure",
    horsepower: null,
    torque: null,
    chassis: null,
    transmission: null,
    fuelType: "Diesel",
    type: "Class A Diesel",
    gvwrLbs: null,
    uvwLbs: null,
    freshWaterGal: null,
    grayWaterGal: null,
    blackWaterGal: null,
    lengthFt: null,
  };

  // Search #1: gaps exist so live search is required
  const planBefore = planFactsDossierResearch({
    ...identity,
    candidate: emptyCatalog,
  });
  assert.equal(planBefore.skipLive, false);
  assert.ok(planBefore.gaps.includes("engine"));
  assert.ok(planBefore.gaps.includes("horsepower"));
  assert.ok(planBefore.gaps.includes("gvwr"));

  // Unsourced dossier must NOT be persisted
  const rejectedPlan = planDossierKnowledgeWrite({
    identity,
    dossier: makeBaseDossier({ sourcesNote: "" }),
  });
  assert.equal(rejectedPlan, null);

  // Sourced dossier IS persisted
  const writePlan = planDossierKnowledgeWrite({
    identity,
    dossier: makeBaseDossier(),
  });
  assert.ok(writePlan, "expected write plan for sourced dossier");
  assert.ok(writePlan!.sources.length > 0);
  assert.match(writePlan!.fields.engine?.value || "", /Caterpillar C7/i);
  assert.match(writePlan!.fields.horsepower?.value || "", /330/);
  assert.match(writePlan!.fields.torque?.value || "", /860/);
  assert.match(writePlan!.fields.gvwr?.value || "", /31,000|31000/);
  assert.match(writePlan!.fields.uvw?.value || "", /24,500|24500/);

  // Simulate persisted Neon row read back on search #2
  const storedRecord: CoachKnowledgeRecord = {
    key: writePlan!.key,
    fields: writePlan!.fields,
    sources: writePlan!.sources,
    researchedAt: new Date().toISOString(),
    confidence: writePlan!.confidence,
    schemaVersion: COACH_KNOWLEDGE_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
  };

  const merged = mergeCoachKnowledgeIntoCandidate(emptyCatalog, storedRecord);
  assert.equal(merged.candidate.engine, writePlan!.fields.engine!.value);
  assert.equal(merged.candidate.horsepower, 330);
  assert.equal(merged.candidate.torqueLbFt, 860);
  assert.equal(merged.candidate.gvwrLbs, 31000);
  assert.equal(merged.candidate.uvwLbs, 24500);
  assert.equal(merged.candidate.freshWaterGal, 86);

  // Search #2: gaps are now filled from saved Neon knowledge -> skipLive = true!
  const planAfter = planFactsDossierResearch({
    ...identity,
    candidate: merged.candidate,
  });
  assert.equal(planAfter.skipLive, true);
  assert.deepEqual(planAfter.gaps, []);

  // Also verify applyCoachKnowledgeToDossier populates empty dossier fields with attribution
  const sparseDossier = makeBaseDossier({
    engine: null,
    horsepower: null,
    torqueLbFt: null,
    gvwrLbs: null,
    sourcesNote: "",
  });
  const hydrated = applyCoachKnowledgeToDossier(sparseDossier, storedRecord);
  assert.match(hydrated.engine || "", /Caterpillar C7/i);
  assert.equal(hydrated.horsepower, 330);
  assert.equal(hydrated.torqueLbFt, 860);
  assert.equal(hydrated.gvwrLbs, 31000);
  assert.match(hydrated.sourcesNote, /Saved catalog knowledge/);
});

test("spec-fallback Neon read-first converts saved coach knowledge into SpecFieldFill rows", () => {
  const identity = {
    year: "2006",
    make: "Fleetwood",
    model: "Expedition",
    floorplan: "38N",
  };
  const writePlan = planSpecFallbackKnowledgeWrite({
    identity,
    query: "gvwr uvw tanks",
    fills: [
      {
        field: "gvwr",
        value: 31000,
        unit: "lbs",
        sourceUrl: "https://library.rvusa.com/brochure/Fleetwood2006_expedition.pdf",
      },
      {
        field: "uvw",
        value: 24500,
        unit: "lbs",
        sourceUrl: "https://library.rvusa.com/brochure/Fleetwood2006_expedition.pdf",
      },
      {
        field: "freshWater",
        value: 86,
        unit: "gal",
        sourceUrl: "https://library.rvusa.com/brochure/Fleetwood2006_expedition.pdf",
      },
    ],
  });
  assert.ok(writePlan);

  const record: CoachKnowledgeRecord = {
    key: writePlan!.key,
    fields: writePlan!.fields,
    sources: writePlan!.sources,
    researchedAt: new Date().toISOString(),
    confidence: "high",
    schemaVersion: COACH_KNOWLEDGE_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
  };

  const fills = specFillsFromCoachKnowledgeRecord({
    record,
    empty: ["gvwr", "uvw", "freshWater", "ccc"],
  });
  assert.equal(fills.find((f) => f.field === "gvwr")?.value, 31000);
  assert.equal(fills.find((f) => f.field === "uvw")?.value, 24500);
  assert.equal(fills.find((f) => f.field === "freshWater")?.value, 86);
  assert.equal(fills.find((f) => f.field === "ccc"), undefined);
  assert.equal(fills[0]?.source, "oem-brochure");
});

test("extractPdfTextFromBuffer inflates FlateDecode PDF streams with TJ kerning and parses specs", () => {
  const contentStream =
    "BT [(GVWR) -180 (31) 5 (,000) -160 (lbs)] TJ (Fresh Water 86 gal Gray Water 50 gal Black Water 50 gal) Tj ET";
  const deflated = deflateSync(Buffer.from(contentStream, "latin1"));
  const header = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n", "latin1");
  const footer = Buffer.from("\nendstream\nendobj\n%%EOF", "latin1");
  const pdfBuf = Buffer.concat([header, deflated, footer]);

  const extracted = extractPdfTextFromBuffer(pdfBuf);
  assert.match(extracted, /GVWR 31,000 lbs/);
  assert.match(extracted, /Fresh Water 86 gal/);

  const fills = parseSpecFieldsFromHtml(extracted, {
    source: "oem-brochure",
    url: "https://library.rvusa.com/brochure/Fleetwood2007_discoveryb.pdf",
  });
  assert.equal(fills.find((f) => f.field === "gvwr")?.value, 31000);
  assert.equal(fills.find((f) => f.field === "freshWater")?.value, 86);
  assert.equal(fills.find((f) => f.field === "grayWater")?.value, 50);
  assert.equal(fills.find((f) => f.field === "blackWater")?.value, 50);
});

test("specFallbackUrls includes HTTPS RVUSA brochure filename variants", () => {
  const urls = specFallbackUrls(
    { year: "2007", make: "Fleetwood", model: "Discovery", floorplan: "39L" },
    "Class A Diesel",
  ).map((c) => c.url);
  assert.ok(
    urls.includes("https://library.rvusa.com/brochure/Fleetwood2007_discoveryb.pdf"),
    `Expected FleetWood2007_discoveryb.pdf in ${JSON.stringify(urls)}`,
  );
});
