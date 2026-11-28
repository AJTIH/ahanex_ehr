"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { entitlementRowSchema, isEmptyEntitlement } from "@/features/leave-type/validations/leave-type-validation";
import { CREDIT_MODES, CREDIT_MODE_LABELS } from "@/features/leave-type/constants/leave-constants";
import { STAGE_LABELS } from "@/features/employment-category/constants/stages";
import { getLeaveCategoryMatrixAction, saveLeaveCategoryMatrixAction } from "@/features/leave-balance/actions/leave-by-category-actions";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";

const PAGE = "/settings/hrm/leave-by-category";
// These two credit modes are shown as "allowed" but give no monthly balance (design: Goal 1).
const NO_MONTHLY_CREDIT = new Set(["NONE", "PER_OCCASION"]);
// A rule with nothing filled in is not stored (the entitlement save removes it), so an allowed leave with no quota (LOP, ESI, compensatory off)
// gets this visible, editable note: it keeps the rule and says what it is.
export const ALLOWED_NOTE = "Allowed - no monthly credit";

const text = (value) => (value === null || value === undefined ? "" : String(value));
// A box the user left empty is "not entered" (undefined, so the schema says so), never 0. maxBalance is the exception: empty = no cap.
const numberOf = (value) => (String(value).trim() === "" ? undefined : Number(value));

// One screen row. An unallowed type starts with the empty default so that ticking "Allowed" shows sensible blanks.
function toForm(row) {
  const entitlement = row.entitlement;
  return {
    leaveTypeId: row.leaveTypeId,
    code: row.code,
    name: row.name,
    token: row.updatedAt,
    allowed: entitlement !== null,
    daysPerYear: text(entitlement?.daysPerYear ?? 0),
    creditMode: entitlement?.creditMode ?? "NONE",
    minServiceMonths: text(entitlement?.minServiceMonths ?? 0),
    maxBalance: text(entitlement?.maxBalance),
    lapsesAtYearEnd: entitlement?.lapsesAtYearEnd ?? false,
    excludesEsi: entitlement?.excludesEsi ?? false,
    note: text(entitlement?.note),
  };
}

// "Not allowed" is saved as an empty rule, which the entitlement save removes (its own rule - no second way to remove).
const EMPTY_ROW = { daysPerYear: 0, creditMode: "NONE", minServiceMonths: 0, maxBalance: null, lapsesAtYearEnd: false, excludesEsi: false, note: "" };
const toRow = (form) =>
  form.allowed
    ? {
        daysPerYear: numberOf(form.daysPerYear),
        creditMode: form.creditMode,
        minServiceMonths: numberOf(form.minServiceMonths),
        maxBalance: String(form.maxBalance).trim() === "" ? null : Number(form.maxBalance),
        lapsesAtYearEnd: form.lapsesAtYearEnd,
        excludesEsi: form.excludesEsi,
        note: form.note,
      }
    : EMPTY_ROW;

// What a type saved as "not allowed" shows afterwards, so turning it on again does not bring back values that were removed.
const BLANK_RULE = { daysPerYear: "0", creditMode: "NONE", minServiceMonths: "0", maxBalance: "", lapsesAtYearEnd: false, excludesEsi: false, note: "" };
const RULE_FIELDS = ["daysPerYear", "creditMode", "minServiceMonths", "maxBalance", "lapsesAtYearEnd", "excludesEsi", "note"];
// Changed = the Allowed switch moved, or (while allowed) a rule field differs. Fields of an unallowed row do not count.
function isChanged(form, base) {
  if (form.allowed !== base.allowed) return true;
  if (!form.allowed) return false;
  return RULE_FIELDS.some((field) => form[field] !== base[field]);
}

