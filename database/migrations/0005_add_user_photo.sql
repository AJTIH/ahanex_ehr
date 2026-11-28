-- 0005_add_user_photo.sql
-- What/why: lets a user keep a profile picture shown on the module picker. Only the generated
--           storage file name is kept here — the image itself lives in protected storage outside the
--           web root and is served through an authorized route (CLAUDE.md rule 12: files are not columns).
-- Tables: users (adds photo_file_name, nullable)

ALTER TABLE users
  ADD COLUMN photo_file_name VARCHAR(60) NULL AFTER display_name;
