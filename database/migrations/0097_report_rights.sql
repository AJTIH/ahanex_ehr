-- 0097_report_rights.sql
-- Clinic, dashboard and reports (decided 2026-11-29). No new tables: the reports are read-only aggregates over the visit, billing, pharmacy,
-- payment, refund and stock tables.
-- What/why: three rights (module RPT). Money figures for the whole clinic are management information, so reading them has its own right,
--           and a download has another (every download is audited):
--             RPT.ACCESS  open the Clinic dashboard and the report pages
--             RPT.VIEW    read the dashboard and the reports
--             RPT.EXPORT  download a report as a CSV file
--           Administrators get all three; other roles are given them in the role editor.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('RPT.ACCESS', 'RPT', 'Open the Clinic dashboard and reports'),
  ('RPT.VIEW',   'RPT', 'View the dashboard and the reports (collection, billing, outstanding, stock value)'),
  ('RPT.EXPORT', 'RPT', 'Download a report as a CSV file (every download is audited)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.module = 'RPT'
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
