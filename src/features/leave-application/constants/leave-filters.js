import { FLAG_LABELS } from "@/features/leave-application/constants/leave-application-constants";

// Choices of the Applications list's filters (release LR4). No server code: client components import it too.

// The rule flags worth filtering on, in display order, with their words. (Certificate needed is left out: nothing is uploaded yet.)
export const FLAG_FILTER_OPTIONS = ["LATE", "PROVISIONAL", "ROSTER_MISSING", "OVER_DIRECTOR_DAYS", "OVER_WINDOW", "DIRECTOR_TYPE"].map((value) => ({ value, label: FLAG_LABELS[value] }));

export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
