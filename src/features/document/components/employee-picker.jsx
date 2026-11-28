"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { searchDocumentEmployeesAction } from "../actions/document-actions";

// Picks one employee by typing part of the name or number. The search runs on the server (HRM -> Employees), a few
// matches at a time; nothing lists every employee in the browser.
//   value     { id, name, employeeNo, department } or null
//   onChange  called with the chosen employee, or null when cleared
export function EmployeePicker({ id, value, onChange, disabled = false, invalid = false, placeholder = "Search by name or number" }) {
  const [text, setText] = useState("");
  const [results, setResults] = useState(null); // null = nothing searched yet
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const latest = useRef(0);

  useEffect(() => {
    const q = text.trim();
    if (q.length < 2) return undefined;
    // Wait for a pause in typing, and ignore an answer that arrives after a newer question.
    const ticket = ++latest.current;
    const timer = setTimeout(async () => {
      setSearching(true);
      setError(null);
      try {
        const found = await unwrapAction(searchDocumentEmployeesAction(q));
        if (ticket === latest.current) setResults(found);
      } catch (searchError) {
        if (ticket === latest.current) setError(searchError?.message ?? "The search failed. Try again.");
      } finally {
        if (ticket === latest.current) setSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [text]);

  if (value) {
    return (
      <div className="flex min-h-9 items-center gap-2 rounded-md border bg-muted/30 py-1 pl-3 pr-1">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{value.name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {value.employeeNo}
            {value.department ? ` · ${value.department}` : ""}
            {value.active === false ? " · has left" : ""}
          </span>
        </span>
        {!disabled && (
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Clear ${value.name}`} onClick={() => onChange(null)}>
            <X />
          </Button>
        )}
      </div>
    );
  }

  const q = text.trim();
  return (
    <div className="flex flex-col gap-1">
      <div className="relative">
        <Input
          id={id}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (event.target.value.trim().length < 2) {
              latest.current += 1; // an answer still on its way belongs to text that is gone
              setResults(null);
            }
          }}
          placeholder={placeholder}
          disabled={disabled}
          autoComplete="off"
          aria-invalid={invalid}
        />
        {searching && <Loader2 className="absolute right-2 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden="true" />}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {q.length >= 2 && results && (
        <ul aria-label="Matching employees" className="flex max-h-48 flex-col overflow-y-auto rounded-md border p-1">
          {results.length === 0 ? (
            <li className="px-2 py-1.5 text-xs text-muted-foreground">No active employee matches. Add the person in HRM → Employees first.</li>
          ) : (
            results.map((employee) => (
              <li key={employee.id}>
                <button
                  type="button"
                  className="flex w-full flex-col rounded px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    onChange(employee);
                    setText("");
                    setResults(null);
                  }}
                >
                  <span className="font-medium">{employee.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {employee.employeeNo}
                    {employee.department ? ` · ${employee.department}` : ""}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
