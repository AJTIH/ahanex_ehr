-- 0067_verify_from_date_setting.sql
-- Profile verification due dates apply only to employees who joined on or after this date (Profile completion master); staff who joined
-- earlier (the imported legacy staff) can still be verified but show no due date and are never "Overdue". Default: the day the feature went live.
-- Tables: app_settings (insert one row; no schema change)

INSERT IGNORE INTO app_settings (setting_key, setting_value) VALUES ('hr.verify_from_date', '2026-11-24');
