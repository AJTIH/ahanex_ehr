import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ProfilePhotoEditor } from "@/features/user/components/profile-photo-editor";

const TIME_ZONE = "Asia/Kolkata";
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: TIME_ZONE });

function greeting() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: TIME_ZONE }).format(new Date()));
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

// Right half of the module picker: greeting and the signed-in user's profile card. Real data only.
export function ModuleSidePanel({ user, overview }) {
  const { roles, lastSignIn, photoFileName, gender } = overview;

  return (
    <div className="flex w-full max-w-2xl flex-col gap-5">
      <div className="min-w-0">
        <h2 className="truncate font-heading text-2xl font-bold tracking-tight">
          {greeting()}, {user.displayName}!
        </h2>
        <p className="text-sm text-muted-foreground">Here&apos;s your account overview</p>
      </div>

      <div className="flex items-center justify-between gap-6 rounded-3xl border border-primary/15 bg-primary/5 p-6 shadow-sm">
        <div className="flex min-w-0 flex-col items-start gap-1">
          <span className="text-xs font-medium text-primary">Your account</span>
          <h3 className="max-w-full truncate font-heading text-3xl font-bold tracking-tight">{user.displayName}</h3>
          <p className="max-w-full truncate text-sm text-muted-foreground">{roles.length ? roles.join(", ") : "No role assigned"}</p>
          <p className="max-w-full truncate text-xs text-muted-foreground">
            Last sign-in: {lastSignIn ? dateTime.format(lastSignIn) : "this is your first sign-in"}
          </p>
          <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="size-2 rounded-full bg-chart-2" aria-hidden="true" />
            Online
          </span>
          <Button asChild size="sm" className="mt-3 rounded-full">
            <Link href="/change-password">Change password</Link>
          </Button>
        </div>

        <ProfilePhotoEditor userId={user.id} version={photoFileName} gender={gender} />
      </div>
    </div>
  );
}
