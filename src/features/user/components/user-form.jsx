"use client";

import { useState, useTransition } from "react";
import { useForm, Controller, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, ShieldAlert, Wand2 } from "lucide-react";
import { userEditFormSchema, userFormSchema } from "@/features/user/validations/user-validation";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved, notifyWarning } from "@/lib/notify";
import { initials } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { generatePassword } from "../lib/generate-password";
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { SavingOverlay } from "@/components/common/saving-overlay";
import { SearchableSelect } from "@/components/common/searchable-select";
import { createUserAction, updateUserAction } from "../actions/user-actions";
import { UserInfoDialog } from "./user-info-dialog";

// "Required" marker drawn with CSS, so it is not part of the label text that screen readers and tests read.
const REQUIRED = "after:ml-0.5 after:text-destructive after:content-['*']";

// Radix Select cannot hold an empty value, so "not set" is a sentinel mapped to "" in the form.
const NOT_SET = "NOT_SET";

// One labelled on/off option: text on the left, switch on the right, optional hint underneath.
function SwitchRow({ id, label, hint, checked, onCheckedChange, disabled }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <FieldLabel htmlFor={id} className="text-sm">{label}</FieldLabel>
        {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} className="mt-0.5" />
    </div>
  );
}

// One role at one campus, as a checkbox card with the role's description.
function RoleChoice({ id, role, checked, onChange, needsMfa }) {
  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/50 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
    >
      <Checkbox id={id} checked={checked} onCheckedChange={onChange} className="mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {role.name}
          {needsMfa && <Badge variant="outline">Two-factor</Badge>}
        </span>
        {role.description && <span className="text-xs text-muted-foreground">{role.description}</span>}
      </span>
    </label>
  );
}

