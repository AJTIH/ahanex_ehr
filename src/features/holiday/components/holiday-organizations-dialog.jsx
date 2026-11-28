"use client";

import { useState, useTransition } from "react";
import { Building2 } from "lucide-react";
import { MAX_HOLIDAY_ORGANIZATIONS } from "@/features/holiday/constants/holiday-constants";
import { getHolidayOrganizationsAction, saveHolidayOrganizationsAction } from "@/features/holiday/actions/holiday-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";

// The "Institutions" button of a holiday and its dialog: a checkbox list of the campus's institutions (organizations). Leaving every box
// unticked means the holiday applies to every institution. Loaded when it opens; the stale-save token (updatedAt) comes with the data and
// a refused (stale) save offers Reload. An institution deactivated later stays in the list (marked) and stays ticked until someone clears it.
export function HolidayOrganizationsDialog({ holiday, canManage }) {
  const online = useOnlineStatus();
  const [open, setOpen] = useState(false);
  const [loading, startLoad] = useTransition();
  const [saving, startSave] = useTransition();
  const [organizations, setOrganizations] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [updatedAt, setUpdatedAt] = useState(null);
  const [error, setError] = useState(null);
  const [stale, setStale] = useState(false);

  function load() {
    setError(null);
    setStale(false);
    startLoad(async () => {
      try {
        const data = await unwrapAction(getHolidayOrganizationsAction(holiday.id));
        setOrganizations(data.organizations);
        setSelected(new Set(data.organizationIds));
        setUpdatedAt(data.updatedAt);
      } catch (loadError) {
        setError(loadError?.message ?? "Couldn't load the institutions. Try again.");
      }
    });
  }

  function onOpenChange(next) {
    setOpen(next);
    if (next) load();
    else setOrganizations(null);
  }

  function toggle(id, checked) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const tooMany = selected.size > MAX_HOLIDAY_ORGANIZATIONS;

  function save() {
    setError(null);
    if (tooMany) {
      setError(`Choose at most ${MAX_HOLIDAY_ORGANIZATIONS} institutions.`);
      return;
    }
    startSave(async () => {
      try {
        const result = await unwrapAction(saveHolidayOrganizationsAction(holiday.id, { organizationIds: [...selected], expectedUpdatedAt: updatedAt }));
        notifySaved({ entity: "institutions", name: holiday.name, isEdit: true });
        setUpdatedAt(result.updatedAt);
        setOpen(false);
        setOrganizations(null);
      } catch (saveError) {
        const message = saveError?.message ?? "Something went wrong. Try again.";
        setError(message);
        setStale(/changed by someone else/i.test(message));
        notifyError("Couldn't save institutions", message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={`Institutions of ${holiday.name}`}>
          <Building2 />
          Institutions
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <SavingOverlay show={saving} />
        <DialogHeader>
          <DialogTitle>Institutions — {holiday.name}</DialogTitle>
          <DialogDescription>The institutions this holiday applies to. Leave all unticked = every institution.</DialogDescription>
        </DialogHeader>

        {loading && !organizations && <p role="status" className="text-sm text-muted-foreground">Loading...</p>}
        {organizations && organizations.length === 0 && <p className="text-sm text-muted-foreground">This campus has no institutions.</p>}
        {organizations && organizations.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-muted-foreground" role="status">
              {selected.size === 0 ? "None ticked: applies to every institution." : `${selected.size} of ${organizations.length} ticked (at most ${MAX_HOLIDAY_ORGANIZATIONS}).`}
            </p>
            <div className="max-h-72 overflow-y-auto rounded-lg border p-1" role="group" aria-label="Institutions">
              {organizations.map((o) => {
                const id = `holiday-org-${o.id}`;
                return (
                  <div key={o.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent">
                    <Checkbox id={id} checked={selected.has(o.id)} onCheckedChange={(checked) => toggle(o.id, checked === true)} disabled={!canManage} />
                    <FieldLabel htmlFor={id} className="min-w-0 flex-1 text-sm font-normal">
                      <span className="truncate">{o.name}</span>
                    </FieldLabel>
                    {!o.isActive && (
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
            <Button type="button" onClick={save} disabled={saving || loading || !organizations || !online}>
              {saving ? "Saving..." : "Save institutions"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
