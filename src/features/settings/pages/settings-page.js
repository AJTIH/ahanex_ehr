import Link from "next/link";
import { MoreVertical } from "lucide-react";
import { getModule } from "@/constants/nav";
import { listAccessibleMenuUrls, requireUser } from "@/lib/auth";
import { ICON_ACCENTS } from "@/constants/icon-accents";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

export const metadata = { title: "Settings — Ahanex" };

// The Settings sidebar has three buttons (Common / HRM / BIS settings); each lands on a page rendered by this component:
// one collapsible row per subgroup of that section, from the same `modules` registry
// source of truth (src/constants/nav.js), so this page and the topbar search never drift apart.
// A title bar over stacked, independently collapsible section rows, each opening into a
// multi-column grid of icon+text links.
export async function SettingsSectionPage({ sectionKey }) {
  const section = getModule("settings").sections.find((candidate) => candidate.key === sectionKey);
  const actor = await requireUser();
  const menuUrls = listAccessibleMenuUrls(actor);
  // Only the menus the user holds the ACCESS right for; a section with none left is not shown.
  const subgroups = (getModule("settings")?.groups ?? [])
    .filter((subgroup) => subgroup.section === sectionKey)
    .map((subgroup) => ({ ...subgroup, items: subgroup.items.filter((item) => !item.access || menuUrls.includes(item.url)) }))
    .filter((subgroup) => subgroup.items.length > 0);

  // Accent per item by position across the whole page, so neighbouring subgroups don't restart
  // the colour cycle in lockstep.
  const accentByUrl = new Map(subgroups.flatMap((subgroup) => subgroup.items).map((item, i) => [item.url, ICON_ACCENTS[i % ICON_ACCENTS.length]]));

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border border-border">
      <div className="border-b border-border px-3 py-1.5 text-sm font-bold text-foreground">{section.title}</div>

      <div className="flex flex-col gap-px bg-border">
        {subgroups.map((subgroup) => (
          <Collapsible key={subgroup.label} defaultOpen className="group/section bg-card">
            <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:-outline-offset-2">
              <MoreVertical className="size-4 shrink-0 text-muted-foreground" />
              <span className="text-sm font-semibold text-foreground">{subgroup.label}</span>
            </CollapsibleTrigger>
            <CollapsibleContent className="border-t border-border px-3 py-2">
              <div className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
                {subgroup.items.map((item) => {
                  const accent = accentByUrl.get(item.url);

                  return (
                    <Link
                      key={item.url}
                      href={item.url}
                      className="group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <item.icon className={`size-4 shrink-0 transition-colors ${accent.rest} ${accent.hover}`} />
                      {item.title}
                    </Link>
                  );
                })}
              </div>
            </CollapsibleContent>
          </Collapsible>
        ))}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return <SettingsSectionPage sectionKey="common" />;
}