// options: { campuses, roles, canManageRoles, mfaRoleCodes } — only used when creating.
// below / aside (edit only): extra cards shown under the details card and under the sign-in settings card.
// persons (edit only): the people of the campus this login may be linked to, [{ id, name, employeeNo }]; absent = the field is not shown.
export function UserForm({ user, options, below, aside, persons }) {
  const online = useOnlineStatus();
  const router = useRouter();
  const isEdit = Boolean(user);
  // The linked employee ("none" = no link). Kept outside react-hook-form because the picker works with strings.
  const [linkedPerson, setLinkedPerson] = useState(user?.person_id ? String(user.person_id) : "none");
  const personOptions = (persons ?? []).map((p) => ({ value: String(p.id), label: p.employeeNo ? `${p.name} · ${p.employeeNo}` : p.name }));
  const [pending, startTransition] = useTransition();
  const [submitError, setSubmitError] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  // "campusId:roleId" pairs the administrator ticked.
  const [selected, setSelected] = useState(() => new Set());

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(isEdit ? userEditFormSchema : userFormSchema),
    defaultValues: {
      username: user?.username ?? "",
      displayName: user?.display_name ?? "",
      email: user?.email ?? "",
      mobile: user?.mobile ?? "",
      gender: user?.gender ?? "",
      allowOtp: user ? Boolean(Number(user.otp_enabled)) : false,
      allowSensitive: user ? Boolean(Number(user.sensitive_access)) : false,
      disableMfa: user ? Boolean(Number(user.mfa_disabled)) : false,
      temporaryPassword: "",
      allowSignIn: true,
      forcePasswordChange: true,
      requireMfa: false,
      sendSetPasswordLink: false,
    },
  });
  const [typedName, typedEmail, allowSignIn, typedMobile, disableMfa] = useWatch({ control, name: ["displayName", "email", "allowSignIn", "mobile", "disableMfa"] });
  const canSendLink = Boolean(typedEmail?.trim()) && allowSignIn;
  const canAllowOtp = Boolean(typedMobile?.trim());
  // Only a Super Administrator / Administrator is offered the sensitive-data switch (the service refuses anyone else).
  const canGrantSensitive = Boolean(options?.canGrantSensitive);
  // The Disable two-factor switch is offered to the same two roles (the service refuses anyone else).
  const canManageMfaSwitch = Boolean(options?.canManageMfaSwitch);

  const mfaRoleCodes = new Set((options?.mfaRoleCodes ?? []).map((code) => String(code).toUpperCase()));
  const mfaRoleIds = new Set((options?.roles ?? []).filter((r) => mfaRoleCodes.has(String(r.code).toUpperCase())).map((r) => String(r.id)));
  const mfaFromRole = [...selected].some((pair) => mfaRoleIds.has(pair.split(":")[1]));

  function toggle(pair, on) {
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(pair);
      else next.delete(pair);
      return next;
    });
  }

  function onSubmit(data) {
    setSubmitError(null);
    startTransition(async () => {
      try {
        if (isEdit) {
          await unwrapAction(
            updateUserAction(user.id, {
              displayName: data.displayName,
              email: data.email ?? "",
              mobile: data.mobile ?? "",
              gender: data.gender ?? "",
              allowOtp: data.allowOtp && canAllowOtp,
              ...(canManageMfaSwitch ? { disableMfa: data.disableMfa } : {}),
              ...(canGrantSensitive ? { allowSensitive: data.allowSensitive } : {}),
              ...(persons ? { personId: linkedPerson === "none" ? null : Number(linkedPerson) } : {}),
            }),
          );
        } else {
          const result = await unwrapAction(
            createUserAction({
              username: data.username,
              displayName: data.displayName,
              email: data.email ?? "",
              mobile: data.mobile ?? "",
              gender: data.gender ?? "",
              temporaryPassword: data.temporaryPassword,
              assignments: [...selected].map((pair) => {
                const [campusId, roleId] = pair.split(":").map(Number);
                return { roleId, campusId };
              }),
              allowSignIn: data.allowSignIn,
              forcePasswordChange: data.forcePasswordChange,
              requireMfa: data.requireMfa && !(canManageMfaSwitch && data.disableMfa),
              allowOtp: data.allowOtp && canAllowOtp,
              ...(canManageMfaSwitch ? { disableMfa: data.disableMfa } : {}),
              ...(canGrantSensitive ? { allowSensitive: data.allowSensitive } : {}),
              sendSetPasswordLink: data.sendSetPasswordLink && canSendLink,
            }),
          );
          if (result?.linkEmailed === false) {
            notifyWarning("User created, email not sent", result.linkError);
          }
        }
        notifySaved({ entity: "user", name: data.displayName, isEdit });
        router.push("/users");
      } catch (error) {
        const message = error?.message ?? "Something went wrong. Try again.";
        setSubmitError(message);
        notifyError("Couldn't save user", message);
      }
    });
  }

  const saveBar = (
    <div className="flex flex-col gap-2">
      {submitError && (
        <p role="alert" className="text-sm text-destructive">
          {submitError}
        </p>
      )}
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          You&apos;re offline — this action requires a connection.
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center [&>button]:max-sm:w-full">
        <Button type="submit" disabled={pending || !online}>
          {pending ? "Saving..." : isEdit ? "Save changes" : "Create user"}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        {!isEdit && (
          <span className="text-xs text-muted-foreground sm:ml-auto">
            <span aria-hidden="true" className="text-destructive">*</span> required
          </span>
        )}
      </div>
    </div>
  );

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
      <SavingOverlay show={pending} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader className="border-b">
              {isEdit ? (
                <div className="flex min-w-0 flex-col">
                  <CardTitle>Profile details</CardTitle>
                  <CardDescription>Name and contact details. The username cannot be changed.</CardDescription>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <Avatar className="size-12">
                    <AvatarFallback className="bg-primary/10 text-base font-semibold text-primary">
                      {initials(typedName ?? "") || "?"}
                    </AvatarFallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-col">
                    <CardTitle className="truncate">{typedName?.trim() || "New user"}</CardTitle>
                    <CardDescription>Sign-in details for the new account.</CardDescription>
                  </div>
                </div>
              )}
              <CardAction>
                <UserInfoDialog />
              </CardAction>
            </CardHeader>
            <CardContent className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
              <Field className="gap-1.5" data-invalid={Boolean(errors.username)}>
                <FieldLabel htmlFor="username" className={isEdit ? "" : REQUIRED}>Username</FieldLabel>
                <Input id="username" {...register("username")} disabled={isEdit} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="jdoe" aria-invalid={Boolean(errors.username)} />
                <FieldError className="text-xs" errors={[errors.username]} />
                {!errors.username && (
                  <FieldDescription className="text-xs">
                    {isEdit ? "The username cannot be changed." : "Letters, numbers, dot, dash or underscore. Cannot be changed later."}
                  </FieldDescription>
                )}
              </Field>
              <Field className="gap-1.5" data-invalid={Boolean(errors.displayName)}>
                <FieldLabel htmlFor="displayName" className={REQUIRED}>Full name</FieldLabel>
                <Input id="displayName" {...register("displayName")} placeholder="Joao Doe" aria-invalid={Boolean(errors.displayName)} />
                <FieldError className="text-xs" errors={[errors.displayName]} />
                {!errors.displayName && <FieldDescription className="text-xs">Shown in lists and audit trails.</FieldDescription>}
              </Field>
              <Field className="gap-1.5 sm:col-span-2" data-invalid={Boolean(errors.email)}>
                <FieldLabel htmlFor="email">Email</FieldLabel>
                <Input id="email" type="email" {...register("email")} placeholder="Optional — needed for password reset" aria-invalid={Boolean(errors.email)} />
                <FieldError className="text-xs" errors={[errors.email]} />
              </Field>
              <Field className="gap-1.5">
                <FieldLabel htmlFor="gender">Gender</FieldLabel>
                <Controller
                  control={control}
                  name="gender"
                  render={({ field }) => (
                    <Select value={field.value || NOT_SET} onValueChange={(value) => field.onChange(value === NOT_SET ? "" : value)}>
                      <SelectTrigger id="gender" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NOT_SET}>Not set</SelectItem>
                        <SelectItem value="MALE">Male</SelectItem>
                        <SelectItem value="FEMALE">Female</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
                <FieldDescription className="text-xs">Optional. Only picks the placeholder portrait shown until a picture is uploaded.</FieldDescription>
              </Field>
              <Field className="gap-1.5" data-invalid={Boolean(errors.mobile)}>
                <FieldLabel htmlFor="mobile">Mobile number</FieldLabel>
                <Input id="mobile" type="tel" inputMode="numeric" autoComplete="off" {...register("mobile")} placeholder="Optional — 10-digit number for SMS codes" aria-invalid={Boolean(errors.mobile)} />
                <FieldError className="text-xs" errors={[errors.mobile]} />
                {!errors.mobile && <FieldDescription className="text-xs">Only used to send sign-in codes when OTP sign-in is allowed.</FieldDescription>}
              </Field>
              {isEdit && persons && (
                <Field className="gap-1.5 sm:col-span-2">
                  <FieldLabel htmlFor="personId">Linked employee</FieldLabel>
                  <SearchableSelect id="personId" value={linkedPerson} onValueChange={setLinkedPerson} options={personOptions} noneLabel="Not linked" placeholder="Search by name or employee number" />
                  <FieldDescription className="text-xs">Optional. Ties this login to an employee so the HRM dashboard shows their profile card. One employee, one login; every change is audited.</FieldDescription>
                </Field>
              )}
              {!isEdit && (
                <Field className="gap-1.5 sm:col-span-2" data-invalid={Boolean(errors.temporaryPassword)}>
                  <FieldLabel htmlFor="temporaryPassword" className={REQUIRED}>Temporary password</FieldLabel>
                  <div className="flex gap-2">
                    <Input
                      id="temporaryPassword"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      {...register("temporaryPassword")}
                      aria-invalid={Boolean(errors.temporaryPassword)}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      aria-pressed={showPassword}
                    >
                      {showPassword ? <EyeOff /> : <Eye />}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setValue("temporaryPassword", generatePassword(), { shouldValidate: true, shouldDirty: true });
                        setShowPassword(true);
                      }}
                    >
                      <Wand2 />
                      Generate
                    </Button>
                  </div>
                  <FieldError className="text-xs" errors={[errors.temporaryPassword]} />
                  <FieldDescription className="text-xs">
                    At least 10 characters with upper and lower case letters and a number. Give it to the user privately.
                  </FieldDescription>
                </Field>
              )}
            </CardContent>
          </Card>

          {isEdit && saveBar}
          {isEdit && below}
          {!isEdit && options?.canManageRoles && (
            <Card>
              <CardHeader>
                <CardTitle>Roles &amp; access</CardTitle>
                <CardDescription>
                  Optional. Choose what the person may do at each campus; roles can also be added after the account exists.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {options.campuses.map((campus) => (
                  <fieldset key={campus.id} className="flex flex-col gap-2">
                    <legend className="mb-1 text-xs font-medium text-muted-foreground">{campus.name}</legend>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {options.roles.map((role) => {
                        const pair = `${campus.id}:${role.id}`;
                        return (
                          <RoleChoice
                            key={pair}
                            id={`role-${pair.replace(":", "-")}`}
                            role={role}
                            checked={selected.has(pair)}
                            onChange={(on) => toggle(pair, Boolean(on))}
                            needsMfa={mfaRoleIds.has(String(role.id))}
                          />
                        );
                      })}
                    </div>
                  </fieldset>
                ))}
                <p role="status" className="flex items-start gap-2 text-xs text-muted-foreground">
                  {mfaFromRole && <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-chart-3" />}
                  <span>
                    {mfaFromRole
                      ? "A selected role requires two-factor sign-in. The person sets up an authenticator app at first sign-in."
                      : `${selected.size} ${selected.size === 1 ? "role" : "roles"} selected.`}
                  </span>
                </p>
              </CardContent>
            </Card>
          )}
        </div>

        {isEdit ? (
          <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Sign-in settings</CardTitle>
              <CardDescription>Applied when you save changes.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 text-sm">
              <Controller
                control={control}
                name="allowOtp"
                render={({ field }) => (
                  <SwitchRow
                    id="allowOtp"
                    label="Allow OTP sign-in"
                    hint={canAllowOtp ? "After the password, the user confirms a 6-digit code sent by SMS to the mobile number. Takes effect at the next request." : "Enter a mobile number to use this."}
                    checked={field.value && canAllowOtp}
                    onCheckedChange={field.onChange}
                    disabled={!canAllowOtp}
                  />
                )}
              />
              {canManageMfaSwitch && (
                <Controller
                  control={control}
                  name="disableMfa"
                  render={({ field }) => (
                    <SwitchRow
                      id="disableMfa"
                      label="Disable two-factor authentication"
                      hint="The user is never asked for a second factor at sign-in, whatever their role. Only a Super Administrator or Administrator can change this, and every change is audited."
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              )}
              {canGrantSensitive && (
                <Controller
                  control={control}
                  name="allowSensitive"
                  render={({ field }) => (
                    <SwitchRow
                      id="allowSensitive"
                      label="Allow sensitive-data access"
                      hint="Second key to bank, government ID, medical, disciplinary and salary data. The user also needs a role that holds the sensitive permission. Every view is audited."
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              )}
            </CardContent>
          </Card>
          {aside}
          </div>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Sign-in &amp; security</CardTitle>
              <CardDescription>How the new account may sign in.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Controller
                control={control}
                name="allowSignIn"
                render={({ field }) => (
                  <SwitchRow
                    id="allowSignIn"
                    label="Allow sign-in"
                    hint="Off creates the account disabled; turn it on later from the users list."
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                )}
              />
              <Controller
                control={control}
                name="forcePasswordChange"
                render={({ field }) => (
                  <SwitchRow
                    id="forcePasswordChange"
                    label="Change password at first sign-in"
                    hint={field.value ? "Recommended: the temporary password stops working after first use." : "The temporary password stays valid until the user changes it."}
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                )}
              />
              <Controller
                control={control}
                name="requireMfa"
                render={({ field }) => (
                  <SwitchRow
                    id="requireMfa"
                    label="Require two-factor (MFA)"
                    hint={
                      mfaFromRole
                        ? "Already required by a selected role."
                        : "The user must set up an authenticator app at first sign-in, even without an MFA-required role."
                    }
                    checked={(field.value || mfaFromRole) && !(canManageMfaSwitch && disableMfa)}
                    onCheckedChange={field.onChange}
                    disabled={mfaFromRole || (canManageMfaSwitch && disableMfa)}
                  />
                )}
              />
              {canManageMfaSwitch && (
                <Controller
                  control={control}
                  name="disableMfa"
                  render={({ field }) => (
                    <SwitchRow
                      id="disableMfa"
                      label="Disable two-factor authentication"
                      hint="The user is never asked for a second factor at sign-in, even with a role that normally requires one. Only a Super Administrator or Administrator can change this, and it is audited."
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              )}
              <Controller
                control={control}
                name="allowOtp"
                render={({ field }) => (
                  <SwitchRow
                    id="allowOtp"
                    label="Allow OTP sign-in"
                    hint={canAllowOtp ? "After the password, the user confirms a 6-digit code sent by SMS to the mobile number above." : "Enter a mobile number to use this."}
                    checked={field.value && canAllowOtp}
                    onCheckedChange={field.onChange}
                    disabled={!canAllowOtp}
                  />
                )}
              />
              {canGrantSensitive && (
                <Controller
                  control={control}
                  name="allowSensitive"
                  render={({ field }) => (
                    <SwitchRow
                      id="allowSensitive"
                      label="Allow sensitive-data access"
                      hint="Second key to bank, government ID, medical, disciplinary and salary data. The user also needs a role that holds the sensitive permission. Every view is audited."
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  )}
                />
              )}
              <Controller
                control={control}
                name="sendSetPasswordLink"
                render={({ field }) => (
                  <SwitchRow
                    id="sendSetPasswordLink"
                    label="Email a set-password link"
                    hint={canSendLink ? "Emails the user a one-time link to choose their own password." : "Enter an email address and allow sign-in to use this."}
                    checked={field.value && canSendLink}
                    onCheckedChange={field.onChange}
                    disabled={!canSendLink}
                  />
                )}
              />
            </CardContent>
          </Card>
        )}
      </div>

      {!isEdit && saveBar}
    </form>
  );
}
