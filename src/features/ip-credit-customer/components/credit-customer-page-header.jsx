import Link from "next/link";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CreditCustomerPageHeader({ title, description }) {
  return (
    <header className="flex items-start justify-between gap-3">
      <div className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Button asChild variant="ghost" size="icon" aria-label="Close, back to credit customers">
        <Link href="/settings/ip/credit-customers">
          <X className="text-primary/70 group-hover/button:text-primary" />
        </Link>
      </Button>
    </header>
  );
}
