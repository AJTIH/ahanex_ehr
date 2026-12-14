"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

// A long, read-only section (the assessment and its history) folded away until the doctor opens it, so the writing sections come first.
export function CollapsibleSection({ icon: Icon, title, hint, children, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="flex flex-col gap-3">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="outline" className="h-10 w-full justify-start gap-2 px-3">
          {Icon && <Icon className="size-4 text-muted-foreground" aria-hidden="true" />}
          <span className="font-medium">{title}</span>
          {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
          <ChevronDown className={`ml-auto size-4 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
