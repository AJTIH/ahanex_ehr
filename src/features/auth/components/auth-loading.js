import { Skeleton } from "@/components/ui/skeleton";

// Route-level loading state shared by the auth pages (login, forgot/reset/change password).
export function AuthLoading() {
  return (
    <div className="flex h-dvh w-full items-center justify-center px-4" aria-busy="true" aria-label="Loading">
      <div className="flex w-full max-w-sm flex-col items-center gap-4">
        <Skeleton className="size-12 rounded-full" />
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  );
}
