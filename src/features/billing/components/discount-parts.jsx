"use client";

import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { normalizeAmount } from "@/features/consultation-fee/rules/fee-rules";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { DISCOUNT_TYPES, toPaise } from "../rules/bill-rules";

// The discount pieces of the billing and pharmacy screens: reading a typed discount, the type select and the totals block with the bill discount.
export const NONE = "NONE";

// Reads a discount typed as (type, value, reason). Returns { discount, reason, error }: discount is null for "no discount".
export function readDiscount(type, value, reason) {
  if (type === NONE) return { discount: null, reason: null, error: null };
  const normalized = normalizeAmount(value);
  if (normalized === null || toPaise(normalized) <= 0) return { discount: null, reason: null, error: "Enter the discount, above 0." };
  if (type === "PERCENT" && toPaise(normalized) > 10000) return { discount: null, reason: null, error: "A percentage cannot be above 100." };
  if (!String(reason ?? "").trim()) return { discount: null, reason: null, error: "Give a reason for the discount." };
  return { discount: { type, value: normalized }, reason: String(reason).trim(), error: null };
}

// "10%" or "₹50.00"
export const describeDiscount = (discount) => (!discount ? "" : discount.type === "PERCENT" ? `${Number(discount.value)}%` : formatRupees(discount.value));

export function DiscountTypeSelect({ id, value, onValueChange, className }) {
  return (
    <Select value={value} onValueChange={onValueChange}>
      <SelectTrigger id={id} className={className} aria-label="Discount type">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>No discount</SelectItem>
        {Object.values(DISCOUNT_TYPES).map((t) => (
          <SelectItem key={t.value} value={t.value}>
            {t.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// The whole-bill discount (type, value, reason), shown under the added procedures; only for users with the discount right.
export function BillDiscountFields({ canDiscount, billDiscount, onBillDiscount, error }) {
  if (!canDiscount) return null;
  return (
    <div className="grid gap-x-3 gap-y-2 border-t pt-3 sm:grid-cols-[10rem_8rem_1fr]">
      <Field className="gap-1">
        <FieldLabel htmlFor="billDiscountType" className="text-[11px]">Bill discount</FieldLabel>
        <DiscountTypeSelect id="billDiscountType" value={billDiscount.type} onValueChange={(type) => onBillDiscount((d) => ({ ...d, type }))} className="w-full" />
      </Field>
      {billDiscount.type !== NONE && (
        <>
          <Field className="gap-1">
            <FieldLabel htmlFor="billDiscountValue" className="text-[11px]">{billDiscount.type === "PERCENT" ? "Discount (%)" : "Discount (₹)"}</FieldLabel>
            <Input id="billDiscountValue" inputMode="decimal" value={billDiscount.value} onChange={(e) => onBillDiscount((d) => ({ ...d, value: e.target.value }))} autoComplete="off" />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="billDiscountReason" className="text-[11px] after:ml-0.5 after:text-destructive after:content-['*']">Reason for the bill discount</FieldLabel>
            <Input id="billDiscountReason" value={billDiscount.reason} maxLength={150} onChange={(e) => onBillDiscount((d) => ({ ...d, reason: e.target.value }))} autoComplete="off" />
          </Field>
          {error && (
            <p role="alert" className="text-xs text-destructive sm:col-span-3">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  );
}

// Amount card: subtotal, the discounts and the amount payable.
//   tax: optional, computeSaleTax() of the pharmacy sale: CGST and SGST are added and the payable amount includes them
export function Totals({ worked, tax = null, sticky = true }) {
  return (
    <Card size="sm" className={sticky ? "lg:sticky lg:top-3" : undefined}>
      <CardHeader className="border-b">
        <CardTitle className="text-sm">Amount and discount</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-1 text-xs">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{tax ? "Gross amount" : "Subtotal"}</dt>
            <dd className="tabular-nums">{formatRupees(worked.gross)}</dd>
          </div>
          {toPaise(worked.lineDiscountTotal) > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Line discounts</dt>
              <dd className="tabular-nums text-chart-3">−{formatRupees(worked.lineDiscountTotal)}</dd>
            </div>
          )}
          {toPaise(worked.billDiscount) > 0 && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Bill discount</dt>
              <dd className="tabular-nums text-chart-3">−{formatRupees(worked.billDiscount)}</dd>
            </div>
          )}
          {tax && (
            <>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">CGST</dt>
                <dd className="tabular-nums">+{formatRupees(tax.cgstTotal)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">SGST</dt>
                <dd className="tabular-nums">+{formatRupees(tax.sgstTotal)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Total GST</dt>
                <dd className="tabular-nums">+{formatRupees(tax.taxTotal)}</dd>
              </div>
            </>
          )}
          <div className="flex justify-between gap-3 border-t pt-1.5 text-sm font-semibold">
            <dt>{tax ? "Net amount" : "Total payable"}</dt>
            <dd className="tabular-nums">{formatRupees(tax ? tax.payable : worked.total)}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}
