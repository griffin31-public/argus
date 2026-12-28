/**
 * Set (or create) an operator account's password from the Argus host.
 *
 *   bun run auth:reset-password <username>            # prints a new random password
 *   docker compose exec argus bun run auth:reset-password admin
 *
 * Use it to recover a forgotten password, or to create the first account
 * without the sign-in page.
 */
import { randomBytes } from "node:crypto";
import { runMigrations } from "../src/db/migrate";
import { closeDb } from "../src/db/client";
import { resetPassword } from "../src/services/auth/accounts";
import { auditDao } from "../src/db/dao/audit";

const username = process.argv[2];
if (!username) {
  console.error("Usage: bun run auth:reset-password <username>");
  process.exit(1);
}

try {
  runMigrations();
  // 18 random bytes → 24 URL-safe characters.
  const password = randomBytes(18).toString("base64url");
  const { created } = await resetPassword(username, password, { oneTime: true });
  auditDao.record({
    action: created ? "user.create" : "user.password_reset",
    outcome: "success",
    detail: { actor: "host command", username: username.trim().toLowerCase() },
  });
  console.log(`${created ? "Created" : "Updated"} account "${username.trim().toLowerCase()}".`);
  console.log(`Password: ${password}`);
  console.log("Sign in with it once; Argus then asks you to choose your own password.");
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  closeDb();
}
