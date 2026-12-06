-- Builds public/addresses/<town>.json and public/addresses/index.json from MassGIS Level 3
-- assessor tables in data/ (see README): one row per address, with its parcel. Also writes
-- data/parcels.geojson, which `bun run addresses` then cuts into map tiles. Run from the repo
-- root: bun run addresses
LOAD spatial;

CREATE TEMP MACRO title(s) AS list_aggregate(
  list_transform(regexp_split_to_array(lower(trim(s)), '\s+'), lambda w: upper(w[1]) || w[2:]),
  'string_agg', ' ');

-- `place` ends each label. Use the town name: the CITY column is full of typos. Except in Boston,
-- where CITY is the neighborhood, worth keeping since street names repeat across neighborhoods:
-- "1 Main St, Charlestown, Boston". A few Boston rows name a neighboring town; they get "Boston".
CREATE TEMP TABLE raw AS
SELECT LOC_ID, ADDR_NUM, FULL_STR, STYLE, LOCATION, UNITS, 'cambridge' AS town, 'Cambridge' AS place
FROM st_read('/vsizip/data/L3_SHP_M049_CAMBRIDGE.zip/L3_SHP_M049_Cambridge/M049Assess_CY26_FY27.dbf')
UNION ALL
SELECT LOC_ID, ADDR_NUM, FULL_STR, STYLE, LOCATION, UNITS, 'medford', 'Medford'
FROM st_read('/vsizip/data/L3_SHP_M176_MEDFORD.zip/L3_SHP_M176_Medford/M176Assess_CY26_FY26.dbf')
UNION ALL
SELECT LOC_ID, ADDR_NUM, FULL_STR, STYLE, LOCATION, UNITS, 'somerville', 'Somerville'
FROM st_read('/vsizip/data/L3_SHP_M274_SOMERVILLE.zip/L3_SHP_M274_Somerville/M274Assess_CY25_FY25.dbf')
UNION ALL
SELECT LOC_ID, ADDR_NUM, FULL_STR, STYLE, LOCATION, UNITS, 'boston',
  CASE WHEN CITY IN ('BOSTON', 'BROOKLINE', 'DEDHAM', 'NEWTON') THEN 'Boston'
    ELSE title(CITY) || ', Boston' END
FROM st_read('/vsizip/data/L3_SHP_M035_BOSTON.zip/L3_SHP_M035_Boston/M035Assess_CY22_FY23.dbf');

-- LOC_ID is "F_<x>_<y>": a point inside the parcel in Mass. State Plane feet (EPSG:2249). It is the
-- parcel id the app stores rents under. A parcel has one assessor row, or one per condo unit (plus
-- sometimes a master row); LOCATION holds the unit number when the town fills it in.
CREATE TEMP TABLE parcels AS
SELECT
  LOC_ID,
  mode(nullif(trim(STYLE), '')) AS style,
  list(DISTINCT trim(LOCATION) ORDER BY trim(LOCATION)) FILTER (trim(LOCATION) <> '') AS units,
  -- UNITS (dwelling units) is filled in by Cambridge; otherwise count unit numbers, else condo rows.
  coalesce(nullif(max(UNITS), 0), nullif(count(DISTINCT nullif(trim(LOCATION), '')), 0),
    CASE WHEN count(*) > 1 THEN count(*) END) AS count
FROM raw
GROUP BY LOC_ID;

-- MassGIS Master Address Data points, which carry the LOC_ID of the parcel they sit in. They add
-- the door numbers the assessor leaves out: it lists the 74-76 Dane St two-family only as 74.
-- MassGIS has no address points for Boston, which keeps its own.
CREATE TEMP TABLE points AS
SELECT * EXCLUDE (TOWN), 'cambridge' AS town, 'Cambridge' AS place
FROM st_read('/vsizip/data/AddressPts_M049.zip/AddressPts_M049.shp')
UNION ALL BY NAME
SELECT * EXCLUDE (TOWN), 'medford' AS town, 'Medford' AS place
FROM st_read('/vsizip/data/AddressPts_M176.zip/AddressPts_M176.shp')
UNION ALL BY NAME
SELECT * EXCLUDE (TOWN), 'somerville' AS town, 'Somerville' AS place
FROM st_read('/vsizip/data/AddressPts_M274.zip/AddressPts_M274.shp');

CREATE TEMP TABLE labels AS
-- Some towns (Boston) write ranges as "210 216"; the app expects "210-216".
SELECT town, place, LOC_ID, false AS alias, regexp_replace(trim(ADDR_NUM), '\s+', '-', 'g') AS num,
  FULL_STR AS street
