"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, UserPlus } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createUserForEmployeeAction } from "@/features/user/actions/user-actions";

const NO_ROLE = "none";

// What a role may cover. The organization / department are the employee's own: the server reads them from the employee record.
function scopeChoices(employee) {
  return [
    { value: "CAMPUS", label: "Whole campus" },
    { value: "ORGANIZATION", label: employee.organization_name ? `Organization: ${employee.organization_name}` : "Own organization", disabled: !employee.organization_id },
    { value: "DEPARTMENT", label: employee.department_name ? `Department: ${employee.department_name}` : "Own department", disabled: !employee.department_id },
    { value: "SELF", label: "Own records only" },
  ];
}

// "Create login" for one employee: a username, (optionally) an email and (optionally) a role. The temporary password is generated
// on the server and emailed; with no email, or if the mail fails, it is shown here once so it can be handed over, and is gone when
// the dialog closes. `roles` is empty for someone who may not assign roles: the role field is then not shown.
export function CreateLoginDialog({ employee, roles = [], open, onOpenChange }) {
  const router = useRouter();
  const [username, setUsername] = useState(String(employee.employee_no ?? ""));
  const [email, setEmail] = useState(String(employee.email ?? ""));
  const [roleId, setRoleId] = useState(NO_ROLE);
  const [scopeType, setScopeType] = useState("CAMPUS");
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [pending, startTransition] = useTransition();

  function close(next) {
    onOpenChange(next);
    if (!next && result) router.refresh();
  }

  function submit(event) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      try {
        const created = await unwrapAction(createUserForEmployeeAction(employee.id, { username, email, roleId: roleId === NO_ROLE ? null : Number(roleId), scopeType }));
        setResult(created);
        notifySaved({ entity: "login", name: created.username, isEdit: false });
      } catch (err) {
        const message = err?.message ?? "Something went wrong. Try again.";
        setError(message);
        notifyError("Couldn't create login", message);
      }
    });
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      notifyError("Couldn't copy", "Select the password and copy it by hand.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create login for {employee.full_name}</DialogTitle>
          <DialogDescription>The account is linked to this employee and must change its temporary password at the first sign-in.</DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              Login <span className="font-mono font-medium">{result.username}</span> created.{" "}
              {result.emailed ? `The temporary password was emailed to ${email}.` : result.mailNotConfigured ? "No email is configured for sending mails, so nothing was sent. Give them this temporary password:" : email ? "The email could not be sent. Give them this temporary password:" : "No email address was given. Give them this temporary password:"}
            </p>
            {result.temporaryPassword && (
              <div className="flex items-center gap-2">
                <code className="flex-1 rounded-md border bg-muted px-3 py-2 font-mono">{result.temporaryPassword}</code>
                <Button type="button" variant="outline" size="icon" aria-label="Copy password" onClick={() => copy(result.temporaryPassword)}>
                  <Copy />
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {result.roleName ? `Role given: ${result.roleName}. More roles can be added under Users.` : "No role was given yet. Add one under Users, or the login cannot do anything."}
            </p>
            <DialogFooter>
              <Button type="button" onClick={() => close(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <Field className="gap-1.5">
              <FieldLabel htmlFor="login-username">Username</FieldLabel>
              <Input id="login-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" required />
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor="login-email">Email</FieldLabel>
              <Input id="login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
              <FieldDescription className="text-xs">If filled, the temporary password is emailed here. If empty, it is shown to you once.</FieldDescription>
            </Field>
            {roles.length > 0 && (
              <>
                <Field className="gap-1.5">
                  <FieldLabel htmlFor="login-role">Role</FieldLabel>
                  <Select value={roleId} onValueChange={setRoleId}>
                    <SelectTrigger id="login-role" className="w-full">
                      <SelectValue placeholder="Choose role" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_ROLE}>No role yet</SelectItem>
                      {roles.map((r) => (
                        <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                {roleId !== NO_ROLE && (
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="login-scope">Applies to</FieldLabel>
                    <Select value={scopeType} onValueChange={setScopeType}>
                      <SelectTrigger id="login-scope" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {scopeChoices(employee).map((s) => (
                          <SelectItem key={s.value} value={s.value} disabled={s.disabled}>{s.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription className="text-xs">Which data the role covers. Administration (Users, Roles, Settings) always needs the whole campus.</FieldDescription>
                  </Field>
                )}
              </>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
              <Button type="submit" disabled={pending}>
                <UserPlus />
                Create login
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
