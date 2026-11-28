"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/lib/auth/run-action";
import { AppError, toActionErrorMessage } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { leaveTypeService } from "@/features/leave-type/services/leaveTypeService";
import { saveCategoryMatrixSchema } from "@/features/leave-balance/validations/leave-by-category-validation";

const PAGE = "/settings/hrm/leave-by-category";
const LEAVE_TYPES = "/settings/hrm/leave-types";

// Reload after a stale refusal: the matrix of one category, read fresh.
export async function getLeaveCategoryMatrixAction(employmentCategoryId) {
  return runAction(async (actor) => leaveTypeService.getCategoryMatrix(actor, employmentCategoryId));
}

// One save of the "Leave by category" screen. There is no second writer: each changed leave type goes through leaveTypeService.saveEntitlements
// (one row = this category; a row with every field empty removes the rule, the service's own rule), one after the other, each in its own transaction.
// A refusal for one type (stale token, invalid value) is reported for that type and does not hide the types that were saved.
// Returns { saved: [{ leaveTypeId, updatedAt }], failed: [{ leaveTypeId, code, message }] } - updatedAt is the new stale-save token.
export async function saveLeaveCategoryMatrixAction(data) {
  return runAction(async (actor) => {
    const { employmentCategoryId, changes } = saveCategoryMatrixSchema.parse(data);
    const saved = [];
    const failed = [];
    for (const change of changes) {
      try {
        const result = await leaveTypeService.saveEntitlements(actor, change.leaveTypeId, {
          expectedUpdatedAt: change.expectedUpdatedAt,
          rows: [{ ...change.row, employmentCategoryId }],
        });
        saved.push({ leaveTypeId: change.leaveTypeId, updatedAt: result.updatedAt });
      } catch (error) {
        // No right at all fails the whole call (nothing was written); anything else is reported for this leave type only.
        if (error?.code === "FORBIDDEN" || error?.code === "UNAUTHENTICATED") throw error;
        if (error instanceof AppError || error?.name === "ZodError") {
          failed.push({ leaveTypeId: change.leaveTypeId, code: error.code ?? "VALIDATION_ERROR", message: toActionErrorMessage(error) });
        } else {
          logger.error("Leave by category: saving one leave type failed", { error });
          failed.push({ leaveTypeId: change.leaveTypeId, code: "INTERNAL_ERROR", message: "Something went wrong. Try again." });
        }
      }
    }
    if (saved.length > 0) {
      revalidatePath(PAGE);
      revalidatePath(LEAVE_TYPES); // the types' entitlement tokens moved
    }
    return { saved, failed };
  });
}
