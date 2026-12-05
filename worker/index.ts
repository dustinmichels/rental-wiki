import { Hono } from "hono";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { getDb, type Db } from "./db";
import { managers, parcels, rents, units } from "./db/schema";

// Anonymous wiki: no login, anyone may add and correct data.
// shortcut: no rate limiting or edit history; add a Workers Rate Limiting binding and a
// revisions table if vandalism shows up.
const app = new Hono<{ Bindings: Env }>().basePath("/api");

const PARCEL_ID = /^F_\d+_\d+$/; // MassGIS LOC_ID, see scripts/addresses.sql
const MONTH = /^(19|20)\d\d-(0[1-9]|1[0-2])$/;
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

// "Unit 2", "Apt 2", "#2" → "2".
const unitName = (v: unknown) => str(v, 30)?.replace(/^(unit|apt\.?|apartment|#)\s*/i, "") || null;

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

async function detail(db: Db, id: string) {
  const [parcel] = await db.select().from(parcels).where(eq(parcels.id, id));
  const [manager] = parcel?.managerId
    ? await db.select().from(managers).where(eq(managers.id, parcel.managerId))
    : [];
  const unitRows = await db
    .select()
    .from(units)
    .where(eq(units.parcelId, id))
    .orderBy(asc(units.name));
  const rentRows = await db
    .select({ unitId: rents.unitId, month: rents.month, amount: rents.amount })
    .from(rents)
    .innerJoin(units, eq(units.id, rents.unitId))
    .where(eq(units.parcelId, id))
    .orderBy(asc(rents.month));
  return {
    id,
    manager: manager ? { id: manager.id, name: manager.name, address: manager.address } : null,
    individual: parcel?.individual ?? false,
    units: unitRows.map((u) => ({
      id: u.id,
      name: u.name,
      bedrooms: u.bedrooms,
      bathrooms: u.bathrooms,
      rents: rentRows
        .filter((r) => r.unitId === u.id)
        .map(({ month, amount }) => ({ month, amount })),
    })),
  };
}

// Parcels with at least one unit, for the map and the "recently added" list. `perPerson` holds
// each unit's latest rent split per bedroom (studio = 1 person), skipping units without a bedroom
// count; the map takes medians over them per census area (src/areas.ts).
app.get("/parcels", async (c) => {
  const db = getDb(c.env.DB);
  const rows = await db
    .select({
      id: parcels.id,
      label: parcels.label,
      lat: parcels.lat,
      lng: parcels.lng,
      units: count(units.id),
    })
    .from(parcels)
    .innerJoin(units, eq(units.parcelId, parcels.id))
    .groupBy(parcels.id)
    .orderBy(desc(sql`max(${units.createdAt})`));
  const latest = await db
    .select({ parcelId: units.parcelId, amount: rents.amount, bedrooms: units.bedrooms })
    .from(rents)
    .innerJoin(units, eq(units.id, rents.unitId))
    .where(
      sql`${units.bedrooms} IS NOT NULL AND ${rents.month} = (SELECT max(r2.month) FROM rents r2 WHERE r2.unitId = ${rents.unitId})`,
    );
  const byParcel = Map.groupBy(latest, (r) => r.parcelId);
  return c.json(
    rows.map((p) => ({
      ...p,
      perPerson:
        byParcel.get(p.id)?.map((r) => Math.round(r.amount / Math.max(r.bedrooms!, 1))) ?? [],
    })),
  );
});

app.get("/parcels/:id", async (c) => c.json(await detail(getDb(c.env.DB), c.req.param("id"))));

// Every rent on record, one row per unit-month, as CSV or GeoJSON points. Only parcels with rents.
app.get("/export/:format{csv|geojson}", async (c) => {
  const rows = await getDb(c.env.DB)
    .select({
      parcel_id: parcels.id,
      address: parcels.label,
      lat: parcels.lat,
      lng: parcels.lng,
      manager: managers.name,
      individual_landlord: parcels.individual,
      unit: units.name,
      bedrooms: units.bedrooms,
      bathrooms: units.bathrooms,
      month: rents.month,
      rent: rents.amount,
    })
    .from(rents)
    .innerJoin(units, eq(units.id, rents.unitId))
    .innerJoin(parcels, eq(parcels.id, units.parcelId))
    .leftJoin(managers, eq(managers.id, parcels.managerId))
    .orderBy(asc(parcels.label), asc(units.name), asc(rents.month));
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
app.put("/parcels/:id/manager", async (c) => {
  const id = c.req.param("id");
  if (!PARCEL_ID.test(id)) return c.json({ error: "not found" }, 404);
  const db = getDb(c.env.DB);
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
  await db.update(parcels).set({ managerId, individual }).where(eq(parcels.id, id));
  return c.json(await detail(db, id));
});

app.post("/parcels/:id/units", async (c) => {
  const id = c.req.param("id");
  if (!PARCEL_ID.test(id)) return c.json({ error: "not found" }, 404);
  const db = getDb(c.env.DB);
  const b = await body(c);
  const name = unitName(b.name);
  if (!name) return bad("Unit name is required (max 30 characters)");
  const { bedrooms, bathrooms } = b;
  if (!Number.isInteger(bedrooms) || (bedrooms as number) < 0 || (bedrooms as number) > 20)
    return bad("Bedrooms must be a whole number from 0 (studio) to 20");
  const baths = bathrooms as number;
  if (typeof baths !== "number" || !Number.isInteger(baths * 2) || baths < 0 || baths > 20)
    return bad("Bathrooms must be a number from 0 to 20, in halves (e.g. 1.5)");
  const err = await ensureParcel(db, id, b);
  if (err) return bad(err);
  const [row] = await db
    .insert(units)
    .values({ parcelId: id, name, bedrooms: bedrooms as number, bathrooms: baths })
    .onConflictDoNothing()
    .returning();
  if (!row) return bad(`Unit ${name} already exists`);
  return c.json(await detail(db, id), 201);
});

// Only empty units can be removed, so a typo can be fixed without wiping anyone's rent history.
app.delete("/units/:id", async (c) => {
  const db = getDb(c.env.DB);
  const id = Number(c.req.param("id"));
  const [unit] = await db.select().from(units).where(eq(units.id, id));
  if (!unit) return c.json({ error: "not found" }, 404);
  const [r] = await db.select({ n: count() }).from(rents).where(eq(rents.unitId, id));
  if (r!.n) return bad("Delete this unit's rents first");
  await db.delete(units).where(eq(units.id, id));
  return c.json(await detail(db, unit.parcelId));
});

app.put("/units/:id/rents/:month", async (c) => {
  const db = getDb(c.env.DB);
  const unitId = Number(c.req.param("id"));
  const month = c.req.param("month");
  const amount = Number((await body(c)).amount);
  if (!MONTH.test(month)) return bad("Month must look like 2025-09");
  if (!Number.isInteger(amount) || amount < 1 || amount > 100_000)
    return bad("Rent must be a whole dollar amount between $1 and $100,000");
  const [unit] = await db.select().from(units).where(eq(units.id, unitId));
  if (!unit) return c.json({ error: "not found" }, 404);
  await db
    .insert(rents)
    .values({ unitId, month, amount })
    .onConflictDoUpdate({ target: [rents.unitId, rents.month], set: { amount } });
  return c.json(await detail(db, unit.parcelId));
});

app.delete("/units/:id/rents/:month", async (c) => {
  const db = getDb(c.env.DB);
  const unitId = Number(c.req.param("id"));
  const [unit] = await db.select().from(units).where(eq(units.id, unitId));
  if (!unit) return c.json({ error: "not found" }, 404);
  await db
    .delete(rents)
    .where(and(eq(rents.unitId, unitId), eq(rents.month, c.req.param("month"))));
  return c.json(await detail(db, unit.parcelId));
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
  const [row] = await db
    .insert(managers)
    .values({ name, address })
    .onConflictDoNothing()
    .returning();
  if (!row) return bad(`"${name}" already exists; pick it from the list`);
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
