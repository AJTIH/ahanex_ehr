"use client";

import { useRouter } from "next/navigation";
import { holidaysHref } from "@/features/holiday/constants/holiday-constants";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";

// Filters the list to one institution (shows its holidays and the ones that apply to every institution); the choice lives in the address
// (?organizationId=), next to the year. With six or more choices the repo's Select is a type-to-filter field whose choices are buttons.
export function HolidayInstitutionSelect({ year, organizationId = null, organizations }) {
  const router = useRouter();
  const value = organizationId ? String(organizationId) : ALL;
  return (
    <Field orientation="horizontal" className="w-auto items-center gap-2">
      <FieldLabel htmlFor="holiday-institution" className="text-xs">Institution</FieldLabel>
      <Select value={value} onValueChange={(next) => router.replace(holidaysHref({ year, organizationId: next === ALL ? null : next }))}>
        <SelectTrigger id="holiday-institution" className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All institutions</SelectItem>
          {organizations.map((o) => (
            <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
