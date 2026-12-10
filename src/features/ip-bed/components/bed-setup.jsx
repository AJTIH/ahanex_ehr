"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchableSelect } from "@/components/common/searchable-select";
import { addBedAction, updateBedAction } from "../actions/ip-bed-actions";
import { BED_LABELS } from "../constants/ip-bed-constants";

// The room types to choose from (the active ones, and the bed's own when it has since been deactivated).
function RoomTypeSelect({ id, value, onChange, roomTypes }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Choose" />
      </SelectTrigger>
      <SelectContent>
        {roomTypes.map((t) => (
          <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function AddBedDialog({ rooms, roomTypes, onClose }) {
  const router = useRouter();
  const [roomId, setRoomId] = useState("");
  const [bedNo, setBedNo] = useState("");
  const [roomTypeId, setRoomTypeId] = useState(roomTypes[0] ? String(roomTypes[0].id) : "");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function submit(event) {
    event.preventDefault();
    if (!roomId) return setError("Choose the room.");
    if (!bedNo.trim()) return setError("Enter the bed number.");
    if (!roomTypeId) return setError("Choose the room type.");
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(addBedAction({ roomId: Number(roomId), bedNo: bedNo.trim(), roomTypeId: Number(roomTypeId) }));
        notifySaved({ entity: "bed", name: bedNo.trim().toUpperCase(), isEdit: false });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't add the bed", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Add a bed</DialogTitle>
            <DialogDescription>Beds sit in a room. Add buildings, floors and rooms under Settings first.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="bedRoom" className="text-xs">Room</FieldLabel>
            <SearchableSelect id="bedRoom" value={roomId} onValueChange={setRoomId} placeholder="Search the rooms" options={rooms.map((r) => ({ value: String(r.id), label: r.label }))} />
            {rooms.length === 0 && <FieldDescription className="text-xs">There is no active room yet.</FieldDescription>}
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="bedNo" className="text-xs">Bed number</FieldLabel>
            <Input id="bedNo" value={bedNo} maxLength={20} autoComplete="off" onChange={(e) => setBedNo(e.target.value)} placeholder="B1" />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="bedRoomType" className="text-xs">Room type</FieldLabel>
            <RoomTypeSelect id="bedRoomType" value={roomTypeId} onChange={setRoomTypeId} roomTypes={roomTypes} />
          </Field>
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Add bed"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditBedDialog({ bed, roomTypes, onClose }) {
  const router = useRouter();
  const [roomTypeId, setRoomTypeId] = useState(String(bed.roomTypeId));
  const options = roomTypes.some((t) => t.id === bed.roomTypeId) ? roomTypes : [{ id: bed.roomTypeId, name: `${bed.roomTypeName} (not in use)` }, ...roomTypes];
  const [isActive, setIsActive] = useState(bed.isActive);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const locked = bed.status === "OCCUPIED" || bed.status === "RESERVED";

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(updateBedAction(bed.id, { roomTypeId: Number(roomTypeId), isActive }));
        notifySaved({ entity: "bed", name: bed.bedNo, isEdit: true });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the bed", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Bed {bed.bedNo}</DialogTitle>
            <DialogDescription>
              {bed.buildingName} / {bed.floorName} / {bed.roomName}
            </DialogDescription>
          </DialogHeader>
          {locked && <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">This bed is {BED_LABELS.status[bed.status].toLowerCase()}, so it cannot be changed now.</p>}
          <Field className="gap-1">
            <FieldLabel htmlFor="editRoomType" className="text-xs">Room type</FieldLabel>
            <RoomTypeSelect id="editRoomType" value={roomTypeId} onChange={setRoomTypeId} roomTypes={options} />
            <FieldDescription className="text-xs">An old stay keeps the room type the bed had that day.</FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Checkbox id="editActive" checked={isActive} onCheckedChange={(c) => setIsActive(c === true)} />
            <FieldLabel htmlFor="editActive" className="text-xs font-normal">In use (an unticked bed is hidden from the board and cannot be given)</FieldLabel>
          </Field>
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending || locked}>{pending ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// Bed setup: every bed (inactive too), with Add bed and Edit. `rights`: { canAdd, canEdit }.
export function BedSetup({ beds, rooms, roomTypes, rights }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  return (
    <div className="flex flex-col gap-3">
      {rights.canAdd && (
        <div>
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus /> Add bed
          </Button>
        </div>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Location</TableHead>
            <TableHead>Bed</TableHead>
            <TableHead>Room type</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="w-12" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {beds.length === 0 && (
            <TableRow>
              <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                No beds yet.
              </TableCell>
            </TableRow>
          )}
          {beds.map((b) => (
            <TableRow key={b.id} className={b.isActive ? undefined : "text-muted-foreground"}>
              <TableCell>
                {b.buildingName} / {b.floorName} / {b.roomName}
              </TableCell>
              <TableCell className="font-mono">{b.bedNo}</TableCell>
              <TableCell>{b.roomTypeName}</TableCell>
              <TableCell>{b.isActive ? BED_LABELS.status[b.status] : <Badge variant="outline">Not in use</Badge>}</TableCell>
              <TableCell>
                {rights.canEdit && (
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit bed ${b.bedNo}`} onClick={() => setEditing(b)}>
                    <Pencil />
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {adding && <AddBedDialog rooms={rooms} roomTypes={roomTypes} onClose={() => setAdding(false)} />}
      {editing && <EditBedDialog bed={editing} roomTypes={roomTypes} onClose={() => setEditing(null)} />}
    </div>
  );
}
