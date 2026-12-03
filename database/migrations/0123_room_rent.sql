-- IP module, part 4: Room rent. The accommodation charges of an admission, worked out from the bed allocations (admission, transfer, ...) and the tariff.
--   room_tariffs          the rate of a bed category (or of one bed), or of an add-on (extra bed, attendant bed, isolation), per payer (cash, insurance,
--                         corporate, government scheme, or ALL), from an effective date. Append-only: a new rate is a new row from a later date; the rate of
--                         a day is the most specific row in force on that day (bed + payer, bed, category + payer, category).
--   room_rent_settings    the hospital's billing policy (calendar day, 24-hour, fixed cut-off time, partial day) and the cut-off time. One row per campus.
--   ip_room_rent_basis    the policy an admission started under, kept for the whole stay (a later change of the setting does not touch a stay that runs)
--   ip_room_addons        an extra bed, attendant bed or isolation charged per day for an admission, from a date until it is stopped
--   ip_room_charges       one line per charged period (a day, a 24-hour block, a cut-off day or a part of a day): the bed, the rate, the fraction of a day,
--                         the amount and an optional discount with its reason. period_key is unique within the admission, so the same period can never be
--                         charged twice. A line is never edited or deleted: a cancellation is status CANCELLED with who, when and why. IP billing reads
--                         the ACTIVE lines as the source of the accommodation charges.
-- Rights (module IP): IP.ROOMRENT.ACCESS / VIEW / ADD (generate the rent, add-ons) / EDIT (give a discount) / CANCEL.ADD (cancel a line);
-- IP.RENTTARIFF.ACCESS / VIEW / ADD (a new rate) / EDIT (the billing policy). Super admin and Admin get all of them.
-- Tables: room_tariffs, room_rent_settings, ip_room_rent_basis, ip_room_addons, ip_room_charges (create); permissions, role_permissions (insert rows)

