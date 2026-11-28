import Link from "next/link";
import { BrandMotif } from "@/components/common/brand-motif";
import { AttemptedPathChip, BackButton } from "@/components/common/system-page-actions";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme/theme-toggle";

export const metadata = { title: "Page not found — Ahanex" };

export default function NotFound() {
  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden">
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggle />
      </div>

      <BrandMotif size={420} side="right" />

      <div className="z-[1] flex flex-1 flex-col justify-center px-6 sm:px-12 lg:px-20">
        <div className="flex max-w-md flex-col gap-5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-700">
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">This page doesn&rsquo;t exist</h1>
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            The address you followed isn&rsquo;t part of Ahanex. Check it for a typo, or head back to a
            page that does exist.
          </p>
          <AttemptedPathChip />
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button asChild>
              <Link href="/modules">Go to modules</Link>
            </Button>
            <BackButton />
          </div>
        </div>
      </div>
    </div>
  );
}
