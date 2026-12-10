-- IP module, room types: the bed category becomes a master and room rent is charged by head (a head is a procedure category).
--   room_types            the master (code, name, short name, ICU flag, active). Seeded from the 12 old bed categories; the code of a room type equals the old
--                         category value, so old admission requests and charge lines stay valid.
--   room_type_rates       the rate of a head of a room type: day rate and hourly rate, per payer (ALL or one), optionally for one bed, from an effective date.
--                         Append-only: a new rate is a new row from a later date; the rate of a day is the most specific row in force (bed + payer, bed, type + payer, type).
--   room_rent_settings    gains room_rent_category_id: the procedure category that is THE room-rent head (a missing rate for it blocks discharge).
--   beds, bed_allocations gain room_type_id (a stay keeps the room type it was allocated with). The old `category` text columns stay and are still written
--                         with the room type code until a later migration drops them.
--   ip_room_charges       gains room_type_id, procedure_category_id (the head) and rate_id (the room_type_rates row used). tariff_id becomes nullable: an add-on
--                         line still points at room_tariffs, a room line points at a rate. Existing room lines are backfilled (type from item_code, head = room rent).
--                         Period keys of existing lines are not touched, so nothing already charged is charged again.
--   room_tariffs          stays for the add-ons; its rows for a room category are COPIED into room_type_rates (nothing is deleted).
-- Rights (module IP): IP.ROOMTYPE.ACCESS / VIEW / ADD / EDIT. Super admin and Admin get all of them.
-- Tables: room_types, room_type_rates (create); beds, bed_allocations, room_rent_settings, ip_room_charges (alter);
--         procedure_groups, procedure_categories, room_rent_settings, room_tariffs, permissions, role_permissions (insert rows)

