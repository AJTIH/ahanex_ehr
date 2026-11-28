"use client";

import { useState } from "react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { istText } from "@/features/attendance/constants/attendance-text";
import { setTerminalCountsAction } from "@/features/attendance/actions/punch-sync-actions";

// The devices that have punched. "Counts for attendance" decides whether the attendance screens (next slice) use a device's punches: switch a lift or a
// door controller off. The change is saved at once; the switch goes back if the server refuses. `terminals` is status.terminals.
export function TerminalsTable({ terminals, readOnly = false }) {
  const online = useOnlineStatus();
  const [flags, setFlags] = useState(() => new Map(terminals.map((t) => [t.id, t.countsForAttendance])));
  const [busy, setBusy] = useState(null);

  async function change(terminal, next) {
    const previous = flags.get(terminal.id);
    setFlags(new Map(flags).set(terminal.id, next));
    setBusy(terminal.id);
    try {
      await unwrapAction(setTerminalCountsAction({ terminalId: terminal.id, countsForAttendance: next }));
    } catch (error) {
      setFlags((current) => new Map(current).set(terminal.id, previous));
      notifyError("Couldn't change the device", error?.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <h2 className="font-heading text-lg font-semibold">Devices</h2>
        <p className="text-sm text-muted-foreground">Switch a lift or door controller off so its punches are not used for attendance.</p>
      </div>
      <div id="punch-terminals-table" className="rounded-lg border">
        <Table className="min-w-[40rem]">
          <TableHeader>
            <TableRow>
              <TableHead>Device</TableHead>
              <TableHead>Area</TableHead>
              <TableHead>Serial</TableHead>
              <TableHead className="text-right">Punches</TableHead>
              <TableHead>Last punch</TableHead>
              <TableHead className="text-right">Counts for attendance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {terminals.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-20 text-center text-sm text-muted-foreground">
                  No device has punched yet.
                </TableCell>
              </TableRow>
            ) : (
              terminals.map((terminal) => (
                <TableRow key={terminal.id}>
                  <TableCell className="font-medium">{terminal.alias ?? "—"}</TableCell>
                  <TableCell>{terminal.area ?? "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{terminal.terminalSn}</TableCell>
                  <TableCell className="text-right tabular-nums">{terminal.punchCount.toLocaleString("en-IN")}</TableCell>
                  <TableCell>{istText(terminal.lastPunchAt)}</TableCell>
                  <TableCell className="text-right">
                    <Switch
                      checked={flags.get(terminal.id) ?? terminal.countsForAttendance}
                      onCheckedChange={(next) => change(terminal, next)}
                      disabled={readOnly || !online || busy === terminal.id}
                      aria-label={`Counts for attendance: ${terminal.alias ?? terminal.terminalSn}`}
                    />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
