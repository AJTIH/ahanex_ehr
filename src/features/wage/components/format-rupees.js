// Display only: the DECIMAL string the server sent, written as rupees with Indian digit grouping (1,23,456.50). Nothing is added up or compared here;
// every total is made in integer cents on the server (payLineRules).
const FORMAT = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatRupees = (amount) => FORMAT.format(Number(amount));
