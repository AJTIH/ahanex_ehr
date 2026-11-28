"use client";

import { useRouter } from "next/navigation";
import { holidaysHref, yearOptions } from "@/features/holiday/constants/holiday-constants";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

// Picks the year of the list; the year lives in the address (?year=) so the page is server-rendered for it. The institution filter is kept.
export function HolidayYearSelect({ year, organizationId = null }) {
  const router = useRouter();
  return (
    <Field orientation="horizontal" className="w-auto items-center gap-2">
      <FieldLabel htmlFor="holiday-year" className="text-xs">Year</FieldLabel>
      <Select value={String(year)} onValueChange={(value) => router.replace(holidaysHref({ year: value, organizationId }))}>
        <SelectTrigger id="holiday-year" className="w-28">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {yearOptions(year).map((option) => (
            <SelectItem key={option} value={String(option)}>{option}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
