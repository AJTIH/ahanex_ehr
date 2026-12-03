"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/common/searchable-select";
import { LABEL } from "./assessment-fields";

const NONE = "none";
const SEPARATOR = "; ";

// The saved text is the chosen medicines and the typed text joined by "; ". Names that are in the medicine list come back as chips, the rest
// as the free text.
function parse(text, known) {
  const parts = String(text ?? "").split(";").map((p) => p.trim()).filter(Boolean);
  return { list: parts.filter((p) => known.has(p)), free: parts.filter((p) => !known.has(p)).join(SEPARATOR) };
}
const serialize = (list, free) => [...list, free.trim()].filter(Boolean).join(SEPARATOR);

// The medicines the patient is allergic to: pick from the medicine master and Add, Remove any chosen one, and a free text box for a medicine
// that is not in the list. `value` / `onChange` carry the one text saved with the assessment.
//   medicines: [{ id, name }] the medicine master (active items)
export function MedicineAllergyField({ value, onChange, medicines, error }) {
  const known = new Set(medicines.map((m) => m.name));
  const initial = parse(value, known);
  const [list, setList] = useState(initial.list);
  const [free, setFree] = useState(initial.free);
  const [pick, setPick] = useState(NONE);
  const options = medicines.filter((m) => !list.includes(m.name)).map((m) => ({ value: m.name, label: m.name }));

  function commit(nextList, nextFree) {
    setList(nextList);
    setFree(nextFree);
    onChange(serialize(nextList, nextFree));
  }

  function add() {
    if (pick === NONE || list.includes(pick)) return;
    commit([...list, pick], free);
    setPick(NONE);
  }

  return (
    <div className="flex flex-col gap-3">
      <Field className="gap-1">
        <FieldLabel htmlFor="allergy-medicine-pick" className={LABEL}>Medicine name (from the medicine list)</FieldLabel>
        <div className="flex gap-2">
          <div className="flex-1">
            <SearchableSelect id="allergy-medicine-pick" value={pick} onValueChange={setPick} options={options} noneLabel="Choose a medicine" placeholder="Search the medicine list" />
          </div>
          <Button type="button" variant="outline" onClick={add} disabled={pick === NONE}>
            <Plus /> Add
          </Button>
        </div>
      </Field>

      {list.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Medicines the patient is allergic to">
          {list.map((name) => (
            <li key={name} className="flex items-center gap-1 rounded-md border border-destructive/40 dark:border-stone-100/50 bg-destructive/10 py-1 pr-1 pl-2.5 text-sm text-destructive dark:text-stone-100">
              {name}
              <Button type="button" variant="ghost" size="icon-sm" className="size-6 text-destructive hover:text-destructive dark:text-stone-100 dark:hover:text-stone-100" aria-label={`Remove ${name}`} onClick={() => commit(list.filter((n) => n !== name), free)}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <Field className="gap-1" data-invalid={Boolean(error)}>
        <FieldLabel htmlFor="allergy-medicine-free" className={LABEL}>Other medicine or notes (type if it is not in the list)</FieldLabel>
        <Input id="allergy-medicine-free" value={free} maxLength={200} autoComplete="off" placeholder="Medicine not in the list" aria-invalid={Boolean(error)} onChange={(e) => commit(list, e.target.value)} />
        {error && <p role="alert" className="text-xs text-destructive dark:text-stone-100">{error.message}</p>}
      </Field>
    </div>
  );
}
