import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoEnvPath = path.resolve(currentDir, "../../../../.env");

// Load root .env if present without overriding env vars already provided by CI/CLI.
config({ path: repoEnvPath });

function resolveTestDatabaseUrl(): string {
  const explicitTestUrl = process.env.TEST_DATABASE_URL?.trim();
  const rawUrl =
    explicitTestUrl ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://ayudaan:ayudaan@localhost:5432/ayudaan_test";

  const parsed = new URL(rawUrl);
  if (!explicitTestUrl && parsed.pathname === "/ayudaan") {
    parsed.pathname = "/ayudaan_test";
  }

  const dbName = parsed.pathname.replace(/^\//, "");
  if (
    process.env.TEST_ALLOW_NON_TEST_DB !== "true" &&
    !dbName.endsWith("_test") &&
    dbName !== "test"
  ) {
    throw new Error(
      `Refusing to run tests against non-test database "${dbName}". Point TEST_DATABASE_URL or DATABASE_URL at a *_test database.`
    );
  }

  return parsed.toString();
}

process.env.DATABASE_URL = resolveTestDatabaseUrl();
process.env.JWT_SECRET ||= "test-individual-jwt-secret";
process.env.ORG_JWT_SECRET ||= "test-org-jwt-secret";
process.env.DEV_JWT_SECRET ||= "test-dev-jwt-secret";
