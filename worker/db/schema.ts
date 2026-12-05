import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text, unique, uniqueIndex } from "drizzle-orm/sqlite-core";

const createdAt = () =>
  integer({ mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`);

// Management companies only: individual landlords are a flag on the parcel, never a profile.
export const managers = sqliteTable(
  "managers",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    name: text().notNull(),
    address: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("managers_name_nocase").on(sql`lower(${t.name})`)],
);

// A building, stored once someone adds data to it. `id` is the MassGIS LOC_ID.
export const parcels = sqliteTable("parcels", {
  id: text().primaryKey(),
  label: text().notNull(),
  lat: real().notNull(),
  lng: real().notNull(),
  managerId: integer().references(() => managers.id),
  individual: integer({ mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
});

export const units = sqliteTable(
  "units",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    parcelId: text()
      .notNull()
      .references(() => parcels.id),
    name: text().notNull(),
    // Required for new units; null only for rows added before these columns existed.
    bedrooms: integer(), // 0 = studio
    bathrooms: real(), // halves allowed, e.g. 1.5
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.parcelId, t.name)],
);

// One rent per unit per month ("YYYY-MM"), in whole dollars.
export const rents = sqliteTable(
  "rents",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    unitId: integer()
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    month: text().notNull(),
    amount: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.unitId, t.month)],
);
