"use client";

import { useEffect, useState, useTransition } from "react";
import { UserRoundPlus } from "lucide-react";
import { getApplyOptionsAction, searchLeaveEmployeesAction } from "@/features/leave-application/actions/leave-application-actions";
import { LeaveApplySheet } from "@/features/leave-application/components/leave-apply-sheet";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

const DEBOUNCE_MS = 300;

// HR applying for leave on behalf of an employee (needs HR.LEAVE.APPLY; the server checks the right and the employee's scope on every call).
//   - without `employee`: the button opens a search (Emp No or name, inside HR's scope); choosing a person opens the apply sheet for them;
//   - with `employee` ({ employmentId, empNo, fullName }): the button goes straight to the sheet for that person (used from the Not applied list), with
//     `defaultFrom` as the first day.
// The sheet is the same one My leave uses, so the preview, the checks and the approval route are identical; the application is recorded as sent by HR.
export function ApplyForEmployee({ employee = null, defaultFrom = "", label = "Apply for an employee", variant = "outline", size = "default" }) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [options, setOptions] = useState(null); // what the sheet needs: { employee, types, today }
  const [text, setText] = useState("");
  const [found, setFound] = useState({ q: "", items: [], error: null });
  const [pending, startTransition] = useTransition();
  const query = text.trim();

  useEffect(() => {
    if (!searchOpen || query.length < 2) return undefined;
    let current = true;
    const handle = setTimeout(async () => {
      try {
        const items = await unwrapAction(searchLeaveEmployeesAction(query));
        if (current) setFound({ q: query, items, error: null });
      } catch (error) {
        if (current) setFound({ q: query, items: [], error: error?.message ?? "The search failed. Try again." });
      }
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(handle);
    };
  }, [query, searchOpen]);

  function choose(person) {
    startTransition(async () => {
      try {
        setOptions(await unwrapAction(getApplyOptionsAction(person.employmentId)));
        setSearchOpen(false);
        setSheetOpen(true);
      } catch (error) {
        notifyError("Couldn't open the application", error?.message ?? "Something went wrong. Try again.");
      }
    });
  }

  function onSheetOpenChange(next) {
    setSheetOpen(next);
    if (!next) setOptions(null);
  }

  const searched = query.length >= 2 && found.q === query;

  return (
    <>
      <Button type="button" variant={variant} size={size} disabled={pending} onClick={() => (employee ? choose(employee) : setSearchOpen(true))}>
        <UserRoundPlus />{pending && employee ? "Opening…" : label}
      </Button>

      <Dialog open={searchOpen} onOpenChange={(next) => { setSearchOpen(next); if (!next) { setText(""); setFound({ q: "", items: [], error: null }); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Apply for an employee</DialogTitle>
            <DialogDescription>Find the employee by Emp No or name. You can only choose people you are allowed to apply for.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="apply-for-search" className="text-xs">Emp No or name</FieldLabel>
            <Input id="apply-for-search" value={text} onChange={(e) => setText(e.target.value)} maxLength={60} autoComplete="off" autoFocus />
          </Field>
          <div aria-live="polite" className="min-h-16 text-sm">
            {query.length < 2 && <p className="text-muted-foreground">Type at least 2 characters.</p>}
            {searched && found.error && <p role="alert" className="text-destructive">{found.error}</p>}
            {searched && !found.error && found.items.length === 0 && <p className="text-muted-foreground">No employee found.</p>}
            {searched && found.items.length > 0 && (
              <ul className="flex max-h-72 flex-col gap-1 overflow-auto" aria-label="Employees found">
                {found.items.map((person) => (
                  <li key={person.employmentId}>
                    <Button type="button" variant="ghost" className="h-auto w-full justify-start gap-3 py-2 text-left" disabled={pending} onClick={() => choose(person)}>
                      <span className="font-medium tabular-nums">{person.empNo}</span>
                      <span>{person.fullName}</span>
                      {person.departmentName && <span className="text-xs text-muted-foreground">{person.departmentName}</span>}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {options && (
        <LeaveApplySheet
          key={`${options.employee.employmentId}:${defaultFrom}`}
          types={options.types}
          today={options.today}
          employee={options.employee}
          defaultFrom={defaultFrom}
          open={sheetOpen}
          onOpenChange={onSheetOpenChange}
          hideTrigger
        />
      )}
    </>
  );
}
