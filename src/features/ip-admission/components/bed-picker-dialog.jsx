"use client";

import { useMemo, useState } from "react";
import { BedDouble } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BED_LABELS, BED_STATUSES, STATUS_TONES } from "@/features/ip-bed/constants/ip-bed-constants";

// The bed picker of the admission form: every active bed as a card, grouped by room (building / floor / room). Opens on the vacant (Available)
// beds; the status chips show the others. Only an available bed can be chosen. `beds`: ipBedService.bedsForPicker(); `onSelect(bed)`.
export function BedPickerDialog({ open, onOpenChange, beds, selectedId, onSelect }) {
  const [status, setStatus] = useState("AVAILABLE");
  const counts = useMemo(() => {
    const c = {};
    for (const b of beds) c[b.status] = (c[b.status] ?? 0) + 1;
    return c;
  }, [beds]);
  const groups = useMemo(() => {
    const map = new Map();
    for (const b of beds.filter((x) => x.status === status)) {
      if (!map.has(b.roomId)) map.set(b.roomId, { key: b.roomId, title: `${b.buildingName} / ${b.floorName} / ${b.roomName}`, beds: [] });
      map.get(b.roomId).beds.push(b);
    }
    return [...map.values()];
  }, [beds, status]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-3 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Choose a bed</DialogTitle>
          <DialogDescription>Beds by room. The vacant beds are shown first; only a vacant bed can be chosen.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          {BED_STATUSES.map((s) => (
            <button key={s.value} type="button" onClick={() => setStatus(s.value)} aria-pressed={status === s.value} className={`rounded-md border px-2.5 py-1 text-sm ${STATUS_TONES[s.value]} ${status === s.value ? "font-semibold ring-2 ring-ring/40" : "text-muted-foreground"}`}>
              {s.value === "AVAILABLE" ? "Vacant" : s.label} <span className="tabular-nums">({counts[s.value] ?? 0})</span>
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
          {groups.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{beds.length === 0 ? "No beds yet. Add them in Bed setup." : "No bed in this status."}</p>}
          {groups.map((g) => (
            <section key={g.key} className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">{g.title}</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {g.beds.map((b) => {
                  const choosable = b.status === "AVAILABLE";
                  return (
                    <button
                      key={b.id}
                      type="button"
                      disabled={!choosable}
                      onClick={() => onSelect(b)}
                      aria-pressed={selectedId === b.id}
                      className={`flex flex-col gap-1 rounded-lg border p-2.5 text-left text-sm ${STATUS_TONES[b.status]} ${choosable ? "hover:ring-2 hover:ring-ring/40" : "cursor-not-allowed opacity-70"} ${selectedId === b.id ? "ring-2 ring-primary" : ""}`}
                    >
                      <span className="flex items-center gap-1.5">
                        <BedDouble className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="font-semibold">Bed {b.bedNo}</span>
                      </span>
                      <span className="text-xs text-muted-foreground">{b.categoryLabel}</span>
                      <Badge variant="outline" className="w-fit bg-background/60 text-[10px]">{b.status === "AVAILABLE" ? "Vacant" : BED_LABELS.status[b.status]}</Badge>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
