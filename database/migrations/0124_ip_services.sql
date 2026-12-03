-- IP module, part 5: Service entry. The hospital services given to an admitted patient (procedures, nursing, physiotherapy, equipment, theatre ...), posted
-- as charges of the admission. The service items are the Procedure master (its group is the service category, its rate with the lowest and highest a line
-- may carry is the tariff), so there is one list of services and one rate rule for the OP billing desk and the IP stay.
--   ip_service_orders     a doctor's (or department's) request for a service: the item and the quantity; status ORDERED -> PERFORMED or CANCELLED
--   ip_service_entries    a service performed and posted: the item as named that day, department, doctor, quantity, rate, discount, amount, who performed it,
--                         remarks. Never edited or deleted: a discount or a cancellation is recorded with its reason. IP billing reads the ACTIVE lines as the
--                         source of these charges. order_id links an entry to the order it fulfils (NULL for a direct entry).
--   ip_service_settings   whether a service may be entered directly, without a doctor's order (default yes); when off, services come from orders only
-- Rights (module IP): IP.SERVICE.ACCESS / VIEW / ADD (enter a performed service) / EDIT (give a discount) / CANCEL.ADD (cancel an order or an entry),
-- IP.SERVICE.ORDER.ADD (order a service), IP.SERVICE.POLICY.EDIT (the direct-entry switch). Super admin and Admin get all of them; the Doctor role gets
-- IP.SERVICE.ACCESS, VIEW and IP.SERVICE.ORDER.ADD.
-- Tables: ip_service_orders, ip_service_entries, ip_service_settings (create); permissions, role_permissions (insert rows)

CREATE TABLE ip_service_orders (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  admission_id   BIGINT UNSIGNED NOT NULL,
  procedure_id   BIGINT UNSIGNED NOT NULL,
  quantity       SMALLINT UNSIGNED NOT NULL,
  remarks        VARCHAR(250) NULL,
  doctor_id      BIGINT UNSIGNED NULL,                     -- the doctor the ordering login is linked to, when there is one
  status         VARCHAR(10)  NOT NULL DEFAULT 'ORDERED',  -- ORDERED, PERFORMED, CANCELLED
  ordered_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ordered_by     BIGINT UNSIGNED NOT NULL,
  cancelled_at   DATETIME(3)  NULL,
  cancelled_by   BIGINT UNSIGNED NULL,
  cancel_reason  VARCHAR(250) NULL,
  CONSTRAINT fk_ip_service_orders_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_service_orders_procedures FOREIGN KEY (procedure_id) REFERENCES procedures (id),
  CONSTRAINT fk_ip_service_orders_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_service_orders_users FOREIGN KEY (ordered_by) REFERENCES users (id),
  CONSTRAINT chk_ip_service_orders_quantity CHECK (quantity > 0),
  INDEX idx_ip_service_orders_admission (admission_id, status),
  INDEX idx_ip_service_orders_status (campus_id, status, ordered_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_service_entries (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  admission_id     BIGINT UNSIGNED NOT NULL,
  order_id         BIGINT UNSIGNED NULL,
  performed_at     DATETIME(3)  NOT NULL,
  procedure_id     BIGINT UNSIGNED NOT NULL,
  procedure_code   VARCHAR(10)  NOT NULL,
  procedure_name   VARCHAR(150) NOT NULL,
  group_name       VARCHAR(150) NOT NULL,                 -- the service category as named that day
  category_name    VARCHAR(150) NOT NULL,
  department_id    BIGINT UNSIGNED NULL,
  doctor_id        BIGINT UNSIGNED NULL,
  quantity         SMALLINT UNSIGNED NOT NULL,
  rate             DECIMAL(10,2) NOT NULL,
  amount           DECIMAL(10,2) NOT NULL,                -- quantity x rate, worked out on the server
  discount_amount  DECIMAL(10,2) NOT NULL DEFAULT 0,
  discount_reason  VARCHAR(150) NULL,
  net_amount       DECIMAL(10,2) NOT NULL,
  performed_by     VARCHAR(120) NULL,                     -- the person who gave the service (the provider)
  remarks          VARCHAR(250) NULL,
  status           VARCHAR(10)  NOT NULL DEFAULT 'ACTIVE',
  cancelled_at     DATETIME(3)  NULL,
  cancelled_by     BIGINT UNSIGNED NULL,
  cancel_reason    VARCHAR(250) NULL,
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_service_entries_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_service_entries_orders FOREIGN KEY (order_id) REFERENCES ip_service_orders (id),
  CONSTRAINT fk_ip_service_entries_procedures FOREIGN KEY (procedure_id) REFERENCES procedures (id),
  CONSTRAINT fk_ip_service_entries_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  CONSTRAINT fk_ip_service_entries_doctors FOREIGN KEY (doctor_id) REFERENCES doctors (id),
  CONSTRAINT fk_ip_service_entries_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_ip_service_entries_money CHECK (quantity > 0 AND rate >= 0 AND amount >= 0 AND discount_amount >= 0 AND discount_amount <= amount AND net_amount >= 0),
  INDEX idx_ip_service_entries_admission (admission_id, performed_at),
  INDEX idx_ip_service_entries_order (order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_service_settings (
  campus_id     BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  allow_direct  TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by    BIGINT UNSIGNED NULL,
  CONSTRAINT fk_ip_service_settings_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.SERVICE.ACCESS',       'IP', 'Open the Service entry pages'),
  ('IP.SERVICE.VIEW',         'IP', 'See the service orders and the services entered for admissions'),
  ('IP.SERVICE.ADD',          'IP', 'Enter a service that was performed (from an order, or directly when that is allowed)'),
  ('IP.SERVICE.EDIT',         'IP', 'Give a discount on a service line (with a reason)'),
  ('IP.SERVICE.CANCEL.ADD',   'IP', 'Cancel a service order or a service line (with a reason)'),
  ('IP.SERVICE.ORDER.ADD',    'IP', 'Order a service for an admitted patient'),
  ('IP.SERVICE.POLICY.EDIT',  'IP', 'Allow or stop entering services without an order');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.SERVICE.ACCESS', 'IP.SERVICE.VIEW', 'IP.SERVICE.ADD', 'IP.SERVICE.EDIT', 'IP.SERVICE.CANCEL.ADD', 'IP.SERVICE.ORDER.ADD', 'IP.SERVICE.POLICY.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.SERVICE.ACCESS', 'IP.SERVICE.VIEW', 'IP.SERVICE.ORDER.ADD')
WHERE r.code = 'DOCTOR';
