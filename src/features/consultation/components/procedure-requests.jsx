"use client";

import { useState, useTransition } from "react";
import { Heart, Pencil, Plus, Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchableSelect } from "@/components/common/searchable-select";
import { setFavoriteProcedureAction } from "../actions/consultation-actions";
import { MAX_PROCEDURE_LINES, REQUEST_FILTERS, REQUEST_KINDS, REQUEST_SCHEDULE_LABELS } from "../constants/consultation-constants";

const LABEL = "text-xs";
const dash = <span className="text-muted-foreground">—</span>;
export const emptyProcedure = () => ({ procedureId: "", schedule: "ONCE", sessions: "", instructions: "" });

// The heart: a doctor's favourite. Filled = favourite.
function HeartButton({ on, disabled, onClick, label }) {
  return (
    <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} aria-pressed={on} aria-label={label} title={label} onClick={onClick}>
      <Heart className={on ? "fill-destructive text-destructive" : "text-muted-foreground"} />
    </Button>
  );
}

// One procedure request: add or edit, in a dialog. Nothing changes in the request list until "Save procedure".
function ProcedureDialog({ kind, initial, isEdit, others, options, favorites, canFavorite, onToggleFavorite, onSave, onClose }) {
  const { schedules, noun } = REQUEST_KINDS[kind];
  const [row, setRow] = useState(initial);
  const [error, setError] = useState(null);
  const set = (key) => (value) => setRow((r) => ({ ...r, [key]: value }));
  const schedule = schedules.find((s) => s.value === row.schedule);

  function save() {
    if (!row.procedureId) return setError(kind === "INVESTIGATION" ? "Choose the investigation or procedure." : `Choose the ${noun}.`);
    if (row.sessions !== "" && !/^\d+$/.test(String(row.sessions).trim())) return setError("Enter the days or sessions as a whole number.");
    if (schedule?.needsSessions && row.sessions === "") return setError("Enter for how many days or sessions.");
    if (others.some((o) => o.procedureId === row.procedureId && o.schedule === row.schedule)) return setError(`This ${noun} is already requested with the same schedule.`);
    setError(null);
    onSave({ ...row, sessions: schedule?.needsSessions ? String(row.sessions).trim() : row.sessions === "" ? "" : String(row.sessions).trim() });
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit ${noun} request` : kind === "INVESTIGATION" ? "Request an investigation or diagnosis" : `Request a ${noun}`}</DialogTitle>
          <DialogDescription>Choose the {kind === "INVESTIGATION" ? "test or procedure" : noun}, when it is to be done and for how long. The heart marks it as your favourite.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1 sm:col-span-2">
            <FieldLabel htmlFor="proc-item" className={LABEL}>{kind === "INVESTIGATION" ? "Investigation / Diagnosis" : "Procedure"}</FieldLabel>
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <SearchableSelect id="proc-item" value={row.procedureId} onValueChange={set("procedureId")} options={options} placeholder={kind === "INVESTIGATION" ? "Search the investigations and procedures" : "Search the procedures"} />
              </div>
              {canFavorite && row.procedureId && (
                <HeartButton on={favorites.has(row.procedureId)} label={favorites.has(row.procedureId) ? "Remove from my favourites" : "Add to my favourites"} onClick={() => onToggleFavorite(row.procedureId)} />
              )}
            </div>
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="proc-when" className={LABEL}>When</FieldLabel>
            <Select value={row.schedule} onValueChange={set("schedule")}>
              <SelectTrigger id="proc-when" className="w-full">
                <SelectValue placeholder="Choose when" />
              </SelectTrigger>
              <SelectContent>
                {schedules.map((s) => (
                  <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="proc-sessions" className={LABEL}>{schedule?.needsSessions ? "For how many days / sessions" : "Days / sessions (optional)"}</FieldLabel>
            <Input id="proc-sessions" inputMode="numeric" autoComplete="off" value={row.sessions} onChange={(e) => set("sessions")(e.target.value)} />
          </Field>
          <Field className="gap-1 sm:col-span-2">
            <FieldLabel htmlFor="proc-ins" className={LABEL}>Instructions</FieldLabel>
            <Input id="proc-ins" maxLength={250} placeholder="For example: after the first dose of the antibiotic" autoComplete="off" value={row.instructions} onChange={(e) => set("instructions")(e.target.value)} />
            <FieldDescription className="text-xs">For anything the schedule does not say, such as a blood test after a medication.</FieldDescription>
          </Field>
        </div>
        {error && <FieldError className="text-xs">{error}</FieldError>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={save}>Save {noun}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// The Procedure (or Investigation, `kind`) card: the doctor's favourites on top as tick boxes (ticking one adds it to the request, unticking removes it), then the requests as
// a table with Edit and Delete, and "Request a procedure" for any other procedure.
//   fields / append / update / remove: the field array of the consultation form    choices: consultationService.procedureChoices()
//   can: { add, edit } the page-wise rights; a request already saved (the first `savedCount`) needs Edit, one added since needs Add
export function ProcedureRequests({ kind = "PROCEDURE", fields, append, update, remove, errors, choices, can = { add: true, edit: true }, savedCount = 0 }) {
  const noun = REQUEST_KINDS[kind].noun;
  const errorKey = kind === "INVESTIGATION" ? "investigations" : "procedures";
  const isInvestigation = kind === "INVESTIGATION";
  // The Investigation and Diagnosis card offers every procedure; its header radio narrows the list by procedure group type.
  const [filter, setFilter] = useState("ALL");
  const all = isInvestigation ? choices.procedures : choices.procedures.filter((p) => !p.isInvestigation);
  const mine = isInvestigation && filter !== "ALL" ? all.filter((p) => p.groupType === filter) : all;

  const [favorites, setFavorites] = useState(() => new Set(choices.favoriteIds.map(String)));
  const [editing, setEditing] = useState(null); // { index | null, row }
  const [, startTransition] = useTransition();
  const byId = new Map(all.map((p) => [String(p.id), p]));
  const options = mine.map((p) => ({ value: String(p.id), label: `${p.name} (${p.code})` }));
  const favoriteList = [...favorites].map((id) => byId.get(id)).filter((p) => p && mine.includes(p));
  const nameOf = (id) => (byId.get(id) ? byId.get(id).name : "—");

  // Hearts save at once (they are the doctor's own list, not part of the consultation draft); the screen follows immediately and goes back on a failure.
  function toggleFavorite(id) {
    const on = !favorites.has(id);
    setFavorites((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    startTransition(async () => {
      try {
        await unwrapAction(setFavoriteProcedureAction(Number(id), on));
      } catch (error) {
        setFavorites((prev) => {
          const next = new Set(prev);
          if (on) next.delete(id);
          else next.add(id);
          return next;
        });
        notifyError("Couldn't update your favourites", error?.message);
      }
    });
  }

  function tickFavorite(id, checked) {
    if (checked) {
      if (fields.length >= MAX_PROCEDURE_LINES) return notifyError("Too many requests", `At most ${MAX_PROCEDURE_LINES} requests.`);
      if (!fields.some((f) => f.procedureId === id && f.schedule === "ONCE")) append({ ...emptyProcedure(), procedureId: id });
    } else {
      const indexes = fields.map((f, i) => (f.procedureId === id ? i : -1)).filter((i) => i >= 0);
      if (indexes.length) remove(indexes);
    }
  }

  return (
    <>
      {isInvestigation && (
        <RadioGroup value={filter} onValueChange={setFilter} aria-label="Show" className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {REQUEST_FILTERS.map((f) => (
            <Field key={f.value} orientation="horizontal" className="w-auto">
              <RadioGroupItem id={`req-filter-${f.value}`} value={f.value} />
              <FieldLabel htmlFor={`req-filter-${f.value}`} className="text-xs font-normal">{f.label}</FieldLabel>
            </Field>
          ))}
        </RadioGroup>
      )}

      {choices.canFavorite && (
        <div className="flex flex-col gap-1.5 rounded-md border bg-muted/20 p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium">
            <Heart className="size-3.5 fill-destructive text-destructive" aria-hidden="true" /> My favourites
          </p>
          {favoriteList.length === 0 ? (
            <p className="text-xs text-muted-foreground">None yet. Open a request and press the heart to keep it here; it will then be one tick away.</p>
          ) : (
            <div className="flex flex-wrap gap-x-5 gap-y-1.5">
              {favoriteList.map((p) => {
                const id = String(p.id);
                return (
                  <label key={id} className="flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox
                      checked={fields.some((f) => f.procedureId === id)}
                      disabled={fields.some((f) => f.procedureId === id) ? fields.some((f, i) => f.procedureId === id && i < savedCount) && !can.edit : !can.add}
                      onCheckedChange={(c) => tickFavorite(id, c === true)}
                    />
                    {p.name}
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        <p className="text-sm text-muted-foreground">{fields.length === 0 ? "Nothing requested." : `${fields.length} ${fields.length === 1 ? "request" : "requests"}`}</p>
        <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={fields.length >= MAX_PROCEDURE_LINES || !can.add} onClick={() => setEditing({ index: null, row: emptyProcedure() })}>
          <Plus /> {isInvestigation ? "Request an investigation or diagnosis" : `Request a ${noun}`}
        </Button>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8">#</TableHead>
            <TableHead>{isInvestigation ? "Investigation / Diagnosis" : "Procedure"}</TableHead>
            <TableHead>When</TableHead>
            <TableHead className="text-right">Days / sessions</TableHead>
            <TableHead className="max-lg:hidden">Instructions</TableHead>
            <TableHead className="w-28 text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {fields.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">
                No requests yet.
              </TableCell>
            </TableRow>
          )}
          {fields.map((row, index) => {
            const rowErr = errors?.[errorKey]?.[index];
            return (
              <TableRow key={row.id} className={rowErr ? "bg-destructive/5" : undefined}>
                <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                <TableCell className="font-medium">
                  {nameOf(row.procedureId)}
                  {rowErr && <span role="alert" className="block text-xs font-normal text-destructive">{rowErr.procedureId?.message ?? rowErr.schedule?.message ?? rowErr.sessions?.message ?? rowErr.message ?? "Check this line."}</span>}
                </TableCell>
                <TableCell>{REQUEST_SCHEDULE_LABELS[row.schedule] ?? row.schedule}</TableCell>
                <TableCell className="text-right tabular-nums">{row.sessions || dash}</TableCell>
                <TableCell className="max-lg:hidden">{row.instructions || dash}</TableCell>
                <TableCell className="text-right">
                  {choices.canFavorite && <HeartButton on={favorites.has(row.procedureId)} label={favorites.has(row.procedureId) ? "Remove from my favourites" : "Add to my favourites"} onClick={() => toggleFavorite(row.procedureId)} />}
                  <Button type="button" variant="ghost" size="icon-sm" disabled={!(index < savedCount ? can.edit : can.add)} aria-label={`Edit ${noun} ${index + 1}`} onClick={() => setEditing({ index, row: { ...row } })}>
                    <Pencil />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={!(index < savedCount ? can.edit : can.add)}
                    className="text-destructive hover:text-destructive"
                    aria-label={`Delete ${noun} ${index + 1}`}
                    onClick={() => {
                      remove(index);
                      notifyDeleted({ entity: `${noun} request`, name: nameOf(row.procedureId), verb: "removed" });
                    }}
                  >
                    <Trash2 />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {errors?.[errorKey]?.message && (
        <p role="alert" className="text-xs text-destructive">
          {errors[errorKey].message}
        </p>
      )}
      {errors?.[errorKey]?.root?.message && (
        <p role="alert" className="text-xs text-destructive">
          {errors[errorKey].root.message}
        </p>
      )}

      {editing && (
        <ProcedureDialog
          kind={kind}
          key={editing.index ?? "new"}
          initial={{ ...emptyProcedure(), ...editing.row }}
          isEdit={editing.index !== null}
          others={fields.filter((_, i) => i !== editing.index)}
          options={options}
          favorites={favorites}
          canFavorite={choices.canFavorite}
          onToggleFavorite={toggleFavorite}
          onSave={(row) => {
            const { id, ...clean } = row; // the field array's own key is not part of the line
            if (editing.index === null) append(clean);
            else update(editing.index, clean);
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
