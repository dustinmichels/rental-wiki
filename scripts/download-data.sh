#!/bin/sh
# Downloads the MassGIS inputs of scripts/addresses.sql into a fresh data/ (see README "Address data").
# MassGIS replaces these files in place: if a town's new parcel zip has a newer year in its inner
# file names (e.g. CY25_FY25), update the st_read paths in scripts/addresses.sql.
set -eu
cd "$(dirname "$0")/.."
S3=https://s3.us-east-1.amazonaws.com/download.massgis.digital.mass.gov/shapefiles

rm -rf data
mkdir data
cd data
for f in \
  l3parcels/L3_SHP_M035_BOSTON.zip \
  l3parcels/L3_SHP_M049_CAMBRIDGE.zip \
  l3parcels/L3_SHP_M176_MEDFORD.zip \
  l3parcels/L3_SHP_M274_SOMERVILLE.zip \
  mad/town_exports/addr_pts/AddressPts_M049.zip \
  mad/town_exports/addr_pts/AddressPts_M176.zip \
  mad/town_exports/addr_pts/AddressPts_M274.zip \
  census2020/CENSUS2020_BLK_BG_TRCT.zip; do
  echo "$f"
  curl -fsSLO "$S3/$f"
done
