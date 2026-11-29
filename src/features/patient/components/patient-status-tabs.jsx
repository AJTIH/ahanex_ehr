import Link from "next/link";
import { Button } from "@/components/ui/button";

const TABS = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "all", label: "All" },
];

// Active / Inactive / All as links: the choice lives in the URL next to the search text, so the SERVER runs the query,
// a page can be bookmarked and the back button works. Changing the tab drops ?page=.
export function PatientStatusTabs({ basePath, status, q }) {
  const href = (value) => {
    const query = new URLSearchParams();
    if (q) query.set("q", q);
    if (value !== "active") query.set("status", value);
    const text = query.toString();
    return text ? `${basePath}?${text}` : basePath;
  };
  return (
    <nav aria-label="Patient status" className="flex items-center gap-1">
      {TABS.map((tab) => (
        <Button key={tab.value} asChild variant={status === tab.value ? "secondary" : "ghost"} size="sm" aria-current={status === tab.value ? "page" : undefined}>
          <Link href={href(tab.value)}>{tab.label}</Link>
        </Button>
      ))}
    </nav>
  );
}
