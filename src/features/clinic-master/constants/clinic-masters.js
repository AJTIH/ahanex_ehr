// The short lookup lists of the Clinic module. They have the same shape (code, name, active), so one set of files serves
// both; this file is the only place that tells them apart. The key is the URL segment: /settings/clinic/<key>, or /settings/inventory/<key> for the stock lists (item-categories).
// `table` and `flag.column` are fixed here and never come from a request. A master may have a yes/no switch (`flag`) or a one-of-many choice (`choice`, e.g. the procedure group type).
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
    // The type of the group (a fixed column, never from a request). is_investigation follows it (1 only for Investigation).
    flag: null,
    choice: {
      column: "group_type",
      syncColumn: "is_investigation",
      syncValue: "INVESTIGATION",
      label: "Group type",
      header: "Type",
      help: "Where its procedures are requested: all of them appear in the consultation's Investigation and Diagnosis card; the type lets the doctor filter them.",
      default: "PROCEDURE",
      options: [
        { value: "PROCEDURE", label: "Procedures" },
        { value: "INVESTIGATION", label: "Investigation" },
        { value: "DIAGNOSTIC", label: "Diagnostic Procedures" },
      ],
    },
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
  dosages: {
    key: "dosages",
    table: "dosages",
    permission: "CLINIC.DOSAGE",
    title: "Dosages",
    singular: "dosage",
    plural: "dosages",
    lead: "the amount of a medicine given at one time.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "D500MG",
    namePlaceholder: "500 mg",
    flag: null,
    info: {
      whatIsIt: "The amount of a medicine given at one time, for example 500 mg, 1 tablet or 5 ml.",
      whatItsFor: "The doctor picks the dose of every prescription line from this list, so the same dose is always written the same way. A doctor can also add a missing dosage from the consultation screen. A dosage is deactivated, not deleted, so old prescriptions keep their wording.",
      example: "D500MG  500 mg\nD1TAB   1 tablet\nD5ML    5 ml",
    },
  },
  frequencies: {
    key: "frequencies",
    table: "frequencies",
    permission: "CLINIC.FREQUENCY",
    title: "Frequencies",
    singular: "frequency",
    plural: "frequencies",
    lead: "how often a medicine is taken.",
    codeHelp: "Short code, 2 to 10 letters or digits.",
    codePlaceholder: "BD",
    namePlaceholder: "1-0-1 (twice a day)",
    flag: null,
    // How many units one day takes; the prescription multiplies it by the days to get the quantity (a fixed column, never from a request).
    amount: { column: "qty_per_day", label: "Quantity per day", header: "Qty / day", placeholder: "2", help: "Units of the medicine one day takes: 1-0-0 = 1, 1-0-1 = 2, 1-0-1/2 = 1.5, 1/2-1/2-1/2 = 1.5. Leave empty when it cannot be counted (for example SOS)." },
    info: {
      whatIsIt: "How often a medicine is taken, for example once a day, twice a day, at bedtime or only if needed (SOS).",
      whatItsFor: "The doctor picks the frequency of every prescription line from this list, so the same instruction is always written the same way. A doctor can also add a missing frequency from the consultation screen. A frequency is deactivated, not deleted, so old prescriptions keep their wording.",
      example: "OD   1-0-0 (once a day)\nBD   1-0-1 (twice a day)\nSOS  SOS (only if needed)",
    },
  },
};

export function getClinicMaster(key) {
  return Object.hasOwn(CLINIC_MASTERS, key) ? CLINIC_MASTERS[key] : null;
}

// Item categories belong to Inventory settings, every other list to Clinic settings.
export const clinicMasterPathForKey = (key) => (key === "item-categories" ? `/settings/inventory/${key}` : `/settings/clinic/${key}`);
export const clinicMasterPath = (master) => clinicMasterPathForKey(master.key);
