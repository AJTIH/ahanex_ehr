"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/common/searchable-select";
import { createStationAction, updateStationAction } from "../actions/ip-station-actions";

// Add or edit one nursing station (`station` null = add). `departments`: [{ id, name, isStockable }]; `freeRooms`: rooms with no station yet [{ id, label }].
// When editing, the station's own rooms are offered too (already ticked).
export function StationDialog({ station, departments, freeRooms, onClose }) {
  const router = useRouter();
  const isEdit = Boolean(station);
  const [code, setCode] = useState(station?.code ?? "");
  const [name, setName] = useState(station?.name ?? "");
  const [departmentId, setDepartmentId] = useState(station ? String(station.departmentId) : "");
  const [roomIds, setRoomIds] = useState(() => new Set((station?.rooms ?? []).map((r) => r.roomId)));
  const [isActive, setIsActive] = useState(station?.isActive ?? true);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  const options = useMemo(() => {
    const own = (station?.rooms ?? []).map((r) => ({ id: r.roomId, label: `${r.buildingName} / ${r.floorName} / ${r.roomName}` }));
    return [...own, ...freeRooms].sort((a, b) => a.label.localeCompare(b.label));
  }, [station, freeRooms]);
  const shown = options.filter((o) => o.label.toLowerCase().includes(filter.trim().toLowerCase()));

  const toggle = (id, on) =>
    setRoomIds((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  function submit(event) {
    event.preventDefault();
    if (!isEdit && !code.trim()) return setError("Enter the station code.");
    if (!name.trim()) return setError("Enter the station name.");
    if (!departmentId) return setError("Choose the department.");
    setError(null);
    const payload = { name: name.trim(), departmentId: Number(departmentId), roomIds: [...roomIds], isActive };
    startTransition(async () => {
      try {
        if (isEdit) await unwrapAction(updateStationAction(station.id, payload));
        else await unwrapAction(createStationAction({ ...payload, code: code.trim() }));
        notifySaved({ entity: "nursing station", name: name.trim(), isEdit });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the nursing station", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{isEdit ? `Nursing station ${station.code}` : "Add a nursing station"}</DialogTitle>
            <DialogDescription>A fixed group of rooms looked after together, mapped to a department. A room can be in one station only.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="gap-1">
              <FieldLabel htmlFor="stationCode" className="text-xs">Code</FieldLabel>
              <Input id="stationCode" value={code} maxLength={20} autoComplete="off" disabled={isEdit} onChange={(e) => setCode(e.target.value)} placeholder="NS1" />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="stationName" className="text-xs">Name</FieldLabel>
              <Input id="stationName" value={name} maxLength={100} autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder="Ward A" />
            </Field>
          </div>
          <Field className="gap-1">
            <FieldLabel htmlFor="stationDepartment" className="text-xs">Department</FieldLabel>
            <SearchableSelect
              id="stationDepartment"
              value={departmentId}
              onValueChange={setDepartmentId}
              placeholder="Search the departments"
              options={departments.map((d) => ({ value: String(d.id), label: d.isStockable ? `${d.name} (stockable)` : d.name }))}
            />
            <FieldDescription className="text-xs">A child department can be chosen. A stockable department keeps its own stock.</FieldDescription>
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="stationRoomFilter" className="text-xs">Rooms ({roomIds.size} chosen)</FieldLabel>
            <Input id="stationRoomFilter" value={filter} autoComplete="off" onChange={(e) => setFilter(e.target.value)} placeholder="Search the rooms" />
            <div className="flex max-h-52 flex-col gap-1 overflow-y-auto rounded-md border p-2">
              {shown.length === 0 && <p className="py-2 text-center text-xs text-muted-foreground">{options.length === 0 ? "Every room is already in a station." : "No room matches."}</p>}
              {shown.map((o) => (
                <Field key={o.id} orientation="horizontal">
                  <Checkbox id={`stationRoom${o.id}`} checked={roomIds.has(o.id)} onCheckedChange={(c) => toggle(o.id, c === true)} />
                  <FieldLabel htmlFor={`stationRoom${o.id}`} className="text-xs font-normal">{o.label}</FieldLabel>
                </Field>
              ))}
            </div>
          </Field>
          {isEdit && (
            <Field orientation="horizontal">
              <Checkbox id="stationActive" checked={isActive} onCheckedChange={(c) => setIsActive(c === true)} />
              <FieldLabel htmlFor="stationActive" className="text-xs font-normal">In use (an unticked station is not offered in new lists)</FieldLabel>
            </Field>
          )}
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : isEdit ? "Save" : "Add station"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
