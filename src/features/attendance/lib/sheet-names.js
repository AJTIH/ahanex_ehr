// Words for the Attendance sheet's header and download name. Pure.

// "Hospital / Medicine (with child departments)" or "Whole campus" from what the service returned (data.selected, data.organizations, data.departments).
export function sheetScopeText(data) {
  const { selected, organizations = [], departments = [] } = data;
  const organization = selected.organizationId ? organizations.find((o) => o.id === selected.organizationId)?.name : null;
  const department = selected.departmentId ? departments.find((d) => d.id === selected.departmentId)?.name : null;
  const parts = [organization, department].filter(Boolean);
  if (parts.length === 0) return selected.includeChildren === false ? "Whole campus (top-level departments only)" : "Whole campus";
  const suffix = department ? (selected.includeChildren === false ? " (this department only)" : " (with child departments)") : "";
  return `${parts.join(" / ")}${suffix}`;
}

// A download name that is only letters, digits and hyphens (a department name can hold quotes, line breaks or slashes).
export function sheetFileName(scopeText, month, extension) {
  const slug = String(scopeText).normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
  return `attendance-sheet-${slug || "campus"}-${month}.${extension}`;
}
