"use client";

import { useState, useTransition } from "react";
import { Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchableSelect } from "@/components/common/searchable-select";
import { addPrescriptionMasterAction } from "../actions/consultation-actions";
import { calculateQuantity, describeQuantity, joinSteps, splitSteps } from "../rules/prescription-quantity";

const LABEL = "text-xs";
const OTHER = "none"; // SearchableSelect's "none" row = typed by hand
export const emptyRx = () => ({ itemId: "", medicineName: "", dose: "", frequency: "", duration: "", quantity: "", instructions: "" });
const dash = <span className="text-muted-foreground">—</span>;

// A value picked from a master list (stored as its text) or typed when the list has no match.
function MasterTextField({ id, label, value, onChange, names, placeholder }) {
  const [typing, setTyping] = useState(false);
  const inList = names.includes(value);
  const showInput = typing || (value !== "" && !inList);
  return (
    <Field className="gap-1">
      <FieldLabel htmlFor={id} className={LABEL}>{label}</FieldLabel>
      <SearchableSelect
        id={id}
        value={showInput ? OTHER : inList ? value : ""}
        onValueChange={(v) => {
          if (v === OTHER) {
            setTyping(true);
            onChange("");
          } else {
            setTyping(false);
            onChange(v);
          }
        }}
        noneLabel="Other (type it)"
        options={names.map((n) => ({ value: n, label: n }))}
        placeholder={placeholder}
      />
      {showInput && <Input aria-label={`${label} (typed)`} maxLength={50} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

// One medicine: add or edit, in a dialog. Nothing is changed in the prescription until "Save medicine".
function MedicineDialog({ open, onOpenChange, initial, isEdit, itemOptions, dosageNames, frequencyNames, perDayOf, onSave }) {
  const [row, setRow] = useState(initial);
  const [error, setError] = useState(null);
  const [qtyManual, setQtyManual] = useState(false); // the doctor typed the quantity: stop calculating it
  const [qtyAuto, setQtyAuto] = useState(false); // the quantity shown was calculated
  const set = (key) => (value) => setRow((r) => ({ ...r, [key]: value }));
  // Dose, frequency and duration also work out the quantity (frequency x days), until the doctor types one.
  const [steps, setSteps] = useState(() => splitSteps(initial.frequency, initial.duration)); // [{ frequency, duration }]: "1-0-1 for 3 days, then 1-0-0 for 5 days"
  const apply = (next) => {
    const q = qtyManual ? null : calculateQuantity(next, perDayOf);
    if (q !== null) setQtyAuto(true);
    setRow(q === null ? next : { ...next, quantity: String(q) });
  };
  const setCalc = (key) => (value) => apply({ ...row, [key]: value });
  const changeSteps = (next) => {
    setSteps(next);
    apply({ ...row, frequency: joinSteps(next.map((x) => x.frequency)), duration: joinSteps(next.map((x) => x.duration)) });
  };
  const setStep = (index, key) => (value) => changeSteps(steps.map((x, i) => (i === index ? { ...x, [key]: value } : x)));
  const calcText = describeQuantity(row, perDayOf); // the sum behind the quantity, shown under the box
  const picked = Boolean(row.itemId);

  function save() {
    if (!picked && !row.medicineName.trim()) return setError("Choose the medicine or type its name.");
    if (row.quantity !== "" && !/^\d+$/.test(String(row.quantity).trim())) return setError("Enter the quantity as a whole number.");
    setError(null);
    onSave({ ...row, medicineName: picked ? row.medicineName : row.medicineName.trim() });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit medicine" : "Add medicine"}</DialogTitle>
          <DialogDescription>Pick a medicine from the stock list, or choose &ldquo;Other&rdquo; and type its name.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-3 gap-y-3 sm:grid-cols-2">
          <Field className="gap-1">
            <FieldLabel htmlFor="rx-item" className={LABEL}>Medicine</FieldLabel>
            <SearchableSelect
              id="rx-item"
              value={picked ? row.itemId : OTHER}
              onValueChange={(v) => setRow((r) => ({ ...r, itemId: v === OTHER ? "" : v }))}
              noneLabel="Other (type the name)"
              options={itemOptions}
              placeholder="Search the stock list"
            />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="rx-name" className={LABEL}>Name (if not in the list)</FieldLabel>
            <Input id="rx-name" maxLength={150} autoComplete="off" disabled={picked} value={row.medicineName} onChange={(e) => set("medicineName")(e.target.value)} />
          </Field>
          <MasterTextField id="rx-dose" label="Dose" value={row.dose} onChange={setCalc("dose")} names={dosageNames} placeholder="Choose the dose" />
          <div className="flex flex-col gap-2 sm:col-span-2">
            <div className="flex items-center justify-between">
              <span className={`${LABEL} font-medium`}>Schedule</span>
              <Button type="button" variant="outline" size="sm" disabled={steps.length >= 5} onClick={() => changeSteps([...steps, { frequency: "", duration: "" }])}>
                <Plus /> Then another frequency
              </Button>
            </div>
            {steps.map((step, index) => (
              <div key={index} className="grid items-end gap-x-3 gap-y-2 rounded-md border bg-muted/20 p-2 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
                <MasterTextField id={`rx-freq-${index}`} label={index === 0 ? "Frequency" : `Then (step ${index + 1})`} value={step.frequency} onChange={setStep(index, "frequency")} names={frequencyNames} placeholder="Choose the frequency" />
                <Field className="gap-1">
                  <FieldLabel htmlFor={`rx-dur-${index}`} className={LABEL}>{steps.length > 1 ? "For" : "Duration"}</FieldLabel>
                  <Input id={`rx-dur-${index}`} maxLength={50} placeholder="5 days, 2 weeks" autoComplete="off" value={step.duration} onChange={(e) => setStep(index, "duration")(e.target.value)} />
                </Field>
                {steps.length > 1 ? (
                  <Button type="button" variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" aria-label={`Remove step ${index + 1}`} onClick={() => changeSteps(steps.filter((_, i) => i !== index))}>
                    <Trash2 />
                  </Button>
                ) : (
                  <span />
                )}
              </div>
            ))}
          </div>
          <Field className="gap-1">
            <FieldLabel htmlFor="rx-qty" className={LABEL}>Quantity</FieldLabel>
            <Input id="rx-qty" inputMode="numeric" autoComplete="off" value={row.quantity}
              onChange={(e) => {
                setQtyManual(true);
                setQtyAuto(false);
                set("quantity")(e.target.value);
              }}
            />
            {calcText && (
              <FieldDescription className="text-xs">
                {qtyAuto ? "Calculated: " : "Would be: "}
                <span className="font-medium tabular-nums">{calcText}</span>
                {qtyAuto ? ". Type a number to change it." : ""}
              </FieldDescription>
            )}
          </Field>
          <Field className="gap-1 sm:col-span-2">
            <FieldLabel htmlFor="rx-ins" className={LABEL}>Instructions</FieldLabel>
            <Input id="rx-ins" maxLength={250} placeholder="After food" autoComplete="off" value={row.instructions} onChange={(e) => set("instructions")(e.target.value)} />
          </Field>
        </div>
        {error && <FieldError className="text-xs">{error}</FieldError>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" onClick={save}>Save medicine</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Adds a missing dosage or frequency to the Clinic masters from the consultation screen.
function AddMasterDialog({ open, onOpenChange, canAddDosage, canAddFrequency, onAdded }) {
  const [kind, setKind] = useState(canAddDosage ? "dosages" : "frequencies");
  const [name, setName] = useState("");
  const [perDay, setPerDay] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const singular = kind === "dosages" ? "dosage" : "frequency";

  function submit(event) {
    event.preventDefault();
    if (!name.trim()) return setError("Enter a name.");
    const amount = perDay.trim() === "" ? null : Number(perDay.trim().replace(",", "."));
    if (kind === "frequencies" && amount !== null && (!Number.isFinite(amount) || amount <= 0 || amount > 99.99)) return setError("Enter the quantity per day as a number above 0, for example 1.5.");
    setError(null);
    startTransition(async () => {
      try {
        const created = await unwrapAction(addPrescriptionMasterAction(kind, name.trim(), kind === "frequencies" ? amount : null));
        onAdded(kind, created);
        notifySaved({ entity: singular, name: created.name, isEdit: false });
        setName("");
        setPerDay("");
        onOpenChange(false);
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError(`Couldn't add the ${singular}`, message);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <DialogHeader>
            <DialogTitle>Add a dosage or frequency</DialogTitle>
            <DialogDescription>It is added to the Clinic masters and can be picked on every prescription.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            {canAddDosage && <Button type="button" size="sm" variant={kind === "dosages" ? "default" : "outline"} onClick={() => setKind("dosages")}>Dosage</Button>}
            {canAddFrequency && <Button type="button" size="sm" variant={kind === "frequencies" ? "default" : "outline"} onClick={() => setKind("frequencies")}>Frequency</Button>}
          </div>
          <Field className="gap-1">
            <FieldLabel htmlFor="master-name" className={LABEL}>{kind === "dosages" ? "Dosage (for example 500 mg)" : "Frequency (for example 1-0-1)"}</FieldLabel>
            <Input id="master-name" maxLength={150} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          {kind === "frequencies" && (
            <Field className="gap-1">
              <FieldLabel htmlFor="master-perday" className={LABEL}>Quantity per day</FieldLabel>
              <Input id="master-perday" inputMode="decimal" placeholder="1.5" autoComplete="off" value={perDay} onChange={(e) => setPerDay(e.target.value)} />
              <FieldDescription className="text-xs">Units one day takes: 1-0-1 = 2, 1-0-1/2 = 1.5, 1/2-1/2-1/2 = 1.5. Used to work out the quantity. Leave empty for SOS.</FieldDescription>
            </Field>
          )}
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Adding..." : `Add ${singular}`}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The prescription as a table: one row per medicine with Edit and Delete, "Add medicine" opens the dialog, and the small icon at the top right adds
// a missing dosage or frequency.
//   fields / append / update / remove: the field array of the consultation form    masters: consultationService.prescriptionMasters()
//   can: { add, edit } the page-wise rights; a line already saved (the first `savedCount`) needs Edit, a line added since needs Add
export function PrescriptionTable({ fields, append, update, remove, errors, items, masters, can = { add: true, edit: true }, savedCount = 0 }) {
  const [dosages, setDosages] = useState(masters.dosages);
  const [frequencies, setFrequencies] = useState(masters.frequencies);
  const [editing, setEditing] = useState(null); // { index | null, row }
  const [masterOpen, setMasterOpen] = useState(false);
  const itemOptions = items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` }));
  const canAddMaster = masters.canAddDosage || masters.canAddFrequency;

  function onAdded(kind, created) {
    const add = (list) => [...list, created].sort((a, b) => a.name.localeCompare(b.name));
    if (kind === "dosages") setDosages(add);
    else setFrequencies(add);
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <p className="text-sm text-muted-foreground">{fields.length === 0 ? "No medicines prescribed." : `${fields.length} ${fields.length === 1 ? "medicine" : "medicines"}`}</p>
        <div className="ml-auto flex items-center gap-1.5">
          {canAddMaster && (
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Add a dosage or frequency" title="Add a dosage or frequency" onClick={() => setMasterOpen(true)}>
              <Settings2 />
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" disabled={fields.length >= 30 || !can.add} onClick={() => setEditing({ index: null, row: emptyRx() })}>
            <Plus /> Add medicine
          </Button>
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-8">#</TableHead>
            <TableHead>Medicine</TableHead>
            <TableHead>Dose</TableHead>
            <TableHead>Frequency</TableHead>
            <TableHead>Duration</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="max-lg:hidden">Instructions</TableHead>
            <TableHead className="w-24 text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {fields.length === 0 && (
            <TableRow>
              <TableCell colSpan={8} className="py-6 text-center text-muted-foreground">
                No medicines yet. Use &ldquo;Add medicine&rdquo;.
              </TableCell>
            </TableRow>
          )}
          {fields.map((row, index) => {
            const rowErr = errors?.prescriptions?.[index];
            const name = row.medicineName || items.find((i) => String(i.id) === row.itemId)?.name || "";
            return (
              <TableRow key={row.id} data-invalid={Boolean(rowErr)} className={rowErr ? "bg-destructive/5" : undefined}>
                <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                <TableCell className="font-medium">
                  {name || dash}
                  {rowErr && <span role="alert" className="block text-xs font-normal text-destructive">{rowErr.medicineName?.message ?? rowErr.quantity?.message ?? rowErr.message ?? "Check this line."}</span>}
                </TableCell>
                <TableCell>{row.dose || dash}</TableCell>
                <TableCell>{row.frequency || dash}</TableCell>
                <TableCell>{row.duration || dash}</TableCell>
                <TableCell className="text-right tabular-nums">{row.quantity || dash}</TableCell>
                <TableCell className="max-lg:hidden">{row.instructions || dash}</TableCell>
                <TableCell className="text-right">
                  <Button type="button" variant="ghost" size="icon-sm" disabled={!(index < savedCount ? can.edit : can.add)} aria-label={`Edit medicine ${index + 1}`} onClick={() => setEditing({ index, row: { ...row } })}>
                    <Pencil />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={!(index < savedCount ? can.edit : can.add)}
                    className="text-destructive hover:text-destructive"
                    aria-label={`Delete medicine ${index + 1}`}
                    onClick={() => {
                      remove(index);
                      notifyDeleted({ entity: "medicine", name: name || undefined, verb: "removed" });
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
      {errors?.prescriptions?.message && (
        <p role="alert" className="text-xs text-destructive">
          {errors.prescriptions.message}
        </p>
      )}

      {editing && (
        <MedicineDialog
          key={editing.index ?? "new"}
          open
          onOpenChange={(open) => !open && setEditing(null)}
          initial={{ ...emptyRx(), ...editing.row }}
          isEdit={editing.index !== null}
          itemOptions={itemOptions}
          dosageNames={dosages.map((d) => d.name)}
          frequencyNames={frequencies.map((f) => f.name)}
          perDayOf={(name) => frequencies.find((f) => f.name === name)?.qtyPerDay ?? null}
          onSave={(row) => {
            const { id, ...clean } = row; // the field array's own key is not part of the line
            if (editing.index === null) append(clean);
            else update(editing.index, clean);
          }}
        />
      )}
      {canAddMaster && <AddMasterDialog open={masterOpen} onOpenChange={setMasterOpen} canAddDosage={masters.canAddDosage} canAddFrequency={masters.canAddFrequency} onAdded={onAdded} />}
    </>
  );
}
