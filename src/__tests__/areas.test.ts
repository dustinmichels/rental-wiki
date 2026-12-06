import { expect, test } from "bun:test";
import { type CensusArea, medians } from "../areas";

// A 10x10 square with a 2x2 hole in the middle.
const square: CensusArea = {
  type: "Feature",
  properties: { id: "a", name: "Tract 1", towns: [], w: 0, s: 0, e: 10, n: 10 },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
      [
        [4, 4],
        [6, 4],
        [6, 6],
        [4, 6],
        [4, 4],
      ],
    ],
  },
};
const parcel = (lng: number, lat: number, perPerson: number[]) => ({
  id: `${lng},${lat}`,
  label: "",
  lat,
  lng,
  units: perPerson.length,
  perPerson,
});

test("median of the latest rents of units inside the area, skipping holes and outside", () => {
  const [f] = medians(
    [square],
    [
      parcel(1, 1, [2000, 3000]),
      parcel(9, 2, [2500, 4100]),
      parcel(5, 5, [9999]), // in the hole
      parcel(11, 5, [9999]), // outside
    ],
  );
  expect(f!.properties).toMatchObject({ median: 2750, count: 4 });
  expect(f!.properties!.label).toBe("Tract 1: median $2,750/person (4 units)");
});

test("an area without rents has no median", () => {
  const [f] = medians([square], [parcel(1, 1, [])]);
  expect(f!.properties!.median).toBeUndefined();
  expect(f!.properties!.label).toBe("Tract 1: no rents yet");
});
