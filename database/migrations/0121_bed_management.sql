-- IP module, part 2: Bed management. The location tree already exists (campus -> buildings -> floors -> rooms, Settings); this adds the last level, the BED,
-- and the allocation of a bed to an admission with its full history.
--   beds             one bed in a room: its number, its category (general ward, semi-private, private, ICU ... the list is in the app, the same codes the
--                    doctor's admission request uses), its status (AVAILABLE, OCCUPIED, RESERVED, CLEANING, MAINTENANCE, BLOCKED) and a note for the
--                    manual statuses. OCCUPIED is set only by an allocation, and leaves only when the bed is released.
--   bed_allocations  which admission lies in which bed, from when to when, why it ended (TRANSFER, CANCELLED; DISCHARGE comes with discharge), the transfer
--                    reason, and the bed category as it was that day (so a later change of the bed's category does not change an old stay). Append-only
--                    except that the open row is closed when the patient moves or leaves. An admission has at most one open row and a bed has at most one
--                    open row; the two generated columns with their unique keys make the database refuse a double allocation.
-- Rights (module IP): IP.BED.ACCESS, IP.BED.VIEW (the bed board), IP.BED.ADD, IP.BED.EDIT (set up beds, change a bed's status), IP.BEDALLOC.ADD (allocate and
-- transfer). Super admin and Admin get all of them.
-- Tables: beds, bed_allocations (create); permissions, role_permissions (insert rows)

CREATE TABLE beds (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id    BIGINT UNSIGNED NOT NULL,
  room_id      BIGINT UNSIGNED NOT NULL,
  bed_no       VARCHAR(20)  NOT NULL,
  category     VARCHAR(20)  NOT NULL,                 -- GENERAL, SEMI_PRIVATE, PRIVATE, DELUXE, ICU, MICU, SICU, NICU, PICU, LABOUR, ISOLATION, DAY_CARE
  status       VARCHAR(12)  NOT NULL DEFAULT 'AVAILABLE',
  status_note  VARCHAR(250) NULL,
  is_active    TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by   BIGINT UNSIGNED NULL,
  updated_by   BIGINT UNSIGNED NULL,
  CONSTRAINT uk_beds_room_no UNIQUE (room_id, bed_no),
  CONSTRAINT fk_beds_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_beds_rooms FOREIGN KEY (room_id) REFERENCES rooms (id),
  INDEX idx_beds_status (campus_id, status, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE bed_allocations (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id          BIGINT UNSIGNED NOT NULL,
  admission_id       BIGINT UNSIGNED NOT NULL,
  bed_id             BIGINT UNSIGNED NOT NULL,
  category           VARCHAR(20)  NOT NULL,           -- the bed's category when it was allocated
  allocated_at       DATETIME(3)  NOT NULL,
  allocated_by       BIGINT UNSIGNED NOT NULL,
  released_at        DATETIME(3)  NULL,               -- NULL = the patient is in this bed now
  released_by        BIGINT UNSIGNED NULL,
  release_reason     VARCHAR(12)  NULL,               -- TRANSFER, CANCELLED (DISCHARGE comes with discharge)
  note               VARCHAR(250) NULL,               -- why the patient was moved
  open_admission_id  BIGINT UNSIGNED GENERATED ALWAYS AS (IF(released_at IS NULL, admission_id, NULL)) VIRTUAL,
  open_bed_id        BIGINT UNSIGNED GENERATED ALWAYS AS (IF(released_at IS NULL, bed_id, NULL)) VIRTUAL,
  CONSTRAINT uk_bed_allocations_open_admission UNIQUE (open_admission_id),
  CONSTRAINT uk_bed_allocations_open_bed UNIQUE (open_bed_id),
  CONSTRAINT fk_bed_allocations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_bed_allocations_admissions FOREIGN KEY (admission_id) REFERENCES ip_admissions (id),
  CONSTRAINT fk_bed_allocations_beds FOREIGN KEY (bed_id) REFERENCES beds (id),
  CONSTRAINT fk_bed_allocations_allocated_by FOREIGN KEY (allocated_by) REFERENCES users (id),
  CONSTRAINT fk_bed_allocations_released_by FOREIGN KEY (released_by) REFERENCES users (id),
  INDEX idx_bed_allocations_admission (admission_id, allocated_at),
  INDEX idx_bed_allocations_bed (bed_id, allocated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.BED.ACCESS',     'IP', 'Open the Bed board and Bed setup pages'),
  ('IP.BED.VIEW',       'IP', 'See the beds, their status and who lies in them'),
  ('IP.BED.ADD',        'IP', 'Add a bed to a room'),
  ('IP.BED.EDIT',       'IP', 'Change a bed''s category and status (cleaning, maintenance, blocked, reserved) or deactivate it'),
  ('IP.BEDALLOC.ADD',   'IP', 'Allocate a bed to an admission and transfer the patient to another bed');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.BED.ACCESS', 'IP.BED.VIEW', 'IP.BED.ADD', 'IP.BED.EDIT', 'IP.BEDALLOC.ADD')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');
