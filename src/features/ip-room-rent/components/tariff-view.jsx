"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SearchableSelect } from "@/components/common/searchable-select";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { addTariffAction } from "../actions/room-rent-actions";
import { ADDONS, LABELS, PAYERS } from "../constants/room-rent-constants";
import { resolveRate } from "../rules/rent-rules";

const dmy = (iso) => iso.split("-").reverse().join("/");
const BED_WIDE = "none"; // the value the searchable select gives for its "none" row

// Set a rate: of one head of a room type (for a payer, or for one bed of that type), or of an add-on.
function AddRateDialog({ beds, roomTypes, heads, today, onClose }) {
  const router = useRouter();
  const [kind, setKind] = useState("ROOM");
  const [roomTypeId, setRoomTypeId] = useState(roomTypes[0] ? String(roomTypes[0].id) : "");
  const [categoryId, setCategoryId] = useState("");
  const [addonCode, setAddonCode] = useState(ADDONS[0].value);
  const [bedId, setBedId] = useState(BED_WIDE);
  const [payer, setPayer] = useState("ALL");
  const [dayRate, setDayRate] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();
  const isRoom = kind === "ROOM";
  const bedOptions = beds.filter((b) => String(b.roomTypeId) === roomTypeId).map((b) => ({ value: String(b.id), label: b.label }));

  function submit(event) {
    event.preventDefault();
    setError(null);
    const payload = isRoom
      ? { kind, roomTypeId: Number(roomTypeId) || null, categoryId: Number(categoryId) || null, bedId: bedId !== BED_WIDE ? Number(bedId) : null, payer, dayRate: dayRate.trim(), hourlyRate: hourlyRate.trim(), effectiveFrom }
      : { kind, addonCode, payer, dayRate: dayRate.trim(), effectiveFrom };
    startTransition(async () => {
      try {
        await unwrapAction(addTariffAction(payload));
        notifySaved({ entity: "rate", name: `from ${dmy(effectiveFrom)}`, isEdit: false });
        onClose();
        router.refresh();
      } catch (e) {
        const message = e?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save the rate", message);
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>Set a rate</DialogTitle>
            <DialogDescription>A rate is never changed: a new rate starts from its date and the old one stays in the history. The base rates of a room type are also set on its own page.</DialogDescription>
          </DialogHeader>
          <Field className="gap-1">
            <FieldLabel htmlFor="rtKind" className="text-xs">Rate for</FieldLabel>
            <Select value={kind} onValueChange={setKind}>
              <SelectTrigger id="rtKind" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ROOM">A room type (a charge head)</SelectItem>
                <SelectItem value="ADDON">An add-on (extra bed, attendant bed, isolation)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {isRoom ? (
            <>
              <Field className="gap-1">
                <FieldLabel htmlFor="rtType" className="text-xs">Room type</FieldLabel>
                <SearchableSelect id="rtType" value={roomTypeId} onValueChange={(v) => { setRoomTypeId(v); setBedId(BED_WIDE); }} placeholder="Search the room types" options={roomTypes.map((t) => ({ value: String(t.id), label: t.name }))} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="rtHead" className="text-xs">Charge head</FieldLabel>
                <SearchableSelect id="rtHead" value={categoryId} onValueChange={setCategoryId} placeholder="Search the procedure categories" options={heads.map((h) => ({ value: String(h.id), label: `${h.groupName} · ${h.name}` }))} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="rtBed" className="text-xs">For</FieldLabel>
                <SearchableSelect id="rtBed" value={bedId} onValueChange={setBedId} noneLabel="The whole room type" options={bedOptions} placeholder="Or one bed (bed-wise rate)" />
                <FieldDescription className="text-xs">A bed&apos;s own rate overrides the room type rate for that bed.</FieldDescription>
              </Field>
            </>
          ) : (
            <Field className="gap-1">
              <FieldLabel htmlFor="rtAddon" className="text-xs">Add-on</FieldLabel>
              <Select value={addonCode} onValueChange={setAddonCode}>
                <SelectTrigger id="rtAddon" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ADDONS.map((a) => (
                    <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field className="gap-1">
            <FieldLabel htmlFor="rtPayer" className="text-xs">Whose rate</FieldLabel>
            <Select value={payer} onValueChange={setPayer}>
              <SelectTrigger id="rtPayer" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAYERS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className={`grid gap-3 ${isRoom ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            <Field className="gap-1">
              <FieldLabel htmlFor="rtRate" className="text-xs">Rate per day (₹)</FieldLabel>
              <Input id="rtRate" inputMode="decimal" autoComplete="off" value={dayRate} onChange={(e) => setDayRate(e.target.value)} />
            </Field>
            {isRoom && (
              <Field className="gap-1">
                <FieldLabel htmlFor="rtHourly" className="text-xs">Per hour (₹)</FieldLabel>
                <Input id="rtHourly" inputMode="decimal" autoComplete="off" value={hourlyRate} onChange={(e) => setHourlyRate(e.target.value)} placeholder="0" />
              </Field>
            )}
            <Field className="gap-1">
              <FieldLabel htmlFor="rtFrom" className="text-xs">From</FieldLabel>
              <Input id="rtFrom" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
            </Field>
          </div>
          {error && <FieldError className="text-xs">{error}</FieldError>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{pending ? "Saving..." : "Save rate"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// The room tariff: the rate in force today for each category and add-on (per payer, "All patients" is the fallback), the bed-wise rates, and every rate ever
// set with its date.
export function TariffView({ rows, beds, roomTypes, heads, today, canAdd }) {
  const [adding, setAdding] = useState(false);
  const current = useMemo(() => {
    const items = [...new Map(rows.map((r) => [r.itemCode, r.itemLabel])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    return items.map(([code, label]) => ({ item: { value: code, label }, byPayer: Object.fromEntries(PAYERS.map((p) => [p.value, resolveRate(rows.filter((r) => r.bedId == null), { itemCode: code, payer: p.value, onDate: today })])) }));
  }, [rows, today]);
  const bedRows = rows.filter((r) => r.bedId != null);

  return (
    <div className="flex flex-col gap-4">
      {canAdd && (
        <div>
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus /> Set a rate
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">In force today (per day)</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Room type · head / add-on</TableHead>
              {PAYERS.map((p) => (
                <TableHead key={p.value} className="text-right">{p.label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {current.length === 0 && (
              <TableRow>
                <TableCell colSpan={PAYERS.length + 1} className="py-8 text-center text-muted-foreground">
                  No rate is set yet. Without a rate, room rent cannot be worked out.
                </TableCell>
              </TableRow>
            )}
            {current.map(({ item, byPayer }) => (
              <TableRow key={item.value}>
                <TableCell className="font-medium">{item.label}</TableCell>
                {PAYERS.map((p) => (
                  <TableCell key={p.value} className="text-right tabular-nums">
                    {byPayer[p.value] ? formatRupees(byPayer[p.value].rate) : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-xs text-muted-foreground">A dash means that payer has no rate of its own: it is charged the &ldquo;All patients&rdquo; rate.</p>
      </div>

      {bedRows.length > 0 && (
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Bed-wise rates</h2>
          <ul className="flex flex-col divide-y rounded-md border text-sm">
            {bedRows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 px-3 py-1.5">
                <span className="font-medium">{r.bedLabel}</span>
                <span className="text-muted-foreground">{LABELS.payer[r.payer]}</span>
                <span className="tabular-nums">{formatRupees(r.rate)}</span>
                <span className="text-xs text-muted-foreground">from {dmy(r.effectiveFrom)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">History (every rate that was set)</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>From</TableHead>
              <TableHead>Item</TableHead>
              <TableHead>For</TableHead>
              <TableHead>Payer</TableHead>
              <TableHead className="text-right">Rate / day</TableHead>
              <TableHead className="text-right max-md:hidden">Per hour</TableHead>
              <TableHead className="max-md:hidden">Set by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...rows].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.id - a.id).map((r) => (
              <TableRow key={r.id}>
                <TableCell>{dmy(r.effectiveFrom)}</TableCell>
                <TableCell>{r.itemLabel}</TableCell>
                <TableCell>{r.bedLabel ?? "Whole room type"}</TableCell>
                <TableCell>{LABELS.payer[r.payer]}</TableCell>
                <TableCell className="text-right tabular-nums">{formatRupees(r.rate)}</TableCell>
                <TableCell className="text-right tabular-nums max-md:hidden">{r.hourlyRate && Number(r.hourlyRate) > 0 ? formatRupees(r.hourlyRate) : "—"}</TableCell>
                <TableCell className="text-xs max-md:hidden">{r.createdByName}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {adding && <AddRateDialog beds={beds} roomTypes={roomTypes} heads={heads} today={today} onClose={() => setAdding(false)} />}
    </div>
  );
}
