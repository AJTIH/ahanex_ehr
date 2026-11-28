import { LoadingBar } from "@/components/common/loading-bar";

// Root-level fallback — only reached on a genuinely first paint (or a route with no closer
// loading.js of its own, e.g. the marketing pages). Every dashboard route below (module)/ gets
// its own ContentLoading instead, so the sidebar never disappears mid-navigation.
export default function Loading() {
  return (
    <div className="loading-reveal flex h-dvh w-full flex-col items-center justify-center gap-4 px-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG; no optimisation needed */}
      <img src="/brand/tmch-logo.svg" alt="" aria-hidden="true" className="h-9 w-auto motion-safe:animate-pulse" />
      <div className="flex w-48 flex-col items-center gap-2">
        <LoadingBar />
        <p className="text-xs text-muted-foreground">Loading Ahanex</p>
      </div>
    </div>
  );
}
