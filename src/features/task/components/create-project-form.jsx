"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { FolderKanban } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createProjectSchema } from "../validations/task-validation";
import { DEPARTMENTS, PEOPLE } from "../data/sample-task-data";
import { FormFooter, useDesignPreviewSubmit } from "./form-footer";
import { SelectField, TextAreaField, TextField } from "./task-form-fields";

const departmentOptions = DEPARTMENTS.map((d) => ({ value: d, label: d }));
const ownerOptions = PEOPLE.map((p) => ({ value: p.id, label: `${p.name} · ${p.department}` }));
const kindOptions = [
  { value: "PROJECT", label: "Project" },
  { value: "ACCREDITATION", label: "Accreditation / compliance" },
  { value: "QUEUE", label: "Request queue" },
];

export function CreateProjectForm() {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(createProjectSchema),
    defaultValues: { name: "", department: "", ownerId: "", kind: "PROJECT", start: "", due: "", description: "" },
  });
  const onValid = useDesignPreviewSubmit({ entity: "Project", backHref: "/task/projects" });

  return (
    <form onSubmit={handleSubmit(onValid)} className="flex flex-col gap-4">
      <Card>
        <CardHeader className="border-b">
          <div className="flex items-center gap-3">
            <Avatar className="size-12">
              <AvatarFallback className="bg-primary/10 text-primary">
                <FolderKanban className="size-5" />
              </AvatarFallback>
            </Avatar>
            <div className="flex flex-col">
              <CardTitle>New project</CardTitle>
              <CardDescription>A project groups the tasks of one effort, such as an accreditation or an upgrade.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <TextField register={register} errors={errors} name="name" label="Project name" required placeholder="e.g. NABH accreditation 2027" className="sm:col-span-2" />
          <SelectField control={control} errors={errors} name="department" label="Owning department" required placeholder="Choose department" options={departmentOptions} />
          <SelectField control={control} errors={errors} name="ownerId" label="Project owner" required placeholder="Choose owner" options={ownerOptions} />
          <SelectField control={control} errors={errors} name="kind" label="Type" options={kindOptions} />
          <span className="hidden sm:block" />
          <TextField register={register} errors={errors} name="start" label="Start date" type="date" />
          <TextField register={register} errors={errors} name="due" label="End date" type="date" />
          <TextAreaField register={register} errors={errors} name="description" label="Description" rows={4} placeholder="What is this for and what does done look like?" className="sm:col-span-2" />
        </CardContent>
      </Card>
      <FormFooter submitLabel="Create project" submitting={isSubmitting} />
    </form>
  );
}
