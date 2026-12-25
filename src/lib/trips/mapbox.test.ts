import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  hitFromMapboxReverse,
  hitsFromMapboxForward,
  isMapboxPublicToken,
  mapboxForwardUrl,
  mapboxPublicToken,
  mapboxRasterTemplate,
  mapboxReverseUrl,
  isStandardStyle,
  mapboxStandardConfig,
  mapboxStyleUrl,
  readMapboxToken,
  standardLightPreset,
} from "./mapbox.ts";
import { mapboxCatalog } from "./basemap.ts";

const root = dirname(fileURLToPath(import.meta.url));

const PK = "pk.eyJ1IjoidGVzdCIsImEiOiJ0ZXN0In0.test";

test("readMapboxToken prefers MAPBOX_ACCESS_TOKEN over VITE_", () => {
  assert.equal(readMapboxToken({}), "");
  assert.equal(
    readMapboxToken({ VITE_MAPBOX_TOKEN: "pk.vite", MAPBOX_ACCESS_TOKEN: "pk.main" }),
    "pk.main",
  );
  assert.equal(readMapboxToken({ VITE_MAPBOX_TOKEN: " pk.vite " }), "pk.vite");
  assert.equal(isMapboxPublicToken("pk.abc"), true);
  assert.equal(isMapboxPublicToken("sk.abc"), false);
  assert.equal(isMapboxPublicToken(""), false);
  assert.equal(mapboxPublicToken({ MAPBOX_ACCESS_TOKEN: "sk.secret" }), "");
  assert.equal(mapboxPublicToken({ MAPBOX_ACCESS_TOKEN: PK }), PK);
});

test("mapbox catalog is GL-first and never a stock photo", () => {
  assert.equal(mapboxCatalog("sk.nope"), null);
  const cat = mapboxCatalog(PK);
  assert.ok(cat);
  assert.equal(cat.provider, "mapbox");
  assert.equal(cat.engine, "gl");
  assert.equal(cat.token, PK);
  assert.match(cat.tileTemplate, /api\.mapbox\.com\/styles\/v1\/mapbox\/streets-v12\/tiles/);
  assert.match(cat.tileTemplate, /access_token=/);
  assert.doesNotMatch(cat.note, /photo|glacier|stock/i);
  assert.match(cat.note, /HERE/);
  assert.equal(mapboxStyleUrl("streets"), "mapbox://styles/mapbox/standard");
  assert.equal(cat.style, "mapbox://styles/mapbox/standard");
  assert.equal(
    mapboxStyleUrl("satellite"),
    "mapbox://styles/mapbox/satellite-streets-v12",
  );
  assert.match(mapboxRasterTemplate(PK, "satellite"), /satellite-streets-v12/);
});

test("GL streets is Mapbox Standard; raster + satellite stay classic", () => {
  assert.equal(isStandardStyle("streets"), true);
  assert.equal(isStandardStyle("satellite"), false);
  // Static Tiles API cannot render Standard — raster fallback stays streets-v12.
  assert.match(mapboxRasterTemplate(PK), /styles\/v1\/mapbox\/streets-v12\/tiles/);
  assert.doesNotMatch(mapboxRasterTemplate(PK), /standard/);
  assert.equal(standardLightPreset("light"), "day");
  assert.equal(standardLightPreset("dark"), "night");
  const light = mapboxStandardConfig("light");
  const dark = mapboxStandardConfig("dark");
  assert.equal(light.lightPreset, "day");
  assert.equal(dark.lightPreset, "night");
  assert.equal(light.showPointOfInterestLabels, false);
  // Indoor airport tiles are billed separately — must stay off.
  assert.equal(light.showIndoor, false);
  assert.equal(dark.showIndoor, false);
});

