"use client";

import { gstStateName } from "@/constants/gst-states";
import { useMemo } from "react";
import { SearchableSelect } from "@/components/common/searchable-select";

// The supplier chooser: type to search by code or name; each row shows the code, name, GSTIN and state code. A supplier with no state code is
// marked (the purchase order cannot be worked out until it is set).
//   suppliers: [{ id, code, name, gstin, stateCode }]   value: the id as text, or ""   onValueChange(text)
export function SupplierLookup({ id = "poSupplier", suppliers, value, onValueChange, disabled }) {
  const options = useMemo(
    () => suppliers.map((s) => ({ value: String(s.id), label: `${s.code} · ${s.name} · ${s.gstin ?? "no GSTIN"} · ${s.stateCode ? (gstStateName(s.stateCode) ?? `state ${s.stateCode}`) : "state not set"}` })),
    [suppliers],
  );
  return <SearchableSelect id={id} value={value} onValueChange={onValueChange} options={options} placeholder="Type a supplier code or name" disabled={disabled} />;
}
