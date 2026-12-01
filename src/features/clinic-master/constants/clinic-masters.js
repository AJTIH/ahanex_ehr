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
  "procedure-groups": {
    key: "procedure-groups",
    table: "procedure_groups",
    permission: "CLINIC.PROCGROUP",
    title: "Procedure groups",
    singular: "procedure group",
    plural: "procedure groups",
    lead: "the top grouping of billable procedures.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "PROC",
    namePlaceholder: "Procedures",
    flag: null,
    info: {
      whatIsIt: "The widest grouping of the services the clinic bills, for example Procedures, Laboratory or Injections.",
      whatItsFor: "Every procedure category sits under one group, and every procedure belongs to a group and one of its categories. The billing screen lets the desk narrow the procedure list by group. A group is deactivated, not deleted, so old bills keep their history.",
      example: "PROC  Procedures\nLAB   Laboratory\nINJ   Injections",
    },
  },
  specialities: {
    key: "specialities",
    table: "specialities",
    permission: "CLINIC.SPECIALITY",
    title: "Specialities",
    singular: "speciality",
    plural: "specialities",
    lead: "the department a doctor works in.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "GENMED",
    namePlaceholder: "General Medicine",
    flag: null,
    // Each speciality belongs to a department of the Department master (a fixed column, never from a request).
    department: { column: "department_id", label: "Department", help: "The department of the Department master this speciality belongs to." },
    info: {
      whatIsIt: "The clinical department a doctor belongs to, for example General Medicine, Surgery or Orthopaedics.",
      whatItsFor: "Every doctor is placed in one speciality. The Appointment screen groups doctors by it, so patients and the desk find the right department. A speciality is deactivated, not deleted, so doctors and visits under it keep their history.",
      example: "GENMED   General Medicine\nSURGERY  Surgery\nORTHO    Orthopaedics",
    },
  },
  specializations: {
    key: "specializations",
    table: "doctor_specializations",
    permission: "CLINIC.SPECIALIZATION",
    title: "Specializations",
    singular: "specialization",
    plural: "specializations",
    lead: "the kind of doctor.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "PHYSICIAN",
    namePlaceholder: "Physician",
    flag: null,
    // Each specialization belongs to a speciality (a fixed column, never from a request).
    speciality: { column: "speciality_id", label: "Speciality", help: "The speciality (department) this kind of doctor works in." },
    info: {
      whatIsIt: "The kind of doctor someone is, for example Physician or Surgeon.",
      whatItsFor: "The doctor record picks one specialization, next to the speciality (department), so the same words are always spelled the same way. A specialization is deactivated, not deleted.",
      example: "PHYSICIAN  Physician\nSURGEON    Surgeon",
    },
  },
  "item-categories": {
    key: "item-categories",
    table: "item_categories",
    permission: "INV.CATEGORY",
    title: "Item categories",
    singular: "item category",
    plural: "item categories",
    lead: "the kind of stock an item is.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "TABLET",
    namePlaceholder: "Tablets",
    flag: null,
    info: {
      whatIsIt: "The kind of stock an item is, for example Tablets, Injections, Syrups or Consumables.",
      whatItsFor: "Every item belongs to one category, so stock lists and reports can be read by kind of stock. A category is deactivated, not deleted, so the items under it keep their history.",
      example: "TABLET  Tablets\nINJECT  Injections\nSYRUP   Syrups\nCONSUM  Consumables",
    },
  },
};

export function getClinicMaster(key) {
  return Object.hasOwn(CLINIC_MASTERS, key) ? CLINIC_MASTERS[key] : null;
}

export const clinicMasterPath = (master) => `/clinic/masters/${master.key}`;
