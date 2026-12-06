import { Hono, type Context } from "hono";
import { and, asc, count, desc, eq, getTableColumns, lt, ne, sql } from "drizzle-orm";
import { getDb, type Db } from "./db";
import { edits, managers, parcels, rents, unlabelledRoom, units } from "./db/schema";

// Anonymous wiki: no login. Anyone may add data, and anyone may change it with a note saying why.
// Whoever added a unit or rent may also change it without a note, or delete it, for 24 hours.
// Every write is logged in `edits`, and nothing is deleted, only hidden.
// Writes are rate limited per IP hash (WRITE_LIMIT in wrangler.jsonc); there is no bot check yet,
// add Turnstile if spam comes from many IPs (todo.md).
const app = new Hono<{ Bindings: Env }>().basePath("/api");
type C = Context<{ Bindings: Env }>;

const PARCEL_ID = /^F_\d+_\d+$/; // MassGIS LOC_ID, see scripts/addresses.sql
// A real calendar day. V8 parses 2025-02-31 as March 3, so round-trip it.
const isDate = (d: string) =>
  /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d) &&
  new Date(d).toISOString().slice(0, 10) === d;
const EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;
// Around Boston, Cambridge, Medford and Somerville (the towns in public/addresses/).
const inArea = (lat: number, lng: number) =>
  lat > 42.2 && lat < 42.5 && lng > -71.25 && lng < -70.95;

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
    { error: "Only the person who added this can delete it, within 24 hours. You can edit it." },
    { status: 403 },
  );
const noteOf = (b: Record<string, unknown>) => str(b.note, 500) || null;
const NOTE_REQUIRED = "Add a note saying why you're changing it (up to 500 characters)";

// "Unit 2", "Apt 2", "#2" → "2". Blank ("") = the whole building.
const unitName = (v: unknown) =>
  str(v ?? "", 30)?.replace(/^(unit|apt\.?|apartment|#)\s*/i, "") ?? null;

type Kind = (typeof units.$inferSelect)["kind"];
type UnitFields = {
  name: string;
  room: string;
  bedrooms: number | null;
  bathrooms: number | null;
  sqft: number | null;
  sharedBath: boolean | null;
  sharedKitchen: boolean | null;
};
// A unit's editable fields, validated for its kind; a string is the error to show. Houses and
// units need a bedroom count (units also a number); a room is one bedroom, so its bedrooms and
// baths stay null; instead it has a floor area and whether its bath and kitchen are shared.
function unitFields(kind: Kind, b: Record<string, unknown>): UnitFields | string {
  const name = kind === "house" ? "" : unitName(b.name);
  if (name == null) return "Unit number must be at most 30 characters";
  if (kind === "unit" && !name) return "Unit number is required";
  const room = kind === "room" ? str(b.room ?? "", 30) : "";
  if (room == null) return "Room must be at most 30 characters";
  if (kind === "room") {
    const { sqft, sharedBath, sharedKitchen } = b;
    if (
      sqft != null &&
      (!Number.isInteger(sqft) || (sqft as number) < 1 || (sqft as number) > 2000)
    )
      return "Room size must be a whole number of square feet, up to 2000";
    if (typeof sharedBath !== "boolean" || typeof sharedKitchen !== "boolean")
      return "Say whether the bathroom and kitchen are shared";
    return {
      name,
      room,
      bedrooms: null,
      bathrooms: null,
      sqft: (sqft as number | null) ?? null,
      sharedBath,
      sharedKitchen,
    };
  }
  const { bedrooms, bathrooms: baths } = b;
  if (!Number.isInteger(bedrooms) || (bedrooms as number) < 0 || (bedrooms as number) > 20)
    return "Bedrooms must be a whole number from 0 (studio) to 20";
  if (
    baths != null &&
    (typeof baths !== "number" || !Number.isInteger(baths * 2) || baths < 0 || baths > 20)
  )
    return "Bathrooms must be a number from 0 to 20, in halves (e.g. 1.5)";
  return {
    name,
    room,
    bedrooms: bedrooms as number,
    bathrooms: (baths as number | null) ?? null,
    sqft: null,
    sharedBath: null,
    sharedKitchen: null,
  };
}
const taken = (f: UnitFields) =>
  `${f.room ? `Room ${f.room}` : f.name ? `Unit ${f.name}` : "The whole house"} already exists`;

const utf8 = (s: string) => new TextEncoder().encode(s);
const hex = (b: ArrayBuffer) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

// SHA-256 of the random browser token src/api.ts sends; null when missing.
async function ownerOf(c: C) {
  const token = c.req.header("X-Editor");
  if (!token || token.length > 100) return null;
  return hex(await crypto.subtle.digest("SHA-256", utf8(token)));
}

// HMAC of the client IP, so the log can tell people apart without storing IPs.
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
  note: string | null = null,
) =>
  db.insert(edits).values({ entity, entityId: String(entityId), action, before, after, note, ip });

// True when the log has a change (beyond the create) for this row, so the client offers history.
// The table name is spelled out: drizzle leaves columns unqualified in single-table selects, and
// a bare "id" here would mean edits.id.
const edited = (entity: "unit" | "rent", table: "units" | "rents") =>
  sql<number>`EXISTS (SELECT 1 FROM edits e WHERE e.entity = ${entity} AND e.entityId = CAST(${sql.identifier(table)}.id AS TEXT) AND e.action = 'update')`;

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
    .select({ ...getTableColumns(units), edited: edited("unit", "units") })
    .from(units)
    .where(and(eq(units.parcelId, id), eq(units.hidden, false)))
    .orderBy(asc(units.name));
  const rentRows = await db
    .select({
      id: rents.id,
      unitId: rents.unitId,
      date: rents.date,
      amount: rents.amount,
      owner: rents.owner,
      createdAt: rents.createdAt,
      edited: edited("rent", "rents"),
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
      sqft: u.sqft,
      sharedBath: u.sharedBath,
      sharedKitchen: u.sharedKitchen,
      mine: mine(u, owner),
      edited: Boolean(u.edited),
      rents: rentRows
        .filter((r) => r.unitId === u.id)
        .map((r) => ({
          id: r.id,
          date: r.date,
          amount: r.amount,
          mine: mine(r, owner),
          edited: Boolean(r.edited),
        })),
    })),
  };
}

