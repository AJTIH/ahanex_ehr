// The visits list filters from a page's ?query (from, to, q, billedBy, page). Repeated keys take the first value; the service validates them.
const first = (value) => (Array.isArray(value) ? value[0] : value);

export function listFilters(params = {}) {
  return { from: first(params.from), to: first(params.to), q: first(params.q), billedBy: first(params.billedBy), page: first(params.page), size: first(params.size) };
}
