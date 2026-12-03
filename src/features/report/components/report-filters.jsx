"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { reportsPath } from "../constants/report-constants";

// The date range of a report and the download. Showing sets the query string (the page reads it); Download is a plain link to the export
// endpoint for the same range, which checks the export right itself.   reportKey, from, to, canExport
export function ReportFilters({ reportKey, from, to, canExport, basePath = reportsPath, exportBase = "/api/reports" }) {
  const router = useRouter();
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);

  function show(event) {
    event.preventDefault();
    const query = new URLSearchParams();
    if (start) query.set("from", start);
    if (end) query.set("to", end);
    router.push(`${basePath}/${reportKey}?${query.toString()}`);
  }

  return (
    <form onSubmit={show} className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <Field className="w-40 gap-1">
        <FieldLabel htmlFor="reportFrom" className="text-xs">From</FieldLabel>
        <Input id="reportFrom" type="date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} />
      </Field>
      <Field className="w-40 gap-1">
        <FieldLabel htmlFor="reportTo" className="text-xs">To</FieldLabel>
        <Input id="reportTo" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
      </Field>
      <Button type="submit">Show</Button>
      {canExport && (
        <Button asChild variant="outline">
          <a href={`${exportBase}/${reportKey}/export?from=${from ?? ""}&to=${to ?? ""}`} download>
            <Download /> Download CSV
          </a>
        </Button>
      )}
    </form>
  );
}
