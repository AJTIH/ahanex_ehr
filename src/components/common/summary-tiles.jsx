import { Card, CardContent } from "@/components/ui/card";

// The figures above a list. Every tile carries an icon and a text label, so meaning never depends on colour alone.
// tiles: [{ label, value, icon, tone, note? }] where tone is e.g. "text-chart-2 bg-chart-2/10"; `note` is an optional small line under the label.
export function SummaryTiles({ tiles }) {
  return (
    <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {tiles.map((tile) => (
        <Card key={tile.label} size="sm">
          <CardContent className="flex items-center gap-3">
            <span className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${tile.tone}`}>
              <tile.icon aria-hidden="true" className="size-4" />
            </span>
            <div className="flex min-w-0 flex-col">
              <dd className="text-xl leading-tight font-semibold tabular-nums">{tile.value}</dd>
              <dt className="truncate text-xs text-muted-foreground">{tile.label}</dt>
              {tile.note && <dd className="truncate text-xs text-muted-foreground">{tile.note}</dd>}
            </div>
          </CardContent>
        </Card>
      ))}
    </dl>
  );
}
