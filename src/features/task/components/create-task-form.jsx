"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ListChecks } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createTaskSchema } from "../validations/task-validation";
import { TASK_PRIORITIES, WORK_SOURCES } from "../constants/task-constants";
import { PEOPLE, PROJECTS } from "../data/sample-task-data";
import { FormFooter, useDesignPreviewSubmit } from "./form-footer";
import { SelectField, TextAreaField, TextField } from "./task-form-fields";

const projectOptions = PROJECTS.map((p) => ({ value: p.id, label: p.name }));
const peopleOptions = PEOPLE.map((p) => ({ value: p.id, label: `${p.name} · ${p.department}` }));
const sourceOptions = WORK_SOURCES.filter((s) => s.code !== "RECURRING").map((s) => ({ value: s.code, label: s.label }));
const priorityOptions = TASK_PRIORITIES.map((p) => ({ value: p.code, label: p.label }));

// Create task: any department can raise a task for itself or hand one to another team, with the source recorded.
export function CreateTaskForm({ defaultProjectId = "" }) {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(createTaskSchema),
    defaultValues: { title: "", projectId: defaultProjectId, assigneeId: "", source: "DEPARTMENT", priority: "MEDIUM", start: "", due: "", estimateHours: "", description: "" },
  });
  const onValid = useDesignPreviewSubmit({ entity: "Task", backHref: "/task/my-tasks" });

  return (
    <form onSubmit={handleSubmit(onValid)} className="flex flex-col gap-4">
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <ListChecks className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex flex-col">
              <CardTitle>New task</CardTitle>
              <CardDescription>Say what needs doing, who does it and by when.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <TextField register={register} errors={errors} name="title" label="Task name" required placeholder="e.g. Replace UPS batteries — Block B" className="sm:col-span-2" />
          <SelectField control={control} errors={errors} name="projectId" label="Project" required placeholder="Choose project" options={projectOptions} />
          <SelectField control={control} errors={errors} name="assigneeId" label="Assignee" placeholder="Unassigned" options={peopleOptions} description="Leave empty to put it in the department's queue." />
          <SelectField control={control} errors={errors} name="source" label="Requested by" options={sourceOptions} description="Where this work came from." />
          <SelectField control={control} errors={errors} name="priority" label="Priority" options={priorityOptions} />
          <TextField register={register} errors={errors} name="start" label="Start date" type="date" />
          <TextField register={register} errors={errors} name="due" label="Due date" type="date" />
          <TextField register={register} errors={errors} name="estimateHours" label="Estimated time (hours)" inputMode="decimal" placeholder="2" />
          <TextAreaField register={register} errors={errors} name="description" label="Description" rows={4} placeholder="Details, location, equipment tag, references…" className="sm:col-span-2" />
        </CardContent>
      </Card>
      <FormFooter submitLabel="Create task" submitting={isSubmitting} />
    </form>
  );
}
