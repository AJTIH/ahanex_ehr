// The throwaway database used by integration and e2e tests, and the helpers that build and drop it.
// It is DROPPED and recreated on every run, so every function here refuses any name that does not
// end in "_test" — a typo can never wipe the real database.
import "dotenv/config";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";

const MIGRATIONS_DIR = path.resolve("database/migrations");

export function testDatabaseName() {
  const name = process.env.TEST_DB_NAME || "chams_test";
  assertSafeName(name);
  return name;
}

function assertSafeName(name) {
  if (!/^[A-Za-z0-9_]+_test$/.test(name)) {
    throw new Error(`Refusing to use "${name}" as a test database: the name must end in "_test".`);
  }
  if (name === process.env.DB_NAME) {
    throw new Error(`Refusing to use "${name}": it is the application database (DB_NAME).`);
  }
}

export async function connect(database) {
  const { DB_HOST, DB_PORT, DB_USER, DB_PASSWORD } = process.env;
  const conn = await mysql.createConnection({
    host: DB_HOST,
    port: Number(DB_PORT || 3306),
    user: DB_USER,
    password: DB_PASSWORD,
    database,
    multipleStatements: true,
  });
  // Same as the app pool: DEFAULT CURRENT_TIMESTAMP is stored in UTC whatever the server's time zone is.
  await conn.query("SET time_zone = '+00:00'");
  return conn;
}

// Drops and recreates the test database, applies every migration in order and runs the real seed.
export async function rebuildTestDatabase({ seedEnv = {} } = {}) {
  const name = testDatabaseName();
  const conn = await connect();
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await conn.query(`CREATE DATABASE \`${name}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
    await conn.query(`USE \`${name}\``);
    const files = (await fs.readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files) {
      await conn.query(await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8"));
    }
  } finally {
    await conn.end();
  }

  // The real seed script: organization/campus, permissions, roles and the first admin.
  execFileSync(process.execPath, ["database/seed.js"], {
    stdio: "ignore",
    env: {
      ...process.env,
      DB_NAME: name,
      SEED_ADMIN_USERNAME: "test_admin",
      SEED_ADMIN_PASSWORD: "Test-Admin-Pass-1",
      SEED_ADMIN_EMAIL: "test_admin@example.com",
      ...seedEnv,
    },
  });
}

export async function dropTestDatabase() {
  const name = testDatabaseName();
  const conn = await connect();
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
  } finally {
    await conn.end();
  }
}
