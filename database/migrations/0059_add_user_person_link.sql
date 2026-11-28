-- 0059_add_user_person_link.sql
-- What/why: the explicit, optional link between a login account and the person it belongs to (CLAUDE.md rule 1: a user
--           account is not an employee, so the link is a nullable column on users, not a merge of the two). It lets the
--           HRM dashboard open "my profile card" for the signed-in user, and gives later modules (my leave, my roster, the
--           SELF scope) the person behind a login. One person has at most one login (UNIQUE); most users stay NULL.
--           Set and cleared by an administrator on the Edit user form (audited USER_PERSON_LINKED / USER_PERSON_UNLINKED).
--           Proposed in doc/plan/design-hrm-leave-applications.md (D15); approved by the product owner on 2026-11-23.
-- Tables: users (ADD COLUMN person_id, UNIQUE, FK persons.id)

ALTER TABLE users
  ADD COLUMN person_id BIGINT UNSIGNED NULL AFTER display_name,
  ADD CONSTRAINT uk_users_person UNIQUE (person_id),
  ADD CONSTRAINT fk_users_persons FOREIGN KEY (person_id) REFERENCES persons (id);
