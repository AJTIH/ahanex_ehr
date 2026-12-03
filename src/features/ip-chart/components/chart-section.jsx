"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FALL_RISK_LABELS } from "@/features/assessment/constants/assessment-constants";
import { ageBand, vitalFlag } from "@/features/assessment/rules/assessment-rules";
import { CHART_SECTIONS, fieldOf, labelOf } from "../constants/chart-sections";
import { ChartEntryDialog, CloseEntryDialog } from "./chart-entry-dialog";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const day = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const dmy = (iso) => iso.split("-").reverse().join("/");
const dash = <span className="text-muted-foreground">—</span>;

function Cell({ section, name, entry, band }) {
  const value = entry[name];
  const f = fieldOf(section, name);
  if (value === null || value === undefined || value === "") return dash;
  if (name === "riskLevel") {
    return <Badge variant="outline" className={`border-transparent ${value === "HIGH" ? "bg-destructive/15 text-destructive dark:text-stone-100" : value === "MODERATE" ? "bg-chart-3/20 text-chart-3" : "bg-chart-2/15 text-chart-2"}`}>{FALL_RISK_LABELS[value] ?? value}</Badge>;
  }
  if (f?.type === "boolean") return value ? "Yes" : dash;
  if (f?.type === "select") return f.options.find((o) => o.value === value)?.label ?? value;
  if (f?.type === "date") return dmy(value);
  if (f?.type === "textarea") return <span className="block max-w-md whitespace-pre-wrap">{value}</span>;
  if (f?.type === "integer" || f?.type === "decimal") {
    const flag = section.key === "vitals" ? vitalFlag(name, value, band) : null;
    return flag ? <span className="rounded bg-destructive px-1 font-semibold text-white tabular-nums">{value} {flag === "HIGH" ? "↑" : "↓"}</span> : <span className="tabular-nums">{value}</span>;
  }
  return value;
}

// Per day (the clinic's calendar day): what went in, what came out, and the balance, in millilitres.
function FluidBalance({ entries }) {
  const days = useMemo(() => {
    const byDay = new Map();
    for (const e of entries) {
      const d = day(e.recordedAt);
      const row = byDay.get(d) ?? { day: d, inMl: 0, outMl: 0 };
      if (e.direction === "IN") row.inMl += e.amountMl;
      else row.outMl += e.amountMl;
      byDay.set(d, row);
    }
    return [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 7);
  }, [entries]);
  if (days.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {days.map((d) => (
        <div key={d.day} className="flex flex-col rounded-md border bg-muted/30 px-3 py-1.5 text-xs">
          <span className="font-medium">{dmy(d.day)}</span>
          <span>In {d.inMl} ml · Out {d.outMl} ml</span>
          <span className={`font-semibold tabular-nums ${d.inMl - d.outMl < 0 ? "text-chart-3" : "text-chart-2"}`}>Balance {d.inMl - d.outMl > 0 ? "+" : ""}{d.inMl - d.outMl} ml</span>
        </div>
      ))}
    </div>
  );
}

// One section of the chart: its entries newest first, "Add" for those who may, "End / Resolve" on open entries of a closable section.
//   sectionKey: a key of CHART_SECTIONS    entries: the section's entries    canAdd    admission: { id, ipNo }    ageYears: for the vital-sign limits
export function ChartSection({ sectionKey, entries, canAdd, admission, ageYears, today }) {
  const section = CHART_SECTIONS[sectionKey];
  const [adding, setAdding] = useState(false);
  const [closing, setClosing] = useState(null);
  const band = ageBand(ageYears);
  const columns = section.list;

  return (
    <section id={`sec-${section.key}`} className="scroll-mt-24">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>{section.title}</CardTitle>
          {entries.length > 0 && <Badge variant="secondary">{entries.length}</Badge>}
          {canAdd && (
            <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => setAdding(true)}>
              <Plus /> Add {section.noun}
            </Button>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {section.key === "intakeOutput" && <FluidBalance entries={entries} />}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                {columns.map((c) => (
                  <TableHead key={c}>{labelOf(section, c)}</TableHead>
                ))}
                <TableHead>By</TableHead>
                {section.closable && <TableHead className="w-28" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.length === 0 && (
                <TableRow>
                  <TableCell colSpan={columns.length + (section.closable ? 3 : 2)} className="py-6 text-center text-muted-foreground">
                    Nothing recorded yet.
                  </TableCell>
                </TableRow>
              )}
              {entries.map((e) => (
                <TableRow key={e.id} className={section.closable && e.closedAt ? "text-muted-foreground" : undefined}>
                  <TableCell className="text-xs whitespace-nowrap">{when(e.recordedAt)}</TableCell>
                  {columns.map((c) => (
                    <TableCell key={c}>
                      <Cell section={section} name={c} entry={e} band={band} />
                    </TableCell>
                  ))}
                  <TableCell className="text-xs">
                    {e.doctorName ?? e.byName}
                  </TableCell>
                  {section.closable && (
                    <TableCell>
                      {e.closedAt ? (
                        <span className="text-xs">
                          {section.closable.doneLabel} {when(e.closedAt)}
                          {e.closeNote ? ` · ${e.closeNote}` : ""}
                        </span>
                      ) : (
                        canAdd && (
                          <Button type="button" variant="ghost" size="sm" onClick={() => setClosing(e)}>
                            {section.closable.label}
                          </Button>
                        )
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {adding && <ChartEntryDialog section={section} admission={admission} today={today} onClose={() => setAdding(false)} />}
      {closing && <CloseEntryDialog section={section} admission={admission} entry={closing} onClose={() => setClosing(null)} />}
    </section>
  );
}
