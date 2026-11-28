"use client";

import { useState, useTransition } from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { unwrapAction } from "@/lib/action-result";
import { searchLocalitiesAction } from "../actions/employee-actions";

const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// The "region" of an address: search a locality by name; choosing one fills the district, state, nation and PIN code (shown, never typed).
// value = the chosen { id, name, pincode, district, state, nation } or null; onPick(locality | null) tells the form.
export function LocalityPicker({ id, label, value, onPick, error, disabled = false }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(null);
  const [searchError, setSearchError] = useState(null);
  const [pending, startTransition] = useTransition();

  function search() {
    setSearchError(null);
    startTransition(async () => {
      try {
        setResults(await unwrapAction(searchLocalitiesAction(query)));
      } catch (caught) {
        setSearchError(caught?.message ?? "Search failed. Try again.");
      }
    });
  }

  function choose(locality) {
    setResults(null);
    setQuery("");
    onPick(locality);
  }

  return (
    <Field className="gap-1 sm:col-span-2" data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id} className={`text-xs ${REQUIRED}`}>{label}</FieldLabel>
      {value ? (
        <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
          <span className="min-w-0">
            <span className="font-medium">{value.name}</span>
            <span className="text-muted-foreground"> · {value.district} · {value.state} · {value.nation}{value.pincode ? ` · ${value.pincode}` : ""}</span>
          </span>
          {!disabled && (
            <Button type="button" variant="ghost" size="icon-sm" aria-label={`Clear the ${label.toLowerCase()}`} onClick={() => choose(null)}>
              <X />
            </Button>
          )}
        </div>
      ) : (
        <div className="flex gap-2">
          <Input
            id={id}
            value={query}
            disabled={disabled}
            aria-invalid={Boolean(error)}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                search();
              }
            }}
            placeholder="Type at least 2 letters of the area or post office"
          />
          <Button type="button" variant="outline" onClick={search} disabled={disabled || pending || query.trim().length < 2}>
            <Search />
            Search
          </Button>
        </div>
      )}
      {results && (
        <ul className="max-h-48 overflow-auto rounded-md border text-sm" role="listbox" aria-label={`${label} results`}>
          {results.length === 0 && <li className="px-3 py-2 text-muted-foreground">No region found.</li>}
          {results.map((row) => (
            <li key={row.id}>
              <button type="button" role="option" aria-selected="false" className="w-full px-3 py-2 text-left hover:bg-muted" onClick={() => choose(row)}>
                {row.name} <span className="text-muted-foreground">· {row.district} · {row.state}{row.pincode ? ` · ${row.pincode}` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {searchError && <p role="alert" className="text-xs text-destructive">{searchError}</p>}
      <FieldError className="text-xs" errors={[error]} />
    </Field>
  );
}
