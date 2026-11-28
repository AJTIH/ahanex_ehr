"use client";

// Design-preview shell: a role switcher plus the widgets of the chosen role. Pure presentation of
// the static data in constants/role-dashboards.js — no fetching, no authorization.

import { AlertTriangle, BedDouble, CheckSquare, Clock, FileText, IndianRupee, ListChecks, Server, ShieldCheck, TrendingUp, Users, Wrench, CalendarDays } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useState } from "react";
import { ROLE_DASHBOARDS, ROLE_ORDER } from "../constants/role-dashboards";
import { BarsWidget, DonutWidget, TrendWidget } from "./dashboard-charts";

// Tailwind needs the full class names, so each tone lists its classes literally.
const TONES = {
  blue: { bar: "bg-chart-1", chip: "bg-chart-1/15 text-chart-1" },
  green: { bar: "bg-chart-2", chip: "bg-chart-2/15 text-chart-2" },
  orange: { bar: "bg-chart-3", chip: "bg-chart-3/15 text-chart-3" },
  sky: { bar: "bg-chart-4", chip: "bg-chart-4/15 text-chart-4" },
};

const ICONS = {
  tasks: ListChecks, alert: AlertTriangle, approval: CheckSquare, document: FileText, users: Users, clock: Clock,
  leave: CalendarDays, trend: TrendingUp, money: IndianRupee, bed: BedDouble, shield: ShieldCheck, server: Server, wrench: Wrench,
};

const STATUS_VARIANT = { "In progress": "secondary", Open: "outline", Overdue: "destructive" };
const TAG_VARIANT = { Pending: "outline", Approved: "secondary", Returned: "destructive", Security: "destructive", Renewal: "outline", Licence: "outline" };

function Figure({ label, value, note, icon, tone }) {
  const colors = TONES[tone];
  const Icon = ICONS[icon];
  return (
    <div className="relative flex flex-col gap-0.5 overflow-hidden rounded-lg border bg-card p-4 pl-5">
      <span className={`absolute inset-y-0 left-0 w-1 ${colors.bar}`} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className={`flex size-7 flex-none items-center justify-center rounded-md ${colors.chip}`}>
          <Icon className="size-4" />
        </span>
      </div>
      <span className="font-mono text-2xl font-semibold">{value}</span>
      <span className="text-xs text-muted-foreground">{note}</span>
    </div>
  );
}

function Meters({ items }) {
  return (
    <ul className="flex flex-col gap-3">
      {items.map((m) => (
        <li key={m.label} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span>{m.label}</span>
            <span className="font-mono text-xs text-muted-foreground">{m.max === 100 ? `${m.value}%` : `${m.value} / ${m.max}`}</span>
          </div>
          <Progress value={(m.value / m.max) * 100} className={m.tone === "orange" ? "[&>div]:bg-chart-3" : undefined} />
          <span className="text-xs text-muted-foreground">{m.note}</span>
        </li>
      ))}
    </ul>
  );
}

function DataTable({ columns, rows }) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {columns.map((c) => (
            <TableHead key={c.key} className="text-muted-foreground">{c.label}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, i) => (
          <TableRow key={i}>
            {columns.map((c) => (
              <TableCell key={c.key} className={c.mono ? "font-mono" : "tabular-nums"}>
                {c.badge ? <Badge variant={STATUS_VARIANT[row[c.key]] ?? "outline"}>{row[c.key]}</Badge> : row[c.key]}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Feed({ items }) {
  return (
    <ul className="flex flex-col divide-y">
      {items.map((it) => (
        <li key={it.title} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
          <div className="min-w-0">
            <p className="text-sm">{it.title}</p>
            <p className="text-xs text-muted-foreground">{it.meta}</p>
          </div>
          <Badge variant={TAG_VARIANT[it.tag] ?? "secondary"} className="flex-none">{it.tag}</Badge>
        </li>
      ))}
    </ul>
  );
}

function WidgetBody({ w }) {
  switch (w.kind) {
    case "trend": return <TrendWidget data={w.data} series={w.series} />;
    case "bars": return <BarsWidget data={w.data} series={w.series} layout={w.layout} stacked={w.stacked} />;
    case "donut": return <DonutWidget data={w.data} />;
    case "meters": return <Meters items={w.items} />;
    case "table": return <DataTable columns={w.columns} rows={w.rows} />;
    case "feed": return <Feed items={w.items} />;
    default: return null;
  }
}

export function RoleDashboard() {
  const [role, setRole] = useState("employee");
  const d = ROLE_DASHBOARDS[role];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Tabs value={role} onValueChange={setRole}>
          <TabsList className="h-auto flex-wrap justify-start">
            {ROLE_ORDER.map((key) => (
              <TabsTrigger key={key} value={key}>{ROLE_DASHBOARDS[key].label}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {d.kpis.map((k) => (
          <Figure key={k.label} {...k} />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {d.widgets.map((w) => (
          <Card key={w.id} className={w.span === 2 ? "lg:col-span-2" : undefined}>
            <CardHeader>
              <CardTitle>{w.title}</CardTitle>
              <CardDescription>{w.description}</CardDescription>
            </CardHeader>
            <CardContent>
              <WidgetBody w={w} />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
