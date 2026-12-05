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

export type Rent = { month: string; amount: number }; // month: "YYYY-MM", amount in dollars
// bedrooms/bathrooms are null only for units added before they were asked for.
export type Unit = {
  id: number;
  name: string;
  bedrooms: number | null; // 0 = studio
  bathrooms: number | null;
  rents: Rent[];
};
export type Manager = { id: number; name: string; address: string };

// GET /api/parcels/:id
export type ParcelDetail = {
  id: string;
  manager: Manager | null;
  individual: boolean;
  units: Unit[];
};

// GET /api/parcels: buildings with at least one unit; `perPerson` is each unit's latest rent
// divided by its bedrooms (studio = 1), for units with a known bedroom count.
export type ParcelSummary = LatLng & {
  id: string;
  label: string;
  units: number;
  perPerson: number[];
};
