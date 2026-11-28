"use client";

import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Shared "what is this master?" info trigger for master-data forms — see
// .claude/skills/master-crud-pattern/SKILL.md. One component so every master form (UoM, item category,
// warehouse, ...) gets the same look instead of a bespoke dialog each time.
export function MasterInfoDialog({ title, whatIsIt, whatItsFor, example }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`About ${title}`}>
          <Info />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">What is this?</p>
            <p className="text-foreground">{whatIsIt}</p>
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">What it&rsquo;s for</p>
            <p className="text-foreground">{whatItsFor}</p>
          </div>
          {example && (
            <div className="flex flex-col gap-1">
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Example</p>
              <div className="rounded-md border bg-muted/50 p-2 text-xs">{example}</div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
