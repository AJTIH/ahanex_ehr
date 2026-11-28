// Where the approvers of a stage come from. `needs` is the extra field the builder asks for.
export const APPROVER_SOURCES = {
  DEPT_HEAD: { code: "DEPT_HEAD", label: "HoD of the employee's department", needs: null },
  DEPT_INCHARGE: { code: "DEPT_INCHARGE", label: "Incharge / acting incharge of the employee's department", needs: null },
  // "The immediate supervisor": the incharge when the department has one who can act, otherwise the HoD (the one-hour permission; owner: "incharge, if not HOD").
  DEPT_INCHARGE_OR_HEAD: { code: "DEPT_INCHARGE_OR_HEAD", label: "Incharge of the employee's department, or the HoD when there is none", needs: null },
  NAMED_DEPT: { code: "NAMED_DEPT", label: "HoD or incharge of a named department", needs: "department" },
  ROLE: { code: "ROLE", label: "Everyone holding a role", needs: "role" },
  PERSON: { code: "PERSON", label: "A named person", needs: "user" },
};

export const APPROVER_SOURCE_CODES = Object.keys(APPROVER_SOURCES);
