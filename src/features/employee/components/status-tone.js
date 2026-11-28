// The colors of a due date, from the theme tokens only (no hex): red = act now, amber = soon, green = time left. Full class names are written out
// so Tailwind sees them. Used by the "At a glance" indicators on the profile, the Contract / Probation cards of the employee screen and the
// entry-screen preview, so a due date looks the same everywhere.
export const TONE = {
  danger: {
    box: "border-destructive/40 bg-destructive/10",
    accent: "border-l-destructive",
    solid: "bg-destructive text-white",
    soft: "bg-destructive/15 text-destructive",
    text: "text-destructive",
    dot: "bg-destructive",
  },
  warning: {
    box: "border-warning/50 bg-warning/10",
    accent: "border-l-warning",
    solid: "bg-warning text-white",
    soft: "bg-warning/15 text-warning",
    text: "text-warning",
    dot: "bg-warning",
  },
  success: {
    box: "border-success/40 bg-success/10",
    accent: "border-l-success",
    solid: "bg-success text-white",
    soft: "bg-success/15 text-success",
    text: "text-success",
    dot: "bg-success",
  },
};

export const toneOf = (tone) => TONE[tone] ?? TONE.success;
