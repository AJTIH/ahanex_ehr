"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

// Type the patient number (IP no or UHID) and the service entry opens on this same screen (?patient=). `initial` is the number now in the address bar.
// `inline` sits it inside another form (a form cannot hold a form): just the box, and Enter opens the patient.
export function ServiceLookup({ initial = "", children = null, inline = false, label = "Open" }) {
  const Wrapper = inline ? "div" : "form";
  const router = useRouter();
  const pathname = usePathname();
  const [value, setValue] = useState(initial);

  function go(next) {
    const number = next.trim();
    router.push(number ? `${pathname}?patient=${encodeURIComponent(number)}` : pathname);
  }

  return (
    <Wrapper
      role="search"
      className="flex flex-wrap items-end gap-2"
      onSubmit={
        inline
          ? undefined
          : (event) => {
              event.preventDefault();
              go(value);
            }
      }
      onKeyDown={
        inline
          ? (event) => {
              if (event.key !== "Enter" || event.target.tagName !== "INPUT") return;
              event.preventDefault();
              go(value);
            }
          : undefined
      }
    >
      <Field className="max-w-sm gap-1">
        <FieldLabel htmlFor="servicePatientNumber" className="text-xs">Patient number (IP no or UHID)</FieldLabel>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input id="servicePatientNumber" autoFocus autoComplete="off" maxLength={30} className="pl-8 font-mono" value={value} onChange={(e) => setValue(e.target.value)} placeholder="IP000001" />
        </div>
      </Field>
      {!inline && <Button type="submit">{label}</Button>}
      {children}
      {!inline && initial && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            setValue("");
            go("");
          }}
        >
          <X /> Back to the list
        </Button>
      )}
    </Wrapper>
  );
}
