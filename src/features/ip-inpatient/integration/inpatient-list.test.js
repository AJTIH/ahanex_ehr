import { afterAll, describe, expect, it, vi } from "vitest";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { ipInpatientService } from "@/features/ip-inpatient/services/ipInpatientService";
import { closePool, one } from "../../../../test-support/integration-db.js";
import { admissionInput, createBed, createStation, ipActor, roomOfBed } from "../../../../test-support/ip-fixtures.js";

vi.mock("@/lib/auth/request-context", () => ({ getRequestContext: vi.fn(async () => ({ ip: "10.0.0.9" })) }));

afterAll(closePool);

const ids = (result) => result.rows.map((r) => r.admissionId);
const nameOf = async (patientId) => (await one("SELECT full_name FROM patients WHERE id = ?", [patientId])).full_name;

// Admits a fresh patient (in a bed when given) and returns the admission id and the patient's unique name, so a search finds only this one.
async function admit(actor, bedId = null) {
  const input = await admissionInput(actor, { bedId });
  const { id } = await ipAdmissionService.admit(actor, input);
  return { id, name: await nameOf(input.patientId), doctorId: input.consultantDoctorId };
}

describe("Inpatient list on MySQL", () => {
  it("finds a patient under the station of the room their bed is in, and under no other", async () => {
    const actor = await ipActor();
    const bedId = await createBed();
    const station = await createStation({ roomIds: [await roomOfBed(bedId)] });
    const other = await createStation();
    const { id, name } = await admit(actor, bedId);

    expect(ids(await ipInpatientService.list(actor, { stationId: String(station), q: name }))).toEqual([id]);
    expect(ids(await ipInpatientService.list(actor, { stationId: String(other), q: name }))).toEqual([]);
    expect(ids(await ipInpatientService.list(actor, { stationId: "none", q: name }))).toEqual([]);
  });

  it("lists a patient with no bed, and one in a room with no station, under 'No station'", async () => {
    const actor = await ipActor();
    const noBed = await admit(actor);
    const unstationed = await admit(actor, await createBed());

    expect(ids(await ipInpatientService.list(actor, { stationId: "none", q: noBed.name }))).toEqual([noBed.id]);
    expect(ids(await ipInpatientService.list(actor, { stationId: "none", q: unstationed.name }))).toEqual([unstationed.id]);
  });

  it("filters by consultant doctor", async () => {
    const actor = await ipActor();
    const first = await admit(actor);
    const second = await admit(actor);
    expect(ids(await ipInpatientService.list(actor, { doctorId: String(first.doctorId) }))).toEqual([first.id]);
    expect(ids(await ipInpatientService.list(actor, { doctorId: String(second.doctorId), stationId: "none" }))).toEqual([second.id]);
  });

  it("never lists a discharged or cancelled admission, even with filters", async () => {
    const actor = await ipActor();
    const gone = await admit(actor);
    const cancelled = await admit(actor);
    const { db } = await import("@/lib/db/mysql");
    await db.execute("UPDATE ip_admissions SET status = 'DISCHARGED' WHERE id = ?", [gone.id]);
    await db.execute("UPDATE ip_admissions SET status = 'CANCELLED' WHERE id = ?", [cancelled.id]);

    expect(ids(await ipInpatientService.list(actor, { q: gone.name }))).toEqual([]);
    expect(ids(await ipInpatientService.list(actor, { stationId: "none", doctorId: String(gone.doctorId) }))).toEqual([]);
    expect(ids(await ipInpatientService.list(actor, { q: cancelled.name }))).toEqual([]);
  });

  it("treats a nonsense filter as no filter and a deactivated station as still holding its patients", async () => {
    const actor = await ipActor();
    const bedId = await createBed();
    const station = await createStation({ roomIds: [await roomOfBed(bedId)], isActive: false });
    const { id, name } = await admit(actor, bedId);

    expect(ids(await ipInpatientService.list(actor, { stationId: "abc", doctorId: "-4", q: name }))).toEqual([id]);
    expect(ids(await ipInpatientService.list(actor, { stationId: String(station), q: name }))).toEqual([id]);
    const result = await ipInpatientService.list(actor, {});
    expect(result.stations.map((s) => s.id)).not.toContain(station);
  });

  it("opens the file of an admitted patient and refuses a discharged one", async () => {
    const actor = await ipActor();
    const open = await admit(actor);
    const { patient } = await ipInpatientService.file(actor, open.id);
    expect(patient.admissionId).toBe(open.id);
    const { db } = await import("@/lib/db/mysql");
    await db.execute("UPDATE ip_admissions SET status = 'DISCHARGED' WHERE id = ?", [open.id]);
    await expect(ipInpatientService.file(actor, open.id)).rejects.toMatchObject({ status: 404 });
  });
});