FROM raw
WHERE regexp_matches(trim(ADDR_NUM), '^[1-9]') AND trim(FULL_STR) <> ''
UNION ALL
SELECT town, place, LOC_ID, true, trim(ADDR_NUM),
  concat_ws(' ', PRE_MOD, PRE_DIR, PRE_TYPE, BASE, USPS_TYPE, POST_DIR, POST_MOD)
FROM points p
WHERE regexp_matches(trim(ADDR_NUM), '^[1-9]') AND BASE IS NOT NULL
  AND LOC_ID IN (SELECT LOC_ID FROM parcels)
  -- Skip addresses the assessor already has, spelled differently ("78 Alexander Av").
  AND NOT EXISTS (SELECT 1 FROM raw r WHERE r.LOC_ID = p.LOC_ID
    AND regexp_replace(trim(r.ADDR_NUM), '\s+', '-', 'g') = trim(p.ADDR_NUM)
    AND contains(upper(r.FULL_STR), upper(p.BASE)));

CREATE TEMP TABLE addresses AS
SELECT
  town,
  num || ' ' || title(street) || ', ' || place AS label,
  LOC_ID,
  bool_and(alias) AS alias,
  round(ST_Y(any_value(pt)), 5) AS lat,
  round(ST_X(any_value(pt)), 5) AS lng
FROM (
  SELECT *, ST_Transform(
    ST_Point(split_part(LOC_ID, '_', 2)::DOUBLE, split_part(LOC_ID, '_', 3)::DOUBLE),
    'EPSG:2249', 'EPSG:4326', always_xy := true) AS pt
  FROM labels
  WHERE LOC_ID LIKE 'F\_%' ESCAPE '\'
)
GROUP BY town, label, LOC_ID;

-- Assessor addresses first: the app labels a parcel with its first address.
CREATE TEMP VIEW out AS
SELECT a.town, a.label, a.LOC_ID AS id, a.lat, a.lng, p.style, p.units, p.count
FROM addresses a JOIN parcels p USING (LOC_ID)
ORDER BY a.alias, a.label;

-- The app reads index.json to know which files exist and which place names select each one.
COPY (SELECT town, list(DISTINCT place ORDER BY place) AS places FROM raw GROUP BY town ORDER BY town)
TO 'public/addresses/index.json' (FORMAT json, ARRAY true);
COPY (SELECT * EXCLUDE town FROM out WHERE town = 'cambridge')
TO 'public/addresses/cambridge.json' (FORMAT json, ARRAY true);
COPY (SELECT * EXCLUDE town FROM out WHERE town = 'medford')
TO 'public/addresses/medford.json' (FORMAT json, ARRAY true);
COPY (SELECT * EXCLUDE town FROM out WHERE town = 'somerville')
TO 'public/addresses/somerville.json' (FORMAT json, ARRAY true);
COPY (SELECT * EXCLUDE town FROM out WHERE town = 'boston')
TO 'public/addresses/boston.json' (FORMAT json, ARRAY true);

-- Parcel outlines for the map, all towns in one newline-delimited GeoJSON file that tippecanoe
-- cuts into public/addresses/parcels/ (see package.json). Each feature has the `id` (LOC_ID), the
-- `label` (its first address) shown on hover, and its `town`, which the map filters on. Only
-- parcels with an address, so every outline opens a building. Simplified to 0.3 m and rounded to
-- ~0.1 m.
CREATE TEMP TABLE shapes AS
SELECT LOC_ID, geom
FROM st_read('/vsizip/data/L3_SHP_M049_CAMBRIDGE.zip/L3_SHP_M049_Cambridge/M049TaxPar_CY26_FY27.shp')
UNION ALL
SELECT LOC_ID, geom
FROM st_read('/vsizip/data/L3_SHP_M176_MEDFORD.zip/L3_SHP_M176_Medford/M176TaxPar_CY26_FY26.shp')
UNION ALL
SELECT LOC_ID, geom
FROM st_read('/vsizip/data/L3_SHP_M274_SOMERVILLE.zip/L3_SHP_M274_Somerville/M274TaxPar_CY25_FY25.shp')
UNION ALL
SELECT LOC_ID, geom
FROM st_read('/vsizip/data/L3_SHP_M035_BOSTON.zip/L3_SHP_M035_Boston/M035TaxPar_CY22_FY23.shp');

COPY (
SELECT 'Feature' AS type, {id: LOC_ID, label: l.label, town: l.town} AS properties,
  ST_AsGeoJSON(ST_ReducePrecision(ST_Transform(ST_SimplifyPreserveTopology(geom, 0.3),
    'EPSG:26986', 'EPSG:4326', always_xy := true), 0.000001))::JSON AS geometry
FROM shapes
JOIN (SELECT LOC_ID, arg_min(label, (alias, label)) AS label, any_value(town) AS town
  FROM addresses GROUP BY LOC_ID) l
  USING (LOC_ID)
) TO 'data/parcels.geojson' (FORMAT json);

