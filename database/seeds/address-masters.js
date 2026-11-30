// The address lists of the HRM masters (Settings > HRM > Nationalities, States, Districts, Localities), the one address list of the app:
// the patient registration form and the employee file both pick from them.
//   India, every state and union territory, the 14 districts of Kerala, and every Kerala post-office locality with its pincode.
// The localities come from the India Post "All India Pincode Directory" (data.gov.in, Government Open Data License - India), cleaned and written to
// database/seeds/data/kerala-localities.json by scripts/address/build-kerala-localities.mjs (re-run it when the directory is refreshed).
// A name that appears twice in a district with different pincodes carries its pincode in brackets, because a district cannot hold the same locality
// name twice.
//
// Loaded by database/seed.js; idempotent (INSERT IGNORE on the existing unique keys): a row already there, typed in the app or imported from the
// old system, is left exactly as it is.
import { readFileSync } from "node:fs";

const NATIONALITY = "India";

export const STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand",
  "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha",
  "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
];

const KERALA = "Kerala";

// { district name: [[locality name, pincode], ...] }
function keralaLocalities() {
  return JSON.parse(readFileSync(new URL("./data/kerala-localities.json", import.meta.url), "utf8"));
}

async function idOf(conn, table, where, params) {
  const [[row]] = await conn.execute(`SELECT id FROM ${table} WHERE ${where} LIMIT 1`, params);
  return row.id;
}

export async function seedAddressMasters(conn, campusId) {
  await conn.execute("INSERT IGNORE INTO nationalities (campus_id, name) VALUES (?, ?)", [campusId, NATIONALITY]);
  const nationalityId = await idOf(conn, "nationalities", "campus_id = ? AND name = ?", [campusId, NATIONALITY]);

  for (const name of STATES) {
    await conn.execute("INSERT IGNORE INTO states (campus_id, nationality_id, name) VALUES (?, ?, ?)", [campusId, nationalityId, name]);
  }
  const keralaId = await idOf(conn, "states", "nationality_id = ? AND name = ?", [nationalityId, KERALA]);

  for (const [district, localities] of Object.entries(keralaLocalities())) {
    await conn.execute("INSERT IGNORE INTO districts (campus_id, state_id, name) VALUES (?, ?, ?)", [campusId, keralaId, district]);
    const districtId = await idOf(conn, "districts", "state_id = ? AND name = ?", [keralaId, district]);
    for (const [name, pincode] of localities) {
      await conn.execute("INSERT IGNORE INTO localities (campus_id, district_id, name, pincode) VALUES (?, ?, ?, ?)", [campusId, districtId, name, pincode]);
    }
  }
}
