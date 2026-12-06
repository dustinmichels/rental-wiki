import { Hono, type Context } from "hono";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { getDb, type Db } from "./db";
import { edits, managers, parcels, rents, unlabelledRoom, units } from "./db/schema";

// Anonymous wiki: no login. Anyone may add data. Whoever added a unit or rent may change or delete
// it for 24 hours; after that it is read-only and can only be flagged. Every write is logged in
// `edits`, and nothing is deleted, only hidden.
// shortcut: no rate limiting or bot check; add a Workers Rate Limiting binding and Turnstile if
// spam shows up (todo.md).
const app = new Hono<{ Bindings: Env }>().basePath("/api");
type C = Context<{ Bindings: Env }>;

const PARCEL_ID = /^F_\d+_\d+$/; // MassGIS LOC_ID, see scripts/addresses.sql
// A real calendar day. V8 parses 2025-02-31 as March 3, so round-trip it.
const isDate = (d: string) =>
  /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d) &&
  new Date(d).toISOString().slice(0, 10) === d;
const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
const FLAGS_TO_HIDE = 3; // distinct people (IP hashes) since the row last changed
// Around Cambridge, Medford and Somerville (the towns in public/addresses/).
const inArea = (lat: number, lng: number) =>
  lat > 42.3 && lat < 42.5 && lng > -71.25 && lng < -70.95;

const str = (v: unknown, max: number) =>
  typeof v === "string" && v.trim().length <= max ? v.trim() : null;
const body = (c: { req: { json: () => Promise<unknown> } }) =>
  c.req.json().then(
    (b) => (b && typeof b === "object" ? (b as Record<string, unknown>) : {}),
    () => ({}) as Record<string, unknown>,
  );
const bad = (error: string) => Response.json({ error }, { status: 400 });
const locked = () =>
  Response.json(
    {
      error:
        "Only the person who added this can change it, within 24 hours. If it's wrong, flag it.",
    },
    { status: 403 },
  );

