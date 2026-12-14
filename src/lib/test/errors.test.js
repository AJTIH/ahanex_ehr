import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AppError, asStockBusy, errors, isDuplicateEntryError, isLockContentionError, toActionErrorMessage, toErrorResponse, validationMessage } from "@/lib/errors";

describe("errors factories", () => {
  it.each([
    ["validation", 400, "VALIDATION_ERROR"],
    ["unauthenticated", 401, "UNAUTHENTICATED"],
    ["forbidden", 403, "FORBIDDEN"],
    ["notFound", 404, "NOT_FOUND"],
    ["conflict", 409, "CONFLICT"],
  ])("%s carries status %i and code %s", (name, status, code) => {
    const error = errors[name]();
    expect(error).toBeInstanceOf(AppError);
    expect(error.status).toBe(status);
    expect(error.code).toBe(code);
  });

  it("rateLimited keeps the retry delay", () => {
    expect(errors.rateLimited(90)).toMatchObject({ status: 429, code: "RATE_LIMITED", retryAfter: 90 });
  });
});

describe("toErrorResponse", () => {
  it("maps an AppError to the standard envelope with its field errors", () => {
    const error = errors.validation("Bad input.", { name: ["Required."] });
    expect(toErrorResponse(error)).toEqual({
      status: 400,
      retryAfter: undefined,
      body: { success: false, message: "Bad input.", code: "VALIDATION_ERROR", errors: { name: ["Required."] } },
    });
  });

  it("maps a ZodError to VALIDATION_ERROR grouped by field, never the raw error", () => {
    const result = z.object({ name: z.string().min(1, "Enter a name.") }).safeParse({ name: "" });
    const response = toErrorResponse(result.error);
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      success: false,
      message: "Invalid request data.",
      code: "VALIDATION_ERROR",
      errors: { name: ["Enter a name."] },
    });
  });

  it("maps a MySQL duplicate key to a generic 409 without SQL text", () => {
    const sqlError = Object.assign(new Error("ER_DUP_ENTRY: Duplicate entry 'X' for key 'uk_roles_code'"), {
      code: "ER_DUP_ENTRY",
    });
    const response = toErrorResponse(sqlError);
    expect(response.status).toBe(409);
    expect(JSON.stringify(response.body)).not.toMatch(/uk_roles_code|Duplicate entry/);
  });

  it("hides unexpected errors behind a generic 500 and reports them to the caller", () => {
    const onUnexpected = vi.fn();
    const boom = new Error("connect ECONNREFUSED 10.0.0.5:3306");
    const response = toErrorResponse(boom, onUnexpected);
    expect(response.status).toBe(500);
    expect(response.body.code).toBe("INTERNAL_ERROR");
    expect(response.body.message).not.toMatch(/ECONNREFUSED/);
    expect(onUnexpected).toHaveBeenCalledWith(boom);
  });
});

describe("toActionErrorMessage", () => {
  it("returns an AppError's message", () => {
    expect(toActionErrorMessage(errors.conflict("Already exists."))).toBe("Already exists.");
  });

  it("returns the first zod issue, not the JSON dump", () => {
    const { error } = z.object({ code: z.string().min(3, "Too short.") }).safeParse({ code: "a" });
    expect(toActionErrorMessage(error)).toBe("Too short.");
  });

  it("rethrows anything unexpected", () => {
    const boom = new Error("socket hang up");
    expect(() => toActionErrorMessage(boom)).toThrow(boom);
  });
});

describe("isDuplicateEntryError", () => {
  it("recognises only ER_DUP_ENTRY", () => {
    expect(isDuplicateEntryError({ code: "ER_DUP_ENTRY" })).toBe(true);
    expect(isDuplicateEntryError({ code: "ER_NO_SUCH_TABLE" })).toBe(false);
    expect(isDuplicateEntryError(null)).toBe(false);
  });
});

describe("lock contention", () => {
  it.each([[{ code: "ER_LOCK_DEADLOCK" }], [{ code: "ER_LOCK_WAIT_TIMEOUT" }], [{ errno: 1213 }], [{ errno: 1205 }]])("%j is lock contention", (error) => {
    expect(isLockContentionError(error)).toBe(true);
  });

  it("is not set off by other errors", () => {
    expect(isLockContentionError(new Error("x"))).toBe(false);
    expect(isLockContentionError({ code: "ER_DUP_ENTRY", errno: 1062 })).toBe(false);
    expect(isLockContentionError(null)).toBe(false);
  });

  it("asStockBusy turns a deadlock into a friendly 409 and returns anything else unchanged", () => {
    const busy = asStockBusy({ code: "ER_LOCK_DEADLOCK", errno: 1213, sqlMessage: "Deadlock found" });
    expect(busy).toBeInstanceOf(AppError);
    expect(busy).toMatchObject({ status: 409, code: "STOCK_BUSY", message: "The stock was busy with another entry. Please save again." });
    const other = errors.validation("x");
    expect(asStockBusy(other)).toBe(other);
    const plain = new Error("boom");
    expect(asStockBusy(plain)).toBe(plain);
  });
});

describe("validationMessage", () => {
  it("gives the message of a validation failure and null for anything else", () => {
    expect(validationMessage(errors.validation("Choose a range of at most 366 days."))).toBe("Choose a range of at most 366 days.");
    expect(validationMessage(z.string().min(3).safeParse("a").error)).toBeTruthy();
    expect(validationMessage(errors.forbidden())).toBeNull();
    expect(validationMessage(new Error("x"))).toBeNull();
  });
});