// Writes per IP hash, so a script can't overwrite every rent at once. The binding counts per
// Cloudflare location and is approximate. Admin requests are exempt so bulk reverts can run.
app.use(async (c, next) => {
  if (c.req.method === "GET" || c.req.path.startsWith("/api/admin/")) return next();
  const { success } = await c.env.WRITE_LIMIT.limit({ key: await ipOf(c) });
  if (!success)
    return c.json({ error: "Too many changes at once. Wait a minute and try again." }, 429);
  await next();
});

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
      sqft: units.sqft,
      shared_bath: units.sharedBath,
      shared_kitchen: units.sharedKitchen,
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
app.post("/parcels/:id/units", async (c) => {
  const id = c.req.param("id");
  if (!PARCEL_ID.test(id)) return c.json({ error: "not found" }, 404);
  const db = getDb(c.env.DB);
  const ip = await ipOf(c);
  const owner = await ownerOf(c);
  const b = await body(c);
  const kind = (["house", "unit", "room"] as const).find((k) => k === b.kind);
  if (!kind) return bad("Pick house, unit or room");
  const f = unitFields(kind, b);
  if (typeof f === "string") return bad(f);
  const values = {
    kind,
    bedrooms: f.bedrooms,
    bathrooms: f.bathrooms,
    sqft: f.sqft,
    sharedBath: f.sharedBath,
    sharedKitchen: f.sharedKitchen,
    owner,
  };
  const err = await ensureParcel(db, id, b);
  if (err) return bad(err);
  const [row] = await db
    .insert(units)
    .values({ parcelId: id, name: f.name, room: f.room, ...values })
    .onConflictDoUpdate({
      target: [units.parcelId, units.name, units.room],
      targetWhere: unlabelledRoom,
      set: { ...values, hidden: false, createdAt: new Date() },
      setWhere: eq(units.hidden, true),
    })
    .returning();
  if (!row) return bad(taken(f));
  await log(db, ip, "unit", row.id, "create", null, { parcelId: id, kind, ...f });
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

// Changes a unit's number, room or size. Anyone may, with a note saying why; the log keeps the old
// values.
app.patch("/units/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = Number(c.req.param("id"));
  const [unit] = await visibleUnit(db, id);
  if (!unit) return c.json({ error: "not found" }, 404);
  const b = await body(c);
  const note = noteOf(b);
  if (!note) return bad(NOTE_REQUIRED);
  const f = unitFields(unit.kind, b);
  if (typeof f === "string") return bad(f);
  // Same rule as the units_identity index, which also counts hidden units.
  if (!(unit.kind === "room" && !f.room)) {
    const [other] = await db
      .select({ id: units.id })
      .from(units)
      .where(
        and(
          eq(units.parcelId, unit.parcelId),
          eq(units.name, f.name),
          eq(units.room, f.room),
          ne(units.id, id),
        ),
      );
    if (other) return bad(taken(f));
  }
  const { name, room, bedrooms, bathrooms, sqft, sharedBath, sharedKitchen } = unit;
  await db.batch([
    db.update(units).set(f).where(eq(units.id, id)),
    log(
      db,
      await ipOf(c),
      "unit",
      id,
      "update",
      { name, room, bedrooms, bathrooms, sqft, sharedBath, sharedKitchen },
      f,
      note,
    ),
  ]);
  return c.json(await detail(db, unit.parcelId, await ownerOf(c)));
});

// Adds a rent, or changes one. Changing someone else's, or one older than 24 hours, needs a note.
// A date that was hidden can be added again.
app.put("/units/:id/rents/:date", async (c) => {
  const db = getDb(c.env.DB);
  const unitId = Number(c.req.param("id"));
  const date = c.req.param("date");
  const b = await body(c);
  const amount = Number(b.amount);
  if (!isDate(date)) return bad("Date must look like 2025-09-01");
  // Leases are often signed months ahead, so a start date may be up to a year out.
  if (new Date(date).getTime() > Date.now() + 366 * 86_400_000)
    return bad("Start date can't be more than a year from now");
  if (!Number.isInteger(amount) || amount < 300 || amount > 15_000)
    return bad("Rent must be a whole dollar amount between $300 and $15,000 a month");
  const [unit] = await visibleUnit(db, unitId);
  if (!unit) return c.json({ error: "not found" }, 404);
  const ip = await ipOf(c);
  const owner = await ownerOf(c);
  const [old] = await visibleRent(db, unitId, date);
  if (old) {
    const note = noteOf(b);
    if (!mine(old, owner) && !note) return bad(NOTE_REQUIRED);
    await db.batch([
      db.update(rents).set({ amount }).where(eq(rents.id, old.id)),
      log(db, ip, "rent", old.id, "update", { amount: old.amount }, { amount }, note),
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

// Change history of one unit or rent, newest first. IP hashes stay private.
app.get("/edits/:entity{unit|rent}/:id", async (c) =>
  c.json(
    await getDb(c.env.DB)
      .select({
        action: edits.action,
        before: edits.before,
        after: edits.after,
        note: edits.note,
        createdAt: edits.createdAt,
      })
      .from(edits)
      .where(
        and(
          eq(edits.entity, c.req.param("entity") as "unit" | "rent"),
          eq(edits.entityId, c.req.param("id")),
          ne(edits.action, "flag"),
        ),
      )
      .orderBy(desc(edits.id)),
  ),
);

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

// Admin: the "recent changes" page at /admin (src/AdminPage.vue). Needs the ADMIN_TOKEN secret;
// without it every admin request is refused.
app.use("/admin/*", async (c, next) => {
  const want = c.env.ADMIN_TOKEN;
  const got = c.req.header("Authorization")?.replace(/^Bearer /, "") ?? "";
  // Compare digests: same length, so the comparison time says nothing about the token.
  const digest = (s: string) => crypto.subtle.digest("SHA-256", utf8(s));
  if (!want || !crypto.subtle.timingSafeEqual(await digest(want), await digest(got)))
    return c.json({ error: "Wrong admin token" }, 401);
  await next();
});

// Newest edits first, 100 at a time (`?before=<edit id>` for older ones), optionally from one IP
// hash. `place` names the building (or company) the edit touched.
app.get("/admin/edits", async (c) => {
  const before = Number(c.req.query("before"));
  const ip = c.req.query("ip");
  return c.json(
    await getDb(c.env.DB)
      .select({
        ...getTableColumns(edits),
        place: sql<string | null>`CASE edits.entity
          WHEN 'parcel' THEN (SELECT label FROM parcels p WHERE p.id = edits.entityId)
          WHEN 'unit' THEN (SELECT p.label FROM units u JOIN parcels p ON p.id = u.parcelId WHERE u.id = edits.entityId)
          WHEN 'rent' THEN (SELECT p.label FROM rents r JOIN units u ON u.id = r.unitId JOIN parcels p ON p.id = u.parcelId WHERE r.id = edits.entityId)
          ELSE (SELECT name FROM managers m WHERE m.id = edits.entityId) END`,
      })
      .from(edits)
      .where(and(before ? lt(edits.id, before) : undefined, ip ? eq(edits.ip, ip) : undefined))
      .orderBy(desc(edits.id))
      .limit(100),
  );
});

// Undoes one edit: hides what it added, unhides what it deleted, or puts back the values it
// changed. Logged like any other edit, with the note "Reverted edit #N". Returns an error message,
// or null when done.
async function undo(c: C, db: Db, e: typeof edits.$inferSelect): Promise<string | null> {
  // Companies have no `hidden` column yet, so their creation can't be undone here.
  const table = { unit: units, rent: rents, parcel: parcels, manager: null }[e.entity];
  const set: Record<string, unknown> | null =
    e.action === "create"
      ? { hidden: true }
      : e.action === "delete" || e.action === "hide"
        ? { hidden: false }
        : e.action === "update"
          ? (e.before as Record<string, unknown> | null)
          : null;
  // Only real columns, in case an old log entry has fields the table no longer has.
  const keys = table && set ? Object.keys(set).filter((k) => k in getTableColumns(table)) : [];
  if (!table || !set || !keys.length) return `Can't undo a ${e.entity} ${e.action}`;
  const where = sql`${table.id} = ${e.entityId}`;
  // The three tables differ in type only; `keys` are columns of the one picked.
  const [cur] = await db
    .select()
    .from(table as typeof units)
    .where(where);
  if (!cur) return "not found";
  const pick = (o: Record<string, unknown>) => Object.fromEntries(keys.map((k) => [k, o[k]]));
  try {
    await db.batch([
      db
        .update(table as typeof units)
        .set(pick(set))
        .where(where),
      log(
        db,
        await ipOf(c),
        e.entity,
        e.entityId,
        set.hidden === true ? "delete" : "update",
        pick(cur),
        pick(set),
        `Reverted edit #${e.id}`,
      ),
    ]);
  } catch (err) {
    if (String(err).includes("UNIQUE")) return "Another unit has that number now";
    throw err;
  }
  return null;
}

app.post("/admin/edits/:id/revert", async (c) => {
  const db = getDb(c.env.DB);
  const [e] = await db
    .select()
    .from(edits)
    .where(eq(edits.id, Number(c.req.param("id"))));
  if (!e) return c.json({ error: "not found" }, 404);
  const err = await undo(c, db, e);
  return err ? bad(err) : c.json({ ok: true });
});

// Undoes every edit from one IP hash, newest first so stacked changes to a row unwind in order.
// A request may only make so many D1 queries, so this does BULK edits per call; call again with
// `?before=<next>` until `next` is null.
const BULK = 20;
app.post("/admin/ips/:ip/revert", async (c) => {
  const db = getDb(c.env.DB);
  const before = Number(c.req.query("before"));
  const batch = await db
    .select()
    .from(edits)
    .where(and(eq(edits.ip, c.req.param("ip")), before ? lt(edits.id, before) : undefined))
    .orderBy(desc(edits.id))
    .limit(BULK);
  const failed: { id: number; error: string }[] = [];
  for (const e of batch) {
    const error = await undo(c, db, e);
    if (error) failed.push({ id: e.id, error });
  }
  return c.json({ failed, next: batch.length === BULK ? batch.at(-1)!.id : null });
});

export default app;
