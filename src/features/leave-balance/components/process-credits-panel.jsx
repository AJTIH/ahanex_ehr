"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleMinus, CirclePlus, Eye, ListChecks, UserCheck, Users } from "lucide-react";
import { previewLeaveCreditsAction, postLeaveCreditsAction } from "@/features/leave-balance/actions/leave-credit-actions";
import { findCreditEmployeeAction } from "@/features/leave-balance/actions/leave-credit-lookup-actions";
import { groupEntries, groupSkips } from "@/features/leave-balance/constants/credit-reasons";
import { shortDate } from "@/features/employee/components/employment-indicators";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SummaryTiles } from "@/components/common/summary-tiles";
import { cn } from "cn";

const ALL = "all";
export const PAGE_SIZE = 25;

// The quantity of a planned row, by kind (theme tokens). Light mode mixes the token toward black: the plain token is too pale to read as text
// on white. The sign (+ or -) and the words ("lapses", "carried forward") carry the meaning too, so colour is never the only cue.
const QUANTITY_TONE = {
  credit: "text-[color-mix(in_oklab,var(--success)_65%,black)] dark:text-success",
  lapse: "text-[color-mix(in_oklab,var(--destructive)_75%,black)] dark:text-destructive",
  carry: "text-[color-mix(in_oklab,var(--warning)_65%,black)] dark:text-warning",
};

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const idOf = (value) => (value === ALL ? undefined : Number(value));

