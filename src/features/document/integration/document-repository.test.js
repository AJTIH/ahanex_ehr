import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as documentRepository from "@/features/document/repositories/documentRepository";
import * as employeeRepository from "@/features/employee/repositories/employeeRepository";
import * as fileRepository from "@/features/file/repositories/fileRepository";
import { db } from "@/lib/db/mysql";
import { withTransaction } from "@/lib/db/transaction";
import { newStorageKey } from "@/lib/storage/storage-keys";
import { campusId, closePool, createUserWithRole, one, unique } from "../../../../test-support/integration-db.js";
import { connect } from "../../../../test-support/test-database.js";
import { createTestEmployee } from "../../../../test-support/employees.js";

afterAll(closePool);

const NO_FILTER = { q: "", view: "ALL", entityId: null, masterId: null, groupId: null };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Marks that make this file's rows findable by the list's own search, so rows of other files never interfere.
const MARK = unique("DOCIT"); // the documents of the view / filter tests
const PAGED = unique("DOCPG"); // 51 documents: one more than a page
const SOLO = unique("DOCONE"); // documents a single test owns
// Numbers and codes have short columns (30 and 10 characters), so they get a shorter unique stem.
const STEM = `${process.pid.toString(36)}${Date.now().toString(36)}`.toUpperCase();
let serial = 0;
const nextNo = () => `DOC-IT-${STEM}-${String(++serial).padStart(4, "0")}`.slice(0, 30); // padded, so one number is never the start of another
const shortCode = () => `T${Date.now().toString(36).slice(-6)}${(++serial).toString(36)}`.toUpperCase().slice(0, 10);

let CAMPUS;
let USER; // created_by / uploaded_by of everything here
let TODAY; // today's date at the campus, as the database sees it
let QMT;
let RMT;
let COMMON; // a stream that does not ask for the institution
let ACADEMIC;
let RENEWAL;
let PERMANENT;
let ORG; // the hospital
let masterA; // a master category of this file, with its number
let masterB;
let subPlain; // level 2 under masterA, no nested categories
let subWithNested; // level 2 under masterA ...
let nested; // ... and its level-3 category
let subOther; // level 2 under masterB
let room; // { id, floorId, buildingId } of this file's own building
const people = {}; // asha, binu, chitra -> employee id
const docs = {}; // the documents of the view tests, by name

