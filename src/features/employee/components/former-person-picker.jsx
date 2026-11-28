"use client";

import { useState, useTransition } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { searchFormerPersonsAction } from "../actions/employee-actions";

// "This person worked here before": a search over people who left, so their file continues instead of a duplicate being
// created. onPick(person | null) tells the form which person (or none) it is; onName(name) offers their name.
export function FormerPersonPicker({ onPick, onName }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [picked, setPicked] = useState(null);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  function search() {
    setError(null);
    startTransition(async () => {
      try {
        setResults(await unwrapAction(searchFormerPersonsAction(query)));
      } catch (caught) {
        setError(caught?.message ?? "Search failed. Try again.");
      }
    });
  }

  function choose(person) {
    setPicked(person);
    setResults(null);
    onPick(person);
    onName?.(person?.name);
  }

  return (
    <Field className="gap-1 sm:col-span-2 lg:col-span-3">
      <FieldLabel htmlFor="formerPerson" className="text-xs">Worked here before?</FieldLabel>
      {picked ? (
        <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
          <span>
            {picked.name} · last Emp No {picked.lastEmpNo} · {STAGE_LABELS[picked.lastStage]} · left {picked.lastEndedOn}
          </span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Clear the chosen person" onClick={() => choose(null)}>
            <X />
          </Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Input
            id="formerPerson"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                search();
              }
            }}
            placeholder="Search by name or Emp No (optional)"
          />
          <Button type="button" variant="outline" onClick={search} disabled={pending || query.trim().length < 2}>
            <Search />
            Search
          </Button>
        </div>
      )}
      {results && results.length === 0 && <p role="status" className="text-xs text-muted-foreground">No one who left matches.</p>}
      {results && results.length > 0 && (
        <ul className="flex flex-col gap-1">
          {results.map((person) => (
            <li key={person.personId}>
              <Button type="button" variant="outline" className="h-auto w-full justify-start py-1.5 text-left text-sm font-normal" onClick={() => choose(person)}>
                {person.name} · last Emp No {person.lastEmpNo} · {STAGE_LABELS[person.lastStage]} · left {person.lastEndedOn}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <FieldDescription className="text-xs">
        Choose a person who left to continue their file. A trainee or apprentice who joins as Contract within the allowed gap continues the same employment; anyone else starts a new one.
      </FieldDescription>
    </Field>
  );
}
