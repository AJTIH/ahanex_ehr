"use client";

import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyDeleted, notifyError, notifySaved } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { assignRoleAction, removeAssignmentAction } from "../actions/user-actions";

const SCOPES = [
  { value: "CAMPUS", label: "Whole campus" },
  { value: "ORGANIZATION", label: "One organization" },
  { value: "DEPARTMENT", label: "One department" },
  { value: "SELF", label: "Own records only" },
];

// "Organization: Travancore Dental College", "Own records", ... Nothing for the whole campus (the usual case).
export function scopeLabel(assignment) {
  switch (assignment.scope_type) {
    case "ORGANIZATION":
      return `Organization: ${assignment.scope_name ?? "unknown"}`;
    case "DEPARTMENT":
      return `Department: ${assignment.scope_name ?? "unknown"}`;
    case "SELF":
      return "Own records";
    default:
      return null;
  }
}

// Role assignments of one user: which role, at which campus, and for which part of it. Assign/remove are only offered
// with ROLE.EDIT; the service re-checks the permission, the "only grant what you hold" rule and that the chosen
// organization / department exists and is active, regardless of what this form sends.
export function UserAssignments({ userId, assignments, options, canManageRoles }) {
  const [roleId, setRoleId] = useState("");
  const [campusId, setCampusId] = useState("");
  const [scopeType, setScopeType] = useState("CAMPUS");
  const [scopeId, setScopeId] = useState("");
  const [error, setError] = useState(null);
  const [pending, startTransition] = useTransition();

  const organizations = (options.organizations ?? []).filter((o) => String(o.campus_id) === campusId);
  const departments = (options.departments ?? []).filter((d) => organizations.some((o) => String(o.id) === String(d.organization_id)));
  const needsTarget = scopeType === "ORGANIZATION" || scopeType === "DEPARTMENT";
  const targets = scopeType === "ORGANIZATION" ? organizations : departments;
  const ready = roleId && campusId && (!needsTarget || scopeId);

  function changeScope(value) {
    setScopeType(value);
    setScopeId("");
  }

  function add() {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(
          assignRoleAction(userId, {
            roleId: Number(roleId),
            campusId: Number(campusId),
            scopeType,
            scopeId: needsTarget ? Number(scopeId) : null,
          }),
        );
        notifySaved({ entity: "role assignment" });
        setRoleId("");
        setCampusId("");
        changeScope("CAMPUS");
      } catch (err) {
        const message = err?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't assign role", message);
      }
    });
  }

  function remove(assignment) {
    setError(null);
    startTransition(async () => {
      try {
        await unwrapAction(removeAssignmentAction(userId, assignment.id));
        notifyDeleted({ entity: "role assignment", verb: "removed" });
      } catch (err) {
        const message = err?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't remove role", message);
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Roles &amp; access</CardTitle>
        <CardDescription>
          Each role applies to the whole campus or to one part of it. A part-of-campus role only covers the data of that
          organization, department or the user&apos;s own records; administration (Users, Roles, Settings) always needs the whole campus.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {assignments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No roles assigned — this user can sign in but cannot do anything.</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-md border">
            {assignments.map((a) => {
              const scope = scopeLabel(a);
              return (
                <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
                    <span className="font-medium">{a.role_name}</span>
                    <span className="text-muted-foreground"> @ {a.campus_name} ({a.campus_code})</span>
                    {scope && <Badge variant="secondary" className="font-normal">{scope}</Badge>}
                  </span>
                  {canManageRoles && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={pending}
                      onClick={() => remove(a)}
                      aria-label={`Remove ${a.role_name} at ${a.campus_name}${scope ? ` (${scope})` : ""}`}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {canManageRoles && (
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <Field className="gap-1">
              <FieldLabel htmlFor="assign-role" className="text-xs">Role</FieldLabel>
              <Select value={roleId} onValueChange={setRoleId}>
                <SelectTrigger id="assign-role" className="w-full">
                  <SelectValue placeholder="Choose role" />
                </SelectTrigger>
                <SelectContent>
                  {options.roles.map((r) => (
                    <SelectItem key={r.id} value={String(r.id)}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="assign-campus" className="text-xs">Campus</FieldLabel>
              <Select
                value={campusId}
                onValueChange={(value) => {
                  setCampusId(value);
                  setScopeId("");
                }}
              >
                <SelectTrigger id="assign-campus" className="w-full">
                  <SelectValue placeholder="Choose campus" />
                </SelectTrigger>
                <SelectContent>
                  {options.campuses.map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="assign-scope" className="text-xs">Applies to</FieldLabel>
              <Select value={scopeType} onValueChange={changeScope}>
                <SelectTrigger id="assign-scope" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SCOPES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {needsTarget ? (
              <Field className="gap-1">
                <FieldLabel htmlFor="assign-target" className="text-xs">
                  {scopeType === "ORGANIZATION" ? "Organization" : "Department"}
                </FieldLabel>
                <Select value={scopeId} onValueChange={setScopeId} disabled={!campusId || targets.length === 0}>
                  <SelectTrigger id="assign-target" className="w-full">
                    <SelectValue placeholder={!campusId ? "Choose the campus first" : targets.length === 0 ? "None available yet" : "Choose"} />
                  </SelectTrigger>
                  <SelectContent>
                    {targets.map((t) => (
                      <SelectItem key={t.id} value={String(t.id)}>
                        {scopeType === "DEPARTMENT" ? `${t.organization_name} — ${t.name}` : t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ) : (
              <FieldDescription className="text-xs sm:pb-2">
                {scopeType === "SELF" ? "Only records the user owns." : "Every organization on the campus."}
              </FieldDescription>
            )}
            <Button type="button" className="sm:col-span-2 sm:justify-self-start" disabled={!ready || pending} onClick={add}>
              {pending ? "Working..." : "Assign"}
            </Button>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
