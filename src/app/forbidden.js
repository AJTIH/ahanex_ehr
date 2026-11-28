import Link from "next/link";
import { BrandMotif } from "@/components/common/brand-motif";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme/theme-toggle";

export const metadata = { title: "No access — Ahanex" };

// Rendered when a page calls forbidden() (signed in, but missing the permission for this campus).
export default function Forbidden() {
  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden">
      <div className="absolute top-4 right-4 z-10">
        <ThemeToggle />
      </div>
      <BrandMotif size={420} side="right" />
      <div className="z-[1] flex flex-1 flex-col justify-center px-6 sm:px-12 lg:px-20">
        <div className="flex max-w-md flex-col gap-5">
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">You don&rsquo;t have access</h1>
          <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            Your account is not permitted to open this page for the current campus. Ask your administrator if you
            need access.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button asChild>
              <Link href="/modules">Go to modules</Link>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
