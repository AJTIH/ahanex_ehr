"use client";

import { useRouter } from "next/navigation";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ALL = "all";

// The store filter of the Stock page: every store, or one. It sets ?store=<id> on `path`; the page reads it.
//   stores: stockService.storeOptions()   current: the chosen store id or null
export function StoreFilter({ stores, current, path }) {
  const router = useRouter();
  function choose(value) {
    router.push(value === ALL ? path : `${path}?store=${value}`);
  }
  return (
    <Field className="gap-1 sm:max-w-xs">
      <FieldLabel htmlFor="stockStore" className="text-xs">Store</FieldLabel>
      <Select value={current ? String(current) : ALL} onValueChange={choose}>
        <SelectTrigger id="stockStore" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All stores</SelectItem>
          {stores.map((s) => (
            <SelectItem key={s.id} value={String(s.id)}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
