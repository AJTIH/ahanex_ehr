// Carries the same fields as the standard error response shape (doc/development/api-standard.md
// §1) so a future API route/Server Action can catch this and return it directly, without
// re-deriving a message/code from a generic Error.
export class AppError extends Error {
  constructor(message, { code, status = 400, retryAfter } = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

// Standard error factories — keep codes/statuses in one place.
export const errors = {
  validation: (message = "Invalid request data.", fieldErrors) => {
    const error = new AppError(message, { code: "VALIDATION_ERROR", status: 400 });
    error.fieldErrors = fieldErrors;
    return error;
  },
  unauthenticated: (message = "Please sign in to continue.") =>
    new AppError(message, { code: "UNAUTHENTICATED", status: 401 }),
  forbidden: (message = "You do not have permission to do this.") =>
    new AppError(message, { code: "FORBIDDEN", status: 403 }),
  notFound: (message = "Not found.") => new AppError(message, { code: "NOT_FOUND", status: 404 }),
  conflict: (message = "This record already exists.") =>
    new AppError(message, { code: "CONFLICT", status: 409 }),
  rateLimited: (retryAfter) =>
    new AppError("Too many attempts. Please try again later.", {
      code: "RATE_LIMITED",
      status: 429,
      retryAfter,
    }),
};

export function isDuplicateEntryError(error) {
  return error?.code === "ER_DUP_ENTRY";
}

// Maps any thrown value to the standard, client-safe error response. SQL errors, stack traces and
// raw ZodErrors never reach the client; anything unrecognised becomes a generic 500.
// `onUnexpected` lets the caller log the real error server-side.
export function toErrorResponse(error, onUnexpected) {
  if (error instanceof AppError) {
    return {
      status: error.status,
      retryAfter: error.retryAfter,
      body: {
        success: false,
        message: error.message,
        code: error.code ?? "ERROR",
        ...(error.fieldErrors ? { errors: error.fieldErrors } : {}),
      },
    };
  }
  if (error?.name === "ZodError") {
    const fieldErrors = {};
    for (const issue of error.issues ?? []) {
      const key = issue.path?.[0] ?? "_";
      (fieldErrors[key] ??= []).push(issue.message);
    }
    return {
      status: 400,
      body: { success: false, message: "Invalid request data.", code: "VALIDATION_ERROR", errors: fieldErrors },
    };
  }
  if (isDuplicateEntryError(error)) {
    return {
      status: 409,
      body: { success: false, message: "This record already exists.", code: "CONFLICT" },
    };
  }
  onUnexpected?.(error);
  return {
    status: 500,
    body: { success: false, message: "Something went wrong. Please try again.", code: "INTERNAL_ERROR" },
  };
}

// A thrown ZodError's own .message is JSON.stringify(issues) — never fit for a person to read.
// Server Actions that let validation/business errors propagate (rather than returning a
// { error } object) should catch with this before the message reaches the client.
export function toActionErrorMessage(error) {
  if (error instanceof AppError) {
    return error.message;
  }
  if (error?.name === "ZodError") {
    return error.issues?.[0]?.message ?? "Invalid input.";
  }
  throw error;
}
