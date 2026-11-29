// "300.00" -> "₹300.00", "12500.5" -> "₹12,500.50" (Indian digit grouping). For display only: amounts are kept as exact text everywhere else.
export function formatRupees(amount) {
  const [rupees, paise = "0"] = String(amount ?? "0").split(".");
  const grouped = new Intl.NumberFormat("en-IN").format(Number(rupees));
  return `₹${grouped}.${paise.padEnd(2, "0").slice(0, 2)}`;
}
