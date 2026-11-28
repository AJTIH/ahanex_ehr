"use client";

import Link from "next/link";
import { RotateCw } from "lucide-react";
import { BrandMotif } from "@/components/common/brand-motif";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme/theme-toggle";

// Catches errors thrown by the marketing/auth pages (anything outside the (module) shell, which
// has its own error.js so the sidebar survives an error inside the app proper).
export default function Error({ error, reset }) {
  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden">
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggle />
      </div>

      <BrandMotif size={420} side="right" />

      <div className="z-[1] flex flex-1 flex-col justify-center px-6 sm:px-12 lg:px-20">
        <div className="flex max-w-md flex-col gap-5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-700">
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">This page hit a snag</h1>
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            Something went wrong while loading this page. Try again — if it keeps happening, pass the
            reference below to IT.
          </p>
          {error?.digest && (
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>Reference</span>
              <code className="rounded-md border border-border bg-muted px-2 py-1 font-mono text-foreground">{error.digest}</code>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-1">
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
    </div>
  );
}
