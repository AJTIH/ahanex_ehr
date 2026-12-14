// The four charges of a surgery, in the order they are shown. `label` is also stored as the category of the charge's service line.
export const SURGERY_CHARGES = [
  { key: "theatreCharge", column: "theatre_charge", label: "Theatre charge" },
  { key: "surgeonFee", column: "surgeon_fee", label: "Surgeon fee" },
  { key: "anaesthesiaFee", column: "anaesthesia_fee", label: "Anaesthesia fee" },
  { key: "operationCharge", column: "operation_charge", label: "Operation charge" },
];

// What every service line of a surgery stores as its group.
export const SURGERY_GROUP = "Surgery";
