/**
 * Mapbox is the Trips *visual* layer (basemap + optional geocode).
 * Truck clearance stays HERE; cheap fallback stays OSRM.
 * Never a Directions / router swap.
 */

export type MapboxStyleId = "streets" | "satellite";

export type MapboxGeoHit = {
  label: string;
  lat: number;
  lng: number;
  kind: string;
};

export const MAPBOX_ATTRIBUTION = "© Mapbox © OpenStreetMap";
/** Classic streets — kept for the raster (Static Tiles) fallback only. */
export const MAPBOX_STYLE_STREETS = "mapbox://styles/mapbox/streets-v12";
/**
 * GL streets view. Billed per GL JS map load exactly like streets-v12
 * (a map load includes unlimited vector/raster tile requests). The Static
 * Tiles API cannot render Standard, so the raster path stays streets-v12.
 */
export const MAPBOX_STYLE_STANDARD = "mapbox://styles/mapbox/standard";
export const MAPBOX_STYLE_SATELLITE =
  "mapbox://styles/mapbox/satellite-streets-v12";
export const MAPBOX_RASTER_STYLE_STREETS = "mapbox/streets-v12";
export const MAPBOX_RASTER_STYLE_SATELLITE = "mapbox/satellite-streets-v12";

export function readMapboxToken(
  env: Record<string, string | undefined> = process.env,
): string {
  return (
    env.MAPBOX_ACCESS_TOKEN?.trim() ||
    env.VITE_MAPBOX_TOKEN?.trim() ||
    ""
  );
}

export function isMapboxPublicToken(token: string): boolean {
  return token.startsWith("pk.");
}

export function mapboxPublicToken(
  env: Record<string, string | undefined> = process.env,
): string {
  const token = readMapboxToken(env);
  return isMapboxPublicToken(token) ? token : "";
}

export function mapboxStyleUrl(style: MapboxStyleId): string {
  return style === "satellite" ? MAPBOX_STYLE_SATELLITE : MAPBOX_STYLE_STANDARD;
}

/** Only the GL streets view is Standard; satellite stays satellite-streets-v12. */
export function isStandardStyle(style: MapboxStyleId): boolean {
  return mapboxStyleUrl(style) === MAPBOX_STYLE_STANDARD;
}

export type MapboxLightPreset = "day" | "night";

export function standardLightPreset(theme: "light" | "dark"): MapboxLightPreset {
  return theme === "dark" ? "night" : "day";
}

/**
 * Standard `basemap` config. Restrained look: no POI clutter, faded theme.
 * `showIndoor` stays false on purpose — indoor airport tiles are a
 * separately billed Mapbox product; everything else rides the map load.
 */
export function mapboxStandardConfig(
  theme: "light" | "dark",
): Record<string, string | boolean> {
  return {
    lightPreset: standardLightPreset(theme),
    theme: "faded",
    showPointOfInterestLabels: false,
    showIndoor: false,
  };
}

export function mapboxRasterTemplate(
  token: string,
  style: MapboxStyleId = "streets",
): string {
  const id =
    style === "satellite"
      ? MAPBOX_RASTER_STYLE_SATELLITE
      : MAPBOX_RASTER_STYLE_STREETS;
  return `https://api.mapbox.com/styles/v1/${id}/tiles/256/{z}/{x}/{y}?access_token=${encodeURIComponent(token)}`;
}

export function fillMapboxRasterTile(
  template: string,
  z: number,
  x: number,
  y: number,
): string {
  return template
    .replaceAll("{z}", String(z))
    .replaceAll("{x}", String(x))
    .replaceAll("{y}", String(y));
}

export function mapboxForwardUrl(q: string, token: string): string {
  const path = encodeURIComponent(q);
  const url = new URL(
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${path}.json`,
  );
  url.searchParams.set("access_token", token);
  url.searchParams.set("autocomplete", "true");
  url.searchParams.set("limit", "6");
  url.searchParams.set("country", "us,ca");
  url.searchParams.set(
    "types",
    "address,poi,place,locality,neighborhood,region",
  );
  // Ask for Mapbox routable points so a hit can land on the road access
  // instead of the rooftop/parcel center. `routing=true` adds the `default`
  // vehicle stopping point; `entrances=true` (public preview) adds the
  // building-door `entrance` point. Both are address-only metadata and do not
  // change which results (including `poi`) come back. Reverse stays as-is.
  url.searchParams.set("routing", "true");
  url.searchParams.set("entrances", "true");
  return url.toString();
}

export function mapboxReverseUrl(
  lng: number,
  lat: number,
  token: string,
): string {
  const path = `${lng},${lat}`;
  const url = new URL(
    `https://api.mapbox.com/geocoding/v5/mapbox.places/${path}.json`,
  );
  url.searchParams.set("access_token", token);
  url.searchParams.set("limit", "1");
  return url.toString();
}

