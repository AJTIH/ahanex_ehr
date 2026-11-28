import Link from "next/link";
import { BrandMotif } from "@/components/common/brand-motif";
import { AttemptedPathChip, BackButton } from "@/components/common/system-page-actions";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Not found — Ahanex" };

// Reached when a page calls notFound() (e.g. editing a record that's been deleted) as well as an
// unmatched URL under the portal shell — the sidebar/topbar stay mounted either way.
export default function NotFound() {
  return (
    <div className="relative flex min-h-[70vh] w-full items-center overflow-hidden rounded-xl border border-border">
      <BrandMotif size={340} side="right" />

      <div className="z-[1] flex flex-col gap-5 px-6 py-10 sm:px-10 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-700">
        <div className="flex max-w-md flex-col gap-5">
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">This record doesn&rsquo;t exist</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            It may have been removed, or the link you followed is out of date.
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
