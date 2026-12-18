import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildFactsBrochureSpecs } from "./factsSheet.ts";
import { RV_DATA } from "./rvData.ts";
import { findOemGvwrLbs } from "./floorplanSpecs.ts";
import { planFactsDossierResearch } from "./factsDossierGapPlan.ts";

const discovery = (RV_DATA as any)["Fleetwood"]["Discovery"];

test("2007 Fleetwood Discovery 30 HK paints saved HP, torque, and GVWR pins", () => {
  for (const fp of ["30 HK", "30HK", "35H", "39L", "40X"]) {
    const b: any = buildFactsBrochureSpecs(discovery, "2007", "Fleetwood", "Discovery", fp);
    assert.equal(b.engine, "Caterpillar C7 330HP", fp);
    assert.equal(b.horsepower, "330 HP", fp);
    assert.equal(b.torque, "860 lb-ft", fp);
    assert.equal(b.gvwrLbs, 31000, fp);
  }
});

test("2007 Discovery pins do not leak to LXE or neighboring years", () => {
  assert.equal(findOemGvwrLbs("2007", "Fleetwood", "Discovery LXE", "40X"), null);
  assert.equal(findOemGvwrLbs("2006", "Fleetwood", "Discovery", "38F"), null);
  assert.equal(findOemGvwrLbs("2008", "Fleetwood", "Discovery", "38F"), null);
  const b: any = buildFactsBrochureSpecs(discovery, "2008", "Fleetwood", "Discovery", "38F");
  assert.notEqual(b.horsepower, "330 HP");
});

test("2007 Discovery 30 HK no longer lists horsepower / torque / GVWR as live gaps", () => {
  const b: any = buildFactsBrochureSpecs(discovery, "2007", "Fleetwood", "Discovery", "30 HK");
  const plan = planFactsDossierResearch({
    year: "2007",
    make: "Fleetwood",
    model: "Discovery",
    floorplan: "30 HK",
    candidate: {
      engine: b.engine,
      horsepower: b.horsepower,
      torque: b.torque,
      chassis: b.chassis,
      transmission: b.transmission,
      fuelType: discovery.fuelType,
      type: discovery.type,
      floorplan: "30 HK",
      gvwr: b.gvwr,
      gvwrLbs: b.gvwrLbs ?? null,
      uvw: b.uvwEstimated ? null : b.uvw,
      uvwLbs: b.uvwEstimated ? null : (b.uvwLbs ?? null),
      ccc: b.ccc,
    },
  });
  for (const f of ["horsepower", "torque", "gvwr"]) {
    assert.ok(!plan.gaps.includes(f as any), `${f} should be pinned`);
  }
});

test("UVW and CCC wheels follow the field fallback, not the long live dossier", () => {
  const detail = readFileSync(new URL("../../components/rvfax/RvDetail.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(detail, /searching=\{liveLoading && dossierGapPlan\.gaps\.includes\("uvw"\)\}/);
  assert.match(detail, /label="CCC"\s+searching=\{\s+specFallbackLoading &&/);
});
