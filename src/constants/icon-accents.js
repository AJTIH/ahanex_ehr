// The app's one categorical, theme-aware color set (globals.css --chart-1..5), reused wherever a
// list of icons needs visual distinction without inventing new colors that wouldn't adapt between
// light and dark mode. Rest state stays dimmed so a dense icon list doesn't turn into confetti;
// hover snaps the icon to its full color.
export const ICON_ACCENTS = [
  {rest: "text-chart-1/60", hover: "group-hover:text-chart-1"},
  {rest: "text-chart-2/60", hover: "group-hover:text-chart-2"},
  {rest: "text-chart-3/60", hover: "group-hover:text-chart-3"},
  {rest: "text-chart-4/60", hover: "group-hover:text-chart-4"},
  {rest: "text-chart-5/60", hover: "group-hover:text-chart-5"},
];

// Same palette, scoped to SidebarMenuButton's own named group (`group/menu-button`, set by the
// shadcn sidebar primitive) so a nav icon's hover doesn't also fire from an unrelated ancestor
// `group` (e.g. the Collapsible wrapper around each nav section).
export const SIDEBAR_ICON_ACCENTS = [
  {rest: "text-chart-1/70", hover: "group-hover/menu-button:text-chart-1"},
  {rest: "text-chart-2/70", hover: "group-hover/menu-button:text-chart-2"},
  {rest: "text-chart-3/70", hover: "group-hover/menu-button:text-chart-3"},
  {rest: "text-chart-4/70", hover: "group-hover/menu-button:text-chart-4"},
  {rest: "text-chart-5/70", hover: "group-hover/menu-button:text-chart-5"},
];
