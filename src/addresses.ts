import type { CensusArea, TownOutline } from "./areas";
import type { Place } from "./types";

type Row = Omit<Place, "pos"> & { lat: number; lng: number };
type Entry = Place & { lo: number; hi: number; street: string[]; place: string[] };

// Assessor data uses USPS abbreviations; also index the full word so "8 willow avenue" matches.
// "St" is also Saint, spelled either way: "St John St" in Boston, "Saint Johns Rd" in Cambridge.
const FULL: Record<string, string | string[]> = {
  ave: "avenue",
  st: ["street", "saint"],
  saint: "st",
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

// Indexes in slices, yielding between them: Boston's ~100k rows would otherwise block input for
// one long task (~0.1 s on a laptop, several times that on a phone).
async function indexInSlices(rows: Row[]): Promise<Entry[]> {
  const out: Entry[] = [];
  for (let i = 0; i < rows.length; i += 4000) {
    if (i) await new Promise((r) => setTimeout(r));
    out.push(...index(rows.slice(i, i + 4000)));
  }
  return out;
}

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
  // Pasted addresses end in "MA 02130"; labels have neither. The first word stays: "10 ma" is Mass Ave.
  const [num, ...rest] = words(q).filter(
    (w, i) => i < 2 || !(w === "ma" || w === "massachusetts" || /^\d{5}$/.test(w)),
  );
  const n = parseInt(num ?? "", 10);
  if (!(n > 0) || !rest.length) return [];
  const hits = entries.flatMap((e) => {
    if (e.lo > n || n > e.hi) return [];
    // Words found only in the town name rank lower: "30 medford st" wants Medford St.
    // Then prefix-only matches: "15 st john st" wants St John St over Johnson St.
    let townOnly = 0;
    let partial = 0;
    for (const t of rest) {
      if (e.street.includes(t)) continue;
      if (e.street.some((w) => w.startsWith(t))) {
        partial++;
        continue;
      }
      if (!e.place.some((w) => w.startsWith(t))) return [];
      townOnly++;
    }
    // then exact numbers before ranges
    return [{ e, rank: townOnly * 100 + partial * 2 + Number(e.lo !== e.hi) }];
  });
  return hits
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ e }) => e);
}

// MassGIS parcels, one file per town, built by scripts/addresses.sql. Each file loads on first use.
type Town = { town: string; places: string[] };
const files = new Map<string, Promise<unknown>>();

function load<J, T>(path: string, parse: (json: J) => T | Promise<T>): Promise<T> {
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
// Searches only `towns`, the selected area.
export async function searchAddresses(
  q: string,
  limit: number,
  towns: string[],
  onResults: (places: Place[]) => void,
): Promise<void> {
  const files = (await load("index.json", (json: Town[]) => json)).filter((t) =>
    towns.includes(t.town),
  );
  // Only text after a comma narrows by town: "8 Cambridge St" exists in several towns.
  const where = words(q.split(",").slice(1).join(" "));
  const named = files.filter((t) =>
    words(t.places.join(" ")).some((p) => where.some((w) => p.startsWith(w))),
  );
  const found: Entry[][] = [];
  await Promise.all(
    (named.length ? named : files).map(async ({ town }, i) => {
      found[i] = await load(`${town}.json`, indexInSlices);
      onResults(match(found.flat(), q, limit)); // flat() skips towns still loading
    }),
  );
}

// Every parcel in the given towns.
export const places = async (towns: string[]): Promise<Place[]> =>
  (await Promise.all(towns.map((t) => load(`${t}.json`, indexInSlices)))).flat();

// Census tracts or block groups around the towns, for the zoomed-out map.
export const censusAreas = (level: "tracts" | "blockgroups") =>
  load(`${level}.json`, (f: CensusArea[]) => f);

// Each town's outline, for the border around the selected area.
export const townOutlines = () => load("area.json", (f: TownOutline[]) => f);