/** Geocoding v5 routable point: `coordinates` is [lng, lat]; `name` is optional. */
type MapboxRoutablePoint = {
  name?: string;
  coordinates?: unknown;
};

/**
 * Geocoding v5 shape: `{ points: [{ name?, coordinates: [lng, lat] }] }`,
 * with `points: null` when Mapbox could not determine any. (The flat
 * `[{ name, latitude, longitude }]` array is the v6 shape; tolerated below.)
 */
type MapboxRoutablePoints =
  | { points?: MapboxRoutablePoint[] | null }
  | MapboxRoutablePoint[]
  | null;

type MapboxFeature = {
  place_name?: string;
  text?: string;
  center?: [number, number];
  place_type?: string[];
  routable_points?: MapboxRoutablePoints;
};

function validLngLat(lng: unknown, lat: unknown): [number, number] | null {
  if (lng == null || lat == null || lng === "" || lat === "") return null;
  const x = Number(lng);
  const y = Number(lat);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x < -180 || x > 180 || y < -90 || y > 90) return null;
  return [x, y];
}

function routablePointLngLat(p: unknown): [number, number] | null {
  if (!p || typeof p !== "object") return null;
  const row = p as MapboxRoutablePoint & { longitude?: unknown; latitude?: unknown };
  if (Array.isArray(row.coordinates)) {
    return validLngLat(row.coordinates[0], row.coordinates[1]);
  }
  return validLngLat(row.longitude, row.latitude);
}

function routablePointName(p: unknown): string {
  const name = (p as MapboxRoutablePoint | null)?.name;
  return typeof name === "string" ? name.trim().toLowerCase() : "";
}

/**
 * Pick the vehicle arrival point for an RV driving to this hit.
 * Order: `default` (v5 fixtures call it `default_routable_point`) — Mapbox's
 * "best navigable vehicle stopping location" on the road the address fronts —
 * then any unnamed legacy point, then `entrance` (the building door, which can
 * sit off the road and is meant for the walking leg), then `center`.
 * Returns null when nothing usable is present so the caller keeps `center`.
 */
function routableArrivalLngLat(
  routable: MapboxRoutablePoints | undefined,
): [number, number] | null {
  if (!routable) return null;
  const list: unknown = Array.isArray(routable)
    ? routable
    : (routable as { points?: unknown }).points;
  if (!Array.isArray(list) || list.length === 0) return null;

  let unnamed: [number, number] | null = null;
  let entrance: [number, number] | null = null;
  for (const p of list) {
    const ll = routablePointLngLat(p);
    if (!ll) continue;
    const name = routablePointName(p);
    if (name === "default" || name === "default_routable_point") return ll;
    if (name.includes("entrance")) {
      entrance ??= ll;
    } else if (!name) {
      unnamed ??= ll;
    }
  }
  return unnamed ?? entrance;
}

function hitFromFeature(
  row: MapboxFeature,
  fallback: string,
  preferRoutable = false,
): MapboxGeoHit | null {
  const center = row.center;
  if (!center || center.length < 2) return null;
  let lng = Number(center[0]);
  let lat = Number(center[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (preferRoutable) {
    const arrival = routableArrivalLngLat(row.routable_points);
    if (arrival) {
      lng = arrival[0];
      lat = arrival[1];
    }
  }
  const label = String(row.place_name || row.text || fallback).trim();
  if (!label) return null;
  return {
    label,
    lat,
    lng,
    kind: String(row.place_type?.[0] || "place"),
  };
}

export function hitsFromMapboxForward(
  json: unknown,
  q: string,
): MapboxGeoHit[] {
  const features = (json as { features?: MapboxFeature[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const hits: MapboxGeoHit[] = [];
  for (const row of features) {
    const hit = hitFromFeature(row, q, true);
    if (hit) hits.push(hit);
  }
  return hits;
}

export function hitFromMapboxReverse(
  json: unknown,
  lat: number,
  lng: number,
): MapboxGeoHit | null {
  const features = (json as { features?: MapboxFeature[] } | null)?.features;
  const first = Array.isArray(features) ? features[0] : undefined;
  if (!first) return null;
  const hit = hitFromFeature(first, "Current location");
  if (!hit) return null;
  return {
    ...hit,
    lat: Number.isFinite(hit.lat) ? hit.lat : lat,
    lng: Number.isFinite(hit.lng) ? hit.lng : lng,
    kind: "current",
  };
}
