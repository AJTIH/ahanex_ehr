import { Activity, BedDouble, ClipboardList, LogOut, Wallet } from "lucide-react";

export const paths = {
  list: "/nursing/inpatients",
  file: (admissionId) => `/nursing/inpatients/${admissionId}`,
};

// The pages a patient file links to, in the order they are shown. `right` is the key in the `rights` the service returns for the user.
export const FILE_LINKS = [
  { key: "chart", label: "Clinical chart", help: "Vitals, intake and output, rounds, nursing notes", icon: Activity, href: (id) => `/ip/admissions/${id}/chart` },
  { key: "services", label: "Service entry", help: "Services ordered and performed", icon: ClipboardList, href: (id) => `/ip/admissions/${id}/services` },
  { key: "rent", label: "Room rent", help: "The room rent charged so far", icon: Wallet, href: (id) => `/ip/admissions/${id}/rent` },
  { key: "discharge", label: "Discharge summary", help: "Write and approve the discharge summary", icon: LogOut, href: (id) => `/ip/admissions/${id}/discharge` },
  { key: "details", label: "Admission details", help: "The admission form and documents", icon: BedDouble, href: (id) => `/ip/admissions/${id}` },
];
