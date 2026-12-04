import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import pg from "pg";

export async function migrate(client) {
  const directory = new URL("../db/migrations/", import.meta.url);
  await client.query("BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(1246909016)");
    await client.query("CREATE SCHEMA IF NOT EXISTS jarx");
    await client.query("CREATE TABLE IF NOT EXISTS jarx.migrations (name text PRIMARY KEY, checksum text NOT NULL)");
    for (const name of (await readdir(directory)).filter(name => /^\d+_.*\.sql$/.test(name)).sort()) {
      const sql = await readFile(new URL(name, directory), "utf8");
      const checksum = createHash("sha256").update(sql.replaceAll("\r\n", "\n")).digest("hex");
      const { rows } = await client.query("SELECT checksum FROM jarx.migrations WHERE name = $1", [name]);
      if (rows.length) {
        if (rows[0].checksum !== checksum) throw new Error("Applied migration changed: " + name);
        continue;
      }
      await client.query(sql);
      await client.query("INSERT INTO jarx.migrations VALUES ($1, $2)", [name, checksum]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 8000 });
  try {
    await client.connect();
    await migrate(client);
    console.log("JarX migrations applied.");
  } catch (error) {
    console.error("JarX migration failed.", error.code ?? error.name);
    process.exitCode = 1;
  } finally { await client.end(); }
}
