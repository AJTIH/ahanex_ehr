import "server-only";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/authorization";
import { PAGE_SIZE, pageWindow, parsePage } from "@/lib/pagination";
import * as reviewRepository from "@/features/review/repositories/reviewRepository";

const querySchema = z.object({
  role: z.string().trim().regex(/^[A-Z0-9_]{1,30}$/).optional().catch(undefined),
  status: z.enum(["ACTIVE", "LOCKED", "DISABLED"]).optional().catch(undefined),
  q: z.string().trim().max(100).optional().default(""),
  page: z.any().optional().transform(parsePage),
});

const n = (value) => Number(value ?? 0);

// Access review (Settings & Master -> Access review): who holds which role, where, with their sign-in and sensitive-data
// options. Read-only; needs REVIEW.VIEW, a campus-wide administration right held by the administrator roles. It lists
// roles and flags, never a password, hash, mobile number or any sensitive employee data.
export const reviewService = {
  async list(actor, input = {}) {
    await requirePermission(actor, "REVIEW.VIEW");
    const { role, status, q, page } = querySchema.parse(input);
    const filters = { role, status, q };
    const paging = pageWindow(page, PAGE_SIZE);

    const [rows, total, totals, roles] = await Promise.all([
      reviewRepository.listRows(filters, paging),
      reviewRepository.countRows(filters),
      reviewRepository.summary(),
      reviewRepository.listRoleOptions(),
    ]);

    return {
      filters: { role: role ?? "", status: status ?? "", q },
      page,
      pageSize: PAGE_SIZE,
      total,
      roleOptions: roles,
      summary: {
        users: n(totals.users),
        active: n(totals.active),
        locked: n(totals.locked),
        disabled: n(totals.disabled),
        neverSignedIn: n(totals.never_signed_in),
        noRole: n(totals.no_role),
        superAdmins: n(totals.super_admins),
        otpOn: n(totals.otp_on),
        sensitiveOn: n(totals.sensitive_on),
      },
      items: rows.map((row) => ({
        userId: Number(row.user_id),
        username: row.username,
        displayName: row.display_name,
        status: row.status,
        isLocked: Boolean(Number(row.is_locked)),
        lastLoginAt: row.last_login_at,
        requiresMfa: Boolean(Number(row.mfa_required)),
        mfaOff: Boolean(Number(row.mfa_disabled)),
        otpOn: Boolean(Number(row.otp_enabled)),
        sensitiveOn: Boolean(Number(row.sensitive_access)),
        assignmentId: row.assignment_id == null ? null : Number(row.assignment_id),
        roleCode: row.role_code ?? null,
        roleName: row.role_name ?? null,
        roleActive: row.role_active == null ? null : Boolean(Number(row.role_active)),
        scopeType: row.scope_type ?? null,
        scopeName: row.scope_name ?? null,
        campusName: row.campus_name ?? null,
      })),
    };
  },
};
