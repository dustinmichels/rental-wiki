import type { Feature } from "geojson";
import type { Area } from "./areas";
import type { Place } from "./types";

type Row = Omit<Place, "pos"> & { lat: number; lng: number };
type Entry = Place & { lo: number; hi: number; street: string[]; place: string[] };

// Assessor data uses USPS abbreviations; also index the full word so "8 willow avenue" matches.
const FULL: Record<string, string> = {
  ave: "avenue",
  st: "street",
  av: "avenue",
  rd: "road",
  pl: "place",
  ter: "terrace",
  terr: "terrace",
  ct: "court",
  dr: "drive",
  ln: "lane",
  sq: "square",
  pkwy: "parkway",
  pk: "park",
  cir: "circle",
  blvd: "boulevard",
  hwy: "highway",
};

const words = (s: string) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

export function index(rows: Row[]): Entry[] {
  return rows.map(({ lat, lng, ...row }) => {
    // House numbers look like "8", "375A" or "8-12" (a building spanning several numbers).
    const [num = "", rest = ""] = row.label.split(/ (.*)/);
    const [lo = 0, hi = lo] = num.split("-").map((n) => parseInt(n, 10));
    const [street = "", place = ""] = rest.split(/, (.*)/);
    const ws = words(street);
    return {
      ...row,
      pos: { lat, lng },
      lo,
      hi,
      street: [...ws, ...ws.flatMap((w) => FULL[w] ?? [])],
      place: words(place),
    };
  });
}

// Only queries starting with a house number.
export function match(entries: Entry[], q: string, limit: number): Place[] {
  const [num, ...rest] = words(q);
  const n = parseInt(num ?? "", 10);
  if (!(n > 0) || !rest.length) return [];
  const hits = entries.flatMap((e) => {
    if (e.lo > n || n > e.hi) return [];
    // Words found only in the town name rank lower: "30 medford st" wants Medford St.
    let townOnly = 0;
    for (const t of rest) {
      if (e.street.some((w) => w.startsWith(t))) continue;
      if (!e.place.some((w) => w.startsWith(t))) return [];
      townOnly++;
    }
    return [{ e, rank: townOnly * 2 + Number(e.lo !== e.hi) }]; // then exact numbers before ranges
  });
  return hits
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ e }) => e);
}

// MassGIS parcels, one file per town, built by scripts/addresses.sql. Each file loads on first use.
type Town = { town: string; places: string[] };
const files = new Map<string, Promise<unknown>>();

function load<J, T>(path: string, parse: (json: J) => T): Promise<T> {
  let file = files.get(path);
  if (!file) {
    file = fetch(`${import.meta.env.BASE_URL}addresses/${path}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${path} ${res.status}`))))
      .then(parse);
    file.catch(() => files.delete(path)); // retry on the next keystroke
    files.set(path, file);
  }
  return file as Promise<T>;
}

// Calls onResults again as each town's file arrives, so the small towns don't wait for Boston.
export async function searchAddresses(
  q: string,
  limit: number,
  onResults: (places: Place[]) => void,
): Promise<void> {
  const towns = await load("index.json", (json: Town[]) => json);
  // Only text after a comma narrows by town: "8 Cambridge St" exists in several towns.
  const where = words(q.split(",").slice(1).join(" "));
  const named = towns.filter((t) =>
    words(t.places.join(" ")).some((p) => where.some((w) => p.startsWith(w))),
  );
  const found: Entry[][] = [];
  await Promise.all(
    (named.length ? named : towns).map(async ({ town }, i) => {
      found[i] = await load(`${town}.json`, index);
      onResults(match(found.flat(), q, limit)); // flat() skips towns still loading
    }),
  );
}

// Every parcel in every town, for the map.
export async function allPlaces(): Promise<Place[]> {
  const towns = await load("index.json", (json: Town[]) => json);
  return (await Promise.all(towns.map(({ town }) => load(`${town}.json`, index)))).flat();
}

// Every parcel outline in every town (GeoJSON features with an `id` property), for the map.
export async function allOutlines(): Promise<Feature[]> {
  const towns = await load("index.json", (json: Town[]) => json);
  const files = towns.map(({ town }) => load(`${town}-parcels.json`, (f: Feature[]) => f));
  return (await Promise.all(files)).flat();
}

// Census tracts or block groups around the towns, for the zoomed-out map.
export const censusAreas = (level: "tracts" | "blockgroups") =>
  load(`${level}.json`, (f: Area[]) => f);
