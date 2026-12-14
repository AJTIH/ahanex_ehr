// The Clinic, Inventory and Doc masters moved from /clinic/masters/*, /doc/masters/* and /doc/categories into Settings. Each old URL (and its /new, /:id/edit sub-pages)
// answers a permanent redirect so bookmarks and printed links keep working. Read by next.config.mjs; keep it plain ESM (no imports).
export const CLINIC_SETTINGS_MASTERS = [
  "patient-categories",
  "relationships",
  "specialities",
  "specializations",
  "doctors",
  "fees",
  "procedure-groups",
  "procedure-categories",
  "procedures",
  "dosages",
  "frequencies",
  "consultation",
  "numbering",
];
export const INVENTORY_SETTINGS_MASTERS = ["item-categories", "items", "suppliers", "gst-rates", "store-map"];
// The Doc masters moved from /doc/categories and /doc/masters/<name> into Settings (/settings/doc/<name>).
export const DOC_SETTINGS_MASTERS = ["legal-entities", "streams", "groups"];

export function masterRedirects() {
  const rules = [];
  const add = (names, section) => {
    for (const name of names) {
      rules.push({ source: `/clinic/masters/${name}`, destination: `/settings/${section}/${name}`, permanent: true });
      rules.push({ source: `/clinic/masters/${name}/:path*`, destination: `/settings/${section}/${name}/:path*`, permanent: true });
    }
  };
  add(CLINIC_SETTINGS_MASTERS, "clinic");
  add(INVENTORY_SETTINGS_MASTERS, "inventory");
  for (const name of DOC_SETTINGS_MASTERS) {
    rules.push({ source: `/doc/masters/${name}`, destination: `/settings/doc/${name}`, permanent: true });
    rules.push({ source: `/doc/masters/${name}/:path*`, destination: `/settings/doc/${name}/:path*`, permanent: true });
  }
  rules.push({ source: "/doc/categories", destination: "/settings/doc/categories", permanent: true });
  rules.push({ source: "/doc/categories/:path*", destination: "/settings/doc/categories/:path*", permanent: true });
  // The shared Clinic [kind] route would also answer /settings/clinic/item-categories: item categories live in Inventory settings.
  rules.push({ source: "/settings/clinic/item-categories", destination: "/settings/inventory/item-categories", permanent: true });
  rules.push({ source: "/settings/clinic/item-categories/:path*", destination: "/settings/inventory/item-categories/:path*", permanent: true });
  return rules;
}
