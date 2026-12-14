"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

// The "Up to" date of the part bill: the bill counts everything through the end of that day. Changing it reloads the screen (?upTo=). `min` is the admission day,
// `max` today; a date outside them is put back by the server.
export function UpToDate({ patientNumber, value, min, max }) {
  const router = useRouter();
  const pathname = usePathname();
  const [date, setDate] = useState(value);

  function change(next) {
    setDate(next);
    if (!next || next < min || next > max) return;
    router.push(`${pathname}?patient=${encodeURIComponent(patientNumber)}&upTo=${next}`);
  }

  return (
    <Field className="w-44 gap-1">
      <FieldLabel htmlFor="partBillUpTo" className="text-xs">Charges up to</FieldLabel>
      <Input id="partBillUpTo" type="date" min={min} max={max} value={date} aria-describedby="partBillUpToHelp" onChange={(e) => change(e.target.value)} />
      <span id="partBillUpToHelp" className="sr-only">Counts everything through the end of this day.</span>
    </Field>
  );
}
