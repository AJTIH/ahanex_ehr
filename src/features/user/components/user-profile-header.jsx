import { Clock, KeyRound, Mail, Phone } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { initials } from "@/lib/utils";

// Fixed locale + the campus timezone, so server and browser render identical text.
const SIGN_IN_FORMAT = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

function accountState(user) {
  if (user.status === "DISABLED") return "disabled";
  if (user.status === "LOCKED" || Number(user.is_locked)) return "locked";
  return "active";
}

const STATE_BADGE = {
  active: { label: "Active", className: "border-transparent bg-chart-2/15 text-chart-2" },
  locked: { label: "Locked", className: "border-transparent bg-chart-4/15 text-chart-4" },
  disabled: { label: "Disabled", className: "border-transparent bg-muted text-muted-foreground" },
};

function Meta({ icon: Icon, children }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="truncate">{children}</span>
    </span>
  );
}

// Identity summary at the top of the edit-user screen: who this is, whether the account works, and their roles.
export function UserProfileHeader({ user }) {
  const state = STATE_BADGE[accountState(user)];
  const roles = [...new Set((user.assignments ?? []).map((a) => a.role_name))];
  const twoFactor = Number(user.mfa_disabled) ? "Two-factor off" : "Two-factor by role";

  return (
    <Card className="bg-linear-to-br from-primary/5 via-card to-card">
      <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <Avatar className="size-16 ring-4 ring-primary/10 sm:size-20">
          <AvatarFallback className="bg-primary/10 text-xl font-semibold text-primary sm:text-2xl">
            {initials(user.display_name) || "?"}
          </AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading truncate text-2xl font-bold tracking-tight">{user.display_name}</h1>
            <Badge variant="outline" className={state.className}>
              <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
              {state.label}
            </Badge>
          </div>
          <p className="font-mono text-xs text-muted-foreground">{user.username}</p>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <Meta icon={Mail}>{user.email || "No email"}</Meta>
            {user.mobile ? <Meta icon={Phone}>{user.mobile}</Meta> : null}
            <Meta icon={Clock}>
              Last sign-in: {user.last_login_at ? SIGN_IN_FORMAT.format(new Date(user.last_login_at)) : "Never"}
            </Meta>
            <Meta icon={KeyRound}>{twoFactor}</Meta>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {roles.length === 0 ? (
              <span className="text-xs text-muted-foreground">No role assigned</span>
            ) : (
              roles.map((role) => (
                <Badge key={role} variant="secondary" className="font-normal">
                  {role}
                </Badge>
              ))
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
