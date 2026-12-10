// The ways a cheque-type payment can be made: the type the cashier picks and the ledger mode it is stored under.
export const INSTRUMENT_TYPES = [
  { value: "CHEQUE", mode: "CHQ", label: "Cheque", referenceLabel: "Cheque number" },
  { value: "DD", mode: "DD", label: "Demand draft", referenceLabel: "Demand draft number" },
  { value: "TRANSFER", mode: "TRF", label: "Bank transfer", referenceLabel: "Transaction id" },
];
export const INSTRUMENT_BY_TYPE = Object.fromEntries(INSTRUMENT_TYPES.map((t) => [t.value, t]));

export const DEFAULT_DESCRIPTION = "Amount received towards advance";

export const paths = {
  home: "/ip/advances",
  patient: (number) => `/ip/advances?patient=${encodeURIComponent(number)}`,
  receipt: (advanceId) => `/ip/advances/${advanceId}/receipt`,
};
