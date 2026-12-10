import { Activity, BedDouble, ClipboardList, FlaskConical, LogOut, Pill, Receipt, Stethoscope, Wallet } from "lucide-react";

export const paths = {
  list: "/ip/inpatients",
  file: (admissionId) => `/ip/inpatients/${admissionId}`,
};

// The pages a patient file links to, in the order they are shown. `right` is the key in the `rights` the service returns for the user.
export const FILE_LINKS = [
  { key: "chart", label: "Clinical chart", help: "Vitals, intake and output, rounds, nursing notes", icon: Activity, href: (id) => `/ip/admissions/${id}/chart` },
  { key: "medication", label: "Medication chart", help: "The doses due and whether each was given", icon: Pill, href: (id) => `/ip/admissions/${id}/medication-chart` },
  { key: "services", label: "Service entry", help: "Services ordered and performed", icon: ClipboardList, href: (id) => `/ip/admissions/${id}/services` },
  { key: "investigations", label: "Investigation order", help: "Laboratory, radiology and results", icon: FlaskConical, href: (id) => `/ip/admissions/${id}/investigations` },
  { key: "medicines", label: "Medicine order", help: "Orders, issue and return of medicine", icon: Stethoscope, href: (id) => `/ip/admissions/${id}/medicines` },
  { key: "rent", label: "Room rent", help: "The room rent charged so far", icon: Wallet, href: (id) => `/ip/admissions/${id}/rent` },
  { key: "bill", label: "IP billing", help: "The bill and the patient's account", icon: Receipt, href: (id) => `/ip/admissions/${id}/bill` },
  { key: "discharge", label: "Discharge", help: "Discharge summary and clearances", icon: LogOut, href: (id) => `/ip/admissions/${id}/discharge` },
  { key: "details", label: "Admission details", help: "The admission form and documents", icon: BedDouble, href: (id) => `/ip/admissions/${id}` },
];