CREATE TABLE room_types (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(20)  NOT NULL,
  name        VARCHAR(100) NOT NULL,
  short_name  VARCHAR(20)  NOT NULL,
  is_icu      TINYINT(1)   NOT NULL DEFAULT 0,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_room_types_code UNIQUE (campus_id, code),
  CONSTRAINT uk_room_types_name UNIQUE (campus_id, name),
  CONSTRAINT fk_room_types_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The 12 old bed categories, one set per campus.
INSERT IGNORE INTO room_types (campus_id, code, name, short_name, is_icu)
SELECT c.id, v.code, v.name, v.short_name, v.is_icu
FROM campuses c
CROSS JOIN (
  SELECT 'GENERAL' AS code, 'General ward' AS name, 'GEN' AS short_name, 0 AS is_icu
  UNION ALL SELECT 'SEMI_PRIVATE', 'Semi-private', 'SEMI', 0
  UNION ALL SELECT 'PRIVATE', 'Private room', 'PVT', 0
  UNION ALL SELECT 'DELUXE', 'Deluxe room', 'DLX', 0
  UNION ALL SELECT 'ICU', 'ICU', 'ICU', 1
  UNION ALL SELECT 'MICU', 'MICU', 'MICU', 1
  UNION ALL SELECT 'SICU', 'SICU', 'SICU', 1
  UNION ALL SELECT 'NICU', 'NICU', 'NICU', 1
  UNION ALL SELECT 'PICU', 'PICU', 'PICU', 1
  UNION ALL SELECT 'LABOUR', 'Labour room', 'LABOUR', 0
  UNION ALL SELECT 'ISOLATION', 'Isolation room', 'ISO', 0
  UNION ALL SELECT 'DAY_CARE', 'Day care', 'DAYCARE', 0
) v;

-- The room-rent head: a procedure category "Room rent" in the group "Accommodation" (created when missing), kept in the campus setting.
INSERT IGNORE INTO procedure_groups (campus_id, code, name)
SELECT id, 'ACCOM', 'Accommodation' FROM campuses;

INSERT IGNORE INTO procedure_categories (campus_id, group_id, code, name)
SELECT g.campus_id, g.id, 'ROOMRENT', 'Room rent' FROM procedure_groups g WHERE g.name = 'Accommodation';

INSERT IGNORE INTO room_rent_settings (campus_id) SELECT id FROM campuses;

ALTER TABLE room_rent_settings
  ADD COLUMN room_rent_category_id BIGINT UNSIGNED NULL AFTER cutoff_time,
  ADD CONSTRAINT fk_room_rent_settings_categories FOREIGN KEY (room_rent_category_id) REFERENCES procedure_categories (id);

UPDATE room_rent_settings s
JOIN procedure_groups g ON g.campus_id = s.campus_id AND g.name = 'Accommodation'
JOIN procedure_categories pc ON pc.group_id = g.id AND pc.name = 'Room rent'
SET s.room_rent_category_id = pc.id;

CREATE TABLE room_type_rates (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id             BIGINT UNSIGNED NOT NULL,
  room_type_id          BIGINT UNSIGNED NOT NULL,
  procedure_category_id BIGINT UNSIGNED NOT NULL,        -- the head
  bed_id                BIGINT UNSIGNED NULL,            -- NULL = the whole room type; a bed = that bed's own rate
  payer                 VARCHAR(12)  NOT NULL DEFAULT 'ALL',
  day_rate              DECIMAL(10,2) NOT NULL,          -- per day (the "Min amount" of the screen)
  hourly_rate           DECIMAL(10,2) NOT NULL DEFAULT 0, -- 0 = pro-rata of the day rate; used for part-day lines only, capped at the day rate
  effective_from        DATE         NOT NULL,
  created_at            DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by            BIGINT UNSIGNED NOT NULL,
  bed_key               BIGINT UNSIGNED GENERATED ALWAYS AS (COALESCE(bed_id, 0)) VIRTUAL,
  CONSTRAINT uk_room_type_rates UNIQUE (room_type_id, procedure_category_id, bed_key, payer, effective_from),
  CONSTRAINT fk_room_type_rates_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_room_type_rates_types FOREIGN KEY (room_type_id) REFERENCES room_types (id),
  CONSTRAINT fk_room_type_rates_categories FOREIGN KEY (procedure_category_id) REFERENCES procedure_categories (id),
  CONSTRAINT fk_room_type_rates_beds FOREIGN KEY (bed_id) REFERENCES beds (id),
  CONSTRAINT fk_room_type_rates_users FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT chk_room_type_rates_amounts CHECK (day_rate >= 0 AND hourly_rate >= 0),
  INDEX idx_room_type_rates_type (campus_id, room_type_id, procedure_category_id, effective_from)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- The old category rates become the room-rent head of the room type with the same code (same bed, payer, date, author).
INSERT INTO room_type_rates (campus_id, room_type_id, procedure_category_id, bed_id, payer, day_rate, hourly_rate, effective_from, created_at, created_by)
SELECT t.campus_id, rt.id, s.room_rent_category_id, t.bed_id, t.payer, t.rate, 0, t.effective_from, t.created_at, t.created_by
FROM room_tariffs t
JOIN room_types rt ON rt.campus_id = t.campus_id AND rt.code = t.item_code
JOIN room_rent_settings s ON s.campus_id = t.campus_id
WHERE s.room_rent_category_id IS NOT NULL;

-- Beds and their stays carry the room type.
ALTER TABLE beds ADD COLUMN room_type_id BIGINT UNSIGNED NULL AFTER room_id;
UPDATE beds b JOIN room_types rt ON rt.campus_id = b.campus_id AND rt.code = b.category SET b.room_type_id = rt.id;
ALTER TABLE beds
  MODIFY COLUMN room_type_id BIGINT UNSIGNED NOT NULL,
  ADD CONSTRAINT fk_beds_room_types FOREIGN KEY (room_type_id) REFERENCES room_types (id),
  ADD INDEX idx_beds_room_type (room_type_id);

ALTER TABLE bed_allocations ADD COLUMN room_type_id BIGINT UNSIGNED NULL AFTER bed_id;
UPDATE bed_allocations a JOIN room_types rt ON rt.campus_id = a.campus_id AND rt.code = a.category SET a.room_type_id = rt.id;
ALTER TABLE bed_allocations
  MODIFY COLUMN room_type_id BIGINT UNSIGNED NOT NULL,
  ADD CONSTRAINT fk_bed_allocations_room_types FOREIGN KEY (room_type_id) REFERENCES room_types (id);

-- Room charges: the room type, the head and the rate row; an add-on line keeps its room_tariffs row.
ALTER TABLE ip_room_charges
  ADD COLUMN room_type_id BIGINT UNSIGNED NULL AFTER item_code,
  ADD COLUMN procedure_category_id BIGINT UNSIGNED NULL AFTER room_type_id,
  ADD COLUMN rate_id BIGINT UNSIGNED NULL AFTER tariff_id,
  MODIFY COLUMN tariff_id BIGINT UNSIGNED NULL;

UPDATE ip_room_charges c
JOIN room_types rt ON rt.campus_id = c.campus_id AND rt.code = c.item_code
JOIN room_rent_settings s ON s.campus_id = c.campus_id
SET c.room_type_id = rt.id, c.procedure_category_id = s.room_rent_category_id
WHERE c.kind = 'ROOM';

ALTER TABLE ip_room_charges
  ADD CONSTRAINT fk_ip_room_charges_room_types FOREIGN KEY (room_type_id) REFERENCES room_types (id),
  ADD CONSTRAINT fk_ip_room_charges_categories FOREIGN KEY (procedure_category_id) REFERENCES procedure_categories (id),
  ADD CONSTRAINT fk_ip_room_charges_rates FOREIGN KEY (rate_id) REFERENCES room_type_rates (id),
  ADD CONSTRAINT chk_ip_room_charges_source CHECK ((tariff_id IS NOT NULL) <> (rate_id IS NOT NULL));

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.ROOMTYPE.ACCESS', 'IP', 'Open the Room types page (Settings → IP settings)'),
  ('IP.ROOMTYPE.VIEW',   'IP', 'See the room types and their rate for each charge head'),
  ('IP.ROOMTYPE.ADD',    'IP', 'Add a room type and set its rates'),
  ('IP.ROOMTYPE.EDIT',   'IP', 'Change a room type and set new rates from a date, or deactivate it');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.ROOMTYPE.ACCESS', 'IP.ROOMTYPE.VIEW', 'IP.ROOMTYPE.ADD', 'IP.ROOMTYPE.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
