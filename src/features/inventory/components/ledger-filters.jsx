"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/common/searchable-select";
import { paths } from "../constants/inventory-constants";

// The ledger's filter bar: one item (or all) and a date range. It sets the query string; the page reads it.
//   items: [{ id, code, name }]   current: { itemId, from, to }
export function LedgerFilters({ items, current }) {
  const router = useRouter();
  const [itemId, setItemId] = useState(current.itemId ? String(current.itemId) : "none");
  const [from, setFrom] = useState(current.from);
  const [to, setTo] = useState(current.to);

  function apply(event) {
    event.preventDefault();
    const query = new URLSearchParams();
    if (itemId !== "none") query.set("itemId", itemId);
    if (from) query.set("from", from);
    if (to) query.set("to", to);
    router.push(`${paths.ledger}?${query.toString()}`);
  }

  return (
    <form onSubmit={apply} className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_10rem_10rem_auto] lg:items-end">
      <Field className="gap-1">
        <FieldLabel htmlFor="ledgerItem" className="text-xs">Item</FieldLabel>
        <SearchableSelect
          id="ledgerItem"
          value={itemId}
          onValueChange={setItemId}
          noneLabel="All items"
          options={items.map((i) => ({ value: String(i.id), label: `${i.name} (${i.code})` }))}
          placeholder="All items"
        />
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="ledgerFrom" className="text-xs">From</FieldLabel>
        <Input id="ledgerFrom" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <Field className="gap-1">
        <FieldLabel htmlFor="ledgerTo" className="text-xs">To</FieldLabel>
        <Input id="ledgerTo" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
      </Field>
      <Button type="submit">Show</Button>
    </form>
  );
}
