# rental-wiki

A wiki for rents. Find your building on the map (Somerville, Cambridge, Medford, Boston), add your unit,
and log what you pay month by month in a small spreadsheet. There are no accounts. Anyone can add
data; whoever added a unit or rent can change or delete it from the same browser for 24 hours.
Anyone else (or anyone after that) can edit it with the pencil button, but must leave a note saying
why; edited rows have a history button showing every change and note. Nothing is deleted, only
hidden, and every write is recorded in the `edits` table.

- **Buildings** are MassGIS assessor parcels. The assessor only splits a building into units for
  condos (one record per unit, sometimes with the unit number). Rentals like a three-family are one
  record, so renters add their own units ("2", "3R"). Known condo unit numbers are offered as
  one-click suggestions.
- **Rents** are one amount per unit per start date (`2025-09-01: $3,000`,
  `2026-09-01: $3,010`). The table shows the change from the previous row.
- **Managed by**: pick an existing management company, add a new one (name and office address),
  or tick "individual landlord". Individual landlords get no profile and no personal details.
  Each company has a profile page listing its buildings.
- **Export**: every visible rent as CSV or GeoJSON points (`/api/export/csv`, `/api/export/geojson`),
  linked from the app.

## Stack

Vue frontend (`src/`) + Hono API (`worker/`) in one Vite project, deployed as a single Cloudflare
Worker via `@cloudflare/vite-plugin`:

- **Static site**: Vite's client build, served as Worker static assets (SPA fallback).
- **API**: `/api/*`, handled by the Worker in `worker/index.ts`. No login.
- **Database**: Cloudflare D1 (`rental-wiki`), accessed with Drizzle. Migrations live in `drizzle/`.
- **Map**: MapLibre GL with OpenFreeMap vector tiles. Zoomed out, 2020 Census tracts (below
  zoom 13) and block groups (13 to 15) are shaded by the median per-person rent (each unit's latest
  rent divided by its bedrooms, studio = 1) of the units inside them, recomputed in the browser
  whenever rents change. Parcel outlines show from zoom 15; buildings with data get a light fill.
  Address search uses the local assessor data only (see [Address data](#address-data)).
  An **Area** dropdown (Camberville + Medford, the default, or Boston, kept in the URL as
  `?area=boston`) picks which towns the map, search, unit list and charts cover; only that area's
  address files load, so Boston's 15 MB file loads only in the Boston area.

Config lives in `wrangler.jsonc`. Everything fits Cloudflare's free plans.

## Local development

```sh
bun install
bun run db:migrate:local   # once, and after each new migration
bun run dev                # one Vite server: Vue app + Worker (workerd, local D1)
bun test                   # address search and area median tests
```

## Deploying

```sh
bunx wrangler d1 create rental-wiki   # once; paste the database_id into wrangler.jsonc
bunx wrangler secret put IP_SALT      # once; any long random string, e.g. `openssl rand -hex 32`
bunx wrangler secret put ADMIN_TOKEN  # once; the password for /admin
bun run types
bun run db:migrate:remote
bun run deploy
```

`IP_SALT` keys the HMAC that turns client IPs into the `edits.ip` hashes; writes fail without it.
Locally it comes from `.dev.vars` (`IP_SALT=...`, not committed).

`/admin` lists every edit, newest first, with a button that reverts it (hides what it added,
unhides what it deleted, or restores the old values). It asks for `ADMIN_TOKEN` (also in
`.dev.vars` locally); without that secret the admin API refuses every request.

Anyone with the URL can add data. Writes are limited to 30 a minute per IP (the `WRITE_LIMIT`
binding in `wrangler.jsonc`); there is no bot check yet, see `todo.md`. On `/admin`, filtering by
an IP hash shows a "revert all" button that undoes everything from that IP, newest first.

## Changing the schema

```sh
# edit worker/db/schema.ts
bun run db:generate        # writes a new SQL file to drizzle/
bun run db:migrate:local
bun run db:migrate:remote  # before or together with the deploy that needs it
```

After editing `wrangler.jsonc`, run `bun run types` to regenerate `worker-configuration.d.ts`.

## Address data

`public/addresses/` (committed) lists every assessed address in Boston, Cambridge, Medford and
Somerville: its label, parcel id (`LOC_ID`, also the building's id in the database), a point inside
the parcel, the building style, and the assessor's unit count and unit numbers when known. One JSON
file per town and `index.json`; search loads a town of the selected area on first use. Boston
labels end with the neighborhood ("…, Dorchester, Boston"). `parcels/{z}/{x}/{y}.pbf` holds the
parcel outlines as uncompressed vector tiles at zoom 15 only (layer `parcels`, properties `id`,
`label` and `town`); the map fetches just the tiles in view. Plain tile files rather than one
PMTiles file: Workers static assets ignore HTTP `Range` requests. `tracts.json` and
`blockgroups.json` hold the 2020 Census tracts and block groups that touch the towns (GeoJSON
features with `id` = `GEOID20`, `name`, the `towns` they overlap, and a bounding box).
`area.json` holds each town's outline and bounding box, for the area border and framing.

It is built from MassGIS data, which is not committed (`data/` is gitignored):

- About the dataset: <https://www.mass.gov/info-details/massgis-data-property-tax-parcels>
- Download by town: <https://massgis.maps.arcgis.com/apps/instant/basic/index.html?appid=bbec3e3efc7d44f08eca4120bccf8bb7>
- Census tracts and block groups: MassGIS's statewide 2020 Census boundaries
  (<https://www.mass.gov/info-details/massgis-data-2020-us-census>), downloaded as
  [`CENSUS2020_BLK_BG_TRCT.zip`](https://s3.us-east-1.amazonaws.com/download.massgis.digital.mass.gov/shapefiles/census2020/CENSUS2020_BLK_BG_TRCT.zip).
  The blocks' `TOWN` column picks the tracts and block groups in the towns.
- Master Address Data (MAD) Basic Address Points, one zip per town (e.g. `AddressPts_M274.zip`):
  about <https://www.mass.gov/info-details/massgis-data-master-address-data-basic-address-points>,
  download by town <https://massgis.maps.arcgis.com/apps/instant/basic/index.html?appid=02345b786d8645bd8273033eefc78ac8>
  (direct links: `https://s3.us-east-1.amazonaws.com/download.massgis.digital.mass.gov/shapefiles/mad/town_exports/addr_pts/AddressPts_M<town id>.zip`).
  Each point carries the `LOC_ID` of its parcel. They add the door numbers the assessor omits
  (it lists the 74-76 Dane St two-family only as 74), as extra addresses for the same parcel.
  MassGIS has no address points for Boston.

To rebuild, run `bun run data` to download every input into a fresh `data/` (needs `curl`), then
`bun run addresses` (needs `duckdb`: `mise install` sets up the pinned version; and `tippecanoe`:
`brew install tippecanoe`). Only the `…Assess_….dbf` table and the
`…TaxPar_….shp` outlines inside each town's parcel zip are used. If a newer parcel year comes down
(the file names contain it, e.g. `CY25_FY25`), update its `st_read` paths
in `scripts/addresses.sql`. To add a town, add `st_read` blocks and a `COPY` line for its files
there, add it to the census `TOWN IN (…)` list, widen `inArea` in `worker/index.ts` if it lies
outside the current box, and widen the parcel source's `bounds` in `src/components/MapView.vue`.
