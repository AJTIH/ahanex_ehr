import { formatVersion } from "@/lib/app-version";

// "v1.0.1 · build 8" — the newest release in Version.MD (see src/lib/app-version.js). Put it right after the software
// name. Renders nothing when the version is unknown. Works in server and client components.
export function AppVersion({ className = "" }) {
  const label = formatVersion(process.env.NEXT_PUBLIC_APP_VERSION, process.env.NEXT_PUBLIC_APP_BUILD);
  if (!label) return null;
  return (
    <span
      data-app-version
      title={`Version ${process.env.NEXT_PUBLIC_APP_VERSION}, build ${process.env.NEXT_PUBLIC_APP_BUILD}`}
      className={`whitespace-nowrap text-[11px] font-normal tracking-normal text-muted-foreground ${className}`}
    >
      {label}
    </span>
  );
}
