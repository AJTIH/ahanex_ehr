import { PrintFacts, PrintSheet } from "@/components/common/print-sheet";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";

const dmy = (iso) => (iso ? iso.split("T")[0].split("-").reverse().join("/") : "");
const dateTime = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const hasMoney = (v) => Number(v) > 0;
const MODE = { CASH: "Cash", UPI: "UPI", CARD: "Card" };

// One printable money document: a procedure bill or a pharmacy sale, with its payments (the receipts) and, when cancelled, its credit note and
// refunds. Both kinds are mapped to the same shape by their page, so the layout, the totals and the wording live in one place.
//   doc: {
//     campusName, title, number, date, backHref, backLabel,
//     party: [[label, value], ...]                       who it is for
//     lines: [{ name, detail, quantity, rate, amount, discount, net, discountReason }]     detail = a second small line (code, batch, expiry)
//     totals: { gross, lineDiscount, billDiscount, billDiscountReason, cgst, sgst, total, paid, refunded, balance }
//             optional (a pharmacy sale with returns): returned = credit given by sale returns, refunded = money already given back
//     payments: [{ receiptNo, at, mode, reference, amount }]    refunds: [{ at, mode, reference, amount }]
//     cancelled: null | { creditNoteNo, at, reason }
//   }
export function CommercialDocument({ doc }) {
  const t = doc.totals;
  const anyDiscount = doc.lines.some((l) => hasMoney(l.discount));
  return (
    <PrintSheet campusName={doc.campusName} title={doc.title} number={doc.number} dateText={dmy(doc.date)} backHref={doc.backHref} backLabel={doc.backLabel} status={doc.cancelled ? "Cancelled" : null} canPrint={doc.canPrint !== false}>
      <PrintFacts facts={doc.party} />

      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground uppercase">
            <th className="w-8 py-1.5 pr-2 font-medium">#</th>
            <th className="py-1.5 pr-2 font-medium">Description</th>
            <th className="w-14 py-1.5 pr-2 text-right font-medium">Qty</th>
            <th className="w-24 py-1.5 pr-2 text-right font-medium">Rate</th>
            <th className="w-24 py-1.5 pr-2 text-right font-medium">Amount</th>
            {anyDiscount && <th className="w-24 py-1.5 pr-2 text-right font-medium">Discount</th>}
            {anyDiscount && <th className="w-24 py-1.5 text-right font-medium">Net</th>}
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={i} className="border-b align-top">
              <td className="py-1.5 pr-2 tabular-nums text-muted-foreground">{i + 1}</td>
              <td className="py-1.5 pr-2">
                <span className="font-medium">{l.name}</span>
                {l.detail && <span className="block text-xs text-muted-foreground">{l.detail}</span>}
                {hasMoney(l.discount) && l.discountReason && <span className="block text-xs text-muted-foreground">Discount: {l.discountReason}</span>}
              </td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{l.quantity}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.rate)}</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{formatRupees(l.amount)}</td>
              {anyDiscount && <td className="py-1.5 pr-2 text-right tabular-nums">{hasMoney(l.discount) ? `−${formatRupees(l.discount)}` : "—"}</td>}
              {anyDiscount && <td className="py-1.5 text-right tabular-nums">{formatRupees(l.net)}</td>}
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="ml-auto flex w-full max-w-xs flex-col gap-1 text-sm">
        <Row label="Subtotal" value={formatRupees(t.gross)} />
        {hasMoney(t.lineDiscount) && <Row label="Line discounts" value={`−${formatRupees(t.lineDiscount)}`} />}
        {hasMoney(t.billDiscount) && <Row label={`Discount${t.billDiscountReason ? ` (${t.billDiscountReason})` : ""}`} value={`−${formatRupees(t.billDiscount)}`} />}
        {hasMoney(t.cgst) && <Row label="CGST" value={`+${formatRupees(t.cgst)}`} />}
        {hasMoney(t.sgst) && <Row label="SGST" value={`+${formatRupees(t.sgst)}`} />}
        <Row label="Total" value={formatRupees(t.total)} strong />
        {!doc.cancelled && hasMoney(t.returned) && <Row label="Returned (credit notes)" value={`−${formatRupees(t.returned)}`} />}
        <Row label="Paid" value={formatRupees(t.paid)} />
        {!doc.cancelled && hasMoney(t.returned) && hasMoney(t.refunded) && <Row label="Refunded" value={formatRupees(t.refunded)} />}
        {!doc.cancelled && hasMoney(t.balance) && <Row label="Balance due" value={formatRupees(t.balance)} strong />}
      </dl>

      {doc.payments.length > 0 && (
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Payments received</h2>
          <table className="w-full border-collapse text-sm">
            <tbody>
              {doc.payments.map((p) => (
                <tr key={p.receiptNo} className="border-b">
                  <td className="py-1 pr-2 font-mono text-xs">{p.receiptNo}</td>
                  <td className="py-1 pr-2 text-muted-foreground">{dateTime(p.at)}</td>
                  <td className="py-1 pr-2">
                    {MODE[p.mode] ?? p.mode}
                    {p.reference ? ` · ${p.reference}` : ""}
                  </td>
                  <td className="py-1 text-right tabular-nums">{formatRupees(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {!doc.cancelled && doc.refunds.length > 0 && (
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">Refunds given</h2>
          <ul className="text-sm">
            {doc.refunds.map((r, i) => (
              <li key={i}>
                Refunded {formatRupees(r.amount)} on {dateTime(r.at)} by {MODE[r.mode] ?? r.mode}
                {r.reference ? ` · ${r.reference}` : ""}
              </li>
            ))}
            {hasMoney(t.refundDue) && <li className="text-muted-foreground">Still due: {formatRupees(t.refundDue)}</li>}
          </ul>
        </section>
      )}

      {doc.cancelled && (
        <section className="flex flex-col gap-1 rounded-md border border-destructive/40 p-3 text-sm">
          <h2 className="font-semibold text-destructive">Credit note {doc.cancelled.creditNoteNo}</h2>
          <p>
            Issued {dateTime(doc.cancelled.at)} for {formatRupees(t.total)}. Reason: {doc.cancelled.reason}
          </p>
          {doc.refunds.length === 0 ? (
            <p className="text-muted-foreground">{hasMoney(t.paid) ? `Refund of ${formatRupees(t.paid)} is still due.` : "Nothing had been paid."}</p>
          ) : (
            <ul>
              {doc.refunds.map((r, i) => (
                <li key={i}>
                  Refunded {formatRupees(r.amount)} on {dateTime(r.at)} by {MODE[r.mode] ?? r.mode}
                  {r.reference ? ` · ${r.reference}` : ""}
                </li>
              ))}
              {hasMoney(t.refundDue) && <li className="text-muted-foreground">Still due: {formatRupees(t.refundDue)}</li>}
            </ul>
          )}
        </section>
      )}
    </PrintSheet>
  );
}

function Row({ label, value, strong = false }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "border-t pt-1 text-base font-semibold" : ""}`}>
      <dt className={strong ? "" : "text-muted-foreground"}>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
