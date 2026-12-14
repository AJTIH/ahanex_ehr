import Link from "next/link";
import { getModule } from "@/constants/nav";
import { ICON_ACCENTS } from "@/constants/icon-accents";
import { Card, CardContent } from "@/components/ui/card";
import { listAccessibleMenuUrls, requireUser } from "@/lib/auth";

export const metadata = { title: "Purchase — Ahanex" };

// The Purchase home: the module's pages as cards, only those the user holds the Access right for; planned screens are listed disabled.
export default async function PurchaseHomePage() {
  const actor = await requireUser();
  const mod = getModule("purchase");
  const menuUrls = listAccessibleMenuUrls(actor);
  const groups = mod.groups
    .map((group) => ({ ...group, items: group.items.filter((item) => !item.access || menuUrls.includes(item.url)) }))
    .filter((group) => group.items.length > 0);
  let position = 0;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Purchase</h1>
      </header>
      {groups.map((group) => (
        <section key={group.label} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{group.label}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.items.map((item) => {
              const accent = ICON_ACCENTS[position++ % ICON_ACCENTS.length];
              return (
                <Link key={item.url} href={item.url} className="group">
                  <Card size="sm" className="transition-colors hover:bg-muted/50">
                    <CardContent className="flex items-center gap-3">
                      <item.icon className={`size-5 shrink-0 transition-colors ${accent.rest} ${accent.hover}`} aria-hidden="true" />
                      <span className="text-sm font-medium">{item.title}</span>
                    </CardContent>
                  </Card>
                </Link>
              );
            })}
          </div>
        </section>
      ))}
      {groups.length === 0 && <p className="text-sm text-muted-foreground">You do not have the right to open any page here.</p>}
      {mod.soon.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Coming next in the Purchase module</h2>
          <div className="flex flex-wrap gap-2">
            {mod.soon.map((s) => (
              <span key={s.title} className="flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-sm text-muted-foreground">
                <s.icon className="size-4" aria-hidden="true" /> {s.title}
              </span>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
