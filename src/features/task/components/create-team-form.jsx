"use client";

import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Users } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { createTeamSchema } from "../validations/task-validation";
import { PRIVACY_OPTIONS } from "../constants/task-constants";
import { DEPARTMENTS, PEOPLE } from "../data/sample-task-data";
import { FormFooter, useDesignPreviewSubmit } from "./form-footer";
import { PersonAvatar } from "./task-badges";
import { SelectField, TextField } from "./task-form-fields";

const departmentOptions = DEPARTMENTS.map((d) => ({ value: d, label: d }));

// Create team: a team is a department group (e.g. Biomedical) that owns projects and shares a task queue.
export function CreateTeamForm() {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(createTeamSchema),
    defaultValues: { name: "", department: "", memberIds: [], privacy: "REQUEST" },
  });
  const typedName = useWatch({ control, name: "name" });
  const memberIds = useWatch({ control, name: "memberIds" });
  const onValid = useDesignPreviewSubmit({ entity: "Team", backHref: "/task/projects" });

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form onSubmit={handleSubmit(onValid)} className="flex flex-col gap-4">
        <Card>
          <CardHeader className="border-b">
            <CardTitle>Team details</CardTitle>
            <CardDescription>Teams keep a department&apos;s projects, people and queue together.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <TextField register={register} errors={errors} name="name" label="Team name" required placeholder='For example: "Biomedical" or "Nursing — ICU"' />
            <SelectField control={control} errors={errors} name="department" label="Department" required placeholder="Choose department" options={departmentOptions} />

            <Controller
              control={control}
              name="memberIds"
              render={({ field }) => (
                <FieldSet className="gap-2">
                  <FieldLegend variant="label" className="text-xs">
                    Members
                  </FieldLegend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {PEOPLE.map((person) => {
                      const checked = field.value.includes(person.id);
                      return (
                        <Field key={person.id} orientation="horizontal" className="items-center gap-2 rounded-md border px-2.5 py-1.5">
                          <Checkbox
                            id={`member-${person.id}`}
                            checked={checked}
                            onCheckedChange={(next) => field.onChange(next === true ? [...field.value, person.id] : field.value.filter((id) => id !== person.id))}
                          />
                          <FieldLabel htmlFor={`member-${person.id}`} className="flex-1 text-sm font-normal">
                            {person.name}
                            <span className="block text-xs text-muted-foreground">{person.department}</span>
                          </FieldLabel>
                        </Field>
                      );
                    })}
                  </div>
                  <FieldError className="text-xs" errors={[errors.memberIds]} />
                </FieldSet>
              )}
            />

            <Controller
              control={control}
              name="privacy"
              render={({ field }) => (
                <FieldSet className="gap-2">
                  <FieldLegend variant="label" className="text-xs">
                    Team privacy
                  </FieldLegend>
                  <RadioGroup value={field.value} onValueChange={field.onChange} className="gap-2">
                    {PRIVACY_OPTIONS.map((option) => (
                      <Field key={option.code} orientation="horizontal" className="items-start gap-2">
                        <RadioGroupItem id={`privacy-${option.code}`} value={option.code} className="mt-0.5" />
                        <div className="flex flex-col">
                          <FieldLabel htmlFor={`privacy-${option.code}`} className="text-sm">
                            {option.label}
                          </FieldLabel>
                          <FieldDescription className="text-xs">{option.description}</FieldDescription>
                        </div>
                      </Field>
                    ))}
                  </RadioGroup>
                </FieldSet>
              )}
            />
          </CardContent>
        </Card>
        <FormFooter submitLabel="Create team" submitting={isSubmitting} />
      </form>

      <aside aria-label="Team preview" className="hidden lg:block">
        <Card className="sticky top-0">
          <CardHeader className="border-b">
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-lg bg-muted">
                <Users className="size-5 text-muted-foreground" />
              </span>
              <CardTitle className="truncate">{typedName?.trim() || "New team"}</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold text-muted-foreground">Members</h3>
            {memberIds.length === 0 ? (
              <p className="text-sm text-muted-foreground">Members you add appear here.</p>
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {memberIds.map((id) => (
                  <li key={id} className="flex items-center gap-2 text-sm">
                    <PersonAvatar personId={id} size="sm" />
                    {PEOPLE.find((p) => p.id === id)?.name}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </aside>
    </div>
  );
}
