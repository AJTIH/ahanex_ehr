export const paths = { home: "/ip/discharge-billing", patient: (number) => `/ip/discharge-billing?patient=${encodeURIComponent(number)}` };
export const ALREADY_SAVED_MESSAGE = "This was already saved. Refresh to see the bill.";
export const CHARGES_CHANGED_MESSAGE = "The charges changed. Check the figures and save again.";
