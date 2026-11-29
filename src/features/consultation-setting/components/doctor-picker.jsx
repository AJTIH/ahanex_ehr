"use client";

import { useRouter } from "next/navigation";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Chooses the doctor whose schedule is shown: the choice goes in the URL, so the page is a server query and can be bookmarked.
// doctors: [{ id, name, hasSchedule }]. basePath: the settings page.
export function DoctorPicker({ doctors, selectedId, basePath }) {
  const router = useRouter();
  return (
    <Field className="max-w-sm gap-1">
      <FieldLabel htmlFor="schedule-doctor" className="text-xs">Doctor</FieldLabel>
      <Select value={selectedId ? String(selectedId) : ""} onValueChange={(id) => router.push(`${basePath}?tab=schedule&doctor=${id}`)}>
        <SelectTrigger id="schedule-doctor" className="w-full">
          <SelectValue placeholder="Choose a doctor" />
        </SelectTrigger>
        <SelectContent>
          {doctors.map((d) => (
            <SelectItem key={d.id} value={String(d.id)}>
              {d.name}
              {d.hasSchedule ? "" : " — no schedule yet"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