// Settings -> HRM -> Leave by category: one category's rule for every leave type, in one table, one Save. A category-centred view over the
// leave-type entitlements; every write goes through the entitlement save, one leave type at a time, each with its own stale-save token.
export function LeaveByCategoryTable({ categories, matrix, canManage }) {
  const router = useRouter();
  const online = useOnlineStatus();
  const [navigating, startNavigate] = useTransition();
  const [saving, startSave] = useTransition();
  const [reloading, startReload] = useTransition();
  const [rows, setRows] = useState(() => matrix.rows.map(toForm));
  const [base, setBase] = useState(() => matrix.rows.map(toForm));
  const [error, setError] = useState(null);
  const [failures, setFailures] = useState([]);
  const [stale, setStale] = useState(false);

  const category = matrix.category;
  const baseById = new Map(base.map((entry) => [entry.leaveTypeId, entry]));
  const dirty = rows.some((row) => isChanged(row, baseById.get(row.leaveTypeId)));
  const busy = saving || reloading;

  const change = (leaveTypeId, patch) => setRows((current) => current.map((row) => (row.leaveTypeId === leaveTypeId ? { ...row, ...patch } : row)));

  // The pre-fill note is for a row that says nothing else: no days, no service wait, no cap, nothing ticked.
  const nothingElse = (row) => [row.daysPerYear, row.minServiceMonths, row.maxBalance].every((value) => ["", "0"].includes(String(value).trim())) && !row.lapsesAtYearEnd && !row.excludesEsi;
  const wantsPrefill = (row) => NO_MONTHLY_CREDIT.has(row.creditMode) && nothingElse(row) && row.note.trim() === "";

  // Switching Allowed on: a row that was allowed when loaded (or last saved) gets its stored values back, so off -> on is no change; a row that was
  // not allowed gets the pre-fill note only when nothing else is filled in (never on a credited rule, where it would be false text).
  const setAllowed = (leaveTypeId, allowed) =>
    setRows((current) =>
      current.map((row) => {
        if (row.leaveTypeId !== leaveTypeId) return row;
        if (!allowed) return { ...row, allowed };
        const stored = baseById.get(leaveTypeId);
        if (stored?.allowed) return { ...stored, token: row.token, allowed };
        return { ...row, allowed, note: wantsPrefill(row) ? ALLOWED_NOTE : row.note };
      }),
    );
  // Choosing a credit mode that gives no monthly credit pre-fills the note when nothing else is filled in; choosing a credited mode removes
  // the pre-fill, which would then be wrong.
  const setCreditMode = (leaveTypeId, creditMode) =>
    setRows((current) =>
      current.map((row) => {
        if (row.leaveTypeId !== leaveTypeId) return row;
        const next = { ...row, creditMode };
        if (!NO_MONTHLY_CREDIT.has(creditMode)) return row.note === ALLOWED_NOTE ? { ...next, note: "" } : next;
        return wantsPrefill(next) ? { ...next, note: ALLOWED_NOTE } : next;
      }),
    );

  function chooseCategory(value) {
    startNavigate(() => router.push(`${PAGE}?category=${value}`));
  }

  function discard() {
    setRows(base);
    setError(null);
    setFailures([]);
    setStale(false);
  }

  // Reload after a stale refusal: everything is read again, so the next save carries the current tokens (unsaved edits are dropped).
  function reload() {
    setError(null);
    setFailures([]);
    setStale(false);
    startReload(async () => {
      try {
        const fresh = await unwrapAction(getLeaveCategoryMatrixAction(category.id));
        setRows(fresh.rows.map(toForm));
        setBase(fresh.rows.map(toForm));
      } catch (loadError) {
        setError(loadError?.message ?? "Couldn't load the leave rules. Try again.");
      }
    });
  }

  function save() {
    setError(null);
    setFailures([]);
    setStale(false);
    const changes = [];
    for (const row of rows) {
      if (!isChanged(row, baseById.get(row.leaveTypeId))) continue;
      const rule = toRow(row);
      const parsed = entitlementRowSchema.safeParse({ employmentCategoryId: category.id, ...rule });
      if (!parsed.success) {
        setError(`${row.code}: ${parsed.error.issues[0].message}`);
        return;
      }
      // A row with nothing filled in is not stored, so it would silently stay "not allowed": say so instead.
      if (row.allowed && isEmptyEntitlement(parsed.data)) {
        setError(`${row.code}: nothing is filled in, so no rule would be stored. Add a note (for example "${ALLOWED_NOTE}") to keep this leave type allowed, or enter the days, a maximum or tick an option, or switch Allowed off.`);
        return;
      }
      changes.push({ leaveTypeId: row.leaveTypeId, expectedUpdatedAt: row.token, row: rule });
    }
    if (changes.length === 0) return;

    startSave(async () => {
      try {
        const result = await unwrapAction(saveLeaveCategoryMatrixAction({ employmentCategoryId: category.id, changes }));
        const savedById = new Map(result.saved.map((entry) => [entry.leaveTypeId, entry.updatedAt]));
        // A saved type is the new baseline with its new token; a failed one stays edited so nothing the user typed is lost.
        const settled = (entry, token) => ({ ...entry, token, ...(entry.allowed ? {} : BLANK_RULE) });
        setBase((current) => current.map((entry) => (savedById.has(entry.leaveTypeId) ? settled(rows.find((row) => row.leaveTypeId === entry.leaveTypeId), savedById.get(entry.leaveTypeId)) : entry)));
        setRows((current) => current.map((row) => (savedById.has(row.leaveTypeId) ? settled(row, savedById.get(row.leaveTypeId)) : row)));
        if (result.failed.length === 0) {
          notifySaved({ entity: "leave rules", name: category.name, isEdit: true });
          return;
        }
        const byId = new Map(rows.map((row) => [row.leaveTypeId, row]));
        setFailures(result.failed.map((entry) => ({ leaveTypeId: entry.leaveTypeId, label: byId.get(entry.leaveTypeId)?.code ?? String(entry.leaveTypeId), message: entry.message })));
        setStale(result.failed.some((entry) => entry.code === "CONFLICT" && /changed by someone else/i.test(entry.message)));
        notifyError("Some leave types were not saved", `${result.saved.length} saved, ${result.failed.length} not saved.`);
      } catch (saveError) {
        const message = saveError?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't save leave rules", message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <SavingOverlay show={saving} />
      <Field className="max-w-sm gap-1">
        <FieldLabel htmlFor="leave-category">Employment category</FieldLabel>
        <Select value={String(category.id)} onValueChange={chooseCategory} disabled={dirty || busy || navigating}>
          <SelectTrigger id="leave-category" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {categories.map((entry) => (
              <SelectItem key={entry.id} value={String(entry.id)}>
                {entry.name} ({STAGE_LABELS[entry.stage] ?? entry.stage})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {dirty && <FieldDescription className="text-xs">Save or discard your changes before choosing another category.</FieldDescription>}
      </Field>

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">There are no active leave types. Add one under Leave types first.</p>
      ) : (
        <div className="rounded-lg border">
          <Table className="min-w-[72rem]">
            <TableHeader>
              <TableRow>
                <TableHead>Leave type</TableHead>
                <TableHead>Allowed</TableHead>
                <TableHead>Days per year</TableHead>
                <TableHead className="min-w-56">Credit</TableHead>
                <TableHead>Min service (months)</TableHead>
                <TableHead>Max balance</TableHead>
                <TableHead>Lapses at year end</TableHead>
                <TableHead>Excludes ESI</TableHead>
                <TableHead className="min-w-48">Note</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const id = `lbc-${row.leaveTypeId}`;
                const editable = canManage && row.allowed;
                return (
                  <TableRow key={row.leaveTypeId} data-changed={isChanged(row, baseById.get(row.leaveTypeId)) ? "true" : undefined}>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-mono text-xs">{row.code}</span>
                        <span className="text-sm font-medium">{row.name}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Switch id={`${id}-allowed`} aria-label={`Allowed for ${row.code}`} checked={row.allowed} onCheckedChange={(checked) => setAllowed(row.leaveTypeId, checked === true)} disabled={!canManage} />
                    </TableCell>
                    <TableCell>
                      <Input id={`${id}-days`} aria-label={`Days per year for ${row.code}`} className="w-24" type="number" inputMode="decimal" step="0.1" min="0" max="366" value={row.daysPerYear} onChange={(e) => change(row.leaveTypeId, { daysPerYear: e.target.value })} disabled={!editable} />
                    </TableCell>
                    <TableCell>
                      <Field className="gap-1">
                        <Select value={row.creditMode} onValueChange={(value) => setCreditMode(row.leaveTypeId, value)} disabled={!editable}>
                          <SelectTrigger id={`${id}-mode`} aria-label={`Credit for ${row.code}`} className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CREDIT_MODES.map((mode) => (
                              <SelectItem key={mode} value={mode}>
                                {CREDIT_MODE_LABELS[mode]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {row.allowed && NO_MONTHLY_CREDIT.has(row.creditMode) && <FieldDescription className="text-xs">Allowed, no monthly credit</FieldDescription>}
                      </Field>
                    </TableCell>
                    <TableCell>
                      <Input id={`${id}-service`} aria-label={`Minimum service months for ${row.code}`} className="w-24" type="number" inputMode="numeric" min="0" max="600" value={row.minServiceMonths} onChange={(e) => change(row.leaveTypeId, { minServiceMonths: e.target.value })} disabled={!editable} />
                    </TableCell>
                    <TableCell>
                      <Input id={`${id}-max`} aria-label={`Maximum balance for ${row.code}`} className="w-24" type="number" inputMode="decimal" step="0.1" min="0" max="366" placeholder="No cap" value={row.maxBalance} onChange={(e) => change(row.leaveTypeId, { maxBalance: e.target.value })} disabled={!editable} />
                    </TableCell>
                    <TableCell>
                      <Checkbox id={`${id}-lapse`} aria-label={`Lapses at year end for ${row.code}`} checked={row.lapsesAtYearEnd} onCheckedChange={(checked) => change(row.leaveTypeId, { lapsesAtYearEnd: checked === true })} disabled={!editable} />
                    </TableCell>
                    <TableCell>
                      <Checkbox id={`${id}-esi`} aria-label={`Excludes ESI for ${row.code}`} checked={row.excludesEsi} onCheckedChange={(checked) => change(row.leaveTypeId, { excludesEsi: checked === true })} disabled={!editable} />
                    </TableCell>
                    <TableCell>
                      <Input id={`${id}-note`} aria-label={`Note for ${row.code}`} maxLength={200} value={row.note} onChange={(e) => change(row.leaveTypeId, { note: e.target.value })} disabled={!editable} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {error && <FieldError>{error}</FieldError>}
      {failures.length > 0 && (
        <FieldError>
          <p>These leave types were not saved:</p>
          <ul className="ml-4 flex list-disc flex-col gap-1">
            {failures.map((entry) => (
              <li key={entry.leaveTypeId}>
                {entry.label}: {entry.message}
              </li>
            ))}
          </ul>
        </FieldError>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {canManage && (
          <>
            <Button type="button" onClick={save} disabled={busy || !dirty || !online}>
              {saving ? "Saving..." : "Save"}
            </Button>
            {dirty && (
              <Button type="button" variant="ghost" onClick={discard} disabled={busy}>
                Discard changes
              </Button>
            )}
          </>
        )}
        {stale && (
          <Button type="button" variant="outline" onClick={reload} disabled={busy}>
            Reload
          </Button>
        )}
      </div>
    </div>
  );
}
