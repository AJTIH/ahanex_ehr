-- 0026_create_locations.sql
-- M2 slice 4: the physical hierarchy campus -> building -> floor -> room.
-- What/why: the concept (domain notes) lists "Organization / campus / building / floor / room" as the operational location
--           hierarchy. Assets, tickets, maintenance and documents will point at a room later. Only the minimum is created now;
--           no room type, capacity or area (not in the docs: open question). Codes are server-issued (BLD0001, FLR0001, RM0001)
--           from document_sequences. Deactivated, never deleted. A building belongs to the campus (not to one organization),
--           because a building can be shared by several of the eight organizations.
--           Rights: separate sets BUILDING.*, FLOOR.*, ROOM.* (Access / View / Add / Edit), campus-wide data.
-- Tables: buildings, floors, rooms (create); permissions, role_permissions (insert rows)

CREATE TABLE buildings (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  campus_id   BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(30)  NOT NULL,
  name        VARCHAR(150) NOT NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_buildings_campus_code UNIQUE (campus_id, code),
  CONSTRAINT uk_buildings_campus_name UNIQUE (campus_id, name),
  CONSTRAINT fk_buildings_campuses FOREIGN KEY (campus_id) REFERENCES campuses (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE floors (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  building_id  BIGINT UNSIGNED NOT NULL,
  code         VARCHAR(30)  NOT NULL,
  name         VARCHAR(150) NOT NULL,            -- e.g. "Ground Floor", "Basement 1"
  level_number SMALLINT     NOT NULL DEFAULT 0,  -- 0 = ground, negative = basement; used to sort
  is_active    TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by   BIGINT UNSIGNED NULL,
  updated_by   BIGINT UNSIGNED NULL,
  CONSTRAINT uk_floors_building_code UNIQUE (building_id, code),
  CONSTRAINT uk_floors_building_name UNIQUE (building_id, name),
  CONSTRAINT fk_floors_buildings FOREIGN KEY (building_id) REFERENCES buildings (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE rooms (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  floor_id    BIGINT UNSIGNED NOT NULL,
  code        VARCHAR(30)  NOT NULL,
  name        VARCHAR(150) NOT NULL,             -- e.g. "Room 204", "Ward A"
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  created_by  BIGINT UNSIGNED NULL,
  updated_by  BIGINT UNSIGNED NULL,
  CONSTRAINT uk_rooms_floor_code UNIQUE (floor_id, code),
  CONSTRAINT uk_rooms_floor_name UNIQUE (floor_id, name),
  CONSTRAINT fk_rooms_floors FOREIGN KEY (floor_id) REFERENCES floors (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT IGNORE INTO permissions (code, module, description) VALUES
  ('BUILDING.ACCESS', 'ORG', 'Open the Buildings menu'),
  ('BUILDING.VIEW',   'ORG', 'View buildings'),
  ('BUILDING.ADD',    'ORG', 'Create buildings'),
  ('BUILDING.EDIT',   'ORG', 'Edit and deactivate buildings'),
  ('FLOOR.ACCESS', 'ORG', 'Open the Floors menu'),
  ('FLOOR.VIEW',   'ORG', 'View floors'),
  ('FLOOR.ADD',    'ORG', 'Create floors'),
  ('FLOOR.EDIT',   'ORG', 'Edit and deactivate floors'),
  ('ROOM.ACCESS', 'ORG', 'Open the Rooms menu'),
  ('ROOM.VIEW',   'ORG', 'View rooms'),
  ('ROOM.ADD',    'ORG', 'Create rooms'),
  ('ROOM.EDIT',   'ORG', 'Edit and deactivate rooms');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('BUILDING.ACCESS', 'BUILDING.VIEW', 'BUILDING.ADD', 'BUILDING.EDIT', 'FLOOR.ACCESS', 'FLOOR.VIEW', 'FLOOR.ADD', 'FLOOR.EDIT', 'ROOM.ACCESS', 'ROOM.VIEW', 'ROOM.ADD', 'ROOM.EDIT')
WHERE r.code IN ('SUPER_ADMIN', 'ADMIN');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.code IN ('BUILDING.ACCESS', 'BUILDING.VIEW', 'FLOOR.ACCESS', 'FLOOR.VIEW', 'ROOM.ACCESS', 'ROOM.VIEW')
WHERE r.code = 'VIEWER';
