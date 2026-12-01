import { emptyConsultation, issuesToErrors, toConsultationPayload } from "../../visit/components/consultation-payload.js";
import { ageInYears } from "../rules/patient-normalize.js";
import { registerPatientSchema, updatePatientSchema } from "../validations/patient-validation.js";

// The register form keeps everything as the text the user typed. This turns it into the payload the service takes
// (blank optional fields become null, only the date of birth OR the age is sent, a blank emergency contact is left out),
// and runs the same zod schema the server runs, so the form shows the server's own messages.

export const EMPTY_VALUES = {
  fullName: "",
  dobMode: "dob", // "dob": the date is known; "age": only the age is known
  dateOfBirth: "",
  ageYears: "",
  gender: "",
  categoryId: "",
  mobileNo: "",
  altMobileNo: "",
  email: "",
  address: { line1: "", line2: "", city: "", district: "", state: "", pincode: "" }, // the present address
  permanentSame: true, // the permanent address (tab 2) is the present one; unticked, permanentAddress is used
  permanentAddress: { line1: "", line2: "", city: "", district: "", state: "", pincode: "" },
  emergencyContact: { contactName: "", relationshipId: "", mobileNo: "" },
  removeEmergencyContact: false, // edit form only: take the saved contact off the record
  ids: { aadhaar: "", abha: "", otherIdType: "", otherIdNo: "" }, // statutory identifiers (all optional); blank on edit keeps what is stored
  clearIds: [], // edit form only: identifiers ("aadhaar", "abha", "otherId") to take off the record
  documents: [], // uploaded files to attach: { fileId, name, docType, title }
  referenceDocuments: [], // register form only: files saved with the visit this registration books: { fileId, name, title }
  consultation: emptyConsultation(), // register form only: the first consultation (doctor, date, session, token or slot, payment)
};

const text = (v) => (v === undefined || v === null ? "" : String(v));
const ADDRESS_FIELDS = ["line1", "line2", "city", "district", "state", "pincode"];
const addressValues = (a) => Object.fromEntries(ADDRESS_FIELDS.map((f) => [f, text(a?.[f])]));

// The form's starting values for an existing patient (the edit form). A birth date that was estimated from an age is shown as
// the age again, so the user edits what they originally typed. Only the primary emergency contact is edited here.
export function toFormValues({ patient, address, contact }, today = new Date()) {
  return {
    fullName: patient.fullName,
    dobMode: patient.dobIsEstimated ? "age" : "dob",
    dateOfBirth: patient.dobIsEstimated || !patient.dateOfBirth ? "" : patient.dateOfBirth,
    ageYears: patient.dobIsEstimated && patient.dateOfBirth ? String(ageInYears(patient.dateOfBirth, today)) : "",
    gender: patient.gender ?? "",
    categoryId: patient.categoryId == null ? "" : String(patient.categoryId),
    mobileNo: patient.mobileNo,
    altMobileNo: text(patient.altMobileNo),
    email: text(patient.email),
    address: {
      line1: text(address?.line1),
      line2: text(address?.line2),
      city: text(address?.city),
      district: text(address?.district),
      state: text(address?.state),
      pincode: text(address?.pincode),
    },
    // An old row without a permanent address, or one equal to the present address, is "same as present".
    permanentSame: !address?.permanent || ADDRESS_FIELDS.every((f) => text(address.permanent[f]) === text(address[f])),
    permanentAddress: addressValues(address?.permanent ?? address),
    emergencyContact: {
      contactName: text(contact?.contactName),
      relationshipId: contact ? String(contact.relationshipId) : "",
      mobileNo: text(contact?.mobileNo),
    },
    removeEmergencyContact: false,
    ids: { aadhaar: "", abha: "", otherIdType: text(patient.ids?.otherId?.type), otherIdNo: "" },
    clearIds: [],
    documents: [],
    consultation: emptyConsultation(),
  };
}

// While "Same as the present address" is ticked the permanent address is only a copy, so a mistake in it is the present address's mistake and is
// shown once, on the present address.
const issuesOf = (values, issues) => (values.permanentSame !== false ? issues.filter((issue) => issue.path[0] !== "permanentAddress") : issues);

const blank = (v) => v === undefined || v === null || String(v).trim() === "";