-- Census 2020 tracts and block groups touching the towns, for the zoomed-out map, where
-- they show the median rent of the buildings inside them (computed in the browser, src/areas.ts).
-- From MassGIS (data/CENSUS2020_BLK_BG_TRCT.zip, see README). Block groups and tracts have no town
-- column, so pick the ones holding a block in one of the towns, and list those towns (`towns`,
-- e.g. ["cambridge", "somerville"]) so the map shows only the selected area's. A block group's id
-- starts with its tract's id. Each file is a JSON array of GeoJSON features with `id` (GEOID20),
-- `name`, `towns`, and the bounding box (`w`, `s`, `e`, `n`) the map zooms to on click.
CREATE TEMP TABLE census_blocks AS
SELECT DISTINCT BLKGRP20, TRACT20, lower(TOWN) AS town
FROM st_read('/vsizip/data/CENSUS2020_BLK_BG_TRCT.zip/CENSUS2020BLOCKS_POLY.dbf')
WHERE TOWN IN ('BOSTON', 'CAMBRIDGE', 'MEDFORD', 'SOMERVILLE');

CREATE TEMP TABLE tracts AS
SELECT GEOID20 AS id, 'Tract ' || NAME20 AS name, c.towns, geom
FROM st_read('/vsizip/data/CENSUS2020_BLK_BG_TRCT.zip/CENSUS2020TRACTS_POLY.shp')
JOIN (SELECT TRACT20, list(DISTINCT town ORDER BY town) AS towns FROM census_blocks GROUP BY ALL) c
  ON c.TRACT20 = GEOID20;

CREATE TEMP TABLE blockgroups AS
SELECT b.GEOID20 AS id, 'Block Group ' || b.BLKGRPCE20 || ', ' || t.name AS name, c.towns, b.geom
FROM st_read('/vsizip/data/CENSUS2020_BLK_BG_TRCT.zip/CENSUS2020BLOCKGROUPS_POLY.shp') b
JOIN tracts t ON t.id = b.TRACT20
JOIN (SELECT BLKGRP20, list(DISTINCT town ORDER BY town) AS towns FROM census_blocks GROUP BY ALL) c
  ON c.BLKGRP20 = b.GEOID20;

-- Simplified to 2 m and rounded to ~1 m.
CREATE TEMP MACRO area_features(tbl) AS TABLE
SELECT 'Feature' AS type,
  {id: id, name: name, towns: towns, w: round(ST_XMin(g), 5), s: round(ST_YMin(g), 5),
   e: round(ST_XMax(g), 5), n: round(ST_YMax(g), 5)} AS properties,
  ST_AsGeoJSON(g)::JSON AS geometry
FROM (
  SELECT id, name, towns, ST_ReducePrecision(ST_Transform(ST_SimplifyPreserveTopology(geom, 2),
    'EPSG:26986', 'EPSG:4326', always_xy := true), 0.00001) AS g
  FROM query_table(tbl)
)
ORDER BY id;

COPY (FROM area_features('tracts')) TO 'public/addresses/tracts.json' (FORMAT json, ARRAY true);
COPY (FROM area_features('blockgroups'))
TO 'public/addresses/blockgroups.json' (FORMAT json, ARRAY true);

-- Outline of each town (area.json, a JSON array of GeoJSON Features with `town` and its bounding
-- box), drawn as a border around the selected area, which the map also fits to. The union of the
-- town's census blocks, simplified to 5 m.
COPY (
SELECT 'Feature' AS type,
  {town: town, w: round(ST_XMin(g), 5), s: round(ST_YMin(g), 5),
   e: round(ST_XMax(g), 5), n: round(ST_YMax(g), 5)} AS properties,
  ST_AsGeoJSON(g)::JSON AS geometry
FROM (
  SELECT lower(TOWN) AS town,
    ST_ReducePrecision(ST_Transform(ST_SimplifyPreserveTopology(ST_Union_Agg(geom), 5),
      'EPSG:26986', 'EPSG:4326', always_xy := true), 0.00001) AS g
  FROM st_read('/vsizip/data/CENSUS2020_BLK_BG_TRCT.zip/CENSUS2020BLOCKS_POLY.shp')
  WHERE TOWN IN ('BOSTON', 'CAMBRIDGE', 'MEDFORD', 'SOMERVILLE')
  GROUP BY TOWN
)
ORDER BY town
) TO 'public/addresses/area.json' (FORMAT json, ARRAY true);
