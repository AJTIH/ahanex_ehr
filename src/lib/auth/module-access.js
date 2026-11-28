import "server-only";
import { forbidden } from "next/navigation";
import { modules, getModule } from "@/constants/nav";
import { hasPermission, holdsAnywhere, requirePermission } from "@/lib/auth/authorization";

// Modules offered on the /modules picker and in the sidebar's "All modules" switch. Returns plain
// serialisable fields only (no icons/functions) so the result can be passed to client components.
// A module is open when the role holds its ACCESS permission or at least one right under its prefixes.
// Rights held for only an organization / department / own records count too: the module opens, and the pages inside it
// then limit the data to that scope (src/lib/auth/scope.js).
// A module flagged `openToAll` in nav.js opens for every signed-in user with an active campus (no module uses it at the moment):
// its pages must show only the user's own data and every service must check each record.
function canOpenModule(user, mod) {
  if (mod.openToAll) return user.activeCampusId != null;
  if (holdsAnywhere(user, mod.permission)) return true;
  if (user.activeCampusId == null) return false;
  const held = [...(user.permissions.get(Number(user.activeCampusId)) ?? []), ...(user.scopedPermissions?.keys() ?? [])];
  return held.some((code) => mod.permissionPrefixes.some((prefix) => code.startsWith(prefix)));
}

export function listAccessibleModules(user) {
  return modules
    .filter((m) => canOpenModule(user, m))
    .map(({ key, title, url }) => ({ key, title, url }));
}

// URLs of the menu items (those that declare `access` in nav.js) this user may open: they hold the menu's ACCESS
// permission. Items without `access` are not in the list and need no gate. Plain strings, safe for client components.
export function listAccessibleMenuUrls(user) {
  const urls = [];
  for (const mod of modules) {
    for (const group of mod.groups) {
      for (const item of group.items) {
        if (item.access && hasPermission(user, item.access)) urls.push(item.url);
      }
    }
  }
  return urls;
}

// Module layouts: render app/forbidden.js (403) when the user's role has no access to the module.
// Coarse gate only — pages and services still check their own permission and data scope.
export async function requireModuleAccess(user, key) {
  const mod = getModule(key);
  if (!mod) forbidden();
  if (canOpenModule(user, mod)) return;
  if (!mod.permission) forbidden(); // an open module without a campus: nothing to audit against a permission
  try {
    await requirePermission(user, mod.permission); // denies + audits
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
}
