// The short lookup lists of the Clinic module. They have the same shape (code, name, active), so one set of files serves
// both; this file is the only place that tells them apart. The key is the URL segment: /clinic/masters/<key>.
// `table` and `flag.column` are fixed here and never come from a request. Neither list has a yes/no switch (flag: null).
export const CLINIC_MASTERS = {
  "patient-categories": {
    key: "patient-categories",
    table: "patient_categories",
    permission: "CLINIC.CATEGORY",
    title: "Patient categories",
    singular: "patient category",
    plural: "patient categories",
    lead: "the group a patient is registered under.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "GENERAL",
    namePlaceholder: "General",
    flag: null,
    info: {
      whatIsIt: "The kind of patient, for example General, Senior citizen, Staff or Insured.",
      whatItsFor: "Every patient is registered under one category. Later, billing can use it for concessions and reports can count patients by category. A category is deactivated, not deleted, so patients registered under it keep their history.",
      example: "GENERAL  General\nSENIOR   Senior citizen\nSTAFF    Staff\nINSURED  Insured",
    },
  },
  relationships: {
    key: "relationships",
    table: "relationships",
    permission: "CLINIC.RELATION",
    title: "Relationships",
    singular: "relationship",
    plural: "relationships",
    lead: "how an emergency contact is related to the patient.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "SPOUSE",
    namePlaceholder: "Spouse",
    flag: null,
    info: {
      whatIsIt: "How the emergency contact is related to the patient: spouse, parent, child, sibling, friend or other.",
      whatItsFor: "The patient form asks for an emergency contact and picks the relationship from this list, so the same word is always spelled the same way. A relationship is deactivated, not deleted.",
      example: "SPOUSE   Spouse\nPARENT   Parent\nCHILD    Child",
    },
  },
};

export function getClinicMaster(key) {
  return Object.hasOwn(CLINIC_MASTERS, key) ? CLINIC_MASTERS[key] : null;
}

export const clinicMasterPath = (master) => `/clinic/masters/${master.key}`;
