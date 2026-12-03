-- IP module, part 10: Reports. Read-only reports of the inpatient stay: bed occupancy now, the daily census, IP revenue by category and patient statistics by
-- department. They use the tables of the other IP parts and add none of their own; only the rights are new.
-- Rights (module IP): IP.REPORT.ACCESS / VIEW / EXPORT (download as CSV; every download is audited). Super admin and Admin get all of them.
-- Tables: permissions, role_permissions (insert rows)

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.REPORT.ACCESS', 'IP', 'Open the IP reports'),
  ('IP.REPORT.VIEW',   'IP', 'View the IP reports: occupancy, daily census, revenue and patient statistics'),
  ('IP.REPORT.EXPORT', 'IP', 'Download an IP report as a CSV file (every download is audited)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.REPORT.ACCESS', 'IP.REPORT.VIEW', 'IP.REPORT.EXPORT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
