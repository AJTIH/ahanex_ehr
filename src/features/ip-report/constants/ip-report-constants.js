// The reports of the IP module. `key` is the URL segment: /ip/reports/<key>. `range: true` = for a date range (from / to); false = as of now.
export const IP_REPORTS = {
  occupancy: {
    key: "occupancy",
    title: "Bed occupancy",
    description: "Beds by category as they are now: occupied, available and out of use.",
    range: false,
    totalsKeys: ["beds", "occupied", "available", "reserved", "cleaning", "outOfService"],
    columns: [
      { key: "category", label: "Bed category", type: "text" },
      { key: "beds", label: "Beds", type: "int" },
      { key: "occupied", label: "Occupied", type: "int" },
      { key: "available", label: "Available", type: "int" },
      { key: "reserved", label: "Reserved", type: "int" },
      { key: "cleaning", label: "Cleaning", type: "int" },
      { key: "outOfService", label: "Maintenance / blocked", type: "int" },
      { key: "percent", label: "Occupancy", type: "text" },
    ],
  },
  census: {
    key: "census",
    title: "Daily census",
    description: "For each day: admissions, discharges and the patients in a bed at the end of the day, against the beds in service now.",
    range: true,
    totalsKeys: ["admissions", "discharges"],
    columns: [
      { key: "day", label: "Date", type: "date" },
      { key: "admissions", label: "Admissions", type: "int" },
      { key: "discharges", label: "Discharges", type: "int" },
      { key: "inBed", label: "In bed at day end", type: "int" },
      { key: "beds", label: "Beds in service", type: "int" },
      { key: "percent", label: "Occupancy", type: "text" },
    ],
  },
  revenue: {
    key: "revenue",
    title: "IP revenue",
    description: "What was charged to inpatients in the period, by category (room rent, each service group, pharmacy, investigations), before and after item discounts.",
    range: true,
    totalsKeys: ["lines", "gross", "discount", "net"],
    columns: [
      { key: "category", label: "Category", type: "text" },
      { key: "lines", label: "Lines", type: "int" },
      { key: "gross", label: "Amount", type: "money" },
      { key: "discount", label: "Item discount", type: "money" },
      { key: "net", label: "Net", type: "money" },
    ],
  },
  statistics: {
    key: "statistics",
    title: "Patient statistics",
    description: "By department: admissions, discharges, deaths, patients who left against advice or absconded, and the average stay of those discharged.",
    range: true,
    totalsKeys: ["admissions", "discharges", "deaths", "leftEarly"],
    columns: [
      { key: "department", label: "Department", type: "text" },
      { key: "admissions", label: "Admissions", type: "int" },
      { key: "discharges", label: "Discharges", type: "int" },
      { key: "deaths", label: "Deaths", type: "int" },
      { key: "leftEarly", label: "LAMA / absconded", type: "int" },
      { key: "averageStay", label: "Average stay (days)", type: "text" },
    ],
  },
};
export const IP_REPORT_KEYS = Object.keys(IP_REPORTS);
export const getIpReport = (key) => (Object.hasOwn(IP_REPORTS, key) ? IP_REPORTS[key] : null);
export const ipReportsPath = "/ip/reports";
