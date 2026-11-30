// The name of the campus the user is working in, for the letterhead of a printed document.
export const campusNameOf = (actor) => actor.campuses.find((c) => Number(c.id) === Number(actor.activeCampusId))?.name ?? "Ahanex Clinic";
