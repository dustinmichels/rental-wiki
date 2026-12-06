export type LatLng = { lat: number; lng: number };

// A parcel from the assessor data in public/addresses/ (one per address label).
export type Place = {
  label: string;
  id: string; // MassGIS LOC_ID
  pos: LatLng;
  style: string | null; // building style, e.g. "3 fam Conv"
  units: string[] | null; // unit numbers the assessor lists (condos only)
  count: number | null; // number of units, when the assessor knows
};

// `mine`: this browser added it less than 24 hours ago, so it may change it freely or delete it.
// Anyone may change the rest with a note. `edited`: it has changes in its history.
export type Rent = { id: number; date: string; amount: number; mine: boolean; edited: boolean }; // date: "YYYY-MM-DD", dollars
// house: the whole building (name ""). room: one bedroom rented on its own inside unit `name`
// ("" = in a house), optional `room` label; its rent is already per person.
// bedrooms are null for rooms and for units added before they were asked for; bathrooms are
// optional.
export type Unit = {
  id: number;
  kind: "house" | "unit" | "room";
  name: string;
  room: string;
  bedrooms: number | null; // 0 = studio
  bathrooms: number | null;
  sqft: number | null; // rooms only, optional
  sharedBath: boolean | null; // rooms only; null for rooms from before it was asked
  sharedKitchen: boolean | null;
  mine: boolean;
  edited: boolean;
  rents: Rent[];
};
export type Manager = { id: number; name: string; address: string };

// GET /api/edits/:entity/:id, newest first. `before`/`after` hold the changed fields.
export type Edit = {
  action: "create" | "update" | "delete" | "hide";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  createdAt: string;
};

// GET /api/parcels/:id
export type ParcelDetail = {
  id: string;
  manager: Manager | null;
  individual: boolean;
  units: Unit[];
};

// GET /api/parcels: buildings with at least one unit; `perPerson` is each unit's latest rent
// divided by its bedrooms (studio = 1; rooms as-is), for units with a known bedroom count.
export type ParcelSummary = LatLng & {
  id: string;
  label: string;
  units: number;
  perPerson: number[];
};
