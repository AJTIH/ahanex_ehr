// Who completes a stage that has several approvers (owner, 2026-11-24).
export const COMPLETION_RULES = {
  ANY: { code: "ANY", label: "Any one of them" },
  ALL: { code: "ALL", label: "All of them" },
  COUNT: { code: "COUNT", label: "A set number of them" },
};

export const COMPLETION_RULE_CODES = Object.keys(COMPLETION_RULES);

// How many forward decisions close a stage when `found` people were found as approvers. COUNT never closes with fewer people than asked.
export function neededCount(rule, requiredCount, found) {
  if (rule === "ANY") return found >= 1 ? 1 : null;
  if (rule === "ALL") return found >= 1 ? found : null;
  if (rule === "COUNT") return found >= requiredCount ? requiredCount : null; // null = not enough people: the stage is held
  return null;
}
