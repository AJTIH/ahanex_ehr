"use client";

import Link from "next/link";
import { FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/common/print-button";

// The switch between the two views of the Attendance report (Summary | Sheet) and the three ways out of the Sheet: Excel, PDF (files of the WHOLE
// selection, built on the server) and Print (what is on the screen). `query` is the current choice as a query string without `view`
// ('organization=3&department=1&month=2026-11'); `view` is "summary" or "sheet". Hidden when printing.
export function AttendanceSheetActions({ basePath = "/hr/attendance-report", query = "", view }) {
  const withQuery = (extra) => {
    const text = [query, extra].filter(Boolean).join("&");
    return text ? `?${text}` : "";
  };
  const file = (format) => `/api/attendance/sheet?format=${format}${query ? `&${query}` : ""}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
      <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label="Report view">
        <Button asChild size="sm" variant={view === "summary" ? "secondary" : "ghost"} aria-current={view === "summary" ? "page" : undefined}>
          <Link href={`${basePath}${withQuery("")}`}>Summary</Link>
        </Button>
        <Button asChild size="sm" variant={view === "sheet" ? "secondary" : "ghost"} aria-current={view === "sheet" ? "page" : undefined}>
          <Link href={`${basePath}${withQuery("view=sheet")}`}>Sheet</Link>
        </Button>
      </div>
      {view === "sheet" && (
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <a href={file("xlsx")} download>
              <FileSpreadsheet />
              Excel
            </a>
          </Button>
          <Button asChild variant="outline" size="sm">
            <a href={file("pdf")} download>
              <FileText />
              PDF
            </a>
          </Button>
          <PrintButton />
        </div>
      )}
    </div>
  );
}
