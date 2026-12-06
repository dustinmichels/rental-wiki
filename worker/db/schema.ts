import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const createdAt = () =>
  integer({ mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`);

// Rows are never deleted: hidden rows are left out of every read and stay in the edit log.
const hidden = () => integer({ mode: "boolean" }).notNull().default(false);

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

export const unlabelledRoom = sql`NOT (kind = 'room' AND room = '')`;

export const units = sqliteTable(
  "units",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    parcelId: text()
      .notNull()
      .references(() => parcels.id),
    // house: the whole building (name ""). unit: an apartment. room: one bedroom rented on its
    // own, inside unit `name` ("" = in a house); its rent is per person.
    kind: text({ enum: ["house", "unit", "room"] })
      .notNull()
      .default("unit"),
    name: text().notNull(),
    room: text().notNull().default(""), // optional room label, rooms only
    // Asked for houses and units only; null for rooms and for rows from before they were asked.
    bedrooms: integer(), // 0 = studio
    bathrooms: real(), // optional; halves allowed, e.g. 1.5
    sqft: integer(), // optional room size in square feet, rooms only
    // Rooms only. Rooms from before these were asked had a shared bath; their kitchen is unknown.
    sharedBath: integer({ mode: "boolean" }),
    sharedKitchen: integer({ mode: "boolean" }),
    // SHA-256 of the creator's browser token (src/api.ts); they may change without a note, or
    // delete, the row for 24 hours. Null for rows from before tokens.
    owner: text(),
    hidden: hidden(),
    createdAt: createdAt(),
  },
  // Unlabelled rooms can repeat: several tenants may each rent a room in the same place.
  (t) => [uniqueIndex("units_identity").on(t.parcelId, t.name, t.room).where(unlabelledRoom)],
);

// One rent per unit per start date ("YYYY-MM-DD"), in whole dollars.
export const rents = sqliteTable(
  "rents",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    unitId: integer()
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    date: text().notNull(),
    amount: integer().notNull(),
    owner: text(), // see units.owner
    hidden: hidden(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.unitId, t.date)],
);

// Append-only log of every write, so any change can be reviewed and undone by hand.
// `ip` is an HMAC of the client IP with the IP_SALT secret: tells people apart without storing
// addresses. `note` is the editor's reason, required when changing someone else's data.
export const edits = sqliteTable(
  "edits",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    entity: text({ enum: ["parcel", "manager", "unit", "rent"] }).notNull(),
    entityId: text().notNull(),
    // "flag" and "hide" are from the retired flagging system; old rows still have them.
    action: text({ enum: ["create", "update", "delete", "flag", "hide"] }).notNull(),
    before: text({ mode: "json" }),
    after: text({ mode: "json" }),
    note: text(),
    ip: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("edits_entity").on(t.entity, t.entityId)],
);
