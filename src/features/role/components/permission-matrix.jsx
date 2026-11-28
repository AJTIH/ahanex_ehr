"use client";

import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import {
  OTHER_MODULE,
  PERMISSION_MODULES,
  actionLabel,
  actionRank,
} from "@/constants/permission-catalogue";

// Permission codes are MENU.ACTION (BIS.FETCH.VIEW -> menu "BIS.FETCH", action "VIEW"). Rows are grouped
// module -> menu using the catalogue constants; columns are the actions that actually exist (Access, View,
// Add, Edit, Run first, then any others such as Manage).
function buildMatrix(permissions) {
  const menuHome = new Map();
  for (const mod of PERMISSION_MODULES) for (const menu of mod.menus) menuHome.set(menu.code, { mod, menu });

  const actionSet = new Set();
  const modules = new Map();
  for (const p of permissions) {
    const cut = p.code.lastIndexOf(".");
    const menuCode = cut === -1 ? p.code : p.code.slice(0, cut);
    const action = cut === -1 ? "ACCESS" : p.code.slice(cut + 1);
    actionSet.add(action);
    const home = menuHome.get(menuCode);
    const mod = home?.mod ?? OTHER_MODULE;
    const menu = home?.menu ?? { code: menuCode, label: menuCode };
    if (!modules.has(mod.key)) modules.set(mod.key, { mod, menus: new Map() });
    const menus = modules.get(mod.key).menus;
    if (!menus.has(menu.code)) menus.set(menu.code, { ...menu, cells: new Map() });
    menus.get(menu.code).cells.set(action, { id: Number(p.id), description: p.description });
  }

  const order = [...PERMISSION_MODULES.map((m) => m.key), OTHER_MODULE.key];
  const menuOrder = (mod, code) => mod.menus?.findIndex((m) => m.code === code) ?? -1;
  const sections = [...modules.values()]
    .sort((a, b) => order.indexOf(a.mod.key) - order.indexOf(b.mod.key))
    .map(({ mod, menus }) => ({
      key: mod.key,
      title: mod.title,
      rows: [...menus.values()].sort((a, b) => menuOrder(mod, a.code) - menuOrder(mod, b.code)),
    }));
  const actions = [...actionSet].sort((a, b) => actionRank(a) - actionRank(b) || a.localeCompare(b));
  return { actions, sections };
}

function stateOf(ids, selected) {
  const n = ids.filter((id) => selected.has(id)).length;
  return n === 0 ? false : n === ids.length ? true : "indeterminate";
}

const idsOf = (rows, action) =>
  rows
    .flatMap((r) => (action ? [r.cells.get(action)?.id] : [...r.cells.values()].map((c) => c.id)))
    .filter((id) => id != null);

// value: selected permission ids. onChange(nextIds). disabled: read-only / locked role.
export function PermissionMatrix({ permissions, value, onChange, disabled = false }) {
  const { actions, sections } = useMemo(() => buildMatrix(permissions), [permissions]);
  const [closed, setClosed] = useState(() => new Set());
  const selected = useMemo(() => new Set(value), [value]);

  const setMany = (ids, on) => {
    const next = new Set(value);
    for (const id of ids) (on ? next.add(id) : next.delete(id));
    onChange([...next]);
  };
  const toggleOpen = (key) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const allRows = sections.flatMap((s) => s.rows);
  const gridStyle = { gridTemplateColumns: `minmax(0, 1fr) repeat(${actions.length}, 4.5rem)` };

  return (
    <div className="overflow-x-auto rounded-md border">
      <div className="min-w-[32rem]">
        <div className="grid items-end border-b bg-muted/40 px-3 py-2" style={gridStyle}>
          <span className="text-xs text-muted-foreground">Module / menu</span>
          {actions.map((action) => (
            <label key={action} className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
              {actionLabel(action)}
              <Checkbox
                aria-label={`Select all ${actionLabel(action)} rights`}
                checked={stateOf(idsOf(allRows, action), selected)}
                disabled={disabled}
                onCheckedChange={(next) => setMany(idsOf(allRows, action), next === true)}
              />
            </label>
          ))}
        </div>

        {sections.map(({ key, title, rows }) => {
          const open = !closed.has(key);
          const sectionIds = idsOf(rows);
          return (
            <Fragment key={key}>
              <div className="grid items-center border-b bg-muted/20 px-3 py-2" style={gridStyle}>
                <button
                  type="button"
                  onClick={() => toggleOpen(key)}
                  aria-expanded={open}
                  className="flex items-center gap-2 text-left text-sm font-medium"
                >
                  {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                  {title}
                  <span className="text-xs font-normal text-muted-foreground">
                    {sectionIds.filter((id) => selected.has(id)).length} of {sectionIds.length}
                  </span>
                </button>
                {actions.map((action) => {
                  const ids = idsOf(rows, action);
                  return (
                    <span key={action} className="flex justify-center">
                      {ids.length > 0 && (
                        <Checkbox
                          aria-label={`Select all ${actionLabel(action)} rights in ${title}`}
                          checked={stateOf(ids, selected)}
                          disabled={disabled}
                          onCheckedChange={(next) => setMany(ids, next === true)}
                        />
                      )}
                    </span>
                  );
                })}
              </div>
              {open &&
                rows.map((row) => {
                  const rowIds = idsOf([row]);
                  return (
                    <div key={row.code} className="grid items-center border-b px-3 py-2 last:border-b-0" style={gridStyle}>
                      <span className="flex items-center gap-2 pl-6 text-sm">
                        {row.label}
                        <span className="text-xs text-muted-foreground">
                          {rowIds.filter((id) => selected.has(id)).length}/{rowIds.length}
                        </span>
                      </span>
                      {actions.map((action) => {
                        const cell = row.cells.get(action);
                        return (
                          <span key={action} className="flex justify-center">
                            {cell && (
                              <Checkbox
                                aria-label={`${row.label} ${actionLabel(action)}${cell.description ? ` — ${cell.description}` : ""}`}
                                title={cell.description || undefined}
                                checked={selected.has(cell.id)}
                                disabled={disabled}
                                onCheckedChange={(next) => setMany([cell.id], next === true)}
                              />
                            )}
                          </span>
                        );
                      })}
                    </div>
                  );
                })}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
