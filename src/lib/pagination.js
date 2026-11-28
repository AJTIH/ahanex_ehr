// Page numbers for the server-paginated admin lists (CLAUDE.md rule 16: operational lists are paginated and bounded).
// Pure: no imports.

export const PAGE_SIZE = 50;
const MAX_PAGE = 10_000;

// "3" -> 3; anything that is not a whole number >= 1 -> 1 (a bad ?page= never errors).
export function parsePage(value) {
  const n = Number.parseInt(Array.isArray(value) ? value[0] : value, 10);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_PAGE) : 1;
}

// ?size= for lists that fit their rows to the screen height: a whole number clamped to 5..100; anything else -> PAGE_SIZE.
export function parsePageSize(value) {
  const n = Number.parseInt(Array.isArray(value) ? value[0] : value, 10);
  return Number.isInteger(n) ? Math.min(Math.max(n, 5), 100) : PAGE_SIZE;
}

// LIMIT / OFFSET for a page. Both are integers computed here, so they are safe to put into the SQL text (a bound LIMIT is
// rejected by mysql2 prepared statements).
export function pageWindow(page, pageSize = PAGE_SIZE) {
  const size = Math.min(Math.max(Number.parseInt(pageSize, 10) || PAGE_SIZE, 1), 200);
  return { limit: size, offset: (parsePage(page) - 1) * size };
}

// What the pager shows: "Showing 51–100 of 230".
export function pageInfo({ page, pageSize = PAGE_SIZE, total }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(parsePage(page), pages);
  const from = total === 0 ? 0 : (current - 1) * pageSize + 1;
  const to = Math.min(current * pageSize, total);
  return { page: current, pages, from, to, total, hasPrevious: current > 1, hasNext: current < pages };
}
