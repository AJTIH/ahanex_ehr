// Turns ONE person's import plan into the ordered write steps for CHAMS. Pure: no I/O. The CLI (scripts/hr-import/load-employees.mjs)
// runs the steps of one person in one transaction. Nothing here overwrites anything: a person or number that already exists is
// skipped or reported as a conflict, never changed.

// entry = { emId, plan, issues, blocking }
// ctx = {
//   orgCodeByBranch: Map(branch -> organization code),  orgIdByCode: Map(code -> id),
//   structure: Map("department|TMH|2" | "section|TMH|20" | "designation|TMH|7" -> CHAMS id),
//   categoryIdByStage: Map(stage -> employment category id),  staffGroupIdByLegacy: Map("3" -> staff group id),
//   existing: { employmentIdByEmpId: Map(empId -> employment id), termOwnerByNo: Map(employeeNo -> employment id) },
//   personKeyByEmId: Map(emId -> shared key)   // confirmed "same person" rehire groups share one person
// }
export function buildPersonLoad(entry, ctx) {
  if (entry.blocking?.length) return { skip: "blocked", steps: [], conflicts: [] };
  if (!entry.plan) return { skip: "no_plan", steps: [], conflicts: [] };
  const { plan } = entry;
  const empId = plan.employment.empId;

  const existingEmployment = ctx.existing.employmentIdByEmpId.get(empId);
  if (existingEmployment !== undefined) {
    // Already loaded: skipped. A number of this plan that belongs to another employment is a conflict worth reporting.
    const conflicts = plan.terms.filter((t) => ctx.existing.termOwnerByNo.has(t.employeeNo) && ctx.existing.termOwnerByNo.get(t.employeeNo) !== existingEmployment).map((t) => `number_in_use:${t.employeeNo}`);
    // The loader never changes what is there. A late change in InteliQo (a new term, a resignation) shows up as a plan that no longer
    // matches the stored person: it is REPORTED so it can be corrected by hand in CHAMS.
    const stored = ctx.existing.employmentSummary?.get(existingEmployment);
    if (stored) {
      const last = plan.terms[plan.terms.length - 1];
      if (stored.count !== plan.terms.length) conflicts.push("plan_changed:terms");
      else if (stored.lastNo !== last.employeeNo) conflicts.push("plan_changed:number");
      else if (stored.lastStatus !== last.status) conflicts.push("plan_changed:status");
    }
    return conflicts.length ? { skip: null, steps: [], conflicts } : { skip: "already_loaded", steps: [], conflicts };
  }
  const conflicts = plan.terms.filter((t) => ctx.existing.termOwnerByNo.has(t.employeeNo)).map((t) => `number_in_use:${t.employeeNo}`);
  if (conflicts.length) return { skip: null, steps: [], conflicts };

  const orgCode = ctx.orgCodeByBranch.get(entry.plan.terms[0]?.placement.branch);
  const orgId = orgCode ? ctx.orgIdByCode.get(orgCode) : undefined;
  if (!orgId) return { skip: null, steps: [], conflicts: [`branch_unmapped:${entry.plan.terms[0]?.placement.branch}`] };

  const steps = [];
  const personKey = ctx.personKeyByEmId.get(String(entry.emId)) ?? `p${entry.emId}`;
  steps.push({ type: "ensurePerson", key: personKey, ...plan.person });
  steps.push({ type: "insertEmployment", personKey, empId, startedOn: plan.employment.startedOn, endedOn: plan.employment.endedOn, endReason: plan.employment.endReason });

  const problems = [];
  plan.terms.forEach((term, index) => {
    const placement = term.placement;
    const sectionId = placement.sectId ? ctx.structure.get(`section|${orgCode}|${placement.sectId}`) : undefined;
    const departmentId = sectionId ?? (placement.deptId ? ctx.structure.get(`department|${orgCode}|${placement.deptId}`) : undefined);
    const designationId = (placement.desgId ? ctx.structure.get(`designation|${orgCode}|${placement.desgId}`) : undefined) ?? ctx.placementOverrides?.get(String(entry.emId));
    const categoryId = ctx.categoryIdByStage.get(term.stage);
    if (!departmentId || !designationId) problems.push(`placement_unmapped:${term.employeeNo}`);
    if (!categoryId) problems.push(`category_missing:${term.stage}`);
    const staffGroupId = placement.institutionTypeId ? (ctx.staffGroupIdByLegacy.get(String(placement.institutionTypeId)) ?? null) : null;
    const leftOn = term.status === "LEFT" ? term.termEnd : null;
    steps.push({
      type: "insertTerm", index, employeeNo: term.employeeNo, categoryId, organizationId: orgId, staffGroupId,
      termStart: term.termStart, termEnd: term.termEnd, status: term.status, closedReason: term.closedReason, leftOn,
      previousIndex: term.previousIndex, joinedOn: plan.employment.startedOn,
    });
    // an assignment ends with its term (a CLOSED or LEFT term); the end can never be before the start
    const effectiveTo = term.status === "ACTIVE" ? null : (term.termEnd && term.termEnd >= term.termStart ? term.termEnd : term.termStart);
    steps.push({ type: "insertAssignment", termIndex: index, organizationId: orgId, departmentId, designationId, effectiveFrom: term.termStart, effectiveTo });
    if (term.probation) steps.push({ type: "insertProbation", termIndex: index, startedOn: term.probation.startedOn, confirmedOn: term.probation.confirmedOn });
  });
  if (problems.length) return { skip: null, steps: [], conflicts: problems };

  // every number the person ever held, with the term it became (all of them became one in a plan)
  for (const n of plan.numbers) steps.push({ type: "insertNumberMap", legacyEmNo: n.legacyEmNo, termIndex: n.termIndex, evidence: String(n.evidence ?? "").slice(0, 120), firstSeen: plan.terms[n.termIndex]?.termStart ?? null, lastSeen: plan.terms[n.termIndex]?.termEnd ?? null });
  return { skip: null, steps, conflicts: [] };
}

// Rehire decisions (HR's rehire-decisions.csv: group, em_id, em_no, decision). A group becomes ONE person only when every row of it
// says "same person"; any other answer, or a missing one, keeps the people separate.
export function personKeysFromDecisions(rows) {
  const byGroup = new Map();
  for (const r of rows) {
    if (!r.group) continue;
    if (!byGroup.has(r.group)) byGroup.set(r.group, []);
    byGroup.get(r.group).push(r);
  }
  const keys = new Map();
  for (const [group, members] of byGroup) {
    const same = members.length >= 2 && members.every((m) => String(m.decision ?? "").trim().toLowerCase() === "same person");
    if (same) for (const m of members) keys.set(String(m.em_id), `g${group}`);
  }
  return keys;
}

// Two employments of one person must not overlap in time (a person cannot hold two jobs at once in this model).
export function overlappingEmployments(plans) {
  const spans = plans.filter((p) => p.plan).map((p) => ({ emId: p.emId, from: p.plan.employment.startedOn, to: p.plan.employment.endedOn ?? "9999-12-31" })).sort((a, b) => a.from.localeCompare(b.from));
  for (let i = 1; i < spans.length; i += 1) if (spans[i].from <= spans[i - 1].to) return [spans[i - 1].emId, spans[i].emId];
  return null;
}

export function reconcileLoad(total, counts) {
  const sum = counts.loaded + counts.skipped + counts.conflicts + counts.blocked + counts.failed;
  return { total, ...counts, balanced: sum === total };
}
