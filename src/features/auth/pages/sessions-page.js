import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth";
import { authService } from "@/features/auth/services/authService";
import { revokeSessionAction } from "@/features/auth/actions/auth-actions";

export const metadata = { title: "Active sessions — Ahanex" };

const formatTime = (date) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(date));

export default async function SessionsPage() {
  const user = await requireUser();
  const sessions = await authService.listSessions(user);

  return (
    <div className="mx-auto w-full max-w-2xl">
      <Card>
        <CardHeader>
          <CardTitle>Active sessions</CardTitle>
          <CardDescription>Places you are signed in. End any you do not recognise.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y">
          {sessions.map((session) => (
            <div key={session.id} className="flex items-center justify-between gap-4 py-3 text-sm">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate font-medium">
                  {session.userAgent || "Unknown device"}
                  {session.isCurrent && <span className="ml-2 text-xs font-normal text-primary">This device</span>}
                </span>
                <span className="text-xs text-muted-foreground">
                  {session.ipAddress ?? "unknown IP"} · signed in {formatTime(session.createdAt)} · last active{" "}
                  {formatTime(session.lastSeenAt)}
                </span>
              </div>
              {!session.isCurrent && (
                <form action={revokeSessionAction}>
                  <input type="hidden" name="sessionId" value={session.id} />
                  <Button type="submit" variant="outline" size="sm">
                    End session
                  </Button>
                </form>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