export function toRegisterPayload(values, { confirmDuplicate = false } = {}) {
  const contact = values.emergencyContact ?? {};
  const contactUsed = !blank(contact.contactName) || !blank(contact.relationshipId) || !blank(contact.mobileNo);
  return {
    fullName: values.fullName,
    ...(values.dobMode === "age" ? { ageYears: blank(values.ageYears) ? null : values.ageYears } : { dateOfBirth: blank(values.dateOfBirth) ? null : values.dateOfBirth }),
    gender: blank(values.gender) ? undefined : values.gender,
    categoryId: values.categoryId,
    mobileNo: values.mobileNo,
    altMobileNo: blank(values.altMobileNo) ? null : values.altMobileNo,
    email: blank(values.email) ? null : values.email,
    address: values.address,
    // Ticked: the permanent address is a copy of the present one. Unticked and left empty: none is stored.
    permanentAddress: values.permanentSame !== false ? values.address : blank(values.permanentAddress?.line1) ? null : values.permanentAddress,
    emergencyContact: contactUsed && !values.removeEmergencyContact ? contact : null,
    removeEmergencyContact: Boolean(values.removeEmergencyContact),
    ids: {
      aadhaar: blank(values.ids?.aadhaar) ? null : values.ids.aadhaar,
      abha: blank(values.ids?.abha) ? null : values.ids.abha,
      otherIdType: blank(values.ids?.otherIdType) ? null : values.ids.otherIdType,
      otherIdNo: blank(values.ids?.otherIdNo) ? null : values.ids.otherIdNo,
    },
    clearIds: values.clearIds ?? [],
    referenceDocuments: (values.referenceDocuments ?? []).map((d) => ({ fileId: d.fileId, title: blank(d.title) ? null : d.title })),
    documents: (values.documents ?? []).map((d) => ({ fileId: d.fileId, docType: blank(d.docType) ? undefined : d.docType, title: blank(d.title) ? null : d.title })),
    consultation: toConsultationPayload(values.consultation),
    confirmDuplicate,
  };
}

// For the duplicate panel: only what the check needs, and only once it could possibly match.
export function toDuplicatePayload(values) {
  const payload = toRegisterPayload(values);
  return { fullName: payload.fullName, mobileNo: payload.mobileNo, dateOfBirth: payload.dateOfBirth, ageYears: payload.ageYears };
}

// React Hook Form resolver: validates the payload with the server schema and maps each issue to its field ("address.line1").
export async function patientFormResolver(values) {
  const result = registerPatientSchema.safeParse(toRegisterPayload(values));
  if (result.success) return { values, errors: {} };
  const errors = {};
  for (const issue of issuesOf(values, result.error.issues)) {
    const path = issue.path.join(".");
    if (!path) continue;
    // Only the first message per field; the form key is the same path, so nested objects are built by React Hook Form.
    const keys = path.split(".");
    let node = errors;
    keys.forEach((key, index) => {
      if (index === keys.length - 1) node[key] ??= { type: "validation", message: issue.message };
      else node = node[key] ??= {};
    });
  }
  // The schema checks "date of birth or age" only once every other field is valid, so say it here while others are still wrong.
  const birthField = values.dobMode === "age" ? "ageYears" : "dateOfBirth";
  const noBirthInfo = values.dobMode === "age" ? blank(values.ageYears) : blank(values.dateOfBirth);
  if (noBirthInfo && !errors[birthField] && !errors.dateOfBirth) {
    errors[birthField] = { type: "validation", message: "Enter the date of birth, or the age if the date is not known." };
  }
  // The age-mode problem sits on dateOfBirth in the schema; show it on the field the user actually sees.
  if (values.dobMode === "age" && errors.dateOfBirth) {
    errors.ageYears = errors.dateOfBirth;
    delete errors.dateOfBirth;
  }
  return { values: {}, errors };
}

// The edit form's resolver: the same checks without the consultation (an existing patient is not booked by editing).
export async function patientEditResolver(values) {
  const result = updatePatientSchema.safeParse(toRegisterPayload(values));
  if (result.success) return { values, errors: {} };
  const errors = issuesToErrors(issuesOf(values, result.error.issues));
  if (values.dobMode === "age" && errors.dateOfBirth) {
    errors.ageYears = errors.dateOfBirth;
    delete errors.dateOfBirth;
  }
  return { values: {}, errors };
}
