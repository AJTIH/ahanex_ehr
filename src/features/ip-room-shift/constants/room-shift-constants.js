export const paths = { home: "/ip/room-shift", patient: (number) => `/ip/room-shift?patient=${encodeURIComponent(number)}` };
export const STATE_MESSAGES = {
  NO_BED: "This patient has no bed yet. Allocate a bed on the bed board first.",
  DISCHARGING: "A discharge entry is made, so the room cannot be shifted. Cancel the discharge entry first.",
};
