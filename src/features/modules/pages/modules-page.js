import { PendingLinkIcon } from "@/components/common/pending-link-icon";
import { modules } from "@/constants/nav";
import { ICON_ACCENTS } from "@/constants/icon-accents";
import { listAccessibleModules, requireUser } from "@/lib/auth";
import { homeService } from "@/features/modules/services/homeService";
import { notificationService } from "@/features/notification/services/notificationService";
import { NotificationCarousel } from "@/features/notification/components/notification-carousel";
import { ModuleTile } from "../components/module-tile";
import { ModuleSidePanel } from "../components/module-side-panel";

export const metadata = { title: "Select a module — Ahanex" };

// Post-login landing, split down the middle: modules on the left (laid out in a row), the
// signed-in user's profile on the right. Module access is also enforced again by each module's own layout.
// The page requires the session itself: Next.js renders a page in parallel with its layout, so the hub
// layout's requireUser() alone does not stop this code running for an expired or forged session.
export default async function ModulesPage() {
  const user = await requireUser();
  const allowed = new Set(listAccessibleModules(user).map((m) => m.key));
  const available = modules.filter((m) => allowed.has(m.key));
  const [overview, summary] = await Promise.all([homeService.getOverview(user), notificationService.getSummary(user)]);
  // The newest notifications of the user (AW4: real rows; the temporary sample labels are gone). Nothing to show = no carousel.
  const carouselItems = summary.notifications.slice(0, 5);

  return (
    <div className="grid w-full flex-1 grid-rows-1 gap-8 min-h-[calc(100svh-8rem)] md:min-h-[calc(100svh-10rem)] md:grid-cols-2 md:gap-0 md:divide-x md:divide-border">
      <section className="flex h-full items-center justify-center md:px-10">
        <nav aria-label="Modules" className="mx-auto flex w-full max-w-[26rem] flex-row flex-wrap justify-center gap-x-1 gap-y-5">
          {available.length === 0 ? (
            <p className="rounded-lg border border-border bg-muted/50 px-4 py-6 text-sm text-muted-foreground">
              Your account has no module access yet. Contact your system administrator.
            </p>
          ) : (
            available.map((mod, i) => {
              const accent = ICON_ACCENTS[i % ICON_ACCENTS.length];
              return (
                <ModuleTile key={mod.key} href={mod.url} index={i} label={mod.title}>
                  <PendingLinkIcon pendingClassName="size-10 text-primary">
                    <mod.icon className={`size-10 ${accent.rest} ${accent.hover}`} strokeWidth={1.5} />
                  </PendingLinkIcon>
                </ModuleTile>
              );
            })
          )}
        </nav>
      </section>

      <section className="flex h-full flex-col items-center gap-6 border-t border-border pt-8 md:border-t-0 md:px-10 md:pt-0">
        <div className="flex w-full flex-1 items-center justify-center">
          <ModuleSidePanel user={user} overview={overview} />
        </div>
        <NotificationCarousel items={carouselItems} />
      </section>
    </div>
  );
}
