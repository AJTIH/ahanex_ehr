import { z } from "zod";
import { day } from "@/features/employee/validations/employee-validation";
import { toCents } from "@/features/wage/rules/payLineRules";

// A monthly rupee amount as typed: up to 10 integer digits, at most 2 decimals, greater than 0. Kept as a STRING (never a float).
const amount = z
  .string({ message: "Enter a monthly amount greater than 0, with up to 2 decimals." })
  .trim()
  .refine((value) => toCents(value) !== null, "Enter a monthly amount greater than 0, with up to 2 decimals.");

export const idSchema = z.coerce.number({ message: "Not found." }).int().positive("Not found.");

export const addLineSchema = z.object({
  payHeadId: z.coerce.number({ message: "Choose a pay head." }).int().positive("Choose a pay head."),
  amount,
  effectiveFrom: z.string({ message: "Enter the day it starts." }).pipe(day),
});

export const changeLineSchema = z.object({
  amount,
  effectiveFrom: z.string({ message: "Enter the day the new amount starts." }).pipe(day),
});

export const endLineSchema = z.object({
  effectiveTo: z.string({ message: "Enter the day it ends." }).pipe(day),
});
