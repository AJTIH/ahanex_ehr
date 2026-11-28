// The Doc module's classification lists (doc/plan/phase-1-m5a-document-masters.md section 6), agreed on 2026-11-19 from
// MediVault's File Upload page and "Software master work up (1).xlsx". Loaded by database/seed.js; idempotent: a row
// that already exists (same code, or same name under the same parent) is left as it is.

export const LEGAL_ENTITIES = [
  ["QMT", "Quilon Medical Trust"],
  ["RMT", "Royal Medical Trust"],
  ["QSSH", "Quilon Super Speciality Hospital & Institute Pvt. Ltd."],
];

// [code, name, asks for the institution]
export const DOCUMENT_STREAMS = [
  ["COMMON", "Trust / Company common", 0],
  ["ACADEMIC", "Academic", 1],
  ["HOSPITAL", "Hospital related", 0],
  ["LEGAL", "Legal documents", 0],
];

// [code, name, validity dates required]
export const DOCUMENT_GROUPS = [
  ["RENEWAL", "Renewal documents", 1],
  ["PERMANENT", "Permanent documents", 0],
  ["OCCASIONAL", "Occasional documents", 0],
];

// Master category -> sub categories. A sub category is a name, or [name, [nested categories]].
// The position in this list is the category number (1 to 15).
export const DOCUMENT_CATEGORIES = [
  ["Trust Constitution & Governance", [
    "Trust deeds", "Amendments", "Trustee details", "Resolutions", "Minutes", "Trustee ID proof",
    "Trust registration certificate", "Society registration certificate", "Company incorporation certificate",
    "Bye-laws", "Board meeting resolutions", "Governing council composition", "Appointment letters / authorizations",
  ]],
  ["Academic Administration, Institutional Establishment & Recognition", [
    "Formation", "Establishment", "Recognition", "Affiliation", "Admission approvals", "Seat approvals", "Examinations",
    "Student records and batch-wise lists", "Essentiality certificate", "Consent of affiliation", "Letter of permission",
    "Provisional affiliation", "Show cause from inspection",
    ["Affiliation orders", ["Indian Nursing Council", "Kerala University of Health Sciences", "Kerala Nursing & Midwives Council"]],
    "Government order: seat enhancement", "Cadaver - Anatomy", "NOC", "NAAC accreditation certificate",
  ]],
  ["Land & Property", [
    "Ownership", "Title deeds", "Survey records", "Encumbrances", "Land tax", "Powers of attorney",
    "Possession certificate", "Topography drawing", "Sketches",
    ["Land documents", ["Land name / property address"]],
  ]],
  ["Buildings & Infrastructure", [
    "Building approvals", "Occupancy", "Fire safety", "Structural records", "Building tax", "Ownership certificates",
    "MEP drawing", "Fire drawing", "Approved drawing", "Completion certificates", "Photographs",
    ["Building documents", ["Building name / building address"]],
    "Building drawings",
  ]],
  ["Fixed Assets & Equipment", [
    "Medical equipment", "Manufacturing units", "WTP", "STP asset ownership", "AMC", "CMC", "Warranty", "Guarantee", "User manuals",
  ]],
  ["Finance, Banking & Taxation", [
    "Loans", "Mortgages", "Guarantees", "Taxation", "Statutory filings", "Audited balance sheet",
    ["Financial reports", ["Audited financial statements", "Utilization certificates (govt grants)", "PAN", "GST", "Bank compliance documents"]],
    ["Statutory returns", ["Income tax returns", "GST returns"]],
    "Bank guarantee", "FCRA registration", "CSR registration", "Professional tax registration",
  ]],
  ["Human Resources & Labour", [
    "Employee contracts", "Labour compliance", "Service matters", "Employee records", "ESI registration", "PF registration",
    "NALS", "Labour notices", "Labour welfare registrations", "Manpower, ESI, PF and labour contracts",
  ]],
  ["Litigation, Arbitration & Legal Proceedings", [
    "Court cases", "Notices", "Judgments", "Arbitration", "Plaints", "Orders", "Affidavits", "Exhibits",
  ]],
  ["Contracts & Agreements", [
    "Vendor agreements", "Leases", "MOUs", "Service contracts", "AMC agreements", "Third-party tie-ups",
    "MOU with affiliated university", "MOU with hospitals / clinics", "MOU with equipment suppliers",
    "MOU with govt bodies / NGOs", "Contracts / purchase / lease agreements", "Hospital agreements",
  ]],
  ["Inspections & Audits", [
    "Regulatory inspections", "Audit reports", "Observations", "Non-compliances", "Queries", "Corrective actions",
  ]],
  ["Hospital & Clinical Compliance", [
    "Hospital registrations", "Clinical licences", "Biomedical waste approval", "Spirit licence", "MTP licence",
    "Panchayat registration", "D&O licence", "Petroleum licence", "Centre of excellence licences and certificates",
    "Clinical establishment certificate", "Hospital registration certificate", "Radiology equipment & AERB approval",
    "Blood bank licence", "Pharmacy licence", "NABH / NABL certificates", "ISO certifications", "PNDT Act registration",
    "Equipment registration / licence", "Fire & safety certificate (hospital)", "Environmental & safety",
  ]],
  ["Insurance & Risk Management", [
    ["Property", ["Building insurance policies"]],
    "Professional indemnity", "Liability", "Insurance claims",
  ]],
  ["Government Correspondence & Orders", [
    "Government orders", "Official notices", "Regulatory communications", "Notifications",
  ]],
  ["General Administration & Statutory Records", [
    "Policies", "Standard operating procedures (SOP)", "Statutory registers", "Administrative authorizations",
    "Critical & operational protocols",
  ]],
  ["Vehicles", [
    "RC",
    ["Insurance", ["Vehicle insurance policies"]],
    "Pollution", "Fitness", "Tax", "Photographs", "Purchase bills", "Service records", "FASTag", "Driver details",
    "Contract carriage", "Permit",
  ]],
];

