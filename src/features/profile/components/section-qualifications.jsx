"use client";

import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PASS_FAILS, PASS_FAIL_LABELS } from "@/features/profile/lib/profile-constants";
import { qualificationSchema } from "@/features/profile/validations/list-validation";
import { addQualificationAction, removeQualificationAction, restoreQualificationAction, updateQualificationAction } from "../actions/list-actions";
import { ProfileListSection } from "./profile-list-section";
import { ChoiceField, labelOptions, optionsOf } from "./profile-fields";

const defaultsOf = (row) => ({
  educationLevelId: row?.educationLevelId ?? null,
  courseId: row?.courseId ?? null,
  specializationId: row?.specializationId ?? null,
  boardId: row?.boardId ?? null,
  universityId: row?.universityId ?? null,
  year: row?.year ?? "",
  markOrGrade: row?.markOrGrade ?? "",
  passFail: row?.passFail ?? null,
});

const nameOf = (list, id) => list.find((item) => Number(item.id) === Number(id))?.name ?? "-";

// Level first, then the courses OF that level (a course belongs to one level). Changing the level clears a course that no longer fits.
function QualificationForm({ row, formId, disabled, onSubmit, masters }) {
  const { register, handleSubmit, control, setValue, getValues, formState: { errors } } = useForm({ resolver: zodResolver(qualificationSchema), defaultValues: defaultsOf(row) });
  const levelId = useWatch({ control, name: "educationLevelId" });
  const courseOptions = optionsOf(masters.courses.filter((course) => (levelId !== null && levelId !== undefined && Number(course.parentId) === Number(levelId)) || course.id === row?.courseId));
  return (
    <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <ChoiceField
        control={control}
        name="educationLevelId"
        id="qualification-educationLevelId"
        label="Education level"
        numeric
        options={optionsOf(masters.educationLevels)}
        error={errors.educationLevelId}
        disabled={disabled}
        onChange={(next) => {
          const course = masters.courses.find((item) => Number(item.id) === Number(getValues("courseId")));
          if (!course || next === null || Number(course.parentId) !== Number(next)) setValue("courseId", null, { shouldDirty: true });
        }}
      />
      <ChoiceField
        control={control}
        name="courseId"
        id="qualification-courseId"
        label="Course"
        numeric
        options={courseOptions}
        error={errors.courseId}
        disabled={disabled || levelId === null || levelId === undefined}
        description={levelId === null || levelId === undefined ? "Choose the education level first." : undefined}
      />
      <ChoiceField control={control} name="specializationId" id="qualification-specializationId" label="Specialization" numeric options={optionsOf(masters.specializations)} error={errors.specializationId} disabled={disabled} />
      <ChoiceField control={control} name="boardId" id="qualification-boardId" label="Board" numeric options={optionsOf(masters.boards)} error={errors.boardId} disabled={disabled} />
      <ChoiceField control={control} name="universityId" id="qualification-universityId" label="University" numeric options={optionsOf(masters.universities)} error={errors.universityId} disabled={disabled} />
      <Field className="gap-1" data-invalid={Boolean(errors.year)}>
        <FieldLabel htmlFor="qualification-year" className="text-xs">Year</FieldLabel>
        <Input id="qualification-year" type="number" inputMode="numeric" {...register("year")} disabled={disabled} aria-invalid={Boolean(errors.year)} />
        <FieldError className="text-xs" errors={[errors.year]} />
      </Field>
      <Field className="gap-1" data-invalid={Boolean(errors.markOrGrade)}>
        <FieldLabel htmlFor="qualification-markOrGrade" className="text-xs">Mark or grade</FieldLabel>
        <Input id="qualification-markOrGrade" {...register("markOrGrade")} disabled={disabled} aria-invalid={Boolean(errors.markOrGrade)} />
        <FieldError className="text-xs" errors={[errors.markOrGrade]} />
      </Field>
      <ChoiceField control={control} name="passFail" id="qualification-passFail" label="Result" options={labelOptions(PASS_FAILS, PASS_FAIL_LABELS)} error={errors.passFail} disabled={disabled} />
    </form>
  );
}

// rows: profileService.get(...).qualifications; masters: { educationLevels, courses, specializations, boards, universities } (each with the
// stored-but-deactivated values included and marked, see profile-page).
export function SectionQualifications({ personId, rows, masters, readOnly = false }) {
  const renderItem = (row) => ({
    title: nameOf(masters.courses, row.courseId) ?? "Course",
    lines: [
      [nameOf(masters.educationLevels, row.educationLevelId), row.specializationId && nameOf(masters.specializations, row.specializationId)].filter(Boolean).join(" · "),
      [row.universityId && nameOf(masters.universities, row.universityId), row.boardId && nameOf(masters.boards, row.boardId)].filter(Boolean).join(" / "),
      [row.year, [row.markOrGrade, row.passFail && PASS_FAIL_LABELS[row.passFail]].filter(Boolean).join(" - ")].filter(Boolean).join(" | "),
    ],
  });
  return (
    <ProfileListSection
      id="qualifications"
      title="Qualifications"
      description="Education from school onwards: level, course, specialization, board or university."
      noun="qualification"
      rows={rows}
      renderItem={renderItem}
      readOnly={readOnly}
      emptyMessage="No qualifications listed yet."
      describeRow={(row) => `qualification ${nameOf(masters.courses, row.courseId)}`}
      renderForm={(props) => <QualificationForm key={props.row?.id ?? "new"} masters={masters} {...props} />}
      onAdd={(data) => addQualificationAction(personId, data)}
      onUpdate={(row, data) => updateQualificationAction(personId, row.id, data)}
      onDeactivate={(row, data) => removeQualificationAction(personId, row.id, data)}
      onReactivate={(row, data) => restoreQualificationAction(personId, row.id, data)}
    />
  );
}
