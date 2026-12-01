"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, Check, ChevronLeft, ChevronRight, ChevronsUpDown, Clock, Hash, ListChecks, Stethoscope, Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { PdfIcon, ExcelIcon } from "@/components/common/file-type-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuLabel, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays } from "../rules/visit-rules";
import { notifyError, notifySaved } from "@/lib/notify";
import { appointmentBoardAction, moveAppointmentTokenAction, moveVisitTokenAction } from "../actions/visit-actions";
import { AppointmentDialog } from "./appointment-dialog";
import { BulkCancelDialog, TransferDialog } from "./bulk-appointment-dialogs";
import { ManageAppointmentDialog } from "./manage-appointment-dialog";

const ALL = "__all__";
const VACANT = "vacant";
const BOOKED = "booked";

// A doctor dropdown that can also be typed into: the list narrows as the name is typed.
function DoctorPicker({ doctors, value, onChange }) {
  const [open, setOpen] = useState(false);
  const selected = doctors.find((d) => String(d.id) === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label="Doctor" className="w-56 justify-between font-normal">
          <span className="truncate">{selected ? selected.name : "All doctors"}</span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder="Type a doctor name" />
          <CommandList>
            <CommandEmpty>No doctor found.</CommandEmpty>
            <CommandGroup>
              <CommandItem
                value="All doctors"
                onSelect={() => {
                  onChange(ALL);
                  setOpen(false);
                }}
              >
                <Check className={value === ALL ? "opacity-100" : "opacity-0"} />
                All doctors
              </CommandItem>
              {doctors.map((d) => (
                <CommandItem
                  key={d.id}
                  value={`${d.name} ${d.id}`}
                  onSelect={() => {
                    onChange(String(d.id));
                    setOpen(false);
                  }}
                >
                  <Check className={value === String(d.id) ? "opacity-100" : "opacity-0"} />
                  {d.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// The menu of the selected held tokens (right click on a held token or on a doctor's name):
//   Move to another doctor   the selected tokens go to a doctor with free tokens (same or another speciality)
//   Change token             one selected token takes another free number of the same doctor
//   Delete                   cancels the selected appointments
function SelectionMenu({ actions }) {
  return (
    <ContextMenuContent>
      <ContextMenuLabel>{actions.count} selected</ContextMenuLabel>
      <ContextMenuItem disabled={actions.count === 0} onSelect={actions.move}>
        <ArrowRightLeft /> Move to another doctor
      </ContextMenuItem>
      <ContextMenuItem disabled={!actions.canChange} onSelect={actions.change}>
        <Hash /> Change token
      </ContextMenuItem>
      {actions.canDelete && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" disabled={actions.count === 0} onSelect={actions.remove}>
            <Trash2 /> Delete
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  );
}

// The held appointments (not visits) of one doctor on the screen.
const heldIdsOf = (doctor) =>
  doctor.sessions.flatMap((ss) => (ss.mode === "TOKEN" ? Object.values(ss.holders ?? {}) : ss.slots.map((x) => x.holder).filter(Boolean)).filter((h) => h.kind === "APPOINTMENT" && h.appointmentId).map((h) => h.appointmentId));

// One session of a doctor: every token or time slot of the day as a row.
//   free            can be picked (opens the booking window)
//   held (red)      an appointment: only a token or time held for a person; it can be managed, selected, moved or cancelled
//   visit (green)   already a registration or a revisit: the token is blocked and cannot be changed from this screen
function SessionBlock({ doctor, session, status, canManage, selectMode, selected, actions, onToggle, onPick, onManage }) {
  const isToken = session.mode === "TOKEN";
  const items = isToken
    ? Array.from({ length: session.maxTokens }, (_, i) => ({ key: i + 1, no: i + 1, booked: session.bookedTokens.includes(i + 1), holder: session.holders?.[i + 1] ?? null }))
    : session.slots.filter((s) => !s.past || s.taken).map((s) => ({ key: s.start, start: s.start, end: s.end, booked: s.taken, holder: s.holder ?? null }));
  const shownItems = items.filter((item) => status === ALL || (status === BOOKED ? item.booked : !item.booked));
  const summary = session.closed ? "Ended" : isToken ? (session.full ? "Full" : `${session.tokensLeft} of ${session.maxTokens} free`) : `${session.slotsLeft} free · ${session.slotMinutes} min`;
  return (
    <section className="flex flex-col gap-1.5" aria-label={`${session.name} session`}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium">
          {session.name} <span className="font-normal text-muted-foreground">{session.startTime}–{session.endTime}</span>
        </span>
        <Badge variant={session.closed || (isToken && session.full) ? "outline" : "secondary"} className="gap-1">
          {isToken ? <Hash className="size-3" /> : <Clock className="size-3" />}
          {isToken ? "Token" : "Time"}
        </Badge>
      </div>
      <p className="text-xs text-muted-foreground">{summary}</p>
      {!session.closed && shownItems.length > 0 && (
        // Tokens and time slots are one row each, one under the other.
        <ul className="flex flex-col gap-1.5">
          {shownItems.map((item) => {
            const label = isToken ? `Token ${item.no}` : `${item.start} – ${item.end}`;
            const holder = item.booked ? item.holder : null;
            const isVisit = holder?.kind === "VISIT";
            const isHeld = holder?.kind === "APPOINTMENT";
            const manageable = isHeld && canManage;
            const isNew = isHeld && !holder.hidden && !holder.uhid; // an appointment for a person who is not registered yet
            const checked = manageable && selected.has(holder.appointmentId);
            const tone = isVisit ? "border-transparent bg-chart-2/15 text-chart-2 hover:bg-chart-2/20 hover:text-chart-2" : item.booked ? "border-transparent bg-chart-5/15 text-chart-5 hover:bg-chart-5/25 hover:text-chart-5" : "";
            const inert = (item.booked && !manageable) || (selectMode && !item.booked);
            const manageTarget = holder && {
              appointmentId: holder.appointmentId,
              label,
              name: holder.name,
              uhid: holder.uhid,
              mobileNo: holder.mobileNo,
              tokenNo: isToken ? item.no : null,
              freeTokens: isToken ? session.freeTokens : [],
            };
            const row = (
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-disabled={inert}
                aria-pressed={selectMode && manageable ? checked : undefined}
                className={`h-8 w-full justify-between gap-2 px-3 tabular-nums ${tone} ${inert ? "cursor-default" : ""} ${selectMode && !item.booked ? "opacity-50" : ""} ${checked ? "ring-2 ring-primary" : ""}`}
                aria-label={item.booked ? `${label}, ${isVisit ? "visit" : "booked"}` : label}
                onClick={() => {
                  if (inert) return;
                  if (!item.booked) return onPick({ doctor, session, tokenNo: isToken ? item.no : null, slotStart: isToken ? null : item.start });
                  if (selectMode) return onToggle(holder.appointmentId);
                  return onManage(manageTarget);
                }}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {/* A plain box, not a Checkbox: a button cannot sit inside this row button. The row itself carries the pressed state. */}
                  {selectMode && manageable && (
                    <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded-[4px] border ${checked ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"}`}>
                      {checked && <Check className="size-3" />}
                    </span>
                  )}
                  <span className="shrink-0">{label}</span>
                </span>
                {item.booked && (
                  <span className="flex min-w-0 shrink-0 items-center gap-1">
                    {isVisit && <span className="rounded bg-background px-1.5 py-0.5 text-xs font-semibold text-chart-2">Visit</span>}
                    {isHeld && holder.hidden && <span className="text-xs font-medium">Held</span>}
                    {!holder.hidden && (holder.uhid || isNew) && (
                      <span className={`rounded bg-background px-1.5 py-0.5 text-xs font-semibold ${isNew ? "text-chart-3" : "font-mono text-chart-1"}`}>{isNew ? "New" : holder.uhid}</span>
                    )}
                  </span>
                )}
              </Button>
            );
            const withMenu = manageable ? (
              <ContextMenuTrigger asChild onContextMenu={() => actions.rightClickRow(holder.appointmentId, manageTarget)}>
                {row}
              </ContextMenuTrigger>
            ) : (
              row
            );
            const hasCard = Boolean(holder) && !holder.hidden;
            let content = hasCard ? (
              <HoverCard openDelay={150} closeDelay={50}>
                <HoverCardTrigger asChild>{withMenu}</HoverCardTrigger>
                <HoverCardContent side="right" align="start" className="w-64 text-sm">
                      <div className="flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-heading font-semibold">{label}</span>
                          <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${isVisit ? "bg-chart-2/15 text-chart-2" : isNew ? "bg-chart-3/15 text-chart-3" : "bg-chart-1/15 text-chart-1"}`}>{isVisit ? "Visit" : isNew ? "New patient" : "Revisit"}</span>
                        </div>
                        <dl className="grid grid-cols-[5rem_1fr] gap-x-2 gap-y-1 text-xs">
                          <dt className="text-muted-foreground">Patient</dt>
                          <dd className="font-medium">{holder.name}</dd>
                          <dt className="text-muted-foreground">UHID</dt>
                          <dd className="font-mono">{holder.uhid ?? "Not registered yet"}</dd>
                          <dt className="text-muted-foreground">Mobile</dt>
                          <dd className="font-mono">{holder.mobileNo}</dd>
                          <dt className="text-muted-foreground">Doctor</dt>
                          <dd>{doctor.name}</dd>
                          <dt className="text-muted-foreground">Session</dt>
                          <dd>{session.name}</dd>
                          <dt className="text-muted-foreground">Status</dt>
                          <dd>{isVisit ? "Visit (registered or revisit): token blocked" : "Appointment (token or time held)"}</dd>
                        </dl>
                        {manageable && !selectMode && <p className="text-xs text-muted-foreground">Click the row to change the token or cancel.</p>}
                      </div>
                    </HoverCardContent>
              </HoverCard>
            ) : (
              withMenu
            );
            if (manageable) {
              content = (
                <ContextMenu>
                  {content}
                  <SelectionMenu actions={actions} />
                </ContextMenu>
              );
            }
            // Drag a held token or time, or a visit's token or time (this doctor, this session) onto a free one to move it. Only free ones of the same session accept it.
            const canDrag = (manageable || isVisit) && !selectMode && actions.canMove && (isVisit ? holder.visitId : holder.appointmentId) != null;
            const dropTarget = !item.booked && actions.drag?.doctorId === doctor.id && actions.drag?.sessionId === session.sessionId;
            return (
              <li
                key={item.key}
                draggable={canDrag || undefined}
                onDragStart={
                  canDrag
                    ? (e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", String(isVisit ? holder.visitId : holder.appointmentId));
                        actions.startDrag({ kind: holder.kind, id: isVisit ? holder.visitId : holder.appointmentId, doctorId: doctor.id, sessionId: session.sessionId, tokenNo: isToken ? item.no : null, slotStart: isToken ? null : item.start });
                      }
                    : undefined
                }
                onDragEnd={canDrag ? actions.endDrag : undefined}
                onDragOver={
                  dropTarget
                    ? (e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                      }
                    : undefined
                }
                onDrop={
                  dropTarget
                    ? (e) => {
                        e.preventDefault();
                        actions.dropOn(isToken ? { tokenNo: item.no } : { slotStart: item.start });
                      }
                    : undefined
                }
                className={dropTarget ? "rounded-md outline-2 outline-dashed outline-primary/60" : canDrag ? "cursor-grab" : undefined}
              >
                {content}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function DoctorCard({ doctor, status, canManage, selectMode, selected, actions, onToggle, onPick, onManage }) {
  const heldIds = canManage ? heldIdsOf(doctor) : [];
  const title = (
    <CardTitle className="flex items-center gap-2" onDoubleClick={heldIds.length > 0 ? () => actions.toggleDoctor(heldIds) : undefined} title={heldIds.length > 0 ? "Double click to select all held tokens of this doctor, right click for the menu" : undefined}>
      <Stethoscope className="size-4 text-muted-foreground" />
      <span className="truncate select-none">{doctor.name}</span>
      {heldIds.length > 0 && heldIds.every((id) => selected.has(id)) && <Check className="size-4 shrink-0 text-primary" />}
    </CardTitle>
  );
  return (
    // The doctor's name stays fixed at the top of the card; only the tokens below it scroll vertically.
    <Card size="sm" className="max-h-[calc(100dvh-20rem)] min-h-48 w-72 shrink-0">
      <CardHeader className="border-b [.border-b]:pb-2">
        {heldIds.length > 0 ? (
          <ContextMenu>
            <ContextMenuTrigger asChild onContextMenu={() => actions.rightClickDoctor(heldIds)}>
              {title}
            </ContextMenuTrigger>
            <SelectionMenu actions={actions} />
          </ContextMenu>
        ) : (
          title
        )}
        {doctor.qualification && <CardDescription className="truncate">{doctor.qualification}</CardDescription>}
      </CardHeader>
      <CardContent className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        {doctor.sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground">Not sitting on this day.</p>
        ) : (
          doctor.sessions.map((s) => (
            <SessionBlock key={s.sessionId} doctor={doctor} session={s} status={status} canManage={canManage} selectMode={selectMode} selected={selected} actions={actions} onToggle={onToggle} onPick={onPick} onManage={onManage} />
          ))
        )}
      </CardContent>
    </Card>
  );
}

// The Appointment screen. `today`/`lastDate`: the booking window. It only holds tokens and times (no registration, no visit).
export function AppointmentBoard({ today, lastDate, canFindPatients, canCancel, canMove }) {
  const [visitDate, setVisitDate] = useState(today);
  const [state, setState] = useState({ date: null, data: null, error: null });
  const [picked, setPicked] = useState(null);
  const [manageTarget, setManageTarget] = useState(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [bulk, setBulk] = useState(null); // "cancel" | "transfer" | null
  const [drag, setDrag] = useState(null); // the token being dragged: { kind: "APPOINTMENT" | "VISIT", id, doctorId, sessionId, tokenNo, slotStart }
  const [ctx, setCtx] = useState(null); // the token right clicked last (for "Change token"); null when the menu came from a doctor's name
  const [speciality, setSpeciality] = useState(ALL);
  const [doctorId, setDoctorId] = useState(ALL);
  const [sessionChoice, setSessionChoice] = useState(ALL);
  const [status, setStatus] = useState(ALL);

  const load = useCallback(async (date) => {
    try {
      const data = await unwrapAction(appointmentBoardAction({ visitDate: date }));
      setState({ date, data, error: null });
    } catch (error) {
      setState({ date, data: null, error: error?.message ?? "Could not load the doctors." });
    }
  }, []);

  useEffect(() => {
    if (!visitDate) return undefined;
    const timer = setTimeout(() => load(visitDate), 150);
    return () => clearTimeout(timer);
  }, [visitDate, load]);

  const current = state.date === visitDate ? state : null;

  const allSpecialities = current?.data?.specialities ?? [];
  const doctorChoices = allSpecialities.filter((spec) => speciality === ALL || spec.name === speciality).flatMap((spec) => spec.doctors);
  // The sessions offered on the day (Morning, Evening, ...), once each, for the radio group. A choice that is not offered on this day counts as All.
  const sessionOptions = [];
  for (const spec of allSpecialities) for (const d of spec.doctors) for (const ss of d.sessions) if (!sessionOptions.some((o) => o.id === ss.sessionId)) sessionOptions.push({ id: ss.sessionId, name: ss.name, startTime: ss.startTime });
  sessionOptions.sort((a, b) => a.startTime.localeCompare(b.startTime));
  const sessionValue = sessionOptions.some((o) => String(o.id) === sessionChoice) ? sessionChoice : ALL;
  // Every held appointment on screen (the filters apply), so "Select all" and the counts follow what the desk sees.
  const heldIds = [];
  for (const spec of allSpecialities) {
    if (speciality !== ALL && spec.name !== speciality) continue;
    for (const d of spec.doctors) {
      if (doctorId !== ALL && String(d.id) !== doctorId) continue;
      for (const ss of d.sessions) {
        if (sessionChoice !== ALL && String(ss.sessionId) !== sessionChoice) continue;
        const holders = ss.mode === "TOKEN" ? Object.values(ss.holders ?? {}) : ss.slots.map((x) => x.holder).filter(Boolean);
        for (const h of holders) if (h.kind === "APPOINTMENT" && h.appointmentId) heldIds.push(h.appointmentId);
      }
    }
  }
  const selectedIds = [...selected].filter((id) => heldIds.includes(id));
  const toggle = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  // What the right click menu and the double click on a doctor's name do with the selection.
  const actions = {
    canMove,
    drag,
    startDrag: setDrag,
    endDrag: () => setDrag(null),
    // Dropped on a free token or time of the same doctor and session: the booking takes it.
    dropOn: async (target) => {
      const dragged = drag;
      setDrag(null);
      if (!dragged || (target.tokenNo != null && dragged.tokenNo === target.tokenNo) || (target.slotStart != null && dragged.slotStart === target.slotStart)) return;
      try {
        await unwrapAction(dragged.kind === "VISIT" ? moveVisitTokenAction(dragged.id, target) : moveAppointmentTokenAction(dragged.id, target));
        notifySaved({ entity: dragged.kind === "VISIT" ? "visit" : "appointment", name: target.tokenNo != null ? `Token ${dragged.tokenNo} moved to token ${target.tokenNo}` : `${dragged.slotStart} moved to ${target.slotStart}`, isEdit: true });
        await load(visitDate);
      } catch (error) {
        notifyError("Couldn't move the token", error?.message);
      }
    },
    count: selectedIds.length,
    canDelete: canCancel,
    canChange: selectedIds.length === 1 && Boolean(ctx) && ctx.appointmentId === selectedIds[0] && ctx.tokenNo != null,
    rightClickRow: (id, target) => {
      setCtx(target);
      setSelected((prev) => (prev.has(id) ? prev : new Set([id])));
    },
    rightClickDoctor: (ids) => {
      setCtx(null);
      setSelected((prev) => (ids.some((id) => prev.has(id)) ? prev : new Set(ids)));
    },
    toggleDoctor: (ids) =>
      setSelected((prev) => {
        const all = ids.every((id) => prev.has(id));
        const next = new Set(prev);
        for (const id of ids) if (all) next.delete(id);
        else next.add(id);
        return next;
      }),
    move: () => setBulk("transfer"),
    change: () => setManageTarget(ctx),
    remove: () => setBulk("cancel"),
  };
  const exportHref = (format) => {
    const q = new URLSearchParams({ format, date: visitDate, status });
    if (speciality !== ALL) q.set("speciality", speciality);
    if (doctorId !== ALL) q.set("doctor", doctorId);
    if (sessionValue !== ALL) q.set("session", sessionValue);
    return `/api/appointments/export?${q.toString()}`;
  };
  const shown = allSpecialities
    .filter((spec) => speciality === ALL || spec.name === speciality)
    .map((spec) => ({
      ...spec,
      doctors: spec.doctors
        .filter((d) => doctorId === ALL || String(d.id) === doctorId)
        .map((d) => (sessionValue === ALL ? d : { ...d, sessions: d.sessions.filter((ss) => String(ss.sessionId) === sessionValue) }))
        .filter((d) => sessionValue === ALL || d.sessions.length > 0),
    }))
    .filter((spec) => spec.doctors.length > 0);

  return (
    <div className="flex flex-col gap-4">
      {/* The wrapper reaches up over the page padding with the page background (so nothing scrolls into view above the fixed card) and leaves only a thin gap under the top bar. */}
      <div className="sticky -top-3 z-20 -mx-3 -mt-3 bg-background px-3 pt-1 pb-1 sm:-top-4 sm:-mx-4 sm:-mt-4 sm:px-4 md:-top-6 md:-mx-6 md:-mt-6 md:px-6">
      <Card size="sm">
        <CardHeader className="gap-2">
          <CardTitle className="font-heading text-lg font-semibold leading-tight tracking-tight">Appointments</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <Button type="button" variant="outline" size="icon" aria-label="Previous day" disabled={visitDate <= today} onClick={() => setVisitDate(addDays(visitDate, -1))}>
              <ChevronLeft />
            </Button>
            <Input id="appointment-date" aria-label="Date" type="date" value={visitDate} min={today} max={lastDate} onChange={(e) => e.target.value && setVisitDate(e.target.value)} className="w-40" />
            <Button type="button" variant="outline" size="icon" aria-label="Next day" disabled={visitDate >= lastDate} onClick={() => setVisitDate(addDays(visitDate, 1))}>
              <ChevronRight />
            </Button>
          </div>
          <Select
            value={speciality}
            onValueChange={(v) => {
              setSpeciality(v);
              setDoctorId(ALL);
            }}
          >
            <SelectTrigger className="w-48" aria-label="Speciality">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All specialities</SelectItem>
              {allSpecialities.map((spec) => (
                <SelectItem key={spec.name} value={spec.name}>{spec.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DoctorPicker doctors={doctorChoices} value={doctorId} onChange={setDoctorId} />
          <RadioGroup value={status} onValueChange={setStatus} aria-label="Token status" className="flex w-auto flex-wrap items-center gap-x-4 gap-y-1">
          <label className="flex items-center gap-1.5 text-sm">
            <RadioGroupItem value={ALL} />
            All tokens
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <RadioGroupItem value={VACANT} />
            Vacant
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <RadioGroupItem value={BOOKED} />
            Booked
          </label>
        </RadioGroup>
        {sessionOptions.length > 0 && (
            <RadioGroup value={sessionValue} onValueChange={setSessionChoice} aria-label="Session" className="flex w-auto flex-wrap items-center gap-x-4 gap-y-1">
              <label className="flex items-center gap-1.5 text-sm">
                <RadioGroupItem value={ALL} />
                All
              </label>
              {sessionOptions.map((o) => (
                <label key={o.id} className="flex items-center gap-1.5 text-sm">
                  <RadioGroupItem value={String(o.id)} />
                  {o.name}
                </label>
              ))}
            </RadioGroup>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canMove && (
            <Button type="button" size="sm" variant={selectMode ? "secondary" : "outline"} aria-pressed={selectMode} onClick={() => { setSelectMode((v) => !v); setSelected(new Set()); }}>
              <ListChecks /> {selectMode ? "Done selecting" : "Select tokens"}
            </Button>
          )}
          {selectMode && (
            <>
              <Button type="button" size="sm" variant="outline" disabled={heldIds.length === 0} onClick={() => setSelected(new Set(heldIds))}>Select all held ({heldIds.length})</Button>
              <span className="text-sm text-muted-foreground">{selectedIds.length} selected</span>
              <Button type="button" size="sm" disabled={selectedIds.length === 0} onClick={() => setBulk("transfer")}>
                <ArrowRightLeft /> Transfer
              </Button>
              {canCancel && (
                <Button type="button" size="sm" variant="destructive" disabled={selectedIds.length === 0} onClick={() => setBulk("cancel")}>
                  <Trash2 /> Delete
                </Button>
              )}
            </>
          )}
          <span className="ml-auto flex items-center gap-2">
            {/* Icon only: the PDF and Excel file icons in their brand colours, named for screen readers and as a tooltip. */}
            <Button asChild size="icon-sm" variant="outline">
              <a href={exportHref("pdf")} download aria-label="Download the token list as PDF" title="Download PDF">
                <PdfIcon />
              </a>
            </Button>
            <Button asChild size="icon-sm" variant="outline">
              <a href={exportHref("xlsx")} download aria-label="Download the token list as Excel" title="Download Excel">
                <ExcelIcon />
              </a>
            </Button>
          </span>
        </div>
        </CardHeader>
      </Card>
      </div>

      {!current && (
        <div className="flex gap-3">
          <Skeleton className="h-56 w-72" />
          <Skeleton className="h-56 w-72" />
        </div>
      )}
      {current?.error && (
        <p role="alert" className="text-sm text-destructive">
          {current.error}
        </p>
      )}
      {current?.data && shown.length === 0 && <p className="text-sm text-muted-foreground">{allSpecialities.length === 0 ? "No doctors are set up yet." : "No doctor matches the filter."}</p>}
      {shown.length > 0 && (
        // Every speciality in one horizontal row: its heading sits above its own doctors, and the next speciality starts right after.
        <div className="flex items-start gap-2 overflow-x-auto pb-2">
          {shown.map((spec) => (
            <section key={spec.name} className="flex shrink-0 flex-col gap-2 rounded-lg border border-border p-3" aria-label={spec.name}>
              <h2 className="font-heading text-lg font-semibold">{spec.name}</h2>
              <div className="flex gap-3">
                {spec.doctors.map((d) => (
                  <DoctorCard key={d.id} doctor={d} status={status} canManage={canMove || canCancel} selectMode={selectMode} selected={selected} actions={actions} onToggle={toggle} onPick={setPicked} onManage={setManageTarget} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      <AppointmentDialog
        pick={picked}
        visitDate={visitDate}
        canFindPatients={canFindPatients}
        onClose={() => setPicked(null)}
        onBooked={() => {
          setPicked(null);
          load(visitDate);
        }}
      />
      <ManageAppointmentDialog
        target={manageTarget}
        canCancel={canCancel}
        canMove={canMove}
        onClose={() => setManageTarget(null)}
        onChanged={() => {
          setManageTarget(null);
          load(visitDate);
        }}
      />
      <BulkCancelDialog
        ids={selectedIds}
        open={bulk === "cancel"}
        onClose={() => setBulk(null)}
        onDone={() => {
          setBulk(null);
          setSelected(new Set());
          load(visitDate);
        }}
      />
      <TransferDialog
        ids={selectedIds}
        open={bulk === "transfer"}
        specialities={allSpecialities}
        onClose={() => setBulk(null)}
        onDone={() => {
          setBulk(null);
          setSelected(new Set());
          load(visitDate);
        }}
      />
    </div>
  );
}
