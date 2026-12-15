import "./test-env.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { db, pool } from "../db/client.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(currentDir, "../db/migrations");
const TEST_DB_ADVISORY_LOCK_ID = 7357001;

export interface TestDbContext {
  resetTables(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Serializes DB-backed test files using a PostgreSQL session advisory lock,
 * ensures Drizzle migrations are applied to the test database, and exposes
 * table-reset and teardown helpers.
 */
export async function setupTestDb(): Promise<TestDbContext> {
  const lockClient = new Client({ connectionString: process.env.DATABASE_URL });
  await lockClient.connect();
  await lockClient.query("SELECT pg_advisory_lock($1)", [TEST_DB_ADVISORY_LOCK_ID]);

  try {
    await migrate(drizzle(lockClient), { migrationsFolder });
  } catch (err) {
    await lockClient.end();
    throw err;
  }

  return {
    async resetTables() {
      await db.execute(
        sql.raw(`TRUNCATE TABLE
          "vouches",
          "payouts",
          "payout_accounts",
          "admin_actions",
          "org_documents",
          "proof_of_use",
          "likes",
          "comments",
          "donations",
          "ledger_entries",
          "grant_applications",
          "grants",
          "posts",
          "org_memberships",
          "organizations",
          "users",
          "chain_anchors"
        RESTART IDENTITY CASCADE`)
      );
    },
    async close() {
      try {
        await lockClient.end();
      } finally {
        await pool.end();
      }
    },
  };
}
