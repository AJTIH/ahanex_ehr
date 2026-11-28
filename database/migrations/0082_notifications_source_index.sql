-- 0082_notifications_source_index.sql
-- Notifications: an index for "was a note of this kind about this record already written since a time?" (doc/plan/plan-hrm-leave-followup-lr4.md, owner question B6).
-- What/why: the Remind button of the leave Applications list sends at most one reminder per application per day. It asks the notification engine
--           (notificationService.existsSince -> notificationRepository.existsSince) whether a LEAVE_REMINDER about that application exists since India midnight.
--           The table only had indexes by user, so every Remind read the whole table, while the application row was locked. This index answers it directly.
--           Nothing else reads by source today; no column, row or behaviour changes.
--             idx_notifications_source  (source_module, source_id, kind, created_at)
-- Tables: notifications (alter: one index)
-- To undo: ALTER TABLE notifications DROP INDEX idx_notifications_source;

ALTER TABLE notifications
  ADD INDEX idx_notifications_source (source_module, source_id, kind, created_at);
