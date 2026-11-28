"use client";

import { useMemo, useState } from "react";
import { ChevronRight, Pencil, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { DocCategoryDialog } from "./doc-category-dialog";

const LEVEL_NAMES = { 1: "master category", 2: "sub category", 3: "nested category" };

// "QMT" + 3 -> "QMT-03". Without a trust the bare number is shown.
export function categoryCode(prefix, categoryNo) {
  if (categoryNo == null) return prefix || "";
  const number = String(categoryNo).padStart(2, "0");
  return prefix ? `${prefix}-${number}` : number;
}

// One of the three lists. `rows` are its categories; a row with `onSelect` can be picked to show its children.
function Column({ title, context, rows, selectedId, onSelect, childCount, codeOf, empty, canAdd, canEdit, onAdd, onEdit, addLabel }) {
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle className="text-base">
          {title} <span className="text-sm font-normal tabular-nums text-muted-foreground">{rows.length}</span>
        </CardTitle>
        {context && <CardDescription className="truncate">{context}</CardDescription>}
        {canAdd && onAdd && (
          <CardAction>
            <Button type="button" variant="outline" size="sm" onClick={onAdd}>
              <Plus />
              <span className="sr-only sm:not-sr-only">{addLabel}</span>
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="p-1.5">
        {rows.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">{empty}</p>
        ) : (
          <ul className="flex flex-col">
            {rows.map((row) => {
              const selected = row.id === selectedId;
              const count = childCount ? childCount(row.id) : 0;
              const body = (
                <>
                  {codeOf && (
                    <span className={cn("shrink-0 rounded px-1.5 py-0.5 font-mono text-xs", selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                      {codeOf(row)}
                    </span>
                  )}
                  <span className={cn("min-w-0 flex-1 text-left", selected && "font-medium", !row.isActive && "text-muted-foreground line-through")}>{row.name}</span>
                  {!row.isActive && (
                    <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
                      Inactive
                    </Badge>
                  )}
                  {count > 0 && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>}
                  {onSelect && <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                </>
              );
              return (
                <li key={row.id} className={cn("flex items-center gap-1 rounded-md", selected && "bg-primary/10")}>
                  {onSelect ? (
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onSelect(row.id)}
                      className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {body}
                    </button>
                  ) : (
                    <div className="flex min-h-10 min-w-0 flex-1 items-center gap-2.5 px-2.5 py-1.5 text-sm">{body}</div>
                  )}
                  {canEdit && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${row.name}`} onClick={() => onEdit(row)}>
                      <Pencil />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// categories: the whole tree as a flat list (docCategoryService.tree). entities: the active trusts and companies.
export function DocCategoryBrowser({ categories, entities, canAdd, canEdit }) {
  const [chosenPrefix, setPrefix] = useState(entities[0]?.code ?? "");
  // A trust that was renamed or deactivated since it was chosen falls back to the first one.
  const prefix = entities.some((e) => e.code === chosenPrefix) ? chosenPrefix : (entities[0]?.code ?? "");
  const [masterId, setMasterId] = useState(null);
  const [subId, setSubId] = useState(null);
  const [dialog, setDialog] = useState(null);

  const childrenOf = useMemo(() => {
    const map = new Map();
    for (const category of categories) {
      const key = category.parentId ?? 0;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(category);
    }
    return (parentId) => map.get(parentId ?? 0) ?? [];
  }, [categories]);

  const masters = childrenOf(null);
  // A stale selection (the row was just renamed or the list reloaded) falls back to the first row.
  const master = masters.find((c) => c.id === masterId) ?? masters[0] ?? null;
  const subs = master ? childrenOf(master.id) : [];
  const sub = subs.find((c) => c.id === subId) ?? subs[0] ?? null;
  const nested = sub ? childrenOf(sub.id) : [];

  const openAdd = (levelNo, parent) => setDialog({ mode: "add", levelName: LEVEL_NAMES[levelNo], parentId: parent?.id ?? null, parentName: parent?.name ?? null });
  const openEdit = (category) => setDialog({ mode: "edit", levelName: LEVEL_NAMES[category.levelNo], category });

  return (
    <div className="flex flex-col gap-3">
      {entities.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span id="codes-for" className="text-sm text-muted-foreground">
            Show codes for
          </span>
          <div role="group" aria-labelledby="codes-for" className="flex flex-wrap gap-1">
            {entities.map((entity) => (
              <Button
                key={entity.code}
                type="button"
                size="sm"
                variant={entity.code === prefix ? "default" : "outline"}
                aria-pressed={entity.code === prefix}
                title={entity.name}
                onClick={() => setPrefix(entity.code)}
              >
                {entity.code}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-3">
        <Column
          title="Master categories"
          rows={masters}
          selectedId={master?.id ?? null}
          onSelect={(id) => {
            setMasterId(id);
            setSubId(null);
          }}
          childCount={(id) => childrenOf(id).length}
          codeOf={(row) => categoryCode(prefix, row.categoryNo)}
          empty="No categories yet — add one to get started."
          canAdd={canAdd}
          canEdit={canEdit}
          onAdd={() => openAdd(1, null)}
          onEdit={openEdit}
          addLabel="Add master category"
        />
        <Column
          title="Sub categories"
          context={master ? `in ${categoryCode(prefix, master.categoryNo)} ${master.name}` : null}
          rows={subs}
          selectedId={sub?.id ?? null}
          onSelect={setSubId}
          childCount={(id) => childrenOf(id).length}
          empty={master ? "No sub categories yet." : "Choose a master category."}
          canAdd={canAdd && Boolean(master?.isActive)}
          canEdit={canEdit}
          onAdd={() => openAdd(2, master)}
          onEdit={openEdit}
          addLabel="Add sub category"
        />
        <Column
          title="Nested categories"
          context={sub ? `in ${sub.name}` : null}
          rows={nested}
          empty={sub ? "No nested categories. Most sub categories do not need a third level; documents are filed directly under the sub category." : "Choose a sub category."}
          canAdd={canAdd && Boolean(sub?.isActive)}
          canEdit={canEdit}
          onAdd={() => openAdd(3, sub)}
          onEdit={openEdit}
          addLabel="Add nested category"
        />
      </div>

      {dialog && <DocCategoryDialog key={`${dialog.mode}-${dialog.category?.id ?? dialog.parentId ?? "root"}`} target={dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
