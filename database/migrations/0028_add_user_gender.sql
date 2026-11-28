-- 0028_add_user_gender.sql
-- What/why: lets an administrator record whether a login account belongs to a man or a woman, so the
--           module picker can show a matching placeholder portrait until the user uploads a picture.
--           Optional (NULL = not set -> neutral placeholder). Display only; it grants nothing.
-- Tables: users (adds gender, nullable)

ALTER TABLE users
  ADD COLUMN gender ENUM('MALE','FEMALE') NULL AFTER mobile;
