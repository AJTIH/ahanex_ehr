import { beforeEach, describe, expect, it, vi } from "vitest";

// withTransaction + afterCommit (AW4): work registered inside a transaction runs only after the COMMIT, never on a rollback, and a
// failing task never fails the caller.

const conn = vi.hoisted(() => ({ beginTransaction: vi.fn(), commit: vi.fn(), rollback: vi.fn(), release: vi.fn() }));
vi.mock("@/lib/db/mysql", () => ({ db: { getConnection: vi.fn(async () => conn) } }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));

const { afterCommit, withTransaction } = await import("@/lib/db/transaction");
const { logger } = await import("@/lib/logger");
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => vi.clearAllMocks());

describe("afterCommit", () => {
  it("runs the task after the commit, not before", async () => {
    const task = vi.fn();
    const result = await withTransaction(async (c) => {
      afterCommit(c, task);
      expect(task).not.toHaveBeenCalled();
      return 7;
    });
    expect(result).toBe(7);
    await flush();
    expect(task).toHaveBeenCalledTimes(1);
    expect(conn.commit.mock.invocationCallOrder[0]).toBeLessThan(task.mock.invocationCallOrder[0]);
  });

  it("drops the task when the transaction rolls back", async () => {
    const task = vi.fn();
    await expect(
      withTransaction(async (c) => {
        afterCommit(c, task);
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await flush();
    expect(task).not.toHaveBeenCalled();
    expect(conn.rollback).toHaveBeenCalled();
    // The next transaction on the same (pooled) connection does not inherit it.
    await withTransaction(async () => undefined);
    await flush();
    expect(task).not.toHaveBeenCalled();
  });

  it("a failing task is logged and never fails the committed transaction", async () => {
    const result = await withTransaction(async (c) => {
      afterCommit(c, () => Promise.reject(new Error("SMTP down")));
      return "ok";
    });
    expect(result).toBe("ok");
    await flush();
    expect(logger.error).toHaveBeenCalledWith("After-commit task failed", expect.any(Object));
  });

  it("ignores a connection that is not an object (a test double)", () => {
    expect(() => afterCommit(undefined, vi.fn())).not.toThrow();
  });
});
