"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceArea, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { TREND_METRICS } from "../constants/assessment-constants";
import { bmi, vitalRange } from "../rules/assessment-rules";
import { ChipRadio, LABEL } from "./assessment-fields";

const dm = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7);
const toNum = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const COLORS = ["var(--chart-1)", "var(--chart-2)"];

// A trend line of one measure over the patient's earlier assessments plus this one as typed ("Now"), with the normal range shaded.
//   history: assessmentService.get().vitalHistory    current: the form's values    band: "adult" | "child"
export function VitalTrends({ history, current, band }) {
  const [metricKey, setMetricKey] = useState("bmi");
  const metric = TREND_METRICS.find((m) => m.key === metricKey);

  const points = history.map((h) => ({ label: dm(h.date), bmi: bmi(h.weightKg, h.heightCm), ...h }));
  const now = {
    label: "Now",
    bmi: bmi(current.weightKg, current.heightCm),
    ...Object.fromEntries(["temperatureC", "pulse", "respRate", "bpSystolic", "bpDiastolic", "spo2", "heightCm", "weightKg", "rbsMgDl"].map((k) => [k, toNum(current[k])])),
  };
  const data = [...points, now].map((p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, k === "label" || k === "date" || k === "visitNo" ? v : toNum(v)])));
  const withValue = data.filter((d) => metric.lines.some(([k]) => d[k] !== null && d[k] !== undefined));
  const range = metric.range ? vitalRange(metric.range, band) : null;
  const config = Object.fromEntries(metric.lines.map(([k, label], i) => [k, { label, color: COLORS[i] ?? COLORS[0] }]));

  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <span className={`${LABEL} font-medium`}>Trend over visits</span>
      <ChipRadio value={metricKey} onChange={setMetricKey} label="Measure" options={TREND_METRICS.map((m) => ({ value: m.key, label: m.label }))} />
      {withValue.length < 2 ? (
        <p className="text-sm text-muted-foreground">A trend shows once {metric.label.toLowerCase()} has been recorded on at least two visits (this one counts as you type).</p>
      ) : (
        <ChartContainer config={config} className="aspect-auto h-56 w-full">
          <LineChart data={data} margin={{ left: 4, right: 12, top: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} />
            <YAxis tickLine={false} axisLine={false} width={40} domain={["auto", "auto"]} unit="" />
            {range && range.low != null && range.high != null && <ReferenceArea y1={range.low} y2={range.high} fill="var(--chart-2)" fillOpacity={0.12} />}
            <ChartTooltip content={<ChartTooltipContent />} />
            {metric.lines.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
            {metric.lines.map(([k], i) => (
              <Line key={k} dataKey={k} type="monotone" stroke={COLORS[i] ?? COLORS[0]} strokeWidth={2} dot connectNulls />
            ))}
          </LineChart>
        </ChartContainer>
      )}
      <p className="text-xs text-muted-foreground">{metric.unit}{range ? " · the shaded band is the normal range" : ""}</p>
    </div>
  );
}
