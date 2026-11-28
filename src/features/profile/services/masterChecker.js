import "server-only";
import { errors } from "@/lib/errors";
import { hrMasterService } from "@/features/hr-master/services/hrMasterService";

// Loads each active master list at most once per save, and only when a value needs checking.
export function masterChecker(actor) {
  const cache = new Map();
  const rows = async (key) => {
    if (!cache.has(key)) cache.set(key, hrMasterService.listActive(actor, key).then((list) => new Map(list.map((row) => [Number(row.id), row]))));
    return cache.get(key);
  };
  // An id is allowed when it is an ACTIVE row of the campus, or when it is exactly the value already stored (a value deactivated since still saves unchanged).
  const check = async (key, id, storedId, message) => {
    if (id === null || id === undefined) return;
    if (storedId !== null && storedId !== undefined && Number(storedId) === Number(id)) return;
    if (!(await rows(key)).has(Number(id))) throw errors.validation(message);
  };
  // The chosen district must sit under the chosen state, the locality under the district. A pair that is exactly what is stored
  // is accepted as it is (its master may be inactive now); a changed pair is checked against the parent link of the ACTIVE row.
  const checkChild = async (key, childId, parentId, storedChildId, storedParentId, message) => {
    if (childId === null || childId === undefined) return;
    if (parentId === null || parentId === undefined) throw errors.validation(message);
    const unchanged = storedChildId !== null && storedChildId !== undefined && Number(storedChildId) === Number(childId) && Number(storedParentId) === Number(parentId);
    if (unchanged) return;
    const child = (await rows(key)).get(Number(childId));
    if (!child || Number(child.parentId) !== Number(parentId)) throw errors.validation(message);
  };
  return { check, checkChild };
}
