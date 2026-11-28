"use client";

import { useMemo, useState, useTransition } from "react";
import { Building2 } from "lucide-react";
import { MAX_SHIFT_DEPARTMENTS } from "@/features/shift/constants/shift-constants";
import { getShiftDepartmentsAction, saveShiftDepartmentsAction } from "@/features/shift/actions/shift-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";

// The "Departments" button of a shift and its dialog: a searchable multi-select of the campus's departments (the approved shift
// matrix). Loaded when it opens; the stale-save token (updatedAt) comes with the data and a refused (stale) save offers Reload.
// A department deactivated later stays in the list (marked) and stays mapped until someone clears it.
export function ShiftDepartmentsDialog({ shift, canManage }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [loading, startLoad] = useTransition();
  const [saving, startSave] = useTransition();
  const [departments, setDepartments] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [updatedAt, setUpdatedAt] = useState(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState(null);
  const [stale, setStale] = useState(false);

  function load() {
    setError(null);
    setStale(false);
    startLoad(async () => {
      try {
        const data = await unwrapAction(getShiftDepartmentsAction(shift.id));
        setDepartments(data.departments);
        setSelected(new Set(data.departmentIds));
        setUpdatedAt(data.updatedAt);
      } catch (loadError) {
        setError(loadError?.message ?? "Couldn't load the departments. Try again.");
      }
    });
  }

  function onOpenChange(next) {
    setOpen(next);
    if (next) {
      setQuery("");
      load();
    } else setDepartments(null);
  }

  const visible = useMemo(() => {
    if (!departments) return [];
    const needle = query.trim().toLowerCase();
    return needle ? departments.filter((d) => `${d.name} ${d.code ?? ""} ${d.organizationName ?? ""}`.toLowerCase().includes(needle)) : departments;
  }, [departments, query]);

  function toggle(id, checked) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const tooMany = selected.size > MAX_SHIFT_DEPARTMENTS;

  function save() {
    setError(null);
    if (tooMany) {
      setError(`Choose at most ${MAX_SHIFT_DEPARTMENTS} departments.`);
      return;
    }
    startSave(async () => {
      try {
        const result = await unwrapAction(saveShiftDepartmentsAction(shift.id, { departmentIds: [...selected], expectedUpdatedAt: updatedAt }));
        notifySaved({ entity: "departments", name: shift.name, isEdit: true });
        setUpdatedAt(result.updatedAt);
        setOpen(false);
        setDepartments(null);
      } catch (saveError) {
        const message = saveError?.message ?? "Something went wrong. Try again.";
        setError(message);
        setStale(/changed by someone else/i.test(message));
        notifyError("Couldn't save departments", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={`Departments of ${shift.name}`}>
          <Building2 />
          Departments
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <SavingOverlay show={saving} />
        <DialogHeader>
          <DialogTitle>Departments — {shift.name}</DialogTitle>
          <DialogDescription>The departments approved to use this shift. A head of department can only give employees the shifts approved for the department.</DialogDescription>
        </DialogHeader>

        {loading && !departments && <p role="status" className="text-sm text-muted-foreground">Loading...</p>}
        {departments && departments.length === 0 && <p className="text-sm text-muted-foreground">This campus has no departments.</p>}
        {departments && departments.length > 0 && (
          <div className="flex flex-col gap-2">
            <Field className="gap-1">
              <FieldLabel htmlFor="shift-department-search" className="text-xs">Search departments</FieldLabel>
              <Input id="shift-department-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Type a name, code or organization" autoComplete="off" />
            </Field>
            <p className="text-xs text-muted-foreground" role="status">
              {selected.size} of {departments.length} selected (at most {MAX_SHIFT_DEPARTMENTS}).
            </p>
            <div className="max-h-72 overflow-y-auto rounded-lg border p-1" role="group" aria-label="Departments">
              {visible.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No matches</p>}
              {visible.map((d) => {
                const id = `shift-dept-${d.id}`;
                return (
                  <div key={d.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent">
                    <Checkbox id={id} checked={selected.has(d.id)} onCheckedChange={(checked) => toggle(d.id, checked === true)} disabled={!canManage} />
                    <FieldLabel htmlFor={id} className="min-w-0 flex-1 gap-2 text-sm font-normal">
                      <span className="truncate">{d.name}</span>
                      {d.organizationName && <span className="truncate text-xs text-muted-foreground">{d.organizationName}</span>}
                    </FieldLabel>
                    {!d.isActive && (
                      <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
                        Inactive
                      </Badge>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!online && (
          <p role="status" className="text-sm text-muted-foreground">
            You&apos;re offline — this action requires a connection.
          </p>
        )}
        <DialogFooter>
          {stale && (
            <Button type="button" variant="outline" onClick={load} disabled={loading}>
              Reload
            </Button>
          )}
          {canManage && (
            <Button type="button" onClick={save} disabled={saving || loading || !departments || !online}>
              {saving ? "Saving..." : "Save departments"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
