import type { Feature, MultiPolygon, Polygon } from "geojson";
import type { ParcelSummary } from "./types";

// Towns with address files in public/addresses/, by the ids scripts/addresses.sql gives them.
export const TOWNS = ["boston", "cambridge", "medford", "somerville"];
export const townName = (t: string) => t[0]!.toUpperCase() + t.slice(1);

// The areas the dropdown and home page offer; only the selected one's data loads. `id` is its
// path (/boston).
export const AREAS = [
  {
    id: "camberville",
    name: "Camberville + Medford",
    towns: ["cambridge", "medford", "somerville"],
  },
  { id: "boston", name: "Boston", towns: ["boston"] },
];

// The area a path like /boston names, if any.
export const areaFromPath = (path: string) =>
  AREAS.find((a) => `/${a.id}` === path.replace(/\/$/, ""));

type Bounds = { w: number; s: number; e: number; n: number };

// A census tract or block group from public/addresses/ (see scripts/addresses.sql). `towns`: the
// towns it overlaps.
export type CensusArea = Feature<
  Polygon | MultiPolygon,
  Bounds & { id: string; name: string; towns: string[] }
>;

// One town's outline, from public/addresses/area.json.
export type TownOutline = Feature<Polygon | MultiPolygon, Bounds & { town: string }>;

// [[w, s], [e, n]] around the given towns' outlines.
export function bounds(
  outlines: TownOutline[],
  towns: string[],
): [[number, number], [number, number]] {
  const bs = outlines.filter((o) => towns.includes(o.properties.town)).map((o) => o.properties);
  return [
    [Math.min(...bs.map((b) => b.w)), Math.min(...bs.map((b) => b.s))],
    [Math.max(...bs.map((b) => b.e)), Math.max(...bs.map((b) => b.n))],
  ];
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

// Even-odd ray casting over every ring, so points in holes are outside.
function contains({ properties: b, geometry: g }: CensusArea, x: number, y: number) {
  if (x < b.w || x > b.e || y < b.s || y > b.n) return false;
  const rings = g.type === "Polygon" ? g.coordinates : g.coordinates.flat();
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi! > y !== yj! > y && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!)
        inside = !inside;
    }
  return inside;
}

const dollars = (n: number) => `$${n.toLocaleString("en-US")}`;

// Each area with the median per-person rent of its units (`median`, absent without data), the
// number of units it covers (`count`), and a tooltip `label`.
export function medians(areas: CensusArea[], parcels: ParcelSummary[]): Feature[] {
  return areas.map((f) => {
    const rents = parcels.filter((p) => contains(f, p.lng, p.lat)).flatMap((p) => p.perPerson);
    const m = rents.length ? median(rents) : null;
    const label = m
      ? `${f.properties.name}: median ${dollars(m)}/person (${rents.length} ${rents.length === 1 ? "unit" : "units"})`
      : `${f.properties.name}: no rents yet`;
    return {
      ...f,
      properties: { ...f.properties, count: rents.length, label, ...(m && { median: m }) },
    };
  });
}
