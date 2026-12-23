/**
 * Ask RV Grok inventory search must find every unit the Inventory tab shows.
 * "...at Quartzsite, Arizona RV show" came back empty because "arizona"
 * was read as a coach model (the sheet stores "AZ"), and the wider retry
 * kept that word. Counts are computed from the live snapshot.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyOwnLotFulltext,
  fulltextIndexFromJson,
  snapshotFromJson,
} from "../rvgrok/ownLotInventory.ts";
import { answerQueryLotFromSnapshot } from "../rvgrok/lotMemory.ts";
import { searchLot } from "./lotQuery.ts";

const root = process.cwd();
const rows = JSON.parse(readFileSync(join(root, "public/inventory/own-lot-latest.json"), "utf8"));
const snapshot = snapshotFromJson(rows);
applyOwnLotFulltext(
  snapshot.units,
  fulltextIndexFromJson(
    JSON.parse(readFileSync(join(root, "public/inventory/own-lot-fulltext.json"), "utf8")),
  ),
);

const countWhere = (fn: (row: any) => boolean) => rows.filter(fn).length;
const quartzsite = countWhere((row) => /quartzsite/i.test(String(row.location || "")));
const byLocation = (name: string) => countWhere((row) => row.location === name);
const byState = (code: string) => countWhere((row) => row.location_state === code);

function voice(said: string, args: Record<string, unknown> = { query: said }) {
  return answerQueryLotFromSnapshot(snapshot, { ...args }, null, said, "", null);
}
function chat(said: string, args: Record<string, unknown> = {}) {
  return searchLot(snapshot.units, { query: said, utterance: said, ...args });
}

test("the live snapshot has Quartzsite units under both show names", () => {
  assert.ok(quartzsite > 0, "snapshot has Quartzsite units");
  assert.equal(
    quartzsite,
    byLocation("Quartzsite RV Show 2") + byLocation("Quartzsite RV Show"),
  );
});

for (const said of [
  "Quartzsite",
  "Quartzsite RV Show",
  "Quartzsite RV Show 2",
  "Quartzsite, AZ",
  "Quartzsite Arizona",
  "Quartzsite, Arizona RV show",
  "how many units at the Quartzsite RV show in Arizona",
  "Look up how many units in our inventory show there at Quartzsite, Arizona RV show.",
  "Look up, uh, uh, uh, how many units in our inventory show there at Quartzsite, Arizona RV show.",
]) {
  test(`voice and chat find every Quartzsite unit for "${said}"`, () => {
    const v = voice(said);
    assert.equal(v.matched, quartzsite, `voice: ${v.speech}`);
    assert.equal(chat(said).matched, quartzsite, "chat");
  });
}

test("a tool location of 'Quartzsite, Arizona RV show' matches the show rows", () => {
  assert.equal(voice("", { location: "Quartzsite, Arizona RV show" }).matched, quartzsite);
  assert.equal(chat("", { query: "", location: "Quartzsite, Arizona RV show" }).matched, quartzsite);
  assert.equal(voice("", { location: "Mesa, Arizona" }).matched, byLocation("Mesa AZ"));
});

test("David's long follow-up that names Quartzsite still finds the Quartzsite units", () => {
  const followUp =
    "No, I'm trying to figure out how your search works because, um, I have the inventory on, uh, in your app, the same app you're talking from. I'm looking at it, and it does, uh, now I do know that the website, when you go to their website where I get this information from, it doesn't, uh, have a, like a location Quartzsite RV show yet. Uh, but, however, it does, if you look up the RV, it does show on the listing that it's in Quartzsite. And on my app, where you're talking to me from, uh, so it's the same information that you have, you can visibly see all the coaches that are at Quartzsite because it says Quartzsite on 'em. So I'm, um, I thought I, I had it set up so when your search goes off, it literally looks at all the information, um, that's in your, that, that you have access to for the word Quartzsite or something like that. Just like a, um, a dumb search would do.";
  assert.equal(voice(followUp).matched, quartzsite);
  assert.equal(chat(followUp).matched, quartzsite);
});

test("a state name beside a store is a place, not a model", () => {
  for (const [said, loc] of [
    ["how many in Mesa Arizona", "Mesa AZ"],
    ["Fresno California", "Fresno CA"],
    ["Coburg Oregon", "Coburg OR"],
    ["Fife Washington", "Fife WA"],
    ["Sparks Nevada", "Sparks NV"],
    ["Flagstaff Arizona", "Flagstaff AZ"],
    ["how many in Laughlin Nevada", "Laughlin NV"],
  ] as const) {
    assert.equal(voice(said).matched, byLocation(loc), said);
    assert.equal(chat(said).matched, byLocation(loc), `chat ${said}`);
  }
  assert.equal(voice("Arizona").matched, byState("AZ"));
  assert.equal(voice("units in Nevada").matched, byState("NV"));
});

test("standard store, stock, make, and model searches are unchanged", () => {
  for (const loc of ["Mesa AZ", "Fresno CA", "Coburg OR", "Fife WA", "Sparks NV", "Tualatin OR", "Laughlin NV", "Mt. Vernon WA"]) {
    const said = `how many in ${loc.replace(/ [A-Z]{2}$/, "")}`;
    assert.equal(voice(said).matched, byLocation(loc), said);
  }
  assert.equal(voice("UPL9783").matched, 1);
  assert.equal(voice("46545A").matched, 1);
  const phaetons = countWhere((row) => /tiffin/i.test(row.make) && /phaeton/i.test(row.model));
  assert.equal(voice("how many Tiffin Phaetons").matched, phaetons);
  const phaetonsQ = countWhere(
    (row) => /tiffin/i.test(row.make) && /phaeton/i.test(row.model) && /quartzsite/i.test(row.location),
  );
  assert.equal(voice("how many Phaetons at Quartzsite Arizona").matched, phaetonsQ);
});

test("real misses stay misses, and a wrong state stays a miss", () => {
  assert.equal(voice("do we have a Zorbatron").matched, 0);
  assert.equal(voice("Class A under 5000 dollars").matched, 0);
  assert.equal(voice("Quartzsite Nevada").matched, 0);
  assert.equal(voice("how many in Mesa Oregon").matched, 0);
  assert.equal(voice("Zorbatron at Quartzsite").matched, 0);
});

test("full-text fallback reads listing fields the structured search skipped", () => {
  // A tool location that is not a substring of any location still matches by words.
  const units = [
    { year: "2025", make: "Keystone", model: "Hideout", trim: "", body_type: "Travel Trailer", location: "Desert Expo Lot", stock_number: "A1", vin: "", price: 1, lengthFt: null, printed: { location_city: "Tucson", location_state: "AZ", notes: "corner booth dinette" } },
    { year: "2024", make: "Jayco", model: "Jay Flight", trim: "", body_type: "Travel Trailer", location: "Mesa AZ", stock_number: "A2", vin: "", price: 1, lengthFt: null, printed: { location_city: "Mesa", location_state: "AZ" } },
  ] as any;
  assert.equal(searchLot(units, { query: "", location: "Desert Expo, Arizona" }).matched, 1);
  assert.equal(searchLot(units, { query: "booth dinette" }).matched, 1);
});