// A calendar day `days` after (or before) a YYYY-MM-DD date.
function addDays(day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function insertRow(sql, params) {
  const [result] = await db.execute(sql, params);
  return Number(result.insertId);
}

const insertCategory = (parentId, levelNo, name, { categoryNo = null, sortOrder = 1, isActive = 1 } = {}) =>
  insertRow("INSERT INTO document_categories (campus_id, parent_category_id, level_no, category_no, name, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)", [
    CAMPUS, parentId, levelNo, categoryNo, name, sortOrder, isActive,
  ]);

// One employee the way the employee service writes it: person, employee, first assignment.
async function addEmployee(name, departmentId, designationId) {
  const personId = Number(await employeeRepository.insertPerson({ campusId: CAMPUS, fullName: name, createdBy: null }));
  const id = await createTestEmployee({ campusId: CAMPUS, personId, organizationId: ORG });
  await employeeRepository.insertAssignment({ employeeId: id, departmentId, designationId, effectiveFrom: "2026-01-05", createdBy: null });
  return id;
}

// A stored file as the file engine leaves it right after an upload for the Doc module.
async function addFile(patch = {}) {
  return fileRepository.insertFile({
    campusId: CAMPUS, purpose: "DOCUMENT", storageKey: newStorageKey(), originalName: `${unique("docfile")}.pdf`, mimeType: "application/pdf",
    sizeBytes: 1234, sha256: "a".repeat(64), encKeyWrapped: `k1:${"x".repeat(60)}`, encNonce: "AAAAAAAAAAA=", scanStatus: "CLEAN",
    scanner: "mock", sensitivity: "NORMAL", sourceModule: "doc", uploadedBy: USER, ...patch,
  });
}

// One document the way the service writes it. 09:30 on 10 March 2026 at the campus is 04:00 UTC.
function addDoc(patch = {}) {
  return documentRepository.insertDocument(
    {
      campusId: CAMPUS, documentNo: nextNo(), title: `${SOLO} Document`, description: null, legalEntityId: QMT, streamId: COMMON, organizationId: null,
      categoryId: subPlain, groupId: PERMANENT, documentAt: new Date("2026-03-10T09:30:00+05:30"), validFrom: null, validTo: null, isSecure: false,
      roomId: null, createdBy: USER, ...patch,
    },
    db,
  );
}
const renewal = (validTo, patch = {}) => ({ groupId: RENEWAL, validFrom: "2020-01-01", validTo, ...patch });

const titles = (rows, mark = MARK) => rows.map((r) => r.title.replace(`${mark} `, ""));
const list = (filters = {}, page = 1, campus = CAMPUS) => documentRepository.listDocuments(campus, { ...NO_FILTER, q: MARK, ...filters }, page);
const count = (filters = {}, campus = CAMPUS) => documentRepository.countDocuments(campus, { ...NO_FILTER, q: MARK, ...filters });

beforeAll(async () => {
  CAMPUS = await campusId();
  USER = await createUserWithRole({ roleCode: "ADMIN" });
  TODAY = (await one("SELECT DATE_FORMAT(DATE(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+05:30')), '%Y-%m-%d') AS today")).today;
  const idOf = async (table, code) => Number((await one(`SELECT id FROM ${table} WHERE campus_id = ? AND code = ?`, [CAMPUS, code])).id);
  QMT = await idOf("legal_entities", "QMT");
  RMT = await idOf("legal_entities", "RMT");
  COMMON = await idOf("document_streams", "COMMON");
  ACADEMIC = await idOf("document_streams", "ACADEMIC");
  RENEWAL = await idOf("document_groups", "RENEWAL");
  PERMANENT = await idOf("document_groups", "PERMANENT");
  ORG = Number((await one("SELECT id FROM organizations WHERE code = 'TMH'")).id);

  // This file's own categories, numbered above anything the seed or another file has used.
  const highest = Number((await one("SELECT COALESCE(MAX(category_no), 0) AS n FROM document_categories WHERE campus_id = ?", [CAMPUS])).n);
  masterA = { no: highest + 1, name: `${MARK} Master A` };
  masterB = { no: highest + 2, name: `${MARK} Master B` };
  masterA.id = await insertCategory(null, 1, masterA.name, { categoryNo: masterA.no, sortOrder: 901 });
  masterB.id = await insertCategory(null, 1, masterB.name, { categoryNo: masterB.no, sortOrder: 902 });
  subPlain = await insertCategory(masterA.id, 2, `${MARK} Sub plain`, { sortOrder: 1 });
  subWithNested = await insertCategory(masterA.id, 2, `${MARK} Sub with nested`, { sortOrder: 2 });
  nested = await insertCategory(subWithNested, 3, `${MARK} Nested`);
  subOther = await insertCategory(masterB.id, 2, `${MARK} Sub other`);

  // This file's own building -> floor -> room.
  const buildingId = await insertRow("INSERT INTO buildings (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, shortCode(), `${MARK} Building`]);
  const floorId = await insertRow("INSERT INTO floors (building_id, code, name, level_number) VALUES (?, ?, ?, 0)", [buildingId, shortCode(), `${MARK} Floor`]);
  room = { id: await insertRow("INSERT INTO rooms (floor_id, code, name) VALUES (?, ?, ?)", [floorId, shortCode(), `${MARK} Room`]), floorId, buildingId };

  const department = Number((await one("SELECT id FROM departments WHERE organization_id = ? AND name = 'Human Resources'", [ORG])).id);
  const designation = Number((await one("SELECT id FROM designations WHERE organization_id = ? AND name = 'Manager'", [ORG])).id);
  people.asha = await addEmployee(`${MARK} Asha`, department, designation);
  people.binu = await addEmployee(`${MARK} Binu`, department, designation);
  people.chitra = await addEmployee(`${MARK} Chitra`, department, designation);

  // The documents of the view and filter tests, in this order (the list is newest first, so it shows them reversed).
  docs.soon = await addDoc({ title: `${MARK} Soon`, ...renewal(addDays(TODAY, 10)) });
  docs.expired = await addDoc({ title: `${MARK} Expired`, ...renewal(addDays(TODAY, -3)) });
  docs.valid = await addDoc({ title: `${MARK} Valid`, ...renewal(addDays(TODAY, 90)), legalEntityId: RMT });
  docs.permanent = await addDoc({ title: `${MARK} Permanent`, categoryId: subOther });
  docs.archived = await addDoc({ title: `${MARK} Archived`, ...renewal(addDays(TODAY, 5)) });
  docs.approved = await addDoc({ title: `${MARK} Approved`, categoryId: nested });
  docs.today = await addDoc({ title: `${MARK} Today`, ...renewal(TODAY) });
  docs.day30 = await addDoc({ title: `${MARK} Day30`, ...renewal(addDays(TODAY, 30)) });
  docs.day31 = await addDoc({ title: `${MARK} Day31`, ...renewal(addDays(TODAY, 31)) });
  await documentRepository.setArchived(docs.archived, true, USER, db);
  await db.execute("UPDATE documents SET status = 'APPROVED' WHERE id = ?", [docs.approved]);

  // One more than a page (PAGE_SIZE is 50).
  for (let n = 1; n <= 51; n++) await addDoc({ title: `${PAGED} ${String(n).padStart(2, "0")}` });
});

// The repository's SQL against the real schema of migration 0032.
describe("documentRepository on MySQL", () => {
  describe("a document", () => {
    it("round-trips every column, with the names of what it points at", async () => {
      const documentNo = nextNo();
      const id = await addDoc({
        documentNo, title: `${SOLO} Round trip`, description: "Kept in the red folder", legalEntityId: RMT, streamId: ACADEMIC, organizationId: ORG,
        categoryId: subPlain, groupId: RENEWAL, validFrom: "2026-01-01", validTo: "2026-12-31", isSecure: true, roomId: room.id,
      });
      expect(typeof id).toBe("number");
      const row = await documentRepository.getDocument(id);
      expect(row).toMatchObject({
        document_no: documentNo,
        title: `${SOLO} Round trip`,
        description: "Kept in the red folder",
        status: "DRAFT", // the column default
        is_secure: 1,
        current_version_no: 1, // the column default
        entity_code: "RMT",
        entity_name: "Royal Medical Trust",
        stream_name: "Academic",
        group_name: "Renewal documents",
        document_date: "2026-03-10",
        document_time: "09:30",
        valid_from: "2026-01-01",
        valid_to: "2026-12-31",
        is_archived: 0,
      });
      expect(Number(row.id)).toBe(id);
      expect(Number(row.campus_id)).toBe(CAMPUS);
      expect(Number(row.legal_entity_id)).toBe(RMT);
      expect(Number(row.stream_id)).toBe(ACADEMIC);
      expect(Number(row.group_id)).toBe(RENEWAL);
      expect(Number(row.organization_id)).toBe(ORG);
      expect(Number(row.category_id)).toBe(subPlain);
      expect(Number(row.room_id)).toBe(room.id);
      expect(Number((await one("SELECT created_by FROM documents WHERE id = ?", [id])).created_by)).toBe(USER);
    });

    it("stores the document time as a UTC instant and reads it back as the campus date and time", async () => {
      // Entered as 09:30 on 10 March at the campus (UTC+05:30): 04:00 UTC the same day.
      const morning = await addDoc({ title: `${SOLO} Morning`, documentAt: new Date("2026-03-10T09:30:00+05:30") });
      expect((await one("SELECT DATE_FORMAT(document_at, '%Y-%m-%d %H:%i:%s') AS stored_at FROM documents WHERE id = ?", [morning])).stored_at).toBe("2026-03-10 04:00:00");
      expect(await documentRepository.getDocument(morning)).toMatchObject({ document_date: "2026-03-10", document_time: "09:30" });

      // Just after midnight at the campus is still the evening before in UTC: the DATE must not slip a day.
      const night = await addDoc({ title: `${SOLO} Night`, documentAt: new Date("2026-03-10T00:15:00+05:30") });
      expect((await one("SELECT DATE_FORMAT(document_at, '%Y-%m-%d %H:%i:%s') AS stored_at FROM documents WHERE id = ?", [night])).stored_at).toBe("2026-03-09 18:45:00");
      expect(await documentRepository.getDocument(night)).toMatchObject({ document_date: "2026-03-10", document_time: "00:15" });

      // The last minute of the year at the campus.
      const yearEnd = await addDoc({ title: `${SOLO} Year end`, documentAt: new Date("2026-12-31T23:59:00+05:30") });
      expect(await documentRepository.getDocument(yearEnd)).toMatchObject({ document_date: "2026-12-31", document_time: "23:59" });
      const [listed] = await documentRepository.listDocuments(CAMPUS, { ...NO_FILTER, q: `${SOLO} Year end` }, 1);
      expect(listed).toMatchObject({ document_date: "2026-12-31", document_time: "23:59" });
    });

    it("validity dates come back as 'YYYY-MM-DD' text, never as a Date a time zone could shift; empty ones are null", async () => {
      const dated = await addDoc({ title: `${SOLO} Dated`, ...renewal("2026-12-31", { validFrom: "2026-01-01" }) });
      const row = await documentRepository.getDocument(dated);
      for (const key of ["valid_from", "valid_to", "document_date"]) {
        expect(typeof row[key], key).toBe("string");
        expect(row[key]).toMatch(DAY);
      }
      expect(row).toMatchObject({ valid_from: "2026-01-01", valid_to: "2026-12-31" });

      const plain = await documentRepository.getDocument(await addDoc({ title: `${SOLO} Undated`, description: undefined, organizationId: undefined, roomId: undefined }));
      expect(plain).toMatchObject({ valid_from: null, valid_to: null, days_left: null, description: null, organization_id: null, room_id: null, is_secure: 0 });
    });

    it("days_left is valid_to minus today at the campus: positive ahead, 0 on the day, negative once expired", async () => {
      const left = async (id) => Number((await documentRepository.getDocument(id)).days_left);
      expect(await left(docs.soon)).toBe(10);
      expect(await left(docs.today)).toBe(0);
      expect(await left(docs.expired)).toBe(-3);
      expect(await left(docs.valid)).toBe(90);
      expect((await documentRepository.getDocument(docs.permanent)).days_left).toBeNull();
      // The list carries the same figure.
      const rows = await list();
      expect(Number(rows.find((r) => Number(r.id) === docs.expired).days_left)).toBe(-3);
      expect(Number(rows.find((r) => Number(r.id) === docs.day30).days_left)).toBe(30);
    });

    it("a document under a sub category (level 2): the master category is its parent, and there is no nested name", async () => {
      const row = await documentRepository.getDocument(docs.soon);
      expect(row).toMatchObject({ category_level: 2, master_name: masterA.name, master_no: masterA.no, sub_name: `${MARK} Sub plain`, nested_name: null });
      expect(Number(row.master_id)).toBe(masterA.id);
      expect(Number(row.sub_id)).toBe(subPlain);
      expect(Number(row.category_id)).toBe(subPlain);
    });

    it("a document under a nested category (level 3): the master category is two steps up, the sub category one", async () => {
      const row = await documentRepository.getDocument(docs.approved);
      expect(row).toMatchObject({ category_level: 3, master_name: masterA.name, master_no: masterA.no, sub_name: `${MARK} Sub with nested`, nested_name: `${MARK} Nested` });
      expect(Number(row.master_id)).toBe(masterA.id);
      expect(Number(row.sub_id)).toBe(subWithNested);
      expect(Number(row.category_id)).toBe(nested);
      // The list gives the same three names.
      const listed = (await list()).find((r) => Number(r.id) === docs.approved);
      expect(listed).toMatchObject({ master_name: masterA.name, sub_name: `${MARK} Sub with nested`, nested_name: `${MARK} Nested` });
    });

    it("updates the details, empties what no longer applies, and records who did it; the number and status stay", async () => {
      const documentNo = nextNo();
      const id = await addDoc({
        documentNo, title: `${SOLO} Before`, description: "old", streamId: ACADEMIC, organizationId: ORG, ...renewal("2026-12-31"), isSecure: true, roomId: room.id,
      });
      const editor = await createUserWithRole({ roleCode: "ADMIN" });
      await documentRepository.updateDocument(
        id,
        {
          title: `${SOLO} After`, description: null, legalEntityId: RMT, streamId: COMMON, organizationId: null, categoryId: nested, groupId: PERMANENT,
          documentAt: new Date("2026-04-01T18:05:00+05:30"), validFrom: null, validTo: null, isSecure: false, roomId: null, updatedBy: editor,
        },
        db,
      );
      const row = await documentRepository.getDocument(id);
      expect(row).toMatchObject({
        document_no: documentNo, status: "DRAFT", title: `${SOLO} After`, description: null, entity_code: "RMT", stream_name: "Trust / Company common",
        group_name: "Permanent documents", organization_id: null, category_level: 3, nested_name: `${MARK} Nested`, document_date: "2026-04-01", document_time: "18:05",
        valid_from: null, valid_to: null, days_left: null, is_secure: 0, room_id: null,
      });
      expect((await one("SELECT DATE_FORMAT(document_at, '%Y-%m-%d %H:%i:%s') AS stored_at FROM documents WHERE id = ?", [id])).stored_at).toBe("2026-04-01 12:35:00");
      const stamps = await one("SELECT created_by, updated_by FROM documents WHERE id = ?", [id]);
      expect(Number(stamps.created_by)).toBe(USER);
      expect(Number(stamps.updated_by)).toBe(editor);
    });

    it("a missing document is null", async () => {
      expect(await documentRepository.getDocument(999_999_999)).toBeNull();
    });

    it("the number is unique within the campus", async () => {
      const documentNo = nextNo();
      await addDoc({ documentNo });
      await expect(addDoc({ documentNo })).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    });

    it("valid-to before valid-from is refused by the database too (CHECK chk_documents_validity); the same day is allowed", async () => {
      await expect(addDoc({ validFrom: "2026-06-01", validTo: "2026-05-31" })).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      await expect(addDoc({ validFrom: "2026-06-01", validTo: "2026-06-01" })).resolves.toEqual(expect.any(Number));
    });

    it("needs an existing owner, stream, group, category, institution and room (foreign keys)", async () => {
      for (const patch of [{ legalEntityId: 999_999_999 }, { streamId: 999_999_999 }, { groupId: 999_999_999 }, { categoryId: 999_999_999 }, { organizationId: 999_999_999 }, { roomId: 999_999_999 }]) {
        await expect(addDoc(patch), JSON.stringify(patch)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      }
    });

    it("the status accepts only the document lifecycle (ENUM): archived is not a status", async () => {
      const id = await addDoc();
      await db.execute("UPDATE documents SET status = 'APPROVED' WHERE id = ?", [id]);
      expect((await documentRepository.getDocument(id)).status).toBe("APPROVED");
      await expect(db.execute("UPDATE documents SET status = 'ARCHIVED' WHERE id = ?", [id])).rejects.toBeTruthy();
    });
  });

  describe("approveDraft", () => {
    it("approves only a draft: the current version becomes the approved one, who and when are recorded, and a second call changes nothing", async () => {
      const id = await addDoc();
      expect(await documentRepository.approveDraft(id, USER, db)).toBe(1);
      const [[row]] = await db.query("SELECT status, approved_version_no, approved_by, approved_at, current_version_no FROM documents WHERE id = ?", [id]);
      expect(row.status).toBe("APPROVED");
      expect(Number(row.approved_version_no)).toBe(Number(row.current_version_no));
      expect(Number(row.approved_by)).toBe(Number(USER));
      expect(row.approved_at).toBeTruthy();
      expect(await documentRepository.approveDraft(id, USER, db)).toBe(0);
    });

    it("a new version reopens an approved document as a draft, and it can be approved again", async () => {
      const id = await addDoc();
      await documentRepository.approveDraft(id, USER, db);
      await documentRepository.reopenAsDraft(id, USER, db);
      expect((await documentRepository.getDocument(id)).status).toBe("DRAFT");
      expect(await documentRepository.approveDraft(id, USER, db)).toBe(1);
    });
  });

  describe("listDocuments / countDocuments: the quick views", () => {
    it("ALL lists every document that is not archived, newest first", async () => {
      expect(titles(await list())).toEqual(["Day31", "Day30", "Today", "Approved", "Permanent", "Valid", "Expired", "Soon"]);
      expect(await count()).toBe(8);
    });

    it("EXPIRING: valid-to from today up to 30 days ahead, both ends included, never an archived one", async () => {
      expect(titles(await list({ view: "EXPIRING" }))).toEqual(["Day30", "Today", "Soon"]);
      expect(await count({ view: "EXPIRING" })).toBe(3);
    });

    it("EXPIRED: valid-to before today only", async () => {
      expect(titles(await list({ view: "EXPIRED" }))).toEqual(["Expired"]);
      expect(await count({ view: "EXPIRED" })).toBe(1);
    });

    it("DRAFT: drafts that are not archived", async () => {
      expect(titles(await list({ view: "DRAFT" }))).toEqual(["Day31", "Day30", "Today", "Permanent", "Valid", "Expired", "Soon"]);
      expect(await count({ view: "DRAFT" })).toBe(7);
    });

    it("ARCHIVED: only the archived ones, with their status kept", async () => {
      const rows = await list({ view: "ARCHIVED" });
      expect(titles(rows)).toEqual(["Archived"]);
      expect(rows[0]).toMatchObject({ is_archived: 1, status: "DRAFT" });
      expect(await count({ view: "ARCHIVED" })).toBe(1);
    });

    it("a row carries what the list page shows", async () => {
      const row = (await list({ view: "EXPIRED" }))[0];
      expect(row).toMatchObject({
        title: `${MARK} Expired`, status: "DRAFT", is_secure: 0, current_version_no: 1, entity_code: "QMT", group_name: "Renewal documents",
        master_name: masterA.name, master_no: masterA.no, sub_name: `${MARK} Sub plain`, nested_name: null, is_archived: 0,
      });
      expect(row.document_no).toMatch(/^DOC-IT-/);
      expect(row.valid_to).toBe(addDays(TODAY, -3));
    });
  });

  describe("listDocuments / countDocuments: filters, search and paging", () => {
    it("filters by trust or company, and the count matches", async () => {
      expect(titles(await list({ entityId: RMT }))).toEqual(["Valid"]);
      expect(await count({ entityId: RMT })).toBe(1);
      expect(await count({ entityId: QMT })).toBe(7);
    });

    it("filters by master category: documents under its sub categories AND under their nested categories", async () => {
      expect(titles(await list({ masterId: masterB.id }))).toEqual(["Permanent"]);
      expect(await count({ masterId: masterB.id })).toBe(1);
      const underA = titles(await list({ masterId: masterA.id }));
      expect(underA).toContain("Approved"); // filed under a nested category, two steps below the master
      expect(underA).not.toContain("Permanent");
      expect(await count({ masterId: masterA.id })).toBe(7);
      // A sub category's id is not a master category: nothing is two steps below it.
      expect(await list({ masterId: nested })).toEqual([]);
    });

    it("filters by group, and the count matches", async () => {
      expect(titles(await list({ groupId: PERMANENT }))).toEqual(["Approved", "Permanent"]);
      expect(await count({ groupId: PERMANENT })).toBe(2);
      expect(await count({ groupId: RENEWAL })).toBe(6);
    });

    it("filters combine with each other and with the view (AND)", async () => {
      expect(titles(await list({ view: "EXPIRING", entityId: QMT, masterId: masterA.id, groupId: RENEWAL }))).toEqual(["Day30", "Today", "Soon"]);
      expect(await list({ view: "EXPIRING", entityId: RMT })).toEqual([]);
      expect(await count({ view: "EXPIRING", entityId: RMT })).toBe(0);
      // A filter never brings an archived document into another view.
      expect(await list({ view: "EXPIRING", q: `${MARK} Archived` })).toEqual([]);
    });

    it("searches the title and the number, ignoring case", async () => {
      expect(titles(await list({ q: `${MARK} exp`.toLowerCase() }))).toEqual(["Expired"]);
      const number = (await documentRepository.getDocument(docs.valid)).document_no;
      const byNumber = await list({ q: number.toLowerCase() });
      expect(byNumber.map((r) => Number(r.id))).toEqual([docs.valid]);
      expect(await count({ q: number })).toBe(1);
    });

    it("LIKE wildcards typed by a person are literal", async () => {
      expect(await list({ q: `${MARK}%` })).toEqual([]);
      expect(await list({ q: MARK.replace("D", "_") })).toEqual([]); // "_" is not "any character"
      expect(await count({ q: MARK.replace("D", "_") })).toBe(0);
      expect(await count({ q: MARK })).toBe(8); // the mark itself contains "_" and still matches
    });

    it("an injection attempt is only data", async () => {
      expect(await list({ q: "x' OR '1'='1" })).toEqual([]);
      expect(await list({ q: "'; DROP TABLE documents; --" })).toEqual([]);
      expect(await count()).toBe(8); // the table is intact
    });

    it("another campus sees none of these documents", async () => {
      expect(await list({}, 1, CAMPUS + 999_999)).toEqual([]);
      expect(await count({}, CAMPUS + 999_999)).toBe(0);
      expect(await list({ view: "ARCHIVED" }, 1, CAMPUS + 999_999)).toEqual([]);
    });

    it("pages 50 at a time, newest first, and the count is the whole result", async () => {
      const filters = { ...NO_FILTER, q: PAGED };
      const first = await documentRepository.listDocuments(CAMPUS, filters, 1);
      const second = await documentRepository.listDocuments(CAMPUS, filters, 2);
      const third = await documentRepository.listDocuments(CAMPUS, filters, 3);
      expect(first).toHaveLength(50);
      expect(second).toHaveLength(1);
      expect(third).toEqual([]);
      expect(titles(first, PAGED)[0]).toBe("51");
      expect(titles(first, PAGED)[49]).toBe("02");
      expect(titles(second, PAGED)).toEqual(["01"]);
      expect(new Set([...first, ...second].map((r) => Number(r.id))).size).toBe(51);
      expect(await documentRepository.countDocuments(CAMPUS, filters)).toBe(51);
    });

    it("a page number that is not a number is the first page", async () => {
      const rows = await documentRepository.listDocuments(CAMPUS, { ...NO_FILTER, q: PAGED }, "abc; DROP TABLE documents");
      expect(rows).toHaveLength(50);
    });
  });

  describe("countViews (the four figures above the list)", () => {
    it("counts total, expiring, expired and drafts of the campus, leaving archived documents out", async () => {
      const before = await documentRepository.countViews(CAMPUS);
      for (const key of ["total", "expiring", "expired", "drafts"]) expect(typeof before[key], key).toBe("number");

      const soon = await addDoc(renewal(addDays(TODAY, 1))); // expiring, draft
      await addDoc(renewal(addDays(TODAY, -1))); // expired, draft
      await addDoc(); // no validity, draft
      const approved = await addDoc(renewal(addDays(TODAY, 200))); // valid, not a draft
      await db.execute("UPDATE documents SET status = 'APPROVED' WHERE id = ?", [approved]);
      const afterAdding = await documentRepository.countViews(CAMPUS);
      expect(afterAdding).toEqual({ total: before.total + 4, expiring: before.expiring + 1, expired: before.expired + 1, drafts: before.drafts + 3 });

      // Archiving takes a document out of every figure; restoring brings it back.
      await documentRepository.setArchived(soon, true, USER, db);
      expect(await documentRepository.countViews(CAMPUS)).toEqual({ ...afterAdding, total: afterAdding.total - 1, expiring: afterAdding.expiring - 1, drafts: afterAdding.drafts - 1 });
      await documentRepository.setArchived(soon, false, USER, db);
      expect(await documentRepository.countViews(CAMPUS)).toEqual(afterAdding);
    });

    it("agrees with the list's own counts for each view", async () => {
      const counts = await documentRepository.countViews(CAMPUS);
      const all = { ...NO_FILTER };
      expect(counts.total).toBe(await documentRepository.countDocuments(CAMPUS, all));
      expect(counts.expiring).toBe(await documentRepository.countDocuments(CAMPUS, { ...all, view: "EXPIRING" }));
      expect(counts.expired).toBe(await documentRepository.countDocuments(CAMPUS, { ...all, view: "EXPIRED" }));
      expect(counts.drafts).toBe(await documentRepository.countDocuments(CAMPUS, { ...all, view: "DRAFT" }));
    });

    it("a campus without documents gets four zeros, not nulls", async () => {
      expect(await documentRepository.countViews(CAMPUS + 999_999)).toEqual({ total: 0, expiring: 0, expired: 0, drafts: 0 });
    });
  });

  describe("archive and restore", () => {
    it("archiving records when and by whom and keeps the status; restoring clears both", async () => {
      const id = await addDoc({ title: `${SOLO} To archive` });
      const archiver = await createUserWithRole({ roleCode: "ADMIN" });
      await documentRepository.setArchived(id, true, archiver, db);
      let stamps = await one("SELECT archived_at, archived_by, updated_by, status FROM documents WHERE id = ?", [id]);
      expect(stamps.archived_at).toBeTruthy();
      expect(Number(stamps.archived_by)).toBe(archiver);
      expect(Number(stamps.updated_by)).toBe(archiver);
      expect(stamps.status).toBe("DRAFT");
      expect(await documentRepository.getDocument(id)).toMatchObject({ is_archived: 1, status: "DRAFT" });

      await documentRepository.setArchived(id, false, USER, db);
      stamps = await one("SELECT archived_at, archived_by, updated_by FROM documents WHERE id = ?", [id]);
      expect(stamps.archived_at).toBeNull();
      expect(stamps.archived_by).toBeNull();
      expect(Number(stamps.updated_by)).toBe(USER);
      expect(await documentRepository.getDocument(id)).toMatchObject({ is_archived: 0, status: "DRAFT" });
    });

    it("archiving one document leaves the others alone", async () => {
      const mine = await addDoc();
      const other = await addDoc();
      await documentRepository.setArchived(mine, true, USER, db);
      expect((await documentRepository.getDocument(other)).is_archived).toBe(0);
    });
  });

  describe("versions and their files (append-only)", () => {
    it("lists the versions newest first, with the date, the note, who uploaded and when (campus time)", async () => {
      const id = await addDoc({ title: `${SOLO} Versioned` });
      const first = await documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: "2026-03-10", changeNote: null, uploadedBy: USER }, db);
      const second = await documentRepository.insertVersion({ documentId: id, versionNo: 2, versionDate: "2026-06-01", changeNote: "Renewed for the new year", uploadedBy: USER }, db);
      expect(typeof first).toBe("number");

      const versions = await documentRepository.listVersions(id);
      expect(versions.map((v) => [Number(v.id), v.version_no, v.version_date, v.change_note])).toEqual([
        [second, 2, "2026-06-01", "Renewed for the new year"],
        [first, 1, "2026-03-10", null],
      ]);
      const uploader = (await one("SELECT display_name FROM users WHERE id = ?", [USER])).display_name;
      expect(versions[0].uploaded_by_name).toBe(uploader);
      expect(versions[0].uploaded_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      // Uploaded just now: the campus date of "now".
      expect(versions[0].uploaded_at.slice(0, 10)).toBe(TODAY);
      expect(typeof versions[0].version_date).toBe("string");
    });

    it("a document without versions lists none, and versions of another document are not mixed in", async () => {
      const mine = await addDoc();
      const other = await addDoc();
      await documentRepository.insertVersion({ documentId: other, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db);
      expect(await documentRepository.listVersions(mine)).toEqual([]);
      expect(await documentRepository.listVersions(other)).toHaveLength(1);
      expect(await documentRepository.listVersionFiles(mine)).toEqual([]);
    });

    it("a version number cannot repeat within a document (two people adding a version at once)", async () => {
      const id = await addDoc();
      await documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db);
      await expect(documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: "2026-03-11", uploadedBy: USER }, db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
      // ... but another document has its own version 1.
      const other = await addDoc();
      await expect(documentRepository.insertVersion({ documentId: other, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db)).resolves.toEqual(expect.any(Number));
    });

    it("a version needs an existing document and uploader (foreign keys)", async () => {
      const id = await addDoc();
      await expect(documentRepository.insertVersion({ documentId: 999_999_999, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      await expect(documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: "2026-03-10", uploadedBy: 999_999_999 }, db)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    });

    it("keeps the files of each version in the order they were added", async () => {
      const id = await addDoc({ title: `${SOLO} With files` });
      const v1 = await documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db);
      const v2 = await documentRepository.insertVersion({ documentId: id, versionNo: 2, versionDate: "2026-06-01", changeNote: "Renewed", uploadedBy: USER }, db);
      const [a, b, c, d] = [await addFile(), await addFile(), await addFile(), await addFile()];
      // Added in an order that is NOT the order of their ids.
      await documentRepository.insertVersionFiles(v1, [c, a, b], db);
      await documentRepository.insertVersionFiles(v2, [d], db);

      const rows = await documentRepository.listVersionFiles(id);
      expect(rows.map((r) => [Number(r.document_version_id), Number(r.stored_file_id)])).toEqual([
        [v1, c],
        [v1, a],
        [v1, b],
        [v2, d],
      ]);
      const [orders] = await db.query("SELECT stored_file_id, sort_order FROM document_version_files WHERE document_version_id = ? ORDER BY sort_order", [v1]);
      expect(orders.map((r) => [Number(r.stored_file_id), r.sort_order])).toEqual([[c, 1], [a, 2], [b, 3]]);
    });

    it("a stored file belongs to ONE version: attaching it a second time is refused (unique stored_file_id)", async () => {
      const id = await addDoc();
      const v1 = await documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db);
      const v2 = await documentRepository.insertVersion({ documentId: id, versionNo: 2, versionDate: "2026-03-11", changeNote: "x", uploadedBy: USER }, db);
      const other = await addDoc();
      const otherVersion = await documentRepository.insertVersion({ documentId: other, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db);
      const file = await addFile();
      await documentRepository.insertVersionFiles(v1, [file], db);
      await expect(documentRepository.insertVersionFiles(v1, [file], db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" }); // the same version
      await expect(documentRepository.insertVersionFiles(v2, [file], db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" }); // a later version
      await expect(documentRepository.insertVersionFiles(otherVersion, [file], db)).rejects.toMatchObject({ code: "ER_DUP_ENTRY" }); // another document
      expect(await documentRepository.listVersionFiles(other)).toEqual([]);
    });

    it("a version file needs an existing version and stored file (foreign keys)", async () => {
      const id = await addDoc();
      const v1 = await documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db);
      await expect(documentRepository.insertVersionFiles(v1, [999_999_999], db)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      await expect(documentRepository.insertVersionFiles(999_999_999, [await addFile()], db)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
    });

    it("a version, its files and the new current version commit or roll back together", async () => {
      const id = await addDoc({ title: `${SOLO} Rolled back` });
      await documentRepository.insertVersion({ documentId: id, versionNo: 1, versionDate: "2026-03-10", uploadedBy: USER }, db);
      const good = await addFile();
      await expect(
        withTransaction(async (conn) => {
          const locked = await documentRepository.lockDocument(id, conn);
          const versionNo = Number(locked.current_version_no) + 1;
          const versionId = await documentRepository.insertVersion({ documentId: id, versionNo, versionDate: "2026-06-01", changeNote: "Will fail", uploadedBy: USER }, conn);
          await documentRepository.setCurrentVersion(id, versionNo, USER, conn);
          await documentRepository.insertVersionFiles(versionId, [good, 999_999_999], conn); // the second file does not exist
        }),
      ).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });

      expect(await documentRepository.listVersions(id)).toHaveLength(1);
      expect(await documentRepository.listVersionFiles(id)).toEqual([]);
      expect((await documentRepository.getDocument(id)).current_version_no).toBe(1);
      expect(Number((await one("SELECT COUNT(*) AS n FROM document_version_files WHERE stored_file_id = ?", [good])).n)).toBe(0);
    });

    it("setCurrentVersion moves the number shown in lists and records who", async () => {
      const id = await addDoc();
      const editor = await createUserWithRole({ roleCode: "ADMIN" });
      await documentRepository.setCurrentVersion(id, 4, editor, db);
      expect((await documentRepository.getDocument(id)).current_version_no).toBe(4);
      expect(Number((await one("SELECT updated_by FROM documents WHERE id = ?", [id])).updated_by)).toBe(editor);
    });
  });

  describe("lockDocument", () => {
    it("returns the id and the current version number inside a transaction, and null for a missing document", async () => {
      const id = await addDoc();
      await documentRepository.setCurrentVersion(id, 3, USER, db);
      await withTransaction(async (conn) => {
        const locked = await documentRepository.lockDocument(id, conn);
        expect(Number(locked.id)).toBe(id);
        expect(locked.current_version_no).toBe(3);
        expect(Object.keys(locked).sort()).toEqual(["current_version_no", "id", "status"]);
        expect(await documentRepository.lockDocument(999_999_999, conn)).toBeNull();
      });
    });

    it("holds the row until the transaction ends: a second transaction cannot lock the same document meanwhile", async () => {
      const id = await addDoc();
      const other = await addDoc();
      await withTransaction(async (first) => {
        await documentRepository.lockDocument(id, first);
        // Another document is not held up.
        await withTransaction(async (second) => expect(Number((await documentRepository.lockDocument(other, second)).id)).toBe(other));
        await expect(
          withTransaction(async (second) => {
            await second.query("SET SESSION innodb_lock_wait_timeout = 1");
            try {
              return await documentRepository.lockDocument(id, second);
            } finally {
              await second.query("SET SESSION innodb_lock_wait_timeout = DEFAULT"); // the connection goes back to the pool
            }
          }),
        ).rejects.toMatchObject({ code: "ER_LOCK_WAIT_TIMEOUT" });
      });
      // Once the first transaction has ended the row is free again.
      await withTransaction(async (conn) => expect(Number((await documentRepository.lockDocument(id, conn)).id)).toBe(id));
    });
  });

  describe("custodians (effective-dated history)", () => {
    const custodian = (documentId, custodianType, employeeId, effectiveFrom = "2026-03-10") =>
      documentRepository.insertCustodian({ documentId, custodianType, employeeId, effectiveFrom, createdBy: USER }, db);
    const current = async (...documentIds) =>
      (await documentRepository.listCurrentCustodians(documentIds))
        .map((r) => [Number(r.document_id), r.custodian_type, Number(r.employee_id), r.effective_from])
        .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));

    it("lists the current custodians of a document, one row per type", async () => {
      const id = await addDoc({ title: `${SOLO} Custodians` });
      await custodian(id, "OWNER", people.asha);
      await custodian(id, "SAFE_CUSTODIAN", people.binu);
      await custodian(id, "EXECUTION_CUSTODIAN", people.chitra);
      expect(await current(id)).toEqual([
        [id, "EXECUTION_CUSTODIAN", people.chitra, "2026-03-10"],
        [id, "OWNER", people.asha, "2026-03-10"],
        [id, "SAFE_CUSTODIAN", people.binu, "2026-03-10"],
      ]);
      expect(typeof (await documentRepository.listCurrentCustodians([id]))[0].effective_from).toBe("string");
    });

    it("a change closes the old row and adds a new one: the list shows the new person, the table keeps both", async () => {
      const id = await addDoc();
      await custodian(id, "OWNER", people.asha, "2026-03-10");
      await custodian(id, "SAFE_CUSTODIAN", people.binu, "2026-03-10");
      await documentRepository.closeCustodian(id, "OWNER", "2026-06-30", db);
      expect(await current(id)).toEqual([[id, "SAFE_CUSTODIAN", people.binu, "2026-03-10"]]); // nobody owns it for a moment
      await custodian(id, "OWNER", people.chitra, "2026-06-30");
      expect(await current(id)).toEqual([
        [id, "OWNER", people.chitra, "2026-06-30"],
        [id, "SAFE_CUSTODIAN", people.binu, "2026-03-10"],
      ]);

      const [history] = await db.query(
        "SELECT employee_id, DATE_FORMAT(effective_from, '%Y-%m-%d') AS f, DATE_FORMAT(effective_to, '%Y-%m-%d') AS t FROM document_custodians WHERE document_id = ? AND custodian_type = 'OWNER' ORDER BY id",
        [id],
      );
      expect(history.map((r) => [Number(r.employee_id), r.f, r.t])).toEqual([
        [people.asha, "2026-03-10", "2026-06-30"],
        [people.chitra, "2026-06-30", null],
      ]);
    });

    it("closing touches only the open row of that type on that document", async () => {
      const mine = await addDoc();
      const other = await addDoc();
      await custodian(mine, "OWNER", people.asha);
      await custodian(mine, "SAFE_CUSTODIAN", people.binu);
      await custodian(other, "OWNER", people.asha);
      await documentRepository.closeCustodian(mine, "OWNER", "2026-04-01", db);
      // A second close on a later day must not move the date of the row already closed.
      await documentRepository.closeCustodian(mine, "OWNER", "2026-09-09", db);
      expect(await current(mine, other)).toEqual(
        [
          [mine, "SAFE_CUSTODIAN", people.binu, "2026-03-10"],
          [other, "OWNER", people.asha, "2026-03-10"],
        ].sort((a, b) => a[0] - b[0]),
      );
      expect((await one("SELECT DATE_FORMAT(effective_to, '%Y-%m-%d') AS t FROM document_custodians WHERE document_id = ? AND custodian_type = 'OWNER'", [mine])).t).toBe("2026-04-01");
    });

    it("closing when nobody holds that role changes nothing", async () => {
      const id = await addDoc();
      await custodian(id, "OWNER", people.asha);
      await documentRepository.closeCustodian(id, "EXECUTION_CUSTODIAN", "2026-04-01", db);
      expect(await current(id)).toEqual([[id, "OWNER", people.asha, "2026-03-10"]]);
    });

    it("reads the custodians of several documents in one query, and of none without a query", async () => {
      const a = await addDoc();
      const b = await addDoc();
      const c = await addDoc(); // no custodians
      await custodian(a, "OWNER", people.asha);
      await custodian(b, "OWNER", people.binu);
      const rows = await current(a, b, c);
      expect(rows).toEqual([
        [a, "OWNER", people.asha, "2026-03-10"],
        [b, "OWNER", people.binu, "2026-03-10"],
      ]);
      expect(await documentRepository.listCurrentCustodians([])).toEqual([]);
      expect(await documentRepository.listCurrentCustodians([999_999_999])).toEqual([]);
    });

    it("a custodian cannot stop before starting (CHECK chk_document_custodians_dates); the same day is allowed", async () => {
      const id = await addDoc();
      await custodian(id, "OWNER", people.asha, "2026-03-10");
      await expect(documentRepository.closeCustodian(id, "OWNER", "2026-03-09", db)).rejects.toMatchObject({ code: "ER_CHECK_CONSTRAINT_VIOLATED" });
      expect(await current(id)).toHaveLength(1);
      await documentRepository.closeCustodian(id, "OWNER", "2026-03-10", db); // named and replaced on the same day
      expect(await current(id)).toEqual([]);
    });

    it("a custodian is an existing employee of an existing document, in one of the three roles", async () => {
      const id = await addDoc();
      await expect(custodian(id, "OWNER", 999_999_999)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      await expect(custodian(999_999_999, "OWNER", people.asha)).rejects.toMatchObject({ code: "ER_NO_REFERENCED_ROW_2" });
      await expect(custodian(id, "WITNESS", people.asha)).rejects.toBeTruthy(); // not in the ENUM
    });
  });

  describe("lookups the service checks a choice against", () => {
    it("getEntity / getStream / getGroup / getOrganization give the campus, the switch and whether the row is active", async () => {
      const entity = await documentRepository.getEntity(QMT);
      expect(entity).toMatchObject({ code: "QMT", is_active: 1 });
      expect(Number(entity.campus_id)).toBe(CAMPUS);
      expect(await documentRepository.getStream(ACADEMIC)).toMatchObject({ is_institution_required: 1, is_active: 1 });
      expect(await documentRepository.getStream(COMMON)).toMatchObject({ is_institution_required: 0, is_active: 1 });
      expect(await documentRepository.getGroup(RENEWAL)).toMatchObject({ is_validity_required: 1, is_active: 1 });
      expect(await documentRepository.getGroup(PERMANENT)).toMatchObject({ is_validity_required: 0, is_active: 1 });
      const organization = await documentRepository.getOrganization(ORG);
      expect(organization).toMatchObject({ is_active: 1 });
      expect(Number(organization.campus_id)).toBe(CAMPUS);
      for (const lookup of ["getEntity", "getStream", "getGroup", "getCategory", "getOrganization", "getRoom"]) {
        expect(await documentRepository[lookup](999_999_999), lookup).toBeNull();
      }
    });

    it("an inactive master can still be looked up, as inactive (the service refuses it)", async () => {
      const entity = await insertRow("INSERT INTO legal_entities (campus_id, code, name, is_active) VALUES (?, ?, ?, 0)", [CAMPUS, shortCode(), unique("Closed trust")]);
      const stream = await insertRow("INSERT INTO document_streams (campus_id, code, name, is_active) VALUES (?, ?, ?, 0)", [CAMPUS, shortCode(), unique("Closed stream")]);
      const group = await insertRow("INSERT INTO document_groups (campus_id, code, name, is_active) VALUES (?, ?, ?, 0)", [CAMPUS, shortCode(), unique("Closed group")]);
      expect(await documentRepository.getEntity(entity)).toMatchObject({ is_active: 0 });
      expect(await documentRepository.getStream(stream)).toMatchObject({ is_active: 0 });
      expect(await documentRepository.getGroup(group)).toMatchObject({ is_active: 0 });
    });

    it("getCategory gives the level and counts only the ACTIVE categories directly under it", async () => {
      expect(await documentRepository.getCategory(masterA.id)).toMatchObject({ level_no: 1, is_active: 1 });
      expect(Number((await documentRepository.getCategory(masterA.id)).active_children)).toBe(2);
      const plain = await documentRepository.getCategory(subPlain);
      expect(plain).toMatchObject({ level_no: 2, is_active: 1 });
      expect(Number(plain.active_children)).toBe(0);
      expect(Number(plain.campus_id)).toBe(CAMPUS);
      expect(Number((await documentRepository.getCategory(subWithNested)).active_children)).toBe(1);
      expect(await documentRepository.getCategory(nested)).toMatchObject({ level_no: 3 });

      // A sub category whose only nested category was deactivated takes documents itself again.
      const sub = await insertCategory(masterB.id, 2, unique("Sub"));
      const child = await insertCategory(sub, 3, unique("Nested"));
      await insertCategory(sub, 3, unique("Nested off"), { isActive: 0 });
      expect(Number((await documentRepository.getCategory(sub)).active_children)).toBe(1);
      await db.execute("UPDATE document_categories SET is_active = 0 WHERE id = ?", [child]);
      expect(Number((await documentRepository.getCategory(sub)).active_children)).toBe(0);
      expect(await documentRepository.getCategory(child)).toMatchObject({ is_active: 0 });
    });

    it("getRoom gives the room with its floor, its building and the building's campus", async () => {
      const row = await documentRepository.getRoom(room.id);
      expect(row).toMatchObject({ room_name: `${MARK} Room`, floor_name: `${MARK} Floor`, building_name: `${MARK} Building`, is_active: 1 });
      expect(Number(row.id)).toBe(room.id);
      expect(Number(row.floor_id)).toBe(room.floorId);
      expect(Number(row.building_id)).toBe(room.buildingId);
      expect(Number(row.campus_id)).toBe(CAMPUS);
    });
  });

  describe("listFormOptions (the choice lists of the form and the filters)", () => {
    const ids = (rows) => rows.map((r) => Number(r.id));

    it("gives the eight lists of the campus with the columns the service maps", async () => {
      const o = await documentRepository.listFormOptions(CAMPUS);
      expect(Object.keys(o).sort()).toEqual(["buildings", "categories", "entities", "floors", "groups", "organizations", "rooms", "streams"]);
      expect(o.entities.find((e) => Number(e.id) === QMT)).toMatchObject({ code: "QMT", name: "Quilon Medical Trust" });
      expect(o.streams.find((s) => Number(s.id) === ACADEMIC)).toMatchObject({ name: "Academic", is_institution_required: 1 });
      expect(o.groups.find((g) => Number(g.id) === RENEWAL)).toMatchObject({ name: "Renewal documents", is_validity_required: 1 });
      expect(ids(o.organizations)).toContain(ORG);
      expect(o.categories.find((c) => Number(c.id) === masterA.id)).toMatchObject({ parent_category_id: null, level_no: 1, category_no: masterA.no, name: masterA.name });
      const nestedRow = o.categories.find((c) => Number(c.id) === nested);
      expect(nestedRow).toMatchObject({ level_no: 3, category_no: null, name: `${MARK} Nested` });
      expect(Number(nestedRow.parent_category_id)).toBe(subWithNested);
      expect(o.buildings.find((b) => Number(b.id) === room.buildingId)).toMatchObject({ name: `${MARK} Building` });
      expect(Number(o.floors.find((f) => Number(f.id) === room.floorId).building_id)).toBe(room.buildingId);
      expect(Number(o.rooms.find((r) => Number(r.id) === room.id).floor_id)).toBe(room.floorId);
    });

    it("lists the categories level by level (masters first), in their own order within a level", async () => {
      const { categories } = await documentRepository.listFormOptions(CAMPUS);
      const levels = categories.map((c) => c.level_no);
      expect(levels).toEqual([...levels].sort((a, b) => a - b));
      const position = (id) => categories.findIndex((c) => Number(c.id) === id);
      expect(position(masterA.id)).toBeLessThan(position(masterB.id)); // sort_order 901 before 902
      expect(position(subPlain)).toBeLessThan(position(subWithNested)); // sort_order 1 before 2
      expect(position(masterB.id)).toBeLessThan(position(subPlain));
      expect(position(subWithNested)).toBeLessThan(position(nested));
    });

    it("leaves out every inactive row", async () => {
      const entity = await insertRow("INSERT INTO legal_entities (campus_id, code, name, is_active) VALUES (?, ?, ?, 0)", [CAMPUS, shortCode(), unique("Off trust")]);
      const stream = await insertRow("INSERT INTO document_streams (campus_id, code, name, is_active) VALUES (?, ?, ?, 0)", [CAMPUS, shortCode(), unique("Off stream")]);
      const group = await insertRow("INSERT INTO document_groups (campus_id, code, name, is_active) VALUES (?, ?, ?, 0)", [CAMPUS, shortCode(), unique("Off group")]);
      const category = await insertCategory(masterA.id, 2, unique("Off sub"), { isActive: 0 });
      const building = await insertRow("INSERT INTO buildings (campus_id, code, name, is_active) VALUES (?, ?, ?, 0)", [CAMPUS, shortCode(), unique("Off building")]);
      const floor = await insertRow("INSERT INTO floors (building_id, code, name, level_number, is_active) VALUES (?, ?, ?, 1, 0)", [room.buildingId, shortCode(), unique("Off floor")]);
      const offRoom = await insertRow("INSERT INTO rooms (floor_id, code, name, is_active) VALUES (?, ?, ?, 0)", [room.floorId, shortCode(), unique("Off room")]);

      const o = await documentRepository.listFormOptions(CAMPUS);
      expect(ids(o.entities)).not.toContain(entity);
      expect(ids(o.streams)).not.toContain(stream);
      expect(ids(o.groups)).not.toContain(group);
      expect(ids(o.categories)).not.toContain(category);
      expect(ids(o.buildings)).not.toContain(building);
      expect(ids(o.floors)).not.toContain(floor);
      expect(ids(o.rooms)).not.toContain(offRoom);
      // ... while the active ones beside them are still there.
      expect(ids(o.entities)).toContain(QMT);
      expect(ids(o.categories)).toContain(subPlain);
      expect(ids(o.buildings)).toContain(room.buildingId);
      expect(ids(o.floors)).toContain(room.floorId);
      expect(ids(o.rooms)).toContain(room.id);
    });

    it("a row that is deactivated disappears from the lists, and comes back when activated again", async () => {
      const group = await insertRow("INSERT INTO document_groups (campus_id, code, name) VALUES (?, ?, ?)", [CAMPUS, shortCode(), unique("Toggled group")]);
      expect(ids((await documentRepository.listFormOptions(CAMPUS)).groups)).toContain(group);
      await db.execute("UPDATE document_groups SET is_active = 0 WHERE id = ?", [group]);
      expect(ids((await documentRepository.listFormOptions(CAMPUS)).groups)).not.toContain(group);
      await db.execute("UPDATE document_groups SET is_active = 1 WHERE id = ?", [group]);
      expect(ids((await documentRepository.listFormOptions(CAMPUS)).groups)).toContain(group);
      await db.execute("UPDATE document_groups SET is_active = 0 WHERE id = ?", [group]); // leave the seeded three as the active ones
    });

    it("another campus gets eight empty lists", async () => {
      const o = await documentRepository.listFormOptions(CAMPUS + 999_999);
      for (const [name, rows] of Object.entries(o)) expect(rows, name).toEqual([]);
    });
  });

  describe("migration 0032", () => {
    const FIVE = ["DOC.DOCUMENT.ACCESS", "DOC.DOCUMENT.ADD", "DOC.DOCUMENT.EDIT", "DOC.DOCUMENT.SECURE", "DOC.DOCUMENT.VIEW"];
    const held = async (roleCode, conn = db) => {
      const [rows] = await conn.query(
        `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id JOIN roles r ON r.id = rp.role_id
          WHERE r.code = ? AND p.code LIKE 'DOC.DOCUMENT.%' ORDER BY p.code`,
        [roleCode],
      );
      return rows.map((r) => r.code);
    };

    it("created the five rights in the DOC module", async () => {
      const [rows] = await db.query("SELECT code, module FROM permissions WHERE code LIKE 'DOC.DOCUMENT.%' ORDER BY code");
      expect(rows.map((r) => r.code)).toEqual(FIVE);
      expect(new Set(rows.map((r) => r.module))).toEqual(new Set(["DOC"]));
    });

    it("the test database (migrations + seed): all five for the two administrators, access and view only for the Viewer", async () => {
      expect(await held("SUPER_ADMIN")).toEqual(FIVE);
      expect(await held("ADMIN")).toEqual(FIVE);
      expect(await held("VIEWER")).toEqual(["DOC.DOCUMENT.ACCESS", "DOC.DOCUMENT.VIEW"]);
    });

    // The seed grants rights by its own rule, so the check above cannot tell the migration's grants from the seed's.
    // An existing database is never re-seeded: here the migration runs alone against roles that already exist.
    describe("on an existing database (roles already there, no seed)", () => {
      const SCRATCH = "chams_documents_0032_test";
      const MIGRATIONS_DIR = path.resolve("database/migrations");

      afterAll(async () => {
        const conn = await connect();
        await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
        await conn.end();
      });

      it("grants all five to SUPER_ADMIN and ADMIN, access and view to VIEWER, nothing to any other role", async () => {
        const conn = await connect();
        try {
          await conn.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
          await conn.query(`CREATE DATABASE \`${SCRATCH}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
          await conn.query(`USE \`${SCRATCH}\``);
          const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
          const before = files.filter((f) => f < "0032");
          const migration = files.filter((f) => f.startsWith("0032"));
          expect(migration).toEqual(["0032_create_documents.sql"]);

          for (const file of before) await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8"));
          await conn.query(`
            INSERT IGNORE INTO roles (code, name, is_system) VALUES
              ('SUPER_ADMIN', 'Super Administrator', 1), ('ADMIN', 'Administrator', 1), ('VIEWER', 'Viewer', 1), ('RECORDS_CLERK', 'Records clerk', 0);
          `);
          expect(await held("ADMIN", conn)).toEqual([]);

          await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, migration[0]), "utf8"));

          expect(await held("SUPER_ADMIN", conn)).toEqual(FIVE);
          expect(await held("ADMIN", conn)).toEqual(FIVE);
          expect(await held("VIEWER", conn)).toEqual(["DOC.DOCUMENT.ACCESS", "DOC.DOCUMENT.VIEW"]);
          expect(await held("RECORDS_CLERK", conn)).toEqual([]);
          const [tables] = await conn.query(
            "SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME LIKE 'document%' AND TABLE_NAME IN ('documents', 'document_versions', 'document_version_files', 'document_custodians') ORDER BY TABLE_NAME",
            [SCRATCH],
          );
          expect(tables.map((r) => r.t)).toEqual(["document_custodians", "document_version_files", "document_versions", "documents"]);
        } finally {
          await conn.end();
        }
      });
    });

    it("the keys that keep numbers, version numbers and files unique are in place", async () => {
      const [rows] = await db.query(
        `SELECT INDEX_NAME AS i, NON_UNIQUE AS non_unique, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
           FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN ('uk_documents_campus_number', 'uk_document_versions_number', 'uk_document_version_files_file',
                                                             'idx_documents_campus_valid_to', 'idx_document_custodians_document')
          GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE ORDER BY INDEX_NAME`,
      );
      expect(rows.map((r) => `${r.i}(${r.cols})${Number(r.non_unique) === 0 ? " unique" : ""}`)).toEqual([
        "idx_document_custodians_document(document_id,custodian_type,effective_to)",
        "idx_documents_campus_valid_to(campus_id,valid_to)",
        "uk_document_version_files_file(stored_file_id) unique",
        "uk_document_versions_number(document_id,version_no) unique",
        "uk_documents_campus_number(campus_id,document_no) unique",
      ]);
    });

    it("the document time is a UTC DATETIME(3), validity and custodian dates are DATE, and archiving is not a status", async () => {
      const [rows] = await db.query(
        `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, COLUMN_TYPE AS type FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE()
            AND ((TABLE_NAME = 'documents' AND COLUMN_NAME IN ('document_at', 'valid_from', 'valid_to', 'archived_at', 'status'))
              OR (TABLE_NAME = 'document_versions' AND COLUMN_NAME = 'version_date')
              OR (TABLE_NAME = 'document_custodians' AND COLUMN_NAME IN ('effective_from', 'effective_to')))
          ORDER BY TABLE_NAME, COLUMN_NAME`,
      );
      expect(rows.map((r) => `${r.t}.${r.c}:${r.type}`)).toEqual([
        "document_custodians.effective_from:date",
        "document_custodians.effective_to:date",
        "document_versions.version_date:date",
        "documents.archived_at:datetime(3)",
        "documents.document_at:datetime(3)",
        "documents.status:enum('DRAFT','IN_REVIEW','APPROVED','REJECTED')",
        "documents.valid_from:date",
        "documents.valid_to:date",
      ]);
    });

    it("no document table has a delete flag or a column for the file itself (archive, never delete; files are not columns)", async () => {
      const [rows] = await db.query(
        `SELECT TABLE_NAME AS t, COLUMN_NAME AS c, DATA_TYPE AS type FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('documents', 'document_versions', 'document_version_files', 'document_custodians')
            AND (COLUMN_NAME IN ('deleted_at', 'is_deleted', 'file_path', 'file_url', 'storage_key') OR DATA_TYPE LIKE '%blob%')`,
      );
      expect(rows).toEqual([]);
    });
  });
});
