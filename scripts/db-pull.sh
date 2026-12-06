#!/bin/sh
# Replace the local D1 database with a copy of the remote one.
set -e
mkdir -p backups
wrangler d1 export DB --local --output="backups/local-$(date +%Y%m%d-%H%M%S).sql"
# Schema and data separately: the export can create a table after rows that reference it.
wrangler d1 export DB --remote --no-data --output=backups/remote-schema.sql
wrangler d1 export DB --remote --no-schema --output=backups/remote-data.sql
rm -rf .wrangler/state/v3/d1
wrangler d1 execute DB --local --file=backups/remote-schema.sql
wrangler d1 execute DB --local --file=backups/remote-data.sql