test("Standard route layers sit in the top slot and re-add on style.load", () => {
  const gl = readFileSync(
    join(root, "../../components/rvtrips/RouteMapboxGl.tsx"),
    "utf8",
  );
  assert.match(gl, /slot: "top"/);
  assert.match(gl, /line-emissive-strength/);
  assert.match(gl, /map\.on\("style\.load"/);
  assert.match(gl, /setConfigProperty\("basemap", "lightPreset"/);
  assert.match(gl, /subscribeTheme/);
  assert.doesNotMatch(gl, /showIndoor:\s*true/);
});

test("Mapbox geocode URLs stay on api.mapbox.com — not Directions / /api/route", () => {
  const fwd = mapboxForwardUrl("Seattle, WA", PK);
  const rev = mapboxReverseUrl(-122.33, 47.6, PK);
  assert.match(fwd, /api\.mapbox\.com\/geocoding\/v5\/mapbox\.places\/Seattle/);
  assert.match(fwd, /autocomplete=true/);
  assert.match(fwd, /country=us%2Cca/);
  assert.doesNotMatch(fwd, /directions|\/api\/route/);
  assert.match(rev, /mapbox\.places\/-122\.33,47\.6/);
  assert.doesNotMatch(rev, /directions|\/api\/route/);
});

test("hitsFromMapboxForward maps place_name + center", () => {
  const hits = hitsFromMapboxForward(
    {
      features: [
        {
          place_name: "Seattle, Washington, United States",
          center: [-122.3321, 47.6062],
          place_type: ["place"],
        },
        { place_name: "broken", center: ["x", "y"] },
      ],
    },
    "Seattle",
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.label, "Seattle, Washington, United States");
  assert.equal(hits[0]!.lat, 47.6062);
  assert.equal(hits[0]!.lng, -122.3321);
  assert.equal(hitsFromMapboxForward({}, "x").length, 0);
  const rev = hitFromMapboxReverse(
    {
      features: [
        {
          place_name: "Pine St, Seattle",
          center: [-122.33, 47.61],
          place_type: ["address"],
        },
      ],
    },
    47.6,
    -122.3,
  );
  assert.ok(rev);
  assert.equal(rev.kind, "current");
  assert.equal(rev.label, "Pine St, Seattle");
});

test("Trips wires Mapbox as visual layer; truck routing stays HERE", () => {
  const map = readFileSync(
    join(root, "../../components/rvtrips/RouteBasemap.tsx"),
    "utf8",
  );
  const gl = readFileSync(
    join(root, "../../components/rvtrips/RouteMapboxGl.tsx"),
    "utf8",
  );
  const tiles = readFileSync(join(root, "../../routes/api/map-tiles.ts"), "utf8");
  const geo = readFileSync(join(root, "../../routes/api/geocode.ts"), "utf8");
  const nav = readFileSync(join(root, "navigateRoute.ts"), "utf8");
  const here = readFileSync(join(root, "hereRouting.ts"), "utf8");
  const env = readFileSync(join(root, "../../../.env.example"), "utf8");

  assert.match(map, /RouteMapboxGl/);
  assert.match(map, /glFailed/);
  assert.match(gl, /mapbox-gl/);
  assert.match(gl, /data-map-engine="mapbox-gl"/);
  assert.match(gl, /data-follow-puck/);
  assert.match(gl, /shouldRecenterFollow/);
  assert.doesNotMatch(gl, /\/api\/route/);
  assert.doesNotMatch(gl, /leaflet/i);
  assert.match(tiles, /mapboxCatalog/);
  assert.match(tiles, /mapboxPublicToken/);
  assert.match(geo, /mapboxForwardUrl/);
  assert.match(geo, /Nominatim/);
  assert.match(geo, /GEOCODE_UPSTREAM_MS/);
  assert.match(geo, /const GEOCODE_UPSTREAM_MS = 4000/);
  assert.doesNotMatch(nav, /mapbox/i);
  assert.doesNotMatch(here, /mapbox/i);
  assert.match(env, /MAPBOX_ACCESS_TOKEN=/);
  assert.match(env, /VITE_MAPBOX_TOKEN=/);
  assert.match(env, /YOUTUBE_API_KEY/);
  assert.match(env, /Vercel Production \+ Preview/);
  assert.doesNotMatch(env, /browser login|sign in to Mapbox/i);
});

test("Trips header chrome sits above the Mapbox canvas", () => {
  const ui = readFileSync(
    join(root, "../../components/rvtrips/RvTripsApp.tsx"),
    "utf8",
  );
  const gl = readFileSync(
    join(root, "../../components/rvtrips/RouteMapboxGl.tsx"),
    "utf8",
  );
  const css = readFileSync(join(root, "../../styles.css"), "utf8");
  assert.match(ui, /data-trips-chrome/);
  assert.match(ui, /setTool\("dumps"\)/);
  assert.match(ui, /aria-label="Edit trip"/);
  assert.match(gl, /isolate/);
  assert.match(gl, /data-mapbox-canvas-host/);
  assert.match(css, /\[data-trips-chrome\]/);
  assert.match(css, /z-index:\s*40/);
  assert.match(css, /clip-path:\s*inset\(0\)/);
  assert.match(css, /\[data-route-basemap\]/);
});

test("forward geocode URL asks for routable points and entrances, keeps poi types", () => {
  const fwd = new URL(mapboxForwardUrl("Quartzsite RV park", PK));
  assert.equal(fwd.searchParams.get("routing"), "true");
  assert.equal(fwd.searchParams.get("entrances"), "true");
  assert.equal(
    fwd.searchParams.get("types"),
    "address,poi,place,locality,neighborhood,region",
  );
  // Reverse geocoding (current location) is unchanged.
  const rev = new URL(mapboxReverseUrl(-122.33, 47.6, PK));
  assert.equal(rev.searchParams.get("routing"), null);
  assert.equal(rev.searchParams.get("entrances"), null);
});

const CENTER: [number, number] = [-111.5064, 40.6715];

function forwardOne(extra: Record<string, unknown>) {
  return hitsFromMapboxForward(
    {
      features: [
        {
          place_name: "123 Main St, Somewhere, UT",
          center: CENTER,
          place_type: ["address"],
          ...extra,
        },
      ],
    },
    "123 Main St",
  );
}

test("forward hit uses the v5 default routable point instead of center", () => {
  const hits = forwardOne({
    routable_points: {
      points: [
        { name: "default_routable_point", coordinates: [-111.506529, 40.6716] },
      ],
    },
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0]!.lng, -111.506529);
  assert.equal(hits[0]!.lat, 40.6716);
  assert.equal(hits[0]!.label, "123 Main St, Somewhere, UT");
  assert.equal(hits[0]!.kind, "address");

  // Docs name the vehicle point "default" too.
  const named = forwardOne({
    routable_points: { points: [{ name: "default", coordinates: [-111.5, 40.67] }] },
  });
  assert.equal(named[0]!.lng, -111.5);
  assert.equal(named[0]!.lat, 40.67);
});

test("forward hit prefers the default vehicle point over the entrance door", () => {
  const entranceFirst = forwardOne({
    routable_points: {
      points: [
        { name: "entrance", coordinates: [-111.506531, 40.6719] },
        { name: "default", coordinates: [-111.506529, 40.6716] },
      ],
    },
  });
  assert.equal(entranceFirst[0]!.lng, -111.506529);
  assert.equal(entranceFirst[0]!.lat, 40.6716);

  // Entrance is used only when no default / unnamed vehicle point exists.
  const entranceOnly = forwardOne({
    routable_points: {
      points: [{ name: "entrance", coordinates: [-111.506531, 40.6719] }],
    },
  });
  assert.equal(entranceOnly[0]!.lng, -111.506531);
  assert.equal(entranceOnly[0]!.lat, 40.6719);

  // A malformed default falls through to the next usable point.
  const badDefault = forwardOne({
    routable_points: {
      points: [
        { name: "default", coordinates: ["x", null] },
        { name: "entrance", coordinates: [-111.506531, 40.6719] },
      ],
    },
  });
  assert.equal(badDefault[0]!.lng, -111.506531);
  assert.equal(badDefault[0]!.lat, 40.6719);
});

test("forward hit tolerates the flat v6-style routable_points array", () => {
  const hits = forwardOne({
    routable_points: [
      { name: "default", latitude: 40.6716, longitude: -111.506529 },
      { name: "entrance", latitude: 40.6719, longitude: -111.506531 },
    ],
  });
  assert.equal(hits[0]!.lng, -111.506529);
  assert.equal(hits[0]!.lat, 40.6716);
});

test("forward hit falls back to center when routable_points is missing, empty, or malformed", () => {
  const cases: unknown[] = [
    undefined,
    null,
    {},
    { points: null },
    { points: [] },
    [],
    { points: "nope" },
    { points: [null, 42, "x"] },
    { points: [{ name: "default" }] },
    { points: [{ name: "default", coordinates: [-111.5] }] },
    { points: [{ name: "default", coordinates: ["a", "b"] }] },
    { points: [{ name: "default", coordinates: [null, null] }] },
    { points: [{ name: "default", coordinates: [999, 40] }] },
    { points: [{ name: "default", coordinates: [-111, 95] }] },
    "garbage",
  ];
  for (const routable_points of cases) {
    const hits = forwardOne(
      routable_points === undefined ? {} : { routable_points },
    );
    assert.equal(hits.length, 1, JSON.stringify(routable_points));
    assert.equal(hits[0]!.lng, CENTER[0], JSON.stringify(routable_points));
    assert.equal(hits[0]!.lat, CENTER[1], JSON.stringify(routable_points));
  }
});

test("poi hits without routable points keep their center", () => {
  const hits = hitsFromMapboxForward(
    {
      features: [
        {
          place_name: "Quartzsite RV Park, Quartzsite, Arizona",
          center: [-114.22, 33.66],
          place_type: ["poi"],
        },
      ],
    },
    "quartzsite rv park",
  );
  assert.equal(hits[0]!.lng, -114.22);
  assert.equal(hits[0]!.lat, 33.66);
  assert.equal(hits[0]!.kind, "poi");
});

test("reverse geocode keeps the feature center even if routable points are present", () => {
  const rev = hitFromMapboxReverse(
    {
      features: [
        {
          place_name: "Pine St, Seattle",
          center: [-122.33, 47.61],
          place_type: ["address"],
          routable_points: {
            points: [{ name: "default", coordinates: [-122.331, 47.612] }],
          },
        },
      ],
    },
    47.6,
    -122.3,
  );
  assert.ok(rev);
  assert.equal(rev.lng, -122.33);
  assert.equal(rev.lat, 47.61);
  assert.equal(rev.kind, "current");
});
