import fs from "node:fs/promises";
import path from "node:path";
import { hash } from "@node-rs/argon2";
import { connect, rebuildTestDatabase, testDatabaseName } from "../test-support/test-database.js";
import { ADMIN, LOCKEE, NEWBIE, NOMENU, NOMOBILE, OTPER, SCOPED, USERMGR, VIEWER } from "./support/accounts.js";

// Same Argon2id settings as database/seed.js and src/lib/auth/password.js.
const hashPassword = (password) => hash(password, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });

export default async function globalSetup() {
  // Encrypted files from earlier runs would otherwise pile up: their database is dropped every run.
  await fs.rm(path.resolve("storage-e2e"), { recursive: true, force: true });

  // Fresh test database: every migration + the real seed, with the e2e admin as the first admin.
  await rebuildTestDatabase({
    seedEnv: {
      SEED_ADMIN_USERNAME: ADMIN.username,
      SEED_ADMIN_PASSWORD: ADMIN.password,
      SEED_ADMIN_EMAIL: "e2e_admin@example.com",
    },
  });

  const conn = await connect(testDatabaseName());
  try {
    const [[campus]] = await conn.execute("SELECT id FROM campuses WHERE code = 'TMC'");
    const roleId = async (code) => (await conn.execute("SELECT id FROM roles WHERE code = ?", [code]))[0][0].id;

    // The seeded admin must change the password at first sign-in; the other specs need a ready account.
    await conn.execute("UPDATE users SET must_change_password = 0 WHERE username = ?", [ADMIN.username]);

    // A role that can read users and roles and open Settings, but holds no menu Access right.
    await conn.execute("INSERT INTO roles (code, name, is_system) VALUES ('E2E_NO_MENU', 'E2E no menu access', 0)");
    await conn.execute(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN ('SETTINGS.ACCESS', 'USER.VIEW', 'ROLE.VIEW')
        WHERE r.code = 'E2E_NO_MENU'`,
    );

    // A role that manages users but is not an administrator role.
    await conn.execute("INSERT INTO roles (code, name, is_system) VALUES ('E2E_USER_MANAGER', 'E2E user manager', 0)");
    await conn.execute(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, p.id FROM roles r
         JOIN permissions p ON p.code IN ('SETTINGS.ACCESS', 'USER.ACCESS', 'USER.VIEW', 'USER.ADD', 'USER.EDIT')
        WHERE r.code = 'E2E_USER_MANAGER'`,
    );

    const accounts = [
      { account: USERMGR, role: "E2E_USER_MANAGER", mustChange: 0 },
      { account: NOMENU, role: "E2E_NO_MENU", mustChange: 0 },
      { account: VIEWER, role: "VIEWER", mustChange: 0 },
      { account: NEWBIE, role: "VIEWER", mustChange: 1 },
      { account: LOCKEE, role: "VIEWER", mustChange: 0 },
      { account: OTPER, role: "VIEWER", mustChange: 0, otp: true },
      { account: NOMOBILE, role: "VIEWER", mustChange: 0, otp: true },
      // The Viewer role held only for organization 1 (the hospital): nothing whole-campus (e2e/scopes.spec.js).
      { account: SCOPED, role: "VIEWER", mustChange: 0, scope: ["ORGANIZATION", 1] },
    ];
    for (const { account, role, mustChange, otp = false, scope = ["CAMPUS", null] } of accounts) {
      const [result] = await conn.execute(
        "INSERT INTO users (username, display_name, password_hash, must_change_password, mobile, otp_enabled) VALUES (?, ?, ?, ?, ?, ?)",
        [account.username, account.displayName, await hashPassword(account.password), mustChange, account.mobile ?? null, otp ? 1 : 0],
      );
      await conn.execute("INSERT INTO user_role_assignments (user_id, role_id, campus_id, scope_type, scope_id) VALUES (?, ?, ?, ?, ?)", [
        result.insertId,
        await roleId(role),
        campus.id,
        scope[0],
        scope[1],
      ]);
      // Same rule as migration 0036: a Viewer starts with the right to view documents, nothing else.
      if (role === "VIEWER") await conn.execute("INSERT INTO document_user_rights (user_id, can_view) VALUES (?, 1)", [result.insertId]);
    }
  } finally {
    await conn.end();
  }
}
