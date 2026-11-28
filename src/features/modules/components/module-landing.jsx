import { Info } from "lucide-react";
import { AppVersion } from "@/components/common/app-version";
import { getModule } from "@/constants/nav";
import { ICON_ACCENTS } from "@/constants/icon-accents";

// Landing page for a module whose screens are not built yet: what the module will cover (from the
// same registry as the sidebar) and when it is planned. Replace with the real landing page when
// the module ships.
export function ModuleLanding({ moduleKey, phase }) {
  const mod = getModule(moduleKey);
  if (!mod) return null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline gap-2">
        <h1 className="text-lg font-semibold">{mod.title}</h1>
        <AppVersion />
      </div>

      <p className="flex items-center gap-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
        <Info className="size-4 shrink-0" />
        Not built yet — {phase}
      </p>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {mod.soon.map((item, i) => {
          const accent = ICON_ACCENTS[i % ICON_ACCENTS.length];
          return (
            <div key={item.title} className="flex items-center gap-3 rounded-lg border bg-card p-4 opacity-70">
              <item.icon className={`size-5 shrink-0 ${accent.rest}`} />
              <span className="text-sm font-medium">{item.title}</span>
              <span className="ml-auto text-[10px] font-medium text-muted-foreground">Soon</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
