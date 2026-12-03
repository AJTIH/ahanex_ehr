import { GAUGE_SCALE } from "../constants/assessment-constants";
import { vitalRange } from "../rules/assessment-rules";

// A thin range bar under a vital sign: the normal range is shaded green and a marker shows where the value is (red when it is outside).
//   name: a key of GAUGE_SCALE    value: the number (or blank)    band: "adult" | "child"
export function VitalGauge({ name, value, band = "adult" }) {
  const scale = GAUGE_SCALE[name];
  const range = vitalRange(name, band);
  if (!scale) return null;
  const [min, max] = scale;
  const pct = (n) => Math.min(Math.max(((n - min) / (max - min)) * 100, 0), 100);
  const number = value === "" || value === null || value === undefined ? null : Number(value);
  const has = number !== null && Number.isFinite(number);
  const low = range?.low ?? min;
  const high = range?.high ?? max;
  const out = has && ((range?.low != null && number < range.low) || (range?.high != null && number > range.high));

  return (
    <div className="relative mt-1 h-1.5 w-full rounded-full bg-muted" role="img" aria-label={has ? `${number} on a scale of ${min} to ${max}${out ? ", outside the normal range" : ""}` : "No value"}>
      {range && <span className="absolute inset-y-0 rounded-full bg-chart-2/40" style={{ left: `${pct(low)}%`, width: `${Math.max(pct(high) - pct(low), 1)}%` }} />}
      {has && <span className={`absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background ${out ? "bg-destructive" : "bg-chart-2"}`} style={{ left: `${pct(number)}%` }} />}
    </div>
  );
}