// "Unit 2", "Apt 2", "#2" → "2". Blank ("") = the whole building.
const unitName = (v: unknown) =>
  str(v ?? "", 30)?.replace(/^(unit|apt\.?|apartment|#)\s*/i, "") ?? null;

const utf8 = (s: string) => new TextEncoder().encode(s);
const hex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

// SHA-256 of the random browser token src/api.ts sends; null when missing.
async function ownerOf(c: C) {
  const token = c.req.header("X-Editor");
  if (!token || token.length > 100) return null;
  return hex(await crypto.subtle.digest("SHA-256", utf8(token)));
}

// HMAC of the client IP, so flags can count distinct people without storing IPs.
async function ipOf(c: C) {
  if (!c.env.IP_SALT) throw new Error("IP_SALT secret is not set");
  const key = await crypto.subtle.importKey(
    "raw",
    utf8(c.env.IP_SALT),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  return hex(await crypto.subtle.sign("HMAC", key, utf8(ip)));
}

const mine = (row: { owner: string | null; createdAt: Date }, owner: string | null) =>
  owner !== null && row.owner === owner && Date.now() - row.createdAt.getTime() < EDIT_WINDOW_MS;

type Edit = typeof edits.$inferInsert;
// Not awaited, so callers can put it in a db.batch with the write it records.
const log = (
  db: Db,
  ip: string,
  entity: Edit["entity"],
  entityId: string | number,
  action: Edit["action"],
  before: unknown = null,
  after: unknown = null,
) => db.insert(edits).values({ entity, entityId: String(entityId), action, before, after, ip });

const visibleUnit = (db: Db, id: number) =>
  db
    .select()
    .from(units)
    .where(and(eq(units.id, id), eq(units.hidden, false)));

const visibleRent = (db: Db, unitId: number, date: string) =>
  db
    .select()
    .from(rents)
    .where(and(eq(rents.unitId, unitId), eq(rents.date, date), eq(rents.hidden, false)));

// Logs a flag, and hides the row once FLAGS_TO_HIDE different people flagged it since its last
// non-flag edit (so a correction or re-add starts the count over).
async function flag(db: Db, ip: string, entity: "unit" | "rent", id: number) {
  await log(db, ip, entity, id, "flag");
  const entityId = String(id);
  const [r] = await db
    .select({ n: sql<number>`count(DISTINCT ${edits.ip})` })
    .from(edits)
    .where(
      and(
        eq(edits.entity, entity),
        eq(edits.entityId, entityId),
        eq(edits.action, "flag"),
        sql`${edits.id} > coalesce((SELECT max(e2.id) FROM edits e2 WHERE e2.entity = ${entity} AND e2.entityId = ${entityId} AND e2.action <> 'flag'), 0)`,
      ),
    );
  if (r!.n < FLAGS_TO_HIDE) return;
  await db.batch([
    entity === "unit"
      ? db.update(units).set({ hidden: true }).where(eq(units.id, id))
      : db.update(rents).set({ hidden: true }).where(eq(rents.id, id)),
    log(db, ip, entity, id, "hide"),
  ]);
}

// Creates the parcel row the first time anyone adds data to it. Label and position come from the
// client's copy of the assessor data; only the first writer's copy is kept.
async function ensureParcel(db: Db, id: string, b: Record<string, unknown>) {
  const label = str(b.label, 120);
  const lat = Number(b.lat);
  const lng = Number(b.lng);
  if (!label || !inArea(lat, lng)) return "Unknown address";
  await db.insert(parcels).values({ id, label, lat, lng }).onConflictDoNothing();
  return null;
}

// `mine` tells the client which rows this browser may still change or delete.
async function detail(db: Db, id: string, owner: string | null) {
  const [parcel] = await db.select().from(parcels).where(eq(parcels.id, id));
  const [manager] = parcel?.managerId
    ? await db.select().from(managers).where(eq(managers.id, parcel.managerId))
    : [];
  const unitRows = await db
    .select()
    .from(units)
    .where(and(eq(units.parcelId, id), eq(units.hidden, false)))
    .orderBy(asc(units.name));
  const rentRows = await db
    .select({
      unitId: rents.unitId,
      date: rents.date,
      amount: rents.amount,
      owner: rents.owner,
      createdAt: rents.createdAt,
    })
    .from(rents)
    .innerJoin(units, eq(units.id, rents.unitId))
    .where(and(eq(units.parcelId, id), eq(rents.hidden, false)))
    .orderBy(asc(rents.date));
  return {
    id,
    manager: manager ? { id: manager.id, name: manager.name, address: manager.address } : null,
    individual: parcel?.individual ?? false,
    units: unitRows.map((u) => ({
      id: u.id,
      kind: u.kind,
      name: u.name,
      room: u.room,
      bedrooms: u.bedrooms,
      bathrooms: u.bathrooms,
      mine: mine(u, owner),
      rents: rentRows
        .filter((r) => r.unitId === u.id)
        .map((r) => ({ date: r.date, amount: r.amount, mine: mine(r, owner) })),
    })),
  };
}

// Parcels with a rent starting in `?year=` (default: this year), for the map and the "recently
// added" list. `units` counts units with such a rent; `perPerson` holds each one's latest rent that
// year split per bedroom (studio = 1 person; a room's rent is already per person), skipping units
// without a bedroom count; the map takes medians over them per census area (src/areas.ts).
app.get("/parcels", async (c) => {
  const db = getDb(c.env.DB);
  const year = /^\d{4}$/.test(c.req.query("year") ?? "")
    ? c.req.query("year")!
    : String(new Date().getFullYear());
  const inYear = sql`substr(${rents.date}, 1, 4) = ${year}`;
  const rows = await db
    .select({
      id: parcels.id,
      label: parcels.label,
      lat: parcels.lat,
      lng: parcels.lng,
      units: sql<number>`count(DISTINCT ${units.id})`,
    })
    .from(parcels)
    .innerJoin(units, eq(units.parcelId, parcels.id))
    .innerJoin(rents, eq(rents.unitId, units.id))
    .where(and(eq(units.hidden, false), eq(rents.hidden, false), inYear))
    .groupBy(parcels.id)
    .orderBy(desc(sql`max(${units.createdAt})`));
  const latest = await db
    .select({
      parcelId: units.parcelId,
      amount: rents.amount,
      bedrooms: units.bedrooms,
      kind: units.kind,
    })
    .from(rents)
    .innerJoin(units, eq(units.id, rents.unitId))
    .where(
      sql`(${units.bedrooms} IS NOT NULL OR ${units.kind} = 'room') AND ${units.hidden} = 0 AND ${rents.hidden} = 0 AND ${rents.date} = (SELECT max(r2.date) FROM rents r2 WHERE r2.unitId = ${rents.unitId} AND r2.hidden = 0 AND substr(r2.date, 1, 4) = ${year})`,
    );
  const byParcel = Map.groupBy(latest, (r) => r.parcelId);
  return c.json(
    rows.map((p) => ({
      ...p,
      perPerson:
        byParcel
          .get(p.id)
          ?.map((r) =>
            r.kind === "room" ? r.amount : Math.round(r.amount / Math.max(r.bedrooms!, 1)),
          ) ?? [],
    })),
  );
});

// Years with at least one visible rent, newest first, for the year filter.
app.get("/years", async (c) => {
  const rows = await getDb(c.env.DB)
    .selectDistinct({ year: sql<string>`substr(${rents.date}, 1, 4)` })
    .from(rents)
    .innerJoin(units, eq(units.id, rents.unitId))
    .where(and(eq(units.hidden, false), eq(rents.hidden, false)))
    .orderBy(desc(sql`1`));
  return c.json(rows.map((r) => Number(r.year)));
});

app.get("/parcels/:id", async (c) =>
  c.json(await detail(getDb(c.env.DB), c.req.param("id"), await ownerOf(c))),
);

// Every rent on record, one row per unit and start date, as CSV or GeoJSON points. Only parcels
// with rents.
app.get("/export/:format{csv|geojson}", async (c) => {
  const rows = await getDb(c.env.DB)
    .select({
      parcel_id: parcels.id,
      address: parcels.label,
      lat: parcels.lat,
      lng: parcels.lng,
      manager: managers.name,
      individual_landlord: parcels.individual,
      kind: units.kind,
      unit: units.name,
      room: units.room,
      bedrooms: units.bedrooms,
      bathrooms: units.bathrooms,
      date: rents.date,
      rent: rents.amount,
    })
    .from(rents)
    .innerJoin(units, eq(units.id, rents.unitId))
    .innerJoin(parcels, eq(parcels.id, units.parcelId))
    .leftJoin(managers, eq(managers.id, parcels.managerId))
    .where(and(eq(units.hidden, false), eq(rents.hidden, false)))
    .orderBy(asc(parcels.label), asc(units.name), asc(units.room), asc(rents.date));
  const format = c.req.param("format");
  c.header("Content-Disposition", `attachment; filename="rents.${format}"`);
  if (format === "geojson") {
    c.header("Content-Type", "application/geo+json");
    return c.body(
      JSON.stringify({
        type: "FeatureCollection",
        features: rows.map(({ lat, lng, ...properties }) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [lng, lat] },
          properties,
        })),
      }),
    );
  }
  // Quote text, and defuse leading = + - @ so spreadsheets don't run user-entered formulas.
  const cell = (v: unknown) =>
    typeof v === "string" ? `"${v.replace(/^[=+\-@]/, "'$&").replaceAll('"', '""')}"` : (v ?? "");
  const lines = rows.map((r) => Object.values(r).map(cell).join(","));
  c.header("Content-Type", "text/csv; charset=utf-8");
  return c.body([Object.keys(rows[0] ?? {}).join(","), ...lines].join("\n") + "\n");
});

