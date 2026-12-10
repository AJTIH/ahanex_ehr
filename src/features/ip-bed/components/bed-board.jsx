"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BedDouble, MoreVertical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BED_LABELS, BED_STATUSES, STATUS_TONES } from "../constants/ip-bed-constants";
import { AllocateDialog, StatusDialog, TransferDialog } from "./bed-dialogs";

const ALL = "all";
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const locationOf = (b) => `${b.buildingName} / ${b.floorName} / ${b.roomName} · bed ${b.bedNo}`;

function BedTile({ bed, rights, onAction }) {
  const menu = [];
  if (bed.status === "AVAILABLE" && rights.canAllocate) menu.push({ key: "allocate", label: "Allocate a patient" });
  if (bed.status === "OCCUPIED" && rights.canAllocate) menu.push({ key: "transfer", label: "Transfer to another bed" });
  if (bed.status !== "OCCUPIED" && rights.canManage) menu.push({ key: "status", label: bed.status === "CLEANING" ? "Mark cleaned (set status)" : "Change status" });
  return (
    <div className={`flex flex-col gap-1 rounded-lg border p-2.5 text-sm ${STATUS_TONES[bed.status]}`}>
      <div className="flex items-center gap-1.5">
        <BedDouble className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="font-semibold">Bed {bed.bedNo}</span>
        <Badge variant="outline" className="ml-auto bg-background/60 text-[10px]">{BED_LABELS.status[bed.status]}</Badge>
        {menu.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Actions for bed ${bed.bedNo}`}>
                <MoreVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {menu.map((m) => (
                <DropdownMenuItem key={m.key} onSelect={() => onAction(m.key, bed)}>
                  {m.label}
                </DropdownMenuItem>
              ))}
              {bed.occupant && rights.canOpenAdmission && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href={`/ip/admissions/${bed.occupant.admissionId}`}>Open the admission</Link>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <span className="text-xs text-muted-foreground">{bed.roomTypeName}</span>
      {bed.occupant && (
        <div className="flex flex-col text-xs">
          <span className="font-medium">{bed.occupant.patientName}</span>
          <span className="font-mono text-muted-foreground">{bed.occupant.ipNo}</span>
          <span className="text-muted-foreground">since {when(bed.occupant.since)}</span>
        </div>
      )}
      {!bed.occupant && bed.statusNote && <span className="text-xs text-muted-foreground">{bed.statusNote}</span>}
    </div>
  );
}

// The live bed board: every active bed by building, floor and room, coloured by status, with who lies in it. Filter by status and room type; the menu of a bed
// has what the user may do (allocate, transfer, change status). `rights`: { canAllocate, canManage, canOpenAdmission }.
export function BedBoard({ beds, counts, rights }) {
  const [status, setStatus] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [dialog, setDialog] = useState(null); // { kind, bed }

  const shown = useMemo(() => beds.filter((b) => (status === ALL || b.status === status) && (category === ALL || String(b.roomTypeId) === category)), [beds, status, category]);
  const roomTypes = useMemo(() => [...new Map(beds.map((b) => [b.roomTypeId, b.roomTypeName])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [beds]);
  const groups = useMemo(() => {
    const map = new Map();
    for (const b of shown) {
      const key = `${b.buildingId}-${b.floorId}-${b.roomId}`;
      if (!map.has(key)) map.set(key, { key, title: `${b.buildingName} / ${b.floorName} / ${b.roomName}`, beds: [] });
      map.get(key).beds.push(b);
    }
    return [...map.values()];
  }, [shown]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setStatus(ALL)} className={`rounded-md border px-2.5 py-1 text-sm ${status === ALL ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted"}`}>
          All <span className="tabular-nums">({beds.length})</span>
        </button>
        {BED_STATUSES.map((s) => (
          <button key={s.value} type="button" onClick={() => setStatus(s.value)} className={`rounded-md border px-2.5 py-1 text-sm ${STATUS_TONES[s.value]} ${status === s.value ? "font-semibold ring-2 ring-ring/40" : "text-muted-foreground"}`}>
            {s.label} <span className="tabular-nums">({counts[s.value] ?? 0})</span>
          </button>
        ))}
        <div className="ml-auto w-48">
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger aria-label="Room type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All room types</SelectItem>
              {roomTypes.map(([id, name]) => (
                <SelectItem key={id} value={String(id)}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {groups.length === 0 && (
        <Card size="sm">
          <CardContent className="py-8 text-center text-sm text-muted-foreground">{beds.length === 0 ? "No beds yet. Add them in Bed setup." : "No bed matches the filter."}</CardContent>
        </Card>
      )}
      {groups.map((g) => (
        <Card key={g.key} size="sm">
          <CardHeader className="border-b">
            <CardTitle className="text-sm">{g.title}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {g.beds.map((b) => (
              <BedTile key={b.id} bed={b} rights={rights} onAction={(kind, bed) => setDialog({ kind, bed })} />
            ))}
          </CardContent>
        </Card>
      ))}

      {dialog?.kind === "allocate" && <AllocateDialog fixedBed={{ id: dialog.bed.id, label: locationOf(dialog.bed) }} onClose={() => setDialog(null)} />}
      {dialog?.kind === "transfer" && <TransferDialog admission={{ id: dialog.bed.occupant.admissionId, ipNo: dialog.bed.occupant.ipNo, patientName: dialog.bed.occupant.patientName }} onClose={() => setDialog(null)} />}
      {dialog?.kind === "status" && <StatusDialog bed={dialog.bed} initial={dialog.bed.status === "CLEANING" ? "AVAILABLE" : null} onClose={() => setDialog(null)} />}
    </div>
  );
}
