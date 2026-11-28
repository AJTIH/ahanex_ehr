// A pay head is FIXED (the amount is standing) or VARIABLE (normally entered each month). It is a tag for the later payroll slice; a variable head may still
// carry a standing pay line.
export const NATURES = ["FIXED", "VARIABLE"];
export const NATURE_LABELS = { FIXED: "Fixed", VARIABLE: "Variable" };

// The statutory treatment of an EARNING head: what it counts toward. `key` is the form / service field, `column` the pay_heads column,
// `short` the badge on the list. No rate, ceiling or slab is stored anywhere (design section 2): these are tags the payroll slice will read.
// A DEDUCTION head carries none of them (the service stores 0).
export const TREATMENT_FLAGS = [
  { key: "isCodeWage", column: "is_code_wage", short: "Wages", label: "Counts as wages (Code on Wages)", help: "Basic pay, dearness allowance and retaining allowance. Every other earning is an excluded component in the 50% test." },
  { key: "inPfWages", column: "in_pf_wages", short: "PF", label: "Provident Fund wages", help: "Part of the wages Provident Fund is computed on." },
  { key: "inEsiWages", column: "in_esi_wages", short: "ESI", label: "ESI wages", help: "Part of the wages Employees' State Insurance is computed on." },
  { key: "inPtBase", column: "in_pt_base", short: "PT", label: "Profession Tax base", help: "Part of the salary the Profession Tax slab is read against." },
  { key: "inLwfBase", column: "in_lwf_base", short: "LWF", label: "Labour Welfare Fund base", help: "Part of the base the Labour Welfare Fund is read against." },
  { key: "inTdsTaxable", column: "in_tds_taxable", short: "TDS", label: "Taxable for TDS", help: "Counts as taxable salary for tax deducted at source." },
  { key: "inBonusBase", column: "in_bonus_base", short: "Bonus", label: "Statutory bonus base", help: "Part of the base statutory bonus is worked out on." },
  { key: "inGratuityBase", column: "in_gratuity_base", short: "Gratuity", label: "Gratuity base", help: "Part of the base gratuity is worked out on." },
];

export const noTreatment = () => Object.fromEntries(TREATMENT_FLAGS.map((flag) => [flag.key, false]));
