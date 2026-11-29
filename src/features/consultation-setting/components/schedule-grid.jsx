"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { saveScheduleAction } from "../actions/setting-actions";
import { MAX_SLOT_MINUTES, MAX_TOKENS_LIMIT, MIN_SLOT_MINUTES, WEEKDAYS, cellProblem, hhmm } from "../rules/schedule-rules";

const key = (weekday, sessionId) => `${weekday}|${sessionId}`;
const DEFAULT_VALUE = { TOKEN: "30", SLOT: "10" };

// One doctor's week: for each weekday and active session the doctor either does not sit (Off), gives numbered tokens (Token, with the
// most tokens) or sees patients at fixed times (Time slot, with the minutes of one appointment).
// sessions: the active sessions. cells: what is saved now ({ weekday, sessionId, mode, value }). canEdit: the user may save.
export function ScheduleGrid({ doctor, sessions, cells, canEdit }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [grid, setGrid] = useState(() => {
    const start = {};
    for (const d of WEEKDAYS) for (const s of sessions) start[key(d.value, s.id)] = { mode: "OFF", value: "" };
    for (const c of cells) if (start[key(c.weekday, c.sessionId)]) start[key(c.weekday, c.sessionId)] = { mode: c.mode, value: c.value == null ? "" : String(c.value) };
    return start;
  });

  function setCell(weekday, sessionId, patch) {
    setGrid((g) => ({ ...g, [key(weekday, sessionId)]: { ...g[key(weekday, sessionId)], ...patch } }));
  }

  function chooseMode(weekday, sessionId, mode) {
    const current = grid[key(weekday, sessionId)];
    setCell(weekday, sessionId, { mode, value: mode === "OFF" ? "" : current.mode === mode && current.value ? current.value : DEFAULT_VALUE[mode] });
  }

  // Monday's settings onto every other day: the usual way a clinic week looks.
  function copyMonday() {
    setGrid((g) => {
      const next = { ...g };
      for (const d of WEEKDAYS.slice(1)) for (const s of sessions) next[key(d.value, s.id)] = { ...g[key(1, s.id)] };
      return next;
    });
  }

  function onSubmit(event) {
    event.preventDefault();
    setSubmitError(null);
    const payload = [];
    for (const d of WEEKDAYS) {
      for (const s of sessions) {
        const cell = grid[key(d.value, s.id)];
        const problem = cellProblem({ mode: cell.mode, value: cell.value }, s);
        if (problem) {
          setSubmitError(`${d.label}, ${s.name}: ${problem}`);
          return;
        }
        payload.push({ weekday: d.value, sessionId: s.id, mode: cell.mode, value: cell.mode === "OFF" ? null : Number(cell.value) });
      }
    }
    startTransition(async () => {
      try {
        const result = await unwrapAction(saveScheduleAction({ doctorId: doctor.id, cells: payload }));
        notifySaved({ entity: "schedule", name: doctor.fullName, isEdit: true });
        if (result?.changed === 0) setSubmitError(null);
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save schedule", message);
      }
    });
  }

  if (sessions.length === 0) return <p className="text-sm text-muted-foreground">Add a session first: a schedule is made of days and sessions.</p>;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
      <SavingOverlay show={pending} />
      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-32">Day</TableHead>
              {sessions.map((s) => (
                <TableHead key={s.id}>
                  {s.name} <span className="font-normal text-muted-foreground">{hhmm(s.startTime)}–{hhmm(s.endTime)}</span>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {WEEKDAYS.map((d) => (
              <TableRow key={d.value}>
                <TableCell className="font-medium">{d.label}</TableCell>
                {sessions.map((s) => {
                  const cell = grid[key(d.value, s.id)];
                  return (
                    <TableCell key={s.id}>
                      <div className="flex items-center gap-2">
                        <Select value={cell.mode} onValueChange={(mode) => chooseMode(d.value, s.id, mode)} disabled={!canEdit}>
                          <SelectTrigger size="sm" className="w-32" aria-label={`${d.label} ${s.name} booking`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="OFF">Off</SelectItem>
                            <SelectItem value="TOKEN">Token</SelectItem>
                            <SelectItem value="SLOT">Time slot</SelectItem>
                          </SelectContent>
                        </Select>
                        {cell.mode !== "OFF" && (
                          <>
                            <Input
                              type="number"
                              inputMode="numeric"
                              min={cell.mode === "TOKEN" ? 1 : MIN_SLOT_MINUTES}
                              max={cell.mode === "TOKEN" ? MAX_TOKENS_LIMIT : MAX_SLOT_MINUTES}
                              value={cell.value}
                              onChange={(e) => setCell(d.value, s.id, { value: e.target.value })}
                              disabled={!canEdit}
                              className="h-8 w-20"
                              aria-label={`${d.label} ${s.name} ${cell.mode === "TOKEN" ? "tokens" : "minutes per slot"}`}
                            />
                            <span className="text-xs text-muted-foreground">{cell.mode === "TOKEN" ? "tokens" : "min"}</span>
                          </>
                        )}
                      </div>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {submitError && (
        <p role="alert" className="text-sm text-destructive">
          {submitError}
        </p>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}
      {canEdit && (
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
          <Button type="submit" disabled={pending || !online}>
            {pending ? "Saving..." : "Save schedule"}
          </Button>
          <Button type="button" variant="outline" onClick={copyMonday} disabled={pending}>
            <Copy /> Copy Monday to every day
          </Button>
        </div>
      )}
    </form>
  );
}
