"use client";

import { useState, useTransition } from "react";
import { Search, UserRound, X } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { findPatientsForBillAction } from "../actions/bill-actions";

// Finds a registered patient by UHID, mobile number or name (the patient service checks the View right and the campus).
//   nested: the lookup sits inside another <form> (HTML does not allow a form in a form): it searches on Enter or on the button instead of submitting
//   selected: the chosen patient or null    onSelect(patient)    onClear()    noneHint: what to suggest when nobody is found
export function PatientLookup({ selected, onSelect, onClear, noneHint = "Use Direct billing.", searchAction = findPatientsForBillAction, nested = false }) {
  const [text, setText] = useState("");
  const [matches, setMatches] = useState([]);
  const [message, setMessage] = useState(null);
  const [pending, startTransition] = useTransition();

  function choose(p) {
    setMatches([]);
    setMessage(null);
    setText("");
    onSelect(p);
  }

  function search(event) {
    event?.preventDefault();
    const q = text.trim();
    if (!q) return;
    setMessage(null);
    setMatches([]);
    startTransition(async () => {
      try {
        const list = await unwrapAction(searchAction(q));
        if (list.length === 0) setMessage(`No patient found. Check the UHID. ${noneHint}`);
        else if (list.length === 1 && list[0].uhid.toLowerCase() === q.toLowerCase()) choose(list[0]); // an exact UHID loads at once
        else setMatches(list);
      } catch (error) {
        setMessage(error?.message ?? "The search failed. Try again.");
      }
    });
  }

  // A plain form, or a div when the lookup is already inside a form.
  const Wrapper = nested ? "div" : "form";

  if (selected) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-h-8 rounded-lg border bg-muted/40 px-3 py-0.5 text-sm">
        <UserRound className="size-4 text-primary" />
        <span className="font-mono">{selected.uhid}</span>
        <span className="font-medium">{selected.fullName}</span>
        <span className="text-muted-foreground">{selected.mobileNo}</span>
        <Button type="button" variant="ghost" size="sm" className="ml-auto h-6" onClick={onClear}>
          <X />
          Change
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Wrapper onSubmit={search} className="flex flex-col gap-2 sm:flex-row" role="search">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Enter UHID, mobile number or name, then press Enter"
            aria-label="Find the patient"
            className="pl-8"
            autoComplete="off"
            onKeyDown={nested ? (e) => { if (e.key === "Enter") { e.preventDefault(); search(); } } : undefined}
          />
        </div>
        <Button type={nested ? "button" : "submit"} onClick={nested ? () => search() : undefined} disabled={pending || !text.trim()}>
          {pending ? "Searching..." : "Find patient"}
        </Button>
      </Wrapper>
      {message && (
        <p role="status" className="text-sm text-muted-foreground">
          {message}
        </p>
      )}
      {matches.length > 0 && (
        <ul className="flex flex-col divide-y rounded-md border" aria-label="Matching patients">
          {matches.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => choose(p)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-left text-sm hover:bg-muted">
                <span className="font-mono">{p.uhid}</span>
                <span className="font-medium">{p.fullName}</span>
                <span className="text-muted-foreground">{p.mobileNo}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
