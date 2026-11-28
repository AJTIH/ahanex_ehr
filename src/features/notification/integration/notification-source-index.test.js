import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db/mysql";
import { closePool } from "../../../../test-support/integration-db.js";

afterAll(closePool);

// Migration 0082 against a real MySQL: the index behind "was a note of this kind about this record already written since a time?" (the once-a-day Remind check).
describe("migration 0082 - the notifications source index", () => {
  it("has the index on source module, source id, kind and time, in that order", async () => {
    const [rows] = await db.execute(
      "SELECT column_name AS col FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'notifications' AND index_name = 'idx_notifications_source' ORDER BY seq_in_index",
    );
    expect(rows.map((r) => r.col)).toEqual(["source_module", "source_id", "kind", "created_at"]);
  });

  it("the Remind lookup uses it instead of reading the whole table", async () => {
    const [plan] = await db.query(
      "EXPLAIN SELECT 1 FROM notifications WHERE campus_id = 1 AND kind = 'LEAVE_REMINDER' AND source_module = 'leave_application' AND source_id = 5 AND created_at >= '2026-01-01' LIMIT 1",
    );
    expect(plan[0].key).toBe("idx_notifications_source");
  });

  it("keeps the other notification indexes (the bell and the list still use them)", async () => {
    const [rows] = await db.execute("SELECT DISTINCT index_name AS name FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'notifications'");
    const names = rows.map((r) => r.name);
    for (const name of ["PRIMARY", "idx_notifications_unread", "idx_notifications_user_campus", "idx_notifications_source"]) expect(names).toContain(name);
  });
});
