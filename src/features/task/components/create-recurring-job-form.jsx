"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Repeat } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createRecurringJobSchema } from "../validations/task-validation";
import { JOB_TYPES, RECURRENCE_FREQUENCIES } from "../constants/task-constants";
import { DEPARTMENTS, PEOPLE, TODAY } from "../data/sample-task-data";
import { FormFooter, useDesignPreviewSubmit } from "./form-footer";
import { SelectField, TextAreaField, TextField } from "./task-form-fields";

const typeOptions = JOB_TYPES.map((t) => ({ value: t.code, label: t.label }));
const frequencyOptions = RECURRENCE_FREQUENCIES.map((f) => ({ value: f.code, label: f.label }));
const departmentOptions = DEPARTMENTS.map((d) => ({ value: d, label: d }));
const peopleOptions = PEOPLE.map((p) => ({ value: p.id, label: `${p.name} · ${p.department}` }));

// A recurring job creates one task each time it falls due — daily rounds, preventive maintenance, periodic reports.
export function CreateRecurringJobForm() {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(createRecurringJobSchema),
    defaultValues: { name: "", type: "ROUND", department: "", assigneeId: "", frequency: "DAILY", firstRun: TODAY, time: "09:00", location: "", checklist: "" },
  });
  const onValid = useDesignPreviewSubmit({ entity: "Recurring job", backHref: "/task/schedules" });

  return (
    <form onSubmit={handleSubmit(onValid)} className="flex flex-col gap-4">
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <Repeat className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex flex-col">
              <CardTitle>New recurring job</CardTitle>
              <CardDescription>A task is created for the assignee every time this job falls due.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <TextField register={register} errors={errors} name="name" label="Job name" required placeholder="e.g. Oxygen manifold daily check" className="sm:col-span-2" />
          <SelectField control={control} errors={errors} name="type" label="Kind of job" options={typeOptions} />
          <SelectField control={control} errors={errors} name="department" label="Department" required placeholder="Choose department" options={departmentOptions} />
          <SelectField control={control} errors={errors} name="assigneeId" label="Assigned to" required placeholder="Choose person" options={peopleOptions} />
          <SelectField control={control} errors={errors} name="frequency" label="Repeats" options={frequencyOptions} />
          <TextField register={register} errors={errors} name="firstRun" label="First run" type="date" required />
          <TextField register={register} errors={errors} name="time" label="Time" type="time" required />
          <TextField register={register} errors={errors} name="location" label="Location / equipment" placeholder="Block, floor, room or asset tag" className="sm:col-span-2" />
          <TextAreaField register={register} errors={errors} name="checklist" label="Checklist" rows={4} placeholder="One step per line, e.g. Check pressure gauge reading" className="sm:col-span-2" />
        </CardContent>
      </Card>
      <FormFooter submitLabel="Create recurring job" submitting={isSubmitting} />
    </form>
  );
}
