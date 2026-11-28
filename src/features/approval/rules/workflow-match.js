// Which workflow a document follows: the DEPARTMENT workflow of the document's department when it has one, else the ORGANIZATION workflow of
// its organization, else none (the document is then sent without approval). At most two workflows can ever match (one of each kind), so there is
// no priority number. Pure, so it is tested without a database.
export function chooseWorkflow({ department = null, organization = null }) {
  return department ?? organization ?? null;
}
