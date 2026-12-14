-- IP credit customers master: the insurance companies and corporates a discharge bill can be put on credit to.
--   ip_credit_customers      the master: code, name, type (INSURANCE / CORPORATE), contact. Switched off, never deleted.
--   ip_discharge_entries     gains pay_type (CASH / CREDIT) and credit_customer_id, chosen when the discharge bill is made.
-- Rights (module IP): IP.CREDITCUST.ACCESS / VIEW / ADD / EDIT. Super admin and Admin get them.
-- Tables: ip_credit_customers (create); ip_discharge_entries (alter); permissions, role_permissions (insert rows)

CREATE TABLE ip_credit_customers (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  code             VARCHAR(10)  NOT NULL,
  name             VARCHAR(120) NOT NULL,
  customer_type    VARCHAR(10)  NOT NULL,
  contact_person   VARCHAR(80)  NULL,
  phone            VARCHAR(20)  NULL,
  is_active        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  updated_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by       BIGINT UNSIGNED NULL,
  CONSTRAINT uk_ip_credit_customers_code UNIQUE (campus_id, code),
  CONSTRAINT uk_ip_credit_customers_name UNIQUE (campus_id, name),
  CONSTRAINT fk_ip_credit_customers_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_ip_credit_customers_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_ip_credit_customers_type CHECK (customer_type IN ('INSURANCE', 'CORPORATE'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE ip_discharge_entries
  ADD COLUMN pay_type VARCHAR(6) NULL,
  ADD COLUMN credit_customer_id BIGINT UNSIGNED NULL,
  ADD CONSTRAINT fk_ip_discharge_entries_credit_customers FOREIGN KEY (credit_customer_id) REFERENCES ip_credit_customers (id),
  ADD CONSTRAINT chk_ip_discharge_entries_pay_type CHECK (pay_type IS NULL OR pay_type IN ('CASH', 'CREDIT'));

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.CREDITCUST.ACCESS', 'IP', 'Open the Credit customers page (Settings → IP settings)'),
  ('IP.CREDITCUST.VIEW',   'IP', 'See the insurance and corporate credit customers'),
  ('IP.CREDITCUST.ADD',    'IP', 'Add a credit customer'),
  ('IP.CREDITCUST.EDIT',   'IP', 'Change a credit customer: name, type, contact, active or not');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.CREDITCUST.ACCESS', 'IP.CREDITCUST.VIEW', 'IP.CREDITCUST.ADD', 'IP.CREDITCUST.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