// conn: the seed's open transaction. campusId: the campus the lists belong to.
export async function seedDocumentMasters(conn, campusId) {
  for (const [code, name] of LEGAL_ENTITIES) {
    await conn.execute("INSERT IGNORE INTO legal_entities (campus_id, code, name) VALUES (?, ?, ?)", [campusId, code, name]);
  }
  for (const [code, name, flag] of DOCUMENT_STREAMS) {
    await conn.execute("INSERT IGNORE INTO document_streams (campus_id, code, name, is_institution_required) VALUES (?, ?, ?, ?)", [campusId, code, name, flag]);
  }
  for (const [code, name, flag] of DOCUMENT_GROUPS) {
    await conn.execute("INSERT IGNORE INTO document_groups (campus_id, code, name, is_validity_required) VALUES (?, ?, ?, ?)", [campusId, code, name, flag]);
  }

  // Finds the row by name under its parent, or creates it. Returns its id.
  async function ensureCategory({ parentId, levelNo, categoryNo, name, sortOrder }) {
    const [[found]] = await conn.execute("SELECT id FROM document_categories WHERE campus_id = ? AND parent_key = ? AND name = ?", [campusId, parentId ?? 0, name]);
    if (found) return found.id;
    const [result] = await conn.execute(
      "INSERT INTO document_categories (campus_id, parent_category_id, level_no, category_no, name, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
      [campusId, parentId, levelNo, categoryNo, name, sortOrder],
    );
    return result.insertId;
  }

  for (const [index, [masterName, subs]] of DOCUMENT_CATEGORIES.entries()) {
    const masterId = await ensureCategory({ parentId: null, levelNo: 1, categoryNo: index + 1, name: masterName, sortOrder: index + 1 });
    for (const [subIndex, sub] of subs.entries()) {
      const [subName, nested] = Array.isArray(sub) ? sub : [sub, []];
      const subId = await ensureCategory({ parentId: masterId, levelNo: 2, categoryNo: null, name: subName, sortOrder: subIndex + 1 });
      for (const [nestedIndex, nestedName] of nested.entries()) {
        await ensureCategory({ parentId: subId, levelNo: 3, categoryNo: null, name: nestedName, sortOrder: nestedIndex + 1 });
      }
    }
  }

  // The next master category the app creates continues after the highest number in use.
  const [[highest]] = await conn.execute("SELECT COALESCE(MAX(category_no), 0) AS n FROM document_categories WHERE campus_id = ?", [campusId]);
  await conn.execute(
    `INSERT INTO document_sequences (campus_id, document_type, sequence_year, last_number) VALUES (?, 'DOCUMENT_CATEGORY', 0, ?)
     ON DUPLICATE KEY UPDATE last_number = GREATEST(last_number, VALUES(last_number))`,
    [campusId, Number(highest.n)],
  );
}
