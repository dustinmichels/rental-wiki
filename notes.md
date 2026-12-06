# Notes

## Before adding Boston: serve parcel outlines as vector tiles

At zoom 15 the map loads every town's `<town>-parcels.json` in full (`allOutlines()` in
`src/addresses.ts`) and MapLibre tiles all of them in the browser. For the three current towns
that is about 45k polygons: 9.6 MB raw, about 1 MB brotli. Each town adds roughly another
300–350 KB compressed, and Boston's parcel zip is about 7x Somerville's, so the download and
in-browser tiling grow with every town.

Before adding Boston, build the outlines into one PMTiles file instead:

- In `scripts/addresses.sql`, write the outlines as one GeoJSON file (features with `id` = `LOC_ID`).
- Build tiles with `tippecanoe` (e.g. `-zg` or a fixed range starting at zoom 15, keep the `id`
  property). Serve the `.pmtiles` file as a static asset.
- In `MapView.vue`, replace the `all-parcels` GeoJSON source with a vector source via the
  `pmtiles` protocol. The browser then fetches only the outlines in view.
- Hover labels currently come from joining outlines to `allPlaces()` (`labels` map in
  `loadAllParcels`). Either keep that join (address files still load for search), or put the
  label into the tiles.

The address files (`<town>.json`) can stay as they are: they load one town at a time for search,
and a full scan of all towns takes under 1 ms per keystroke.
