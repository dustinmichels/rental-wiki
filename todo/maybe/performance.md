# Performance ideas

## Shrink `boston.json` (16 MB raw, 2.7 MB gzipped)

The biggest download. App.vue's idle prefetch pulls it on every visit. Options, smallest first:

- Don't prefetch Boston while idle (one line in `App.vue`). It still loads on search, so the
  first search without a town after the comma is slower.
- Write each parcel's unit list once per parcel instead of once per address row: big condo
  buildings repeat it on every address. Changes `scripts/addresses.sql` and the `Place` type.
- Split Boston into one file per neighborhood. `index.json` already maps place names to files,
  but a search without a comma would still load them all.

## `?parcel=` links load every town

`openParcel` in `App.vue` looks the id up in `allPlaces()`, so a shared link downloads all four
address files first. The `LOC_ID` encodes a point inside the parcel (`F_<x>_<y>`, EPSG:2249), so a
bounding box per town in `index.json` would let it load just one town.

## Stable building styles across rebuilds

`mode(STYLE)` in `scripts/addresses.sql` breaks ties randomly, so every rebuild rewrites some
styles in the committed address files (~1,800 changed lines in `cambridge.json` last time). Break
ties deterministically, e.g. most common, then alphabetical.

## Boston unit counts

`max(UNITS)` can undercount: 1000 Centre St, Jamaica Plain says 3 units but lists 15 unit
numbers. Taking the larger of `max(UNITS)` and the distinct unit-number count fixes it, but also
changes Cambridge counts; spot-check a few buildings first.

## Are tiles served compressed?

Tiles in `public/addresses/parcels/` are stored uncompressed (up to ~180 KB each). After a
deploy, check whether Cloudflare compresses them:

```sh
curl -sI -H 'Accept-Encoding: br, gzip' https://rentwiki.org/addresses/parcels/15/9905/12127.pbf
```

## Starting view

At zoom 11.5 Medford is mostly off-screen. Try zoom 11, or fit to `area.json`'s bounds on load.

## Not worth it yet

Tiles for more zoom levels, a PMTiles file in R2, Turnstile.
