import type { Feature, MultiPolygon, Polygon } from "geojson";
import type { ParcelSummary } from "./types";

// A census tract or block group from public/addresses/ (see scripts/addresses.sql).
export type Area = Feature<
  Polygon | MultiPolygon,
  { id: string; name: string; w: number; s: number; e: number; n: number }
>;

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

// Even-odd ray casting over every ring, so points in holes are outside.
function contains({ properties: b, geometry: g }: Area, x: number, y: number) {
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
export function medians(areas: Area[], parcels: ParcelSummary[]): Feature[] {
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
