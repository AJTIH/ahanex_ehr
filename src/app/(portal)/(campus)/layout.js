import { requireUser, requireModuleAccess } from "@/lib/auth";

// Module gate: the shell (sidebar/topbar) lives in the parent (portal) layout; this only refuses
// users whose role does not include the module's access permission. Pages still check their own.
export default async function CampusModuleLayout({ children }) {
  await requireModuleAccess(await requireUser(), "campus");
  return children;
}
