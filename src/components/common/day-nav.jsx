import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

// "YYYY-MM-DD" moved by whole days (pure calendar arithmetic, no time zone involved).
function shift(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// dd-Month-yyyy, e.g. 02-December-2026
const label = (date) => {
  const month = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long" }).format(new Date(`${date}T00:00:00Z`));
  return `${date.slice(8, 10)}-${month}-${date.slice(0, 4)}`;
};

// Previous day / date / next day for a day-based queue, kept in ?date=. Today is the default (no ?date=).
export function DayNav({ basePath, date, today, size }) {
  const href = (d) => {
    const query = new URLSearchParams();
    if (d !== today) query.set("date", d);
    if (size) query.set("size", String(size));
    const text = query.toString();
    return text ? `${basePath}?${text}` : basePath;
  };

  return (
    <nav aria-label="Visit date" className="flex items-center gap-1">
      <Button asChild variant="outline" size="icon-sm" aria-label="Previous day">
        <Link href={href(shift(date, -1))}>
          <ChevronLeft />
        </Link>
      </Button>
      <span className="min-w-48 text-center text-sm font-medium tabular-nums">
        {date === today ? "Today" : label(date)}
      </span>
      <Button asChild variant="outline" size="icon-sm" aria-label="Next day">
        <Link href={href(shift(date, 1))}>
          <ChevronRight />
        </Link>
      </Button>
    </nav>
  );
}