// Sets who manages the building: a company, an individual (no details kept), or unknown.
// Open to anyone; the edit log keeps the previous value.
app.put("/parcels/:id/manager", async (c) => {
  const id = c.req.param("id");
  if (!PARCEL_ID.test(id)) return c.json({ error: "not found" }, 404);
  const db = getDb(c.env.DB);
  const ip = await ipOf(c);
  const b = await body(c);
  const managerId = b.managerId == null ? null : Number(b.managerId);
  const individual = b.individual === true;
  if (individual && managerId != null) return bad("Pick a company or individual, not both");
  if (managerId != null) {
    const [m] = await db.select().from(managers).where(eq(managers.id, managerId));
    if (!m) return bad("Unknown management company");
  }
  const err = await ensureParcel(db, id, b);
  if (err) return bad(err);
  const [old] = await db
    .select({ managerId: parcels.managerId, individual: parcels.individual })
    .from(parcels)
    .where(eq(parcels.id, id));
  await db.batch([
    db.update(parcels).set({ managerId, individual }).where(eq(parcels.id, id)),
    log(db, ip, "parcel", id, "update", old, { managerId, individual }),
  ]);
  return c.json(await detail(db, id, await ownerOf(c)));
});

// Re-adding a hidden unit's name brings it back, as a new unit owned by whoever re-added it.
// Houses and units need a bedroom count (units also a number); rooms need nothing.
app.post("/parcels/:id/units", async (c) => {
  const id = c.req.param("id");
  if (!PARCEL_ID.test(id)) return c.json({ error: "not found" }, 404);
  const db = getDb(c.env.DB);
  const ip = await ipOf(c);
  const owner = await ownerOf(c);
  const b = await body(c);
  const kind = (["house", "unit", "room"] as const).find((k) => k === b.kind);
  if (!kind) return bad("Pick house, unit or room");
  const name = kind === "house" ? "" : unitName(b.name);
  if (name == null) return bad("Unit number must be at most 30 characters");
  if (kind === "unit" && !name) return bad("Unit number is required");
  const room = kind === "room" ? str(b.room ?? "", 30) : "";
  if (room == null) return bad("Room must be at most 30 characters");
  // A room is one bedroom with a shared bath, so its size isn't asked and stays null.
  const values = { kind, bedrooms: null as number | null, bathrooms: null as number | null, owner };
  if (kind !== "room") {
    const { bedrooms, bathrooms } = b;
    if (!Number.isInteger(bedrooms) || (bedrooms as number) < 0 || (bedrooms as number) > 20)
      return bad("Bedrooms must be a whole number from 0 (studio) to 20");
    const baths = bathrooms as number | null | undefined;
    if (
      baths != null &&
      (typeof baths !== "number" || !Number.isInteger(baths * 2) || baths < 0 || baths > 20)
    )
      return bad("Bathrooms must be a number from 0 to 20, in halves (e.g. 1.5)");
    values.bedrooms = bedrooms as number;
    values.bathrooms = baths ?? null;
  }
  const err = await ensureParcel(db, id, b);
  if (err) return bad(err);
  const [row] = await db
    .insert(units)
    .values({ parcelId: id, name, room, ...values })
    .onConflictDoUpdate({
      target: [units.parcelId, units.name, units.room],
      targetWhere: unlabelledRoom,
      set: { ...values, hidden: false, createdAt: new Date() },
      setWhere: eq(units.hidden, true),
    })
    .returning();
  if (!row)
    return bad(
      `${room ? `Room ${room}` : name ? `Unit ${name}` : "The whole house"} already exists`,
    );
  await log(db, ip, "unit", row.id, "create", null, {
    parcelId: id,
    kind,
    name,
    room,
    bedrooms: values.bedrooms,
    bathrooms: values.bathrooms,
  });
  return c.json(await detail(db, id, owner), 201);
});

