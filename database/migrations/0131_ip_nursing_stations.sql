-- IP module: Nursing stations and the Inpatient list. A nursing station is a fixed group of fixed rooms (floor -> room), mapped to one department (a child
-- department is fine; the department's Stockable switch is only shown, no stock moves here). A room belongs to at most one station. A patient's station is
-- not stored: it is worked out from the bed the patient lies in (bed -> room -> station), so a transfer to another room changes it by itself.
--   ip_nursing_stations        one row per station: code, name, department, active. Never deleted; switched off instead.
--   ip_nursing_station_rooms   the rooms of a station; UNIQUE (room_id) keeps a room in one station only. Changed only together with an audit row.
-- Rights (module IP): IP.STATION.ACCESS / VIEW / ADD / EDIT (the Nursing stations master, under Settings -> IP settings), IP.INPATIENT.ACCESS / VIEW (the
-- Inpatient list and the patient file). Super admin and Admin get all; the Doctor role gets IP.INPATIENT.ACCESS / VIEW.
-- Tables: ip_nursing_stations, ip_nursing_station_rooms (create); permissions, role_permissions (insert rows)

CREATE TABLE ip_nursing_stations (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id      BIGINT UNSIGNED NOT NULL,
  code           VARCHAR(20)  NOT NULL,
  name           VARCHAR(100) NOT NULL,
  department_id  BIGINT UNSIGNED NOT NULL,
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by     BIGINT UNSIGNED NULL,
  updated_by     BIGINT UNSIGNED NULL,
  CONSTRAINT uk_ip_nursing_stations_code UNIQUE (campus_id, code),
  CONSTRAINT uk_ip_nursing_stations_name UNIQUE (campus_id, name),
  CONSTRAINT fk_ip_nursing_stations_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id),
  CONSTRAINT fk_ip_nursing_stations_departments FOREIGN KEY (department_id) REFERENCES departments (id),
  INDEX idx_ip_nursing_stations_department (department_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE ip_nursing_station_rooms (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  station_id  BIGINT UNSIGNED NOT NULL,
  room_id     BIGINT UNSIGNED NOT NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_ip_nursing_station_rooms_room UNIQUE (room_id),
  CONSTRAINT fk_ip_nursing_station_rooms_stations FOREIGN KEY (station_id) REFERENCES ip_nursing_stations (id),
  CONSTRAINT fk_ip_nursing_station_rooms_rooms FOREIGN KEY (room_id) REFERENCES rooms (id),
  INDEX idx_ip_nursing_station_rooms_station (station_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('IP.STATION.ACCESS',   'IP', 'Open the Nursing stations page (Settings → IP settings)'),
  ('IP.STATION.VIEW',     'IP', 'See the nursing stations, their department and their rooms'),
  ('IP.STATION.ADD',      'IP', 'Add a nursing station and choose its rooms'),
  ('IP.STATION.EDIT',     'IP', 'Change a nursing station: name, department, rooms, active or not'),
  ('IP.INPATIENT.ACCESS', 'IP', 'Open the Inpatient list and the patient file'),
  ('IP.INPATIENT.VIEW',   'IP', 'See the patients now admitted, by nursing station and doctor (opening a patient file is audited)');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.STATION.ACCESS', 'IP.STATION.VIEW', 'IP.STATION.ADD', 'IP.STATION.EDIT', 'IP.INPATIENT.ACCESS', 'IP.INPATIENT.VIEW')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('IP.INPATIENT.ACCESS', 'IP.INPATIENT.VIEW')
WHERE r.code = 'DOCTOR';
