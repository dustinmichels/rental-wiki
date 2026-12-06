import { beforeEach, expect, test } from "bun:test";
import { searchAddresses } from "../addresses";
import { TOWNS } from "../areas";
import type { Place } from "../types";

// Serve the generated files from public/addresses/ and record which ones were requested.
const dir = `${import.meta.dir}/../../public/addresses/`;
let requested: string[] = [];
globalThis.fetch = (async (url: string) => {
  const file = String(url).split("addresses/")[1]!;
  requested.push(file);
  return new Response(Bun.file(dir + file));
}) as typeof fetch;
beforeEach(() => (requested = []));

async function labels(q: string, towns = TOWNS) {
  let found: string[] = [];
  await searchAddresses(q, 5, towns, (places) => (found = places.map((p) => p.label)));
  return found;
}

// Runs first: later tests load every town, and loaded files are cached.
test("a town after the comma limits the search to that town", async () => {
  expect((await labels("30 medford st, medf"))[0]).toBe("30 Medford St, Medford");
  expect(requested.filter((f) => f !== "index.json")).toEqual(["medford.json"]);
});

test("only the selected area's towns are searched", async () => {
  expect(await labels("30 medford st", ["somerville"])).toEqual(["30 Medford St, Somerville"]);
  expect(requested).toEqual(["somerville.json"]);
});

test("a Boston neighborhood after the comma searches only Boston", async () => {
  expect((await labels("1000 centre st, jamaica"))[0]).toBe(
    "1000 Centre St, Jamaica Plain, Boston",
  );
  expect(requested.filter((f) => f !== "index.json")).toEqual(["boston.json"]);
});

test("finds a house number OSM lacks, however the street is spelled", async () => {
  for (const q of ["8 willow ave, somerville", "8 Willow Avenue", "8 willow av"])
    expect(await labels(q)).toContain("8 Willow Ave, Somerville");
});

test("a pasted address with state and ZIP still matches", async () => {
  expect((await labels("15 St John St, Boston, MA 02130"))[0]).toBe(
    "15 St John St, Jamaica Plain, Boston",
  );
});

test("Saint and St match each other", async () => {
  expect((await labels("15 saint john st"))[0]).toBe("15 St John St, Jamaica Plain, Boston");
  expect(await labels("1 st johns rd")).toContain("1 Saint Johns Rd, Cambridge");
});

test("a number inside a range matches the building", async () => {
  expect(await labels("5 gray st, cambridge")).toContain("1-11 Gray St, Cambridge");
});

test("finds a door number the assessor leaves out, on its building's parcel", async () => {
  let found: Place[] = [];
  await searchAddresses("76 dane st, somerville", 1, TOWNS, (places) => (found = places));
  expect(found[0]).toMatchObject({ label: "76 Dane St, Somerville", id: "F_763185_2963479" });
});

test("exact numbers rank before ranges", async () => {
  // "25-27 Gray St" sorts first alphabetically.
  expect(await labels("26 gray st, cambridge")).toEqual([
    "26 Gray St, Cambridge",
    "25-27 Gray St, Cambridge",
  ]);
});

test("no house number or no street: no match", async () => {
  expect(await labels("willow ave")).toEqual([]);
  expect(await labels("8")).toEqual([]);
});

test("a town name before the comma is a street, so every town is searched", async () => {
  const found = await labels("30 medford st");
  expect(found).toContain("30 Medford St, Somerville");
  expect(found).toContain("30 Medford St, Medford");
});

test("results carry the parcel id and the assessor's units", async () => {
  let found: Place[] = [];
  await searchAddresses("57 hurley st, cambridge", 1, TOWNS, (places) => (found = places));
  expect(found[0]).toMatchObject({ id: "F_769812_2959513", units: ["1", "2", "3"], count: 3 });
});