// HRM -> Leave -> Process credits. Three steps on one screen: (1) who and when, (2) check the preview, (3) post. HR picks a scope and an "as of"
// date, previews what each employee would be credited (or why not), then posts. Post is open only for a preview of exactly the inputs now on the
// screen: any change to a filter, the Emp No or the date closes it again, and what is posted is the very input that was previewed. The Post
// button sits in a bar that stays in view and says what it will write. The service decides who may be processed (data scope) and refuses more
// than 500 employees; both come back as messages and are shown as they are. Nothing is filtered on the server by this screen's table
// controls: the service returns the whole bounded set and the table pages it here.
export function ProcessCreditsPanel({ organizations, departments, categories, accrualStartDate, today }) {
  const online = useOnlineStatus();
  const [organizationId, setOrganizationId] = useState(ALL);
  const [departmentId, setDepartmentId] = useState(ALL);
  const [categoryId, setCategoryId] = useState(ALL);
  const [empNo, setEmpNo] = useState("");
  const [asOf, setAsOf] = useState(today);
  const [busy, setBusy] = useState(null); // "preview" | "post" | null
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null); // { data, payload, key, scopeLabel }
  const [result, setResult] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [onlyCredits, setOnlyCredits] = useState(false);
  const [page, setPage] = useState(1);

  const oneEmployee = empNo.trim() !== "";
  const startDate = accrualStartDate ? shortDate(accrualStartDate) : "";
  const key = JSON.stringify([organizationId, departmentId, categoryId, empNo.trim(), asOf]);
  const current = preview !== null && preview.key === key;
  const orgName = new Map(organizations.map((o) => [String(o.id), o.name]));
  const nameCount = new Map();
  for (const d of departments) nameCount.set(d.name, (nameCount.get(d.name) ?? 0) + 1);
  // Departments of different organizations can share a name: while "All organizations" is chosen, such a name carries its organization.
  const departmentLabel = (d) => (organizationId === ALL && nameCount.get(d.name) > 1 ? `${d.name} (${orgName.get(String(d.organizationId)) ?? "—"})` : d.name);
  const shownDepartments = organizationId === ALL ? departments : departments.filter((d) => String(d.organizationId) === organizationId);

  function scopeLabelOf() {
    const parts = [];
    if (organizationId !== ALL) parts.push(`organization ${orgName.get(organizationId) ?? organizationId}`);
    if (departmentId !== ALL) parts.push(`department ${departments.find((d) => String(d.id) === departmentId)?.name ?? departmentId}`);
    if (categoryId !== ALL) parts.push(`category ${categories.find((c) => String(c.id) === categoryId)?.name ?? categoryId}`);
    return parts.length ? parts.join(", ") : "all employees you can process";
  }

  async function runPreview(event) {
    event.preventDefault();
    if (busy || !asOf) return;
    setError(null);
    setResult(null);
    setBusy("preview");
    try {
      let payload;
      let scopeLabel;
      if (oneEmployee) {
        const found = await unwrapAction(findCreditEmployeeAction(empNo.trim()));
        payload = { employmentId: found.employmentId, asOf };
        scopeLabel = `Emp No ${found.empNo} (${found.fullName})`;
      } else {
        payload = { organizationId: idOf(organizationId), departmentId: idOf(departmentId), employmentCategoryId: idOf(categoryId), asOf };
        scopeLabel = scopeLabelOf();
      }
      const data = await unwrapAction(previewLeaveCreditsAction(payload));
      setPreview({ data, payload, key, scopeLabel });
      setPage(1);
    } catch (caught) {
      setPreview(null);
      setError(caught?.message ?? "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function runPost() {
    setConfirmOpen(false);
    if (busy || !current) return;
    setError(null);
    setBusy("post");
    try {
      const posted = await unwrapAction(postLeaveCreditsAction(preview.payload));
      setResult({ ...posted, scopeLabel: preview.scopeLabel });
      setPreview(null); // the numbers on screen are out of date once something is written
    } catch (caught) {
      const message = caught?.message ?? "Something went wrong. Try again.";
      setError(message);
      notifyError("Couldn't post the leave credits", message);
    } finally {
      setBusy(null);
    }
  }

  const data = current ? preview.data : null;
  const employees = data?.employees ?? [];
  const withCredits = employees.filter((e) => e.rows.length > 0);
  const shown = onlyCredits ? withCredits : employees;
  const pageCount = Math.max(Math.ceil(shown.length / PAGE_SIZE), 1);
  const pageNow = Math.min(page, pageCount);
  const slice = shown.slice((pageNow - 1) * PAGE_SIZE, pageNow * PAGE_SIZE);
  const notStarted = data?.beforeAccrualStart === true;
  const canPost = Boolean(data) && !notStarted && data.totals.rows > 0 && !busy && online;

  // The line beside the Post button: what Post will write, or why it is closed.
  let postStatus = "Run a preview first. Nothing is written until you post.";
  if (!online) postStatus = "You're offline — this action requires a connection.";
  else if (preview !== null && !current) postStatus = "The scope or date changed. Run Preview again to post.";
  else if (data && notStarted) postStatus = "Crediting has not started for this date.";
  else if (data && data.totals.rows === 0) postStatus = "Nothing to post.";
  else if (data) postStatus = `Ready: ${plural(data.totals.rows, "entry", "entries")}, ${data.totals.days} days, for ${plural(withCredits.length, "employee", "employees")}.`;

  return (
    <div className="flex flex-col gap-5">
      <SavingOverlay show={busy !== null} label={busy === "post" ? "Posting leave credits" : "Working out the preview"} />

      <Card>
        <form onSubmit={runPreview} aria-label="Choose who to process" className="flex flex-col gap-(--card-spacing)">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <StepNumber n={1} />
              Who and when
            </CardTitle>
            <CardDescription>Pick a group of employees or one employee, and the date credits are due up to.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div className="grid gap-5 lg:grid-cols-3">
              <FieldSet className="lg:col-span-2">
                <FieldLegend variant="label">A group of employees</FieldLegend>
                <FieldGroup className="grid gap-3 sm:grid-cols-3">
                  <Field className="gap-1">
                    <FieldLabel htmlFor="pc-organization">Organization</FieldLabel>
                    <Select
                      value={organizationId}
                      onValueChange={(value) => {
                        setOrganizationId(value);
                        setDepartmentId(ALL); // a department belongs to one organization
                      }}
                      disabled={oneEmployee || busy !== null}
                    >
                      <SelectTrigger id="pc-organization" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All organizations</SelectItem>
                        {organizations.map((o) => (
                          <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field className="gap-1">
                    <FieldLabel htmlFor="pc-department">Department</FieldLabel>
                    <Select value={departmentId} onValueChange={setDepartmentId} disabled={oneEmployee || busy !== null}>
                      <SelectTrigger id="pc-department" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All departments</SelectItem>
                        {shownDepartments.map((d) => (
                          <SelectItem key={d.id} value={String(d.id)}>{departmentLabel(d)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field className="gap-1">
                    <FieldLabel htmlFor="pc-category">Employment category</FieldLabel>
                    <Select value={categoryId} onValueChange={setCategoryId} disabled={oneEmployee || busy !== null}>
                      <SelectTrigger id="pc-category" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All categories</SelectItem>
                        {categories.map((c) => (
                          <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </FieldGroup>
                <FieldDescription className="text-xs">
                  {oneEmployee ? "Not used while an Emp No is entered." : "Leave all three on “All” to process everyone you can process, up to 500 employees at a time."}
                </FieldDescription>
              </FieldSet>

              <FieldSet>
                <FieldLegend variant="label">Or one employee</FieldLegend>
                <Field className="gap-1">
                  <FieldLabel htmlFor="pc-empno">One employee (Emp No)</FieldLabel>
                  <Input id="pc-empno" inputMode="numeric" autoComplete="off" maxLength={10} placeholder="Leave empty to use the group" value={empNo} onChange={(e) => setEmpNo(e.target.value)} disabled={busy !== null} />
                  <FieldDescription className="text-xs">{oneEmployee ? "Only this employee is processed." : "Type an Emp No to process one employee."}</FieldDescription>
                </Field>
              </FieldSet>
            </div>

            <div className="flex flex-wrap items-end gap-3 border-t pt-4">
              <Field className="w-full gap-1 sm:w-56">
                <FieldLabel htmlFor="pc-asof">As of</FieldLabel>
                <Input id="pc-asof" type="date" value={asOf} max={today} onChange={(e) => setAsOf(e.target.value)} disabled={busy !== null} />
              </Field>
              <Button type="submit" disabled={busy !== null || !asOf || !online}>
                <Eye />
                {busy === "preview" ? "Previewing..." : "Preview"}
              </Button>
              <p className="basis-full text-xs text-muted-foreground sm:basis-auto sm:pb-2">Credits due up to this date. Today or earlier.</p>
              {!asOf && <FieldError className="basis-full">Enter the as-of date.</FieldError>}
            </div>
          </CardContent>
        </form>
      </Card>

      {error && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Could not complete this</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {result && <PostResult result={result} />}

      {data ? (
        <section className="flex flex-col gap-4" aria-label="Preview">
          <div className="flex flex-col gap-0.5">
            <h2 className="flex items-center gap-2 font-heading text-base font-medium">
              <StepNumber n={2} />
              Check the preview
            </h2>
            <p className="text-sm text-muted-foreground">
              As of {shortDate(data.asOf)} · {preview.scopeLabel}
            </p>
          </div>

          <SummaryTiles
            tiles={[
              { label: "Employees checked", value: data.totals.employees, icon: Users, tone: "text-chart-1 bg-chart-1/10" },
              { label: "With credits", value: withCredits.length, icon: UserCheck, tone: "text-chart-2 bg-chart-2/10" },
              { label: "Entries to write", value: data.totals.rows, icon: ListChecks, tone: "text-chart-3 bg-chart-3/10", note: data.totals.alreadyCredited > 0 ? `${data.totals.alreadyCredited} already credited` : undefined },
              { label: "Days credited", value: data.totals.days, icon: CalendarDays, tone: "text-chart-4 bg-chart-4/10" },
            ]}
          />

          {notStarted && (
            <Alert>
              <CalendarClock />
              <AlertTitle>Before the crediting start date</AlertTitle>
              <AlertDescription>
                Crediting starts on {shortDate(data.accrualStartDate ?? accrualStartDate)}. Nothing is credited before it. You can still enter opening balances on each employee&apos;s leave page.
              </AlertDescription>
            </Alert>
          )}
          {data.totals.rows === 0 && !notStarted && <p className="text-sm text-muted-foreground">Nothing to post for this scope and date.</p>}

          {data.failed.length > 0 && (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertTitle>{plural(data.failed.length, "employee", "employees")} could not be checked</AlertTitle>
              <AlertDescription>
                <ul className="flex flex-col gap-1">
                  {data.failed.map((entry) => (
                    <li key={entry.empNo}>Emp No {entry.empNo}: {entry.message}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex items-center gap-2">
            <Switch
              id="pc-only-credits"
              checked={onlyCredits}
              onCheckedChange={(checked) => {
                setOnlyCredits(checked === true);
                setPage(1);
              }}
            />
            <FieldLabel htmlFor="pc-only-credits" className="font-normal">Show only employees with credits</FieldLabel>
          </div>

          {shown.length === 0 ? (
            <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">{onlyCredits ? "No employee has a credit to post." : "No employees match this scope."}</p>
          ) : (
            <>
              <div className="rounded-lg border">
                <Table className="min-w-[44rem]">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Emp No</TableHead>
                      <TableHead>Employee</TableHead>
                      <TableHead>Will be credited</TableHead>
                      <TableHead>Not credited</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {slice.map((employee) => (
                      <TableRow key={employee.employmentId} className="align-top">
                        <TableCell className="font-mono text-xs">{employee.empNo}</TableCell>
                        <TableCell className="font-medium">{employee.fullName}</TableCell>
                        <TableCell>
                          {employee.rows.length === 0 ? (
                            <span className="text-sm text-muted-foreground">None</span>
                          ) : (
                            // One chip per leave type, side by side (they wrap only when the column is full), so a long run of monthly credits stays on one line.
                            <ul className="flex flex-wrap gap-1.5 text-xs">
                              {groupEntries(employee.rows, shortDate).map((group) => (
                                <li key={group.key}>
                                  <Badge variant="secondary" className="h-auto gap-1 py-0.5 font-normal whitespace-normal">
                                    {group.tone === "lapse" ? <CircleMinus aria-hidden="true" className={cn("size-3 shrink-0", QUANTITY_TONE.lapse)} /> : <CirclePlus aria-hidden="true" className={cn("size-3 shrink-0", QUANTITY_TONE[group.tone])} />}
                                    <span>
                                      {group.label}{" "}
                                      <span className={cn("font-semibold tabular-nums", QUANTITY_TONE[group.tone])}>{group.quantity}</span>{" "}
                                      <span className="text-muted-foreground">{group.detail}</span>
                                    </span>
                                  </Badge>
                                </li>
                              ))}
                            </ul>
                          )}
                        </TableCell>
                        <TableCell>
                          {/* One line per reason, with every leave type that shares it: "CL, SL: Not enough service yet". */}
                          <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                            {groupSkips(employee.skipped, startDate).map((group) => (
                              <li key={group.key} className="flex items-start gap-1">
                                <CircleMinus aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                                {group.text}
                              </li>
                            ))}
                          </ul>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                <span>
                  Showing {(pageNow - 1) * PAGE_SIZE + 1}–{(pageNow - 1) * PAGE_SIZE + slice.length} of {plural(shown.length, "employee", "employees")}
                </span>
                {pageCount > 1 && (
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setPage(pageNow - 1)} disabled={pageNow <= 1}>
                      <ChevronLeft />
                      Previous
                    </Button>
                    <span>Page {pageNow} of {pageCount}</span>
                    <Button type="button" variant="outline" size="sm" onClick={() => setPage(pageNow + 1)} disabled={pageNow >= pageCount}>
                      Next
                      <ChevronRight />
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      ) : (
        !result && (
          <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed p-8 text-center">
            <Eye aria-hidden="true" className="size-5 text-muted-foreground" />
            <p className="text-sm font-medium">The preview appears here</p>
            <p className="text-sm text-muted-foreground">It lists what each employee would be credited, and why a leave type is not.</p>
          </div>
        )
      )}

      {/* Step 3. Stays in view while the table is scrolled, and says exactly what Post will write. */}
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3 shadow-sm">
        <p role="status" className="flex min-w-0 items-center gap-2 text-sm">
          <StepNumber n={3} />
          <span className={canPost ? "font-medium" : "text-muted-foreground"}>{postStatus}</span>
        </p>
        <Button type="button" disabled={!canPost} onClick={() => setConfirmOpen(true)}>
          <CircleCheck />
          {busy === "post" ? "Posting..." : "Post credits"}
        </Button>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Post leave credits?</AlertDialogTitle>
            <AlertDialogDescription>
              {data
                ? `Scope: ${preview.scopeLabel}. As of ${shortDate(data.asOf)}. ${plural(withCredits.length, "employee", "employees")}, ${plural(data.totals.rows, "entry", "entries")}, ${data.totals.days} days will be credited. This writes to the leave ledger and cannot be undone here.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault(); // runPost closes the dialog itself
                runPost();
              }}
            >
              Post credits
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// The 1-2-3 of the screen: who and when, check the preview, post. Decorative: each step also has its own words.
function StepNumber({ n }) {
  return (
    <Badge aria-hidden="true" className="size-6 shrink-0 justify-center rounded-full p-0 text-xs">
      {n}
    </Badge>
  );
}

// What a post did: the counts, and each employee that could not be posted with its Emp No. A repeat run that writes nothing says so.
function PostResult({ result }) {
  const nothing = result.rows === 0 && result.failed.length === 0;
  return (
    <div className="flex flex-col gap-3">
      {nothing ? (
        <Alert>
          <CircleCheck />
          <AlertTitle>Nothing new to credit</AlertTitle>
          <AlertDescription>As of {shortDate(result.asOf)}, nothing was left to post for {result.scopeLabel}.</AlertDescription>
        </Alert>
      ) : (
        <Alert>
          <CircleCheck />
          <AlertTitle>Leave credits posted</AlertTitle>
          <AlertDescription>
            <p>
              As of {shortDate(result.asOf)}: {plural(result.employees, "employee", "employees")} processed, {plural(result.rows, "entry", "entries")} written, {result.days} days credited.
            </p>
            {result.alreadyCredited > 0 && <p>{plural(result.alreadyCredited, "entry was", "entries were")} already credited and left as they are.</p>}
            <Link href="/hr/leave/balances" className="underline underline-offset-2">View leave balances</Link>
          </AlertDescription>
        </Alert>
      )}
      {result.failed.length > 0 && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>{plural(result.failed.length, "employee", "employees")} could not be posted</AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-1">
              {result.failed.map((entry) => (
                <li key={entry.empNo}>Emp No {entry.empNo}: {entry.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
