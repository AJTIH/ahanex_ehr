"use client";

import Link from "next/link";
import { RotateCw } from "lucide-react";
import { BrandMotif } from "@/components/common/brand-motif";
import { Button } from "@/components/ui/button";

// Catches errors thrown anywhere under the portal shell (a service throwing, a bad query, a
// render error in a feature page) without unmounting the sidebar/topbar.
export default function Error({ error, reset }) {
  return (
    <div className="relative flex min-h-[70vh] w-full items-center overflow-hidden rounded-xl border border-border">
      <BrandMotif size={340} side="right" />

      <div className="z-[1] flex max-w-md flex-col gap-5 px-6 py-10 sm:px-10 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-700">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">This page hit a snag</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Something went wrong loading this part of Ahanex. Try again — if it keeps happening, pass the
          reference below to IT.
        </p>
        {error?.digest && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Reference</span>
            <code className="rounded-md border border-border bg-muted px-2 py-1 font-mono text-foreground">{error.digest}</code>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => reset()}>
            <RotateCw />
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/modules">Go to modules</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