// Only the creator, only within the edit window, and only once its rents are gone.
app.delete("/units/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = Number(c.req.param("id"));
  const [unit] = await visibleUnit(db, id);
  if (!unit) return c.json({ error: "not found" }, 404);
  const owner = await ownerOf(c);
  if (!mine(unit, owner)) return locked();
  const [r] = await db
    .select({ n: count() })
    .from(rents)
    .where(and(eq(rents.unitId, id), eq(rents.hidden, false)));
  if (r!.n) return bad("Delete this unit's rents first");
  await db.batch([
    db.update(units).set({ hidden: true }).where(eq(units.id, id)),
    log(db, await ipOf(c), "unit", id, "delete"),
  ]);
  return c.json(await detail(db, unit.parcelId, owner));
});

app.post("/units/:id/flag", async (c) => {
  const db = getDb(c.env.DB);
  const id = Number(c.req.param("id"));
  const [unit] = await visibleUnit(db, id);
  if (!unit) return c.json({ error: "not found" }, 404);
  await flag(db, await ipOf(c), "unit", id);
  return c.json(await detail(db, unit.parcelId, await ownerOf(c)));
});

// Adds a rent, or changes one this browser added in the last 24 hours. A date that was hidden
// can be added again.
app.put("/units/:id/rents/:date", async (c) => {
  const db = getDb(c.env.DB);
  const unitId = Number(c.req.param("id"));
  const date = c.req.param("date");
  const amount = Number((await body(c)).amount);
  if (!isDate(date)) return bad("Date must look like 2025-09-01");
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000)
    return bad("Rent must be a whole dollar amount between $1 and $100,000");
  const [unit] = await visibleUnit(db, unitId);
  if (!unit) return c.json({ error: "not found" }, 404);
  const ip = await ipOf(c);
  const owner = await ownerOf(c);
  const [old] = await visibleRent(db, unitId, date);
  if (old) {
    if (!mine(old, owner)) return locked();
    await db.batch([
      db.update(rents).set({ amount }).where(eq(rents.id, old.id)),
      log(db, ip, "rent", old.id, "update", { amount: old.amount }, { amount }),
    ]);
  } else {
    const [row] = await db
      .insert(rents)
      .values({ unitId, date, amount, owner })
      .onConflictDoUpdate({
        target: [rents.unitId, rents.date],
        set: { amount, owner, hidden: false, createdAt: new Date() },
      })
      .returning();
    await log(db, ip, "rent", row!.id, "create", null, { unitId, date, amount });
  }
  return c.json(await detail(db, unit.parcelId, owner));
});