CREATE TABLE room_tariffs (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id       BIGINT UNSIGNED NOT NULL,
  item_code       VARCHAR(20)  NOT NULL,                 -- a bed category (GENERAL, ICU ...) or an add-on (EXTRA_BED, ATTENDANT_BED, ISOLATION)
  bed_id          BIGINT UNSIGNED NULL,                  -- NULL = the whole category; a bed = that bed's own rate
  payer           VARCHAR(12)  NOT NULL DEFAULT 'ALL',   -- ALL, CASH, INSURANCE, CORPORATE, GOVERNMENT
  rate            DECIMAL(10,2) NOT NULL,                -- per day
  effective_from  DATE         NOT NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by      BIGINT UNSIGNED NOT NULL,
  bed_key         BIGINT UNSIGNED GENERATED ALWAYS AS (COALESCE(bed_id, 0)) VIRTUAL,
  CONSTRAINT uk_room_tariffs UNIQUE (campus_id, item_code, bed_key, payer, effective_from),
  CONSTRAINT fk_room_tariffs_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_room_tariffs_beds FOREIGN KEY (bed_id) REFERENCES beds (id),
  CONSTRAINT fk_room_tariffs_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_room_tariffs_rate CHECK (rate >= 0),
  INDEX idx_room_tariffs_item (campus_id, item_code, effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE room_rent_settings (
  campus_id    BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  policy       VARCHAR(12)  NOT NULL DEFAULT 'CALENDAR_DAY',
  cutoff_time  TIME         NOT NULL DEFAULT '12:00:00',
  updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  updated_by   BIGINT UNSIGNED NULL,
  CONSTRAINT fk_room_rent_settings_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_room_rent_basis (
  admission_id  BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  policy        VARCHAR(12)  NOT NULL,
  cutoff_time   TIME         NOT NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_ip_room_rent_basis_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_room_addons (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id     BIGINT UNSIGNED NOT NULL,
  admission_id  BIGINT UNSIGNED NOT NULL,
  code          VARCHAR(20)  NOT NULL,                   -- EXTRA_BED, ATTENDANT_BED, ISOLATION
  from_date     DATE         NOT NULL,
  to_date       DATE         NULL,                       -- NULL = still on; set when it is stopped (that day is the last one charged)
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by    BIGINT UNSIGNED NOT NULL,
  CONSTRAINT fk_ip_room_addons_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_room_addons_users FOREIGN KEY (created_by) REFERENCES users (id),
  INDEX idx_ip_room_addons_admission (admission_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_room_charges (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id        BIGINT UNSIGNED NOT NULL,
  admission_id     BIGINT UNSIGNED NOT NULL,
  period_key       VARCHAR(40)  NOT NULL,                -- D2026-12-03 / B3 / C2 / P2026-12-03:12 / AEXTRA_BED:2026-12-03: unique within the admission
  charge_date      DATE         NOT NULL,
  kind             VARCHAR(5)   NOT NULL,                -- ROOM or ADDON
  item_code        VARCHAR(20)  NOT NULL,
  bed_id           BIGINT UNSIGNED NULL,
  description      VARCHAR(120) NOT NULL,
  fraction         DECIMAL(5,4) NOT NULL DEFAULT 1,
  rate             DECIMAL(10,2) NOT NULL,
  amount           DECIMAL(10,2) NOT NULL,               -- rate x fraction, worked out on the server
  discount_amount  DECIMAL(10,2) NOT NULL DEFAULT 0,
  discount_reason  VARCHAR(150) NULL,
  net_amount       DECIMAL(10,2) NOT NULL,
  status           VARCHAR(10)  NOT NULL DEFAULT 'ACTIVE',
  cancelled_at     DATETIME(3)  NULL,
  cancelled_by     BIGINT UNSIGNED NULL,
  cancel_reason    VARCHAR(250) NULL,
  tariff_id        BIGINT UNSIGNED NOT NULL,             -- the rate row the amount came from
  created_at       DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by       BIGINT UNSIGNED NOT NULL,
  CONSTRAINT uk_ip_room_charges_period UNIQUE (admission_id, period_key),
  CONSTRAINT fk_ip_room_charges_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_ip_room_charges_tariffs FOREIGN KEY (tariff_id) REFERENCES room_tariffs (id),
  CONSTRAINT fk_ip_room_charges_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_ip_room_charges_money CHECK (rate >= 0 AND amount >= 0 AND discount_amount >= 0 AND discount_amount <= amount AND net_amount >= 0),
  INDEX idx_ip_room_charges_admission (admission_id, charge_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.ROOMRENT.ACCESS',      'IP', 'Open the Room rent page'),
  ('IP.ROOMRENT.VIEW',        'IP', 'See the room rent charges of the admissions'),
  ('IP.ROOMRENT.ADD',         'IP', 'Generate the room rent of an admission and add an extra bed, attendant bed or isolation'),
  ('IP.ROOMRENT.EDIT',        'IP', 'Give a discount on a room rent line (with a reason)'),
  ('IP.ROOMRENT.CANCEL.ADD',  'IP', 'Cancel a room rent line (with a reason)'),
  ('IP.RENTTARIFF.ACCESS',    'IP', 'Open the Room tariff and Billing policy pages'),
  ('IP.RENTTARIFF.VIEW',      'IP', 'See the room tariff and the billing policy'),
  ('IP.RENTTARIFF.ADD',       'IP', 'Set a new room rate from a date'),
  ('IP.RENTTARIFF.EDIT',      'IP', 'Change the room rent billing policy');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.ROOMRENT.ACCESS', 'IP.ROOMRENT.VIEW', 'IP.ROOMRENT.ADD', 'IP.ROOMRENT.EDIT', 'IP.ROOMRENT.CANCEL.ADD', 'IP.RENTTARIFF.ACCESS', 'IP.RENTTARIFF.VIEW', 'IP.RENTTARIFF.ADD', 'IP.RENTTARIFF.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
