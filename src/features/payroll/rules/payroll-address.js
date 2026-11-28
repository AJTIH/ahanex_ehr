// Addresses of the Payroll generation screen. Pure: no imports.
//
// The address holds the pickers (organizationId, departmentId, month), the review table's pager (page) and the DEPARTMENT LIST's own keys:
//   dq       the search text of the department list
//   dstatus  its status filter (OPEN | BLOCKED | RUNNING | READY | FINALISED)
//   dpage    its page
// The review table already uses `page`, so the list has keys of its own: changing one pager or one filter never resets the other.
// Never an amount in an address.

// `entries` is an object of query keys in the order they should appear; empty, null and undefined values are left out.
export function addressOf(basePath, entries) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(entries ?? {})) if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
  const text = query.toString();
  return text ? `${basePath}?${text}` : basePath;
}

// A page number for the address: page 1 is the default and is left out.
export const pageForAddress = (page) => (Number(page) > 1 ? Number(page) : null);