app.delete("/units/:id/rents/:date", async (c) => {
  const db = getDb(c.env.DB);
  const unitId = Number(c.req.param("id"));
  const [unit] = await visibleUnit(db, unitId);
  const [rent] = unit ? await visibleRent(db, unitId, c.req.param("date")) : [];
  if (!unit || !rent) return c.json({ error: "not found" }, 404);
  const owner = await ownerOf(c);
  if (!mine(rent, owner)) return locked();
  await db.batch([
    db.update(rents).set({ hidden: true }).where(eq(rents.id, rent.id)),
    log(db, await ipOf(c), "rent", rent.id, "delete"),
  ]);
  return c.json(await detail(db, unit.parcelId, owner));
});

app.post("/units/:id/rents/:date/flag", async (c) => {
  const db = getDb(c.env.DB);
  const unitId = Number(c.req.param("id"));
  const [unit] = await visibleUnit(db, unitId);
  const [rent] = unit ? await visibleRent(db, unitId, c.req.param("date")) : [];
  if (!unit || !rent) return c.json({ error: "not found" }, 404);
  await flag(db, await ipOf(c), "rent", rent.id);
  return c.json(await detail(db, unit.parcelId, await ownerOf(c)));
});

app.get("/managers", async (c) => {
  const rows = await getDb(c.env.DB)
    .select({
      id: managers.id,
      name: managers.name,
      address: managers.address,
      buildings: count(parcels.id),
    })
    .from(managers)
    .leftJoin(parcels, eq(parcels.managerId, managers.id))
    .groupBy(managers.id)
    .orderBy(asc(sql`lower(${managers.name})`));
  return c.json(rows);
});

app.post("/managers", async (c) => {
  const b = await body(c);
  const name = str(b.name, 100);
  const address = str(b.address ?? "", 200);
  if (!name) return bad("Company name is required (max 100 characters)");
  if (address == null) return bad("Address is too long (max 200 characters)");
  const db = getDb(c.env.DB);
  const ip = await ipOf(c);
  const [row] = await db
    .insert(managers)
    .values({ name, address })
    .onConflictDoNothing()
    .returning();
  if (!row) return bad(`"${name}" already exists; pick it from the list`);
  await log(db, ip, "manager", row.id, "create", null, { name, address });
  return c.json({ id: row.id, name: row.name, address: row.address, buildings: 0 }, 201);
});

app.get("/managers/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = Number(c.req.param("id"));
  const [m] = await db.select().from(managers).where(eq(managers.id, id));
  if (!m) return c.json({ error: "not found" }, 404);
  const buildings = await db
    .select({ id: parcels.id, label: parcels.label, lat: parcels.lat, lng: parcels.lng })
    .from(parcels)
    .where(eq(parcels.managerId, id))
    .orderBy(asc(parcels.label));
  return c.json({ id: m.id, name: m.name, address: m.address, buildings });
});

export default app;
