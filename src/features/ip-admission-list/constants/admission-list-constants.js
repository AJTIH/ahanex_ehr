import { BedDouble, ClipboardList, FlaskConical, Pill, Scissors, Stethoscope } from "lucide-react";

export const paths = {
  list: "/ip/admission-list",
  patient: (admissionId, tab) => `/ip/admission-list/${admissionId}${tab ? `?tab=${tab}` : ""}`,
};

// The items under the patient card, in order. `rights`: the user needs every one of them to see the item.
export const TABS = [
  { key: "service", label: "Service entry", icon: ClipboardList, rights: ["IP.SERVICE.ACCESS", "IP.SERVICE.VIEW"] },
  { key: "visit", label: "Visit entry", icon: Stethoscope, rights: ["IP.VISIT.ACCESS", "IP.VISIT.VIEW"] },
  { key: "investigation", label: "Investigation billed", icon: FlaskConical, rights: ["IP.INVEST.ACCESS", "IP.INVEST.VIEW"] },
  { key: "medicine", label: "Pharmacy bills", icon: Pill, rights: ["IP.MEDICINE.ACCESS", "IP.MEDICINE.VIEW"] },
  { key: "rent", label: "Room rent", icon: BedDouble, rights: ["IP.ROOMRENT.ACCESS", "IP.ROOMRENT.VIEW"] },
  { key: "surgery", label: "Surgery entry", icon: Scissors, rights: ["IP.SERVICE.ACCESS", "IP.SERVICE.VIEW"] },
];
