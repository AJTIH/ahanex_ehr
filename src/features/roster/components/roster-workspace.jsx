"use client";

import { useState } from "react";
import { toast } from "sonner";
import { LayoutGrid, Save, Undo2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { saveRosterAction } from "@/features/roster/actions/roster-actions";
import { FillDialog } from "@/features/roster/components/fill-dialog";
import { RosterGrid } from "@/features/roster/components/roster-grid";
import { RosterPeriodBar } from "@/features/roster/components/roster-period-bar";
import { RosterToolbar } from "@/features/roster/components/roster-toolbar";
import { SAVE_MAX_CELLS } from "@/features/roster/constants/roster-constants";
import { WEEKDAY_LONG, dayText } from "@/features/roster/constants/roster-text";
import { monthOf } from "@/features/roster/rules/calendar";
import { planFill } from "@/features/roster/rules/fill";
import { cellKeyOf as cellKey, editableCells, shiftIdAt } from "@/features/roster/rules/grid-cells";
import { Pager } from "@/components/common/pager";
import { Button } from "@/components/ui/button";

// The duty roster screen: toolbar, month status, the grid, Save and the pager. It owns the UNSAVED edits (a Map of "employmentId|date"
// -> duty code id, or null to clear); they live in this page only (rule 17: nothing is written until Save reaches the server), and
// while any exist the toolbar, the pager and Publish / Copy refuse to move away from them. `grid` is null until a department is chosen.
// The page gives this component a `key`, so a new department / dates / page starts with no edits.
// Bulk fill (a row, a column or the whole sheet of THIS page) only builds more unsaved edits: "copy" repeats the first day's duty along a
// row / the top employee's duty down a column; "choose" opens the fill dialog. Only cells the actor may edit are touched.
export function RosterWorkspace({ departments, selected, grid, pagerParams }) {
  const online = useOnlineStatus();
  const [pending, setPending] = useState(() => new Map());
  const [saving, setSaving] = useState(false);
  const [fill, setFill] = useState(null); // { scope: "row" | "column" | "sheet", row?, day? } while the fill dialog is open
  const dirty = pending.size > 0;
  const tooMany = pending.size > SAVE_MAX_CELLS;
  const rowsById = new Map((grid?.rows ?? []).map((row) => [row.employmentId, row]));
  const valueOf = (employmentId, date) => shiftIdAt(rowsById.get(employmentId), date, pending);

  // Records a batch of edits [{ employmentId, date, shiftId | null }]; a value equal to the saved one is not an edit.
  function applyChanges(changes) {
    setPending((previous) => {
      const next = new Map(previous);
      for (const change of changes) {
        const saved = rowsById.get(change.employmentId)?.cells[change.date]?.shiftId ?? null;
        if (change.shiftId === saved) next.delete(cellKey(change.employmentId, change.date));
        else next.set(cellKey(change.employmentId, change.date), change.shiftId);
      }
      return next;
    });
  }

  function onCellChange(employmentId, date, shiftId) {
    applyChanges([{ employmentId, date, shiftId }]);
  }

  // Repeats one cell's duty along its row or column (never replaces the source cell itself). `source` is a duty code id or null.
  function copyDuty(source, cells, emptyMessage) {
    if (source === null) {
      toast.error(emptyMessage);
      return;
    }
    const { changes } = planFill({ cells, valueOf, shiftId: source, replace: true });
    if (changes.length === 0) {
      toast.info("Every day already has that duty.");
      return;
    }
    applyChanges(changes);
    toast.success(`${changes.length} ${changes.length === 1 ? "day" : "days"} set`, { description: "Press Save to keep them." });
  }

  function onRowAction(row, action) {
    if (action === "choose") {
      setFill({ scope: "row", row });
      return;
    }
    const first = grid.days[0].date;
    copyDuty(shiftIdAt(row, first, pending), editableCells(grid, { employmentId: row.employmentId }).filter((c) => c.date !== first), "Set the first day's duty first, then copy it along the row.");
  }

  function onColumnAction(day, action) {
    if (action === "choose") {
      setFill({ scope: "column", day });
      return;
    }
    const top = grid.rows[0];
    copyDuty(shiftIdAt(top, day.date, pending), editableCells(grid, { date: day.date }).filter((c) => c.employmentId !== top.employmentId), "Set the top employee's duty for this day first, then copy it down.");
  }

  // What the open fill dialog may fill, and how it describes itself.
  function fillSetup() {
    if (fill.scope === "row") {
      const cells = editableCells(grid, { employmentId: fill.row.employmentId });
      return { cells, title: "Choose a duty for all days", description: `Emp No ${fill.row.empNo} · ${fill.row.fullName}: ${cells.length} editable ${cells.length === 1 ? "day" : "days"} from ${dayText(grid.from)} to ${dayText(grid.to)}.` };
    }
    if (fill.scope === "column") {
      const cells = editableCells(grid, { date: fill.day.date });
      return { cells, title: "Choose a duty for all employees", description: `${WEEKDAY_LONG[fill.day.weekday]} ${dayText(fill.day.date)}: ${cells.length} ${cells.length === 1 ? "employee" : "employees"} on this page.` };
    }
    const cells = editableCells(grid);
    return { cells, title: "Choose a duty for the entire sheet", description: `The ${grid.rows.length} ${grid.rows.length === 1 ? "employee" : "employees"} on this page, ${dayText(grid.from)} to ${dayText(grid.to)}: ${cells.length} editable cells.` };
  }

  async function save() {
    const periodByMonth = new Map(grid.periods.map((p) => [p.month, p]));
    const changes = [...pending].map(([key, shiftId]) => {
      const [employmentId, date] = key.split("|");
      return { employmentId: Number(employmentId), date, shiftId };
    });
    const tokens = {};
    for (const change of changes) {
      const month = monthOf(change.date);
      tokens[month] = periodByMonth.get(month)?.token ?? null;
    }
    setSaving(true);
    try {
      const result = await unwrapAction(saveRosterAction({ departmentId: grid.department.id, changes, tokens }));
      setPending(new Map());
      toast.success("Roster saved", { description: `${result.saved} set, ${result.cleared} cleared.` });
    } catch (error) {
      notifyError("Couldn't save the roster", error?.message); // the edits stay, so nothing typed is lost
    } finally {
      setSaving(false);
    }
  }

  // The pager is made of links; while there are unsaved edits a click on one is stopped.
  function guardLinks(event) {
    if (dirty && event.target.closest("a")) {
      event.preventDefault();
      toast.error("Save or discard your changes first.");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <RosterToolbar departments={departments} selected={selected} dirty={dirty} />

      {!grid ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Choose a department and a month, or a range of dates, to plan the duty roster.
        </p>
      ) : (
        <>
          {grid.department.hasChildren && (
            <p className="text-xs text-muted-foreground">
              Direct staff of {grid.department.name} only — staff of its sub-departments are rostered in their own departments.
            </p>
          )}
          <RosterPeriodBar periods={grid.periods} departmentId={grid.department.id} departmentName={grid.department.name} mode={selected.mode} dirty={dirty} />
          <RosterGrid grid={grid} pending={pending} onCellChange={onCellChange} onRowAction={onRowAction} onColumnAction={onColumnAction} />

          {grid.periods.some((p) => p.canEdit) && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" disabled={!dirty || saving || tooMany || !online} onClick={save}>
                <Save /> {saving ? "Saving..." : "Save"}
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={!dirty || saving} onClick={() => setPending(new Map())}>
                <Undo2 /> Discard
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={saving || grid.rows.length === 0} onClick={() => setFill({ scope: "sheet" })}>
                <LayoutGrid /> Fill entire sheet
              </Button>
              <span role="status" aria-live="polite" className="text-sm text-muted-foreground">
                {tooMany ? `Too many changes: save at most ${SAVE_MAX_CELLS} cells at a time.` : dirty ? `${pending.size} unsaved ${pending.size === 1 ? "change" : "changes"}` : "No unsaved changes"}
                {!online && " — you're offline; saving needs a connection."}
              </span>
            </div>
          )}

          <div onClickCapture={guardLinks}>
            <Pager basePath="/hr/roster" params={pagerParams} page={grid.page.page} pageSize={grid.page.pageSize} total={grid.page.total} noun="employees" />
          </div>

          {fill && (
            <FillDialog
              open
              onOpenChange={(open) => !open && setFill(null)}
              shifts={grid.shifts}
              valueOf={valueOf}
              defaultReplace={fill.scope !== "sheet"}
              onApply={applyChanges}
              {...fillSetup()}
            />
          )}
        </>
      )}
    </div>
  );
}
