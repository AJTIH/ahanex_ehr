import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";

// How a report value is shown. Money is text ("1250.5", possibly negative for a net refund); the sign is kept in front of the rupee sign.
export function formatMoney(value) {
  const s = String(value ?? "0");
  return s.startsWith("-") ? `−${formatRupees(s.slice(1))}` : formatRupees(s);
}

export const formatDate = (iso) => (iso ? iso.split("-").reverse().join("/") : "");

export function formatValue(type, value) {
  if (value === null || value === undefined || value === "") return "";
  if (type === "money") return formatMoney(value);
  if (type === "date") return formatDate(value);
  if (type === "int") return new Intl.NumberFormat("en-IN").format(Number(value));
  return String(value);
}
