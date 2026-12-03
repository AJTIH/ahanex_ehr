import { BED_CATEGORIES } from "@/features/consultation/constants/consultation-constants";

export { BED_CATEGORIES };

// Bed status (functional design 4.C). OCCUPIED is set only by an allocation.
export const BED_STATUSES = [
  { value: "AVAILABLE", label: "Available", help: "Ready for admission" },
  { value: "OCCUPIED", label: "Occupied", help: "A patient is in it" },
  { value: "RESERVED", label: "Reserved", help: "Kept for an incoming patient" },
  { value: "CLEANING", label: "Cleaning", help: "Being cleaned after a patient left" },
  { value: "MAINTENANCE", label: "Maintenance", help: "Not available: being repaired" },
  { value: "BLOCKED", label: "Blocked", help: "Temporarily unavailable" },
];
// The statuses a user may set by hand (OCCUPIED comes from an allocation).
export const MANUAL_STATUSES = BED_STATUSES.filter((s) => s.value !== "OCCUPIED");

const labelsOf = (list) => Object.fromEntries(list.map((x) => [x.value, x.label]));
export const BED_LABELS = { category: labelsOf(BED_CATEGORIES), status: labelsOf(BED_STATUSES) };

// Tile tones of the bed board (theme chart tokens as full class names).
export const STATUS_TONES = {
  AVAILABLE: "border-chart-2/50 bg-chart-2/10",
  OCCUPIED: "border-chart-1/50 bg-chart-1/10",
  RESERVED: "border-chart-4/50 bg-chart-4/10",
  CLEANING: "border-chart-3/50 bg-chart-3/10",
  MAINTENANCE: "border-chart-5/50 bg-chart-5/10",
  BLOCKED: "border-border bg-muted",
};

export const RELEASE_REASONS = { TRANSFER: "Transferred", CANCELLED: "Admission cancelled" };

export const paths = { board: "/ip/beds", setup: "/ip/beds/setup" };
