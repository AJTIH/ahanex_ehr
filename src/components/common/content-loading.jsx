import { LoadingBar } from "@/components/common/loading-bar";
import { Skeleton } from "@/components/ui/skeleton";

/** Generic `loading.js` fallback for module routes with no page-specific skeleton — a top
 * progress hairline plus a loose content shape, shown inside the dashboard shell (sidebar and
 * topbar stay mounted; only this fills the main content area). */
export function ContentLoading() {
  return (
    <div className="loading-reveal flex flex-col gap-3">
      <LoadingBar />
      <div className="flex flex-col gap-2">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-4 w-80" />
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-5/6" />
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  );
}
