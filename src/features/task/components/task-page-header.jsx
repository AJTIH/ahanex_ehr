import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

// Heading block shared by the Task pages: optional back link, title, one-line description, actions on the right.
export function TaskPageHeader({ title, description, backHref, backLabel, actions, children }) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-start gap-2">
        {backHref && (
          <Button asChild variant="ghost" size="icon" aria-label={backLabel ?? "Back"}>
            <Link href={backHref}>
              <ArrowLeft />
            </Link>
          </Button>
        )}
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
          {children}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
