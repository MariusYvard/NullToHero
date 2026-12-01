import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function openAccountsDb(path) {
  if (!path || !isAbsolute(path)) throw new Error("NTH_CMS_ACCOUNTS_FILE must be an absolute path on a persistent private volume");
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout = 1500; PRAGMA journal_mode = WAL;");
  db.exec(readFileSync(new URL("./accounts-sqlite.sql", import.meta.url), "utf8"));
  return db;
}
