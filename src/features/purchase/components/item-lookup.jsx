"use client";

import { useMemo } from "react";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { UNITS } from "@/features/inventory/constants/inventory-constants";

// The item chooser: type to search by code or name. Under it the chosen item's unit, HSN and last cost are shown.
//   items: [{ id, code, name, unit, hsnCode, lastCost }]   value: the id as text, or ""   onValueChange(text)
export function ItemLookup({ id = "poItem", items, value, onValueChange }) {
  const options = useMemo(() => items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` })), [items]);
  const item = items.find((i) => String(i.id) === value) ?? null;
  return (
    <div className="flex flex-col gap-1">
      <SearchableSelect id={id} value={value} onValueChange={onValueChange} options={options} placeholder="Type an item code or name" />
      {item && (
        <p className="text-[11px] text-muted-foreground">
          Unit {UNITS[item.unit] ?? item.unit} · HSN {item.hsnCode ?? "not set"} · last cost {item.lastCost ? formatRupees(item.lastCost) : "none yet"}
        </p>
      )}
    </div>
  );
}
