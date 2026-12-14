"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifyWithAction } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { UNITS } from "@/features/inventory/constants/inventory-constants";
import { createReorderPurchaseOrdersAction } from "../actions/purchase-actions";
import { paths } from "../constants/purchase-constants";
import { buildReorderGroups, reorderRowIssue } from "../rules/reorder-groups";

// The list is cut by the repository at this many rows.
export const REORDER_LIST_CAP = 500;

// Create purchase orders from the reorder list: the items of a store that are below their reorder level (stock plus open orders). Tick the
// items, change the quantity, choose the supplier (the item's preferred supplier is filled in; an item without one must be given one), and
// "Create purchase orders" makes ONE DRAFT order per supplier. Nothing here changes stock.
//   options: purchaseOrderService.formOptions { suppliers, stores }     data: reorderService.suggestions { store: { id, name }, rows }
export function ReorderScreen({ options, data }) {
  const online = useOnlineStatus();
  const router = useRouter();
  // The default of a row: not chosen, the suggested quantity, the preferred supplier only when it is still a supplier in use (an inactive one is not offered).
  const defaultFor = (r) => ({ checked: false, quantity: String(r.suggestedQuantity), supplierId: r.preferredSupplier && options.suppliers.some((x) => x.id === r.preferredSupplier.id) ? String(r.preferredSupplier.id) : "" });
  const [state, setState] = useState({}); // only what the user changed; a row not in it (a new one after a refresh) reads its default
  const stateOf = (r) => state[r.itemId] ?? defaultFor(r);
  const [ordered, setOrdered] = useState(() => new Set()); // items already made into draft orders by this screen: their rows are taken off
  const [created, setCreated] = useState(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID()); // one per attempt: kept when a try fails
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);

  const rows = data.rows.filter((r) => !ordered.has(r.itemId));
  const supplierOptions = useMemo(() => options.suppliers.map((s) => ({ value: String(s.id), label: `${s.code} · ${s.name}` })), [options.suppliers]);
  const supplierName = (id) => options.suppliers.find((s) => String(s.id) === String(id))?.name ?? "";

  const set = (itemId, patch) => {
    setState((s) => ({ ...s, [itemId]: { ...(s[itemId] ?? defaultFor(data.rows.find((r) => r.itemId === itemId))), ...patch } }));
    setSubmitError(null);
  };

  const issueOf = (r) => reorderRowIssue(stateOf(r), r);
  const chosen = rows.filter((r) => stateOf(r).checked);
  const problems = chosen.filter((r) => issueOf(r));
  const { groups } = buildReorderGroups(chosen.map((r) => ({ itemId: r.itemId, quantity: stateOf(r).quantity, supplierId: stateOf(r).supplierId })));
  const cannotCreate = pending || !online || chosen.length === 0 || problems.length > 0;
  const orderable = rows.filter((r) => r.lastCost && r.defaultGstRate); // the rows a draft can be priced for (a missing supplier can be chosen)
  const allTicked = orderable.length > 0 && orderable.every((r) => stateOf(r).checked);

  function create() {
    setSubmitError(null);
    startTransition(async () => {
      try {
        const result = await unwrapAction(createReorderPurchaseOrdersAction({ departmentId: data.store.id, groups, requestId }));
        setCreated(result.orders);
        setOrdered((current) => new Set([...current, ...chosen.map((r) => r.itemId)]));
        setRequestId(crypto.randomUUID());
        notifyWithAction({ title: "Draft purchase orders created", description: result.orders.map((o) => o.poNo).join(", ") });
        router.refresh();
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't create the purchase orders", message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3 text-xs md:[&_input]:text-xs [&_td]:text-xs [&_th]:text-xs">
      <SavingOverlay show={pending} />

      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Create purchase orders from reorder</h1>
      </header>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Store</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <Field className="w-full gap-1 sm:w-80">
            <FieldLabel htmlFor="reorderStore" className="text-[11px]">Store</FieldLabel>
            <Select value={String(data.store.id)} onValueChange={(value) => router.push(`${paths.reorder}?store=${value}`)}>
              <SelectTrigger id="reorderStore" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.stores.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </CardContent>
      </Card>

      {data.rows.length >= REORDER_LIST_CAP && (
        <Alert>
          <AlertDescription>The list shows the first {REORDER_LIST_CAP} items (by name); more are below their level. Order these, then reload for the rest.</AlertDescription>
        </Alert>
      )}

      {created && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Draft purchase orders created</CardTitle>
          </CardHeader>
          <CardContent>
            <ul aria-label="Created purchase orders" className="flex flex-col divide-y text-sm">
              {created.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <Link href={`${paths.orders}/${o.id}`} className="font-mono text-xs font-medium hover:underline">
                    {o.poNo}
                  </Link>
                  <span>{o.supplierName}</span>
                  <span className="text-muted-foreground">
                    {o.lineCount} {o.lineCount === 1 ? "item" : "items"}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Items to order</CardTitle>
          <span className="ml-auto text-[11px] text-muted-foreground">
            {rows.length} {rows.length === 1 ? "item" : "items"} · {chosen.length} chosen
          </span>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">
                  <Checkbox
                    aria-label="Choose every item that can be ordered"
                    checked={allTicked}
                    disabled={orderable.length === 0}
                    onCheckedChange={(value) => setState((s) => ({ ...s, ...Object.fromEntries(orderable.map((r) => [r.itemId, { ...stateOf(r), checked: value === true }])) }))}
                  />
                </TableHead>
                <TableHead className="min-w-40">Item</TableHead>
                <TableHead className="w-16 text-right">Level</TableHead>
                <TableHead className="w-16 text-right">On hand</TableHead>
                <TableHead className="w-16 text-right">On order</TableHead>
                <TableHead className="w-16 text-right">Short</TableHead>
                <TableHead className="w-24 text-right">Order qty</TableHead>
                <TableHead className="min-w-56">Supplier</TableHead>
                <TableHead className="w-24 text-right max-md:hidden">Last rate</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                    Nothing is below its reorder level in this store.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => {
                const s = stateOf(r);
                const issue = s.checked ? issueOf(r) : null;
                return [
                  <TableRow key={r.itemId} className={issue ? "border-b-0" : undefined}>
                    <TableCell>
                      <Checkbox aria-label={`Choose ${r.name}`} checked={s.checked} onCheckedChange={(value) => set(r.itemId, { checked: value === true })} />
                    </TableCell>
                    <TableCell>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">{r.name}</span>
                        <span className="truncate font-mono text-xs text-muted-foreground">
                          {r.code} · {UNITS[r.unit] ?? r.unit}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.reorderLevel}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.onHand}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.openOrdered}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{r.shortfall}</TableCell>
                    <TableCell>
                      <Input aria-label={`Order quantity of ${r.name}`} inputMode="numeric" className="h-8 w-24 text-right" maxLength={7} value={s.quantity} onChange={(e) => set(r.itemId, { quantity: e.target.value.replace(/\D/g, "") })} />
                    </TableCell>
                    <TableCell>
                      <SearchableSelect
                        id={`reorderSupplier${r.itemId}`}
                        aria-label={`Supplier of ${r.name}`}
                        value={s.supplierId}
                        onValueChange={(value) => set(r.itemId, { supplierId: value })}
                        options={supplierOptions}
                        placeholder={r.preferredSupplier ? r.preferredSupplier.name : "Choose a supplier"}
                        aria-invalid={!s.supplierId || undefined}
                      />
                      {!s.supplierId && <span className="mt-0.5 block text-[11px] text-destructive">No supplier yet</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums max-md:hidden">{r.lastCost ? formatRupees(r.lastCost) : <span className="text-muted-foreground">none</span>}</TableCell>
                  </TableRow>,
                  issue && (
                    <TableRow key={`${r.itemId}-issue`}>
                      <TableCell />
                      <TableCell colSpan={8} className="pt-0">
                        <p role="alert" className="text-xs text-destructive">
                          {r.name}: {issue}
                        </p>
                      </TableCell>
                    </TableRow>
                  ),
                ];
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {chosen.length > 0 && problems.length === 0 && (
        <p className="text-sm text-muted-foreground" aria-label="What will be created">
          {groups.length} draft {groups.length === 1 ? "order" : "orders"} will be made, one for each supplier: {groups.map((g) => `${supplierName(g.supplierId)} (${g.lines.length} ${g.lines.length === 1 ? "item" : "items"})`).join(", ")}.
        </p>
      )}
      {submitError && (
        <p role="alert" className="text-sm text-destructive">
          {submitError}
        </p>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
        <Button type="button" onClick={create} disabled={cannotCreate}>
          <FilePlus2 />
          {pending ? "Saving..." : "Create purchase orders"}
        </Button>
        {problems.length > 0 && <span className="text-sm text-muted-foreground">{problems.length} chosen {problems.length === 1 ? "item needs" : "items need"} attention first.</span>}
      </div>
    </div>
  );
}
