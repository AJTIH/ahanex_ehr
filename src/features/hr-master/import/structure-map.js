// Organization structure of the legacy InteliQo HRM -> CHAMS departments, sections (child departments) and designations,
// one set per ORGANIZATION. Pure: no I/O. In InteliQo a department, a section and a designation belong to no branch; in CHAMS
// each belongs to one organization, so the same legacy department used by two branches becomes two CHAMS departments.
import { dedupeKey, proposeName } from "./clean.js";

// rows: [{ branch, organization_code }] from org-map.csv; knownCodes: the organization codes that exist in CHAMS.
export function parseOrgMap(rows, knownCodes) {
  const byBranch = new Map();
  const problems = [];
  const known = new Set(knownCodes);
  for (const row of rows) {
    const branch = String(row.branch ?? "").trim();
    const code = String(row.organization_code ?? "").trim();
    if (!branch) continue;
    if (!code) problems.push(`Branch ${branch} has no organization code.`);
    else if (!known.has(code)) problems.push(`Branch ${branch}: ${code} is not an organization of this campus.`);
    else byBranch.set(branch, code);
  }
  return { byBranch, problems };
}

// Branches that employees use but the map lacks.
export const unmappedBranches = (usedBranches, byBranch) => [...new Set(usedBranches)].filter((branch) => !byBranch.has(branch)).sort();

const clean = (name) => proposeName(name).proposed;

// employees: [{ branch, deptId, deptName, sectId, sectName, desgId, desgName, count }] (one row per distinct combination).
// Only structure an imported employee uses is planned. Rows of a branch without an organization are counted, not planned.
export function planStructure(employees, orgByBranch) {
  const departments = new Map();
  const sections = new Map();
  const designations = new Map();
  let unmapped = 0;
  const add = (map, key, base, legacyId, count) => {
    if (!map.has(key)) map.set(key, { ...base, legacyIds: new Set(), originals: new Set(), usedBy: 0 });
    const entry = map.get(key);
    if (legacyId !== null && legacyId !== undefined && legacyId !== "") entry.legacyIds.add(String(legacyId));
    entry.originals.add(base.original);
    entry.usedBy += count;
  };

  for (const row of employees) {
    const org = orgByBranch.get(row.branch);
    const count = Number(row.count ?? 1);
    if (!org) {
      unmapped += count;
      continue;
    }
    const deptKey = dedupeKey(row.deptName) ? `${org}|${dedupeKey(row.deptName)}` : null;
    if (deptKey) {
      add(departments, deptKey, { orgCode: org, key: deptKey, original: String(row.deptName).trim(), name: clean(row.deptName) }, row.deptId, count);
      const sectKey = dedupeKey(row.sectName) ? `${deptKey}|${dedupeKey(row.sectName)}` : null;
      if (sectKey) add(sections, sectKey, { orgCode: org, deptKey, key: sectKey, original: String(row.sectName).trim(), name: clean(row.sectName) }, row.sectId, count);
    }
    const desgKey = dedupeKey(row.desgName) ? `${org}|${dedupeKey(row.desgName)}` : null;
    if (desgKey) add(designations, desgKey, { orgCode: org, key: desgKey, original: String(row.desgName).trim(), name: clean(row.desgName) }, row.desgId, count);
  }

  const flat = (map) => [...map.values()].map((e) => ({ ...e, legacyIds: [...e.legacyIds].sort((a, b) => Number(a) - Number(b)), originals: [...e.originals] })).sort((a, b) => a.key.localeCompare(b.key));
  return { departments: flat(departments), sections: flat(sections), designations: flat(designations), unmapped };
}

// planned: the reviewed rows ({ orgCode, key, deptKey?, name }); existing: what CHAMS already has:
//   departments:  [{ id, organization_id, parent_department_id, name }]   (a section is a department with a parent)
//   designations: [{ id, organization_id, name }]
// orgIdByCode: Map(code -> organization id). Matching is by organization + normalized name, so the sample departments and
// designations of the seed are reused when a legacy name equals them, and a second run inserts nothing.
export function buildStructureLoad(planned, existing, orgIdByCode) {
  const orgId = (code) => orgIdByCode.get(code);
  const deptByName = new Map(existing.departments.filter((d) => d.parent_department_id === null || d.parent_department_id === undefined).map((d) => [`${d.organization_id}|${dedupeKey(d.name)}`, d]));
  const sectByName = new Map(existing.departments.filter((d) => d.parent_department_id !== null && d.parent_department_id !== undefined).map((d) => [`${d.parent_department_id}|${dedupeKey(d.name)}`, d]));
  const desgByName = new Map(existing.designations.map((g) => [`${g.organization_id}|${dedupeKey(g.name)}`, g]));

  const matched = new Map(); // planned key -> existing CHAMS id
  const departmentInserts = [];
  const sectionInserts = [];
  const designationInserts = [];
  const problems = [];

  for (const d of planned.departments) {
    if (!orgId(d.orgCode)) { problems.push(`Department ${d.key}: unknown organization ${d.orgCode}.`); continue; }
    const hit = deptByName.get(`${orgId(d.orgCode)}|${dedupeKey(d.name)}`);
    if (hit) matched.set(d.key, hit.id);
    else departmentInserts.push({ key: d.key, orgCode: d.orgCode, name: d.name });
  }
  const insertedDept = new Set(departmentInserts.map((d) => d.key));
  const deptNameByKey = new Map(planned.departments.map((d) => [d.key, d.name]));
  const mergedSections = []; // a section named exactly like its department adds nothing: it resolves to the department itself
  for (const s of planned.sections) {
    if (!matched.has(s.deptKey) && !insertedDept.has(s.deptKey)) { problems.push(`Section ${s.key}: its department is not in the plan.`); continue; }
    if (dedupeKey(deptNameByKey.get(s.deptKey) ?? "") === dedupeKey(s.name)) { mergedSections.push({ key: s.key, deptKey: s.deptKey }); continue; }
    const parentId = matched.get(s.deptKey);
    const hit = parentId === undefined ? null : sectByName.get(`${parentId}|${dedupeKey(s.name)}`);
    if (hit) matched.set(s.key, hit.id);
    else sectionInserts.push({ key: s.key, orgCode: s.orgCode, deptKey: s.deptKey, name: s.name });
  }
  for (const g of planned.designations) {
    if (!orgId(g.orgCode)) { problems.push(`Designation ${g.key}: unknown organization ${g.orgCode}.`); continue; }
    const hit = desgByName.get(`${orgId(g.orgCode)}|${dedupeKey(g.name)}`);
    if (hit) matched.set(g.key, hit.id);
    else designationInserts.push({ key: g.key, orgCode: g.orgCode, name: g.name });
  }
  return { departmentInserts, sectionInserts, mergedSections, designationInserts, matched, problems };
}
