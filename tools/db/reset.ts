/**
 * 開発用の DB を作り直す道具。`bun run db:reset` で動かす。
 *
 * DB のファイルと `-wal`、`-shm` を消し、マイグレーションを当て直した空の DB を作る。
 * リポジトリの `data/` の外のファイルと、本番モードでは何もせずに失敗する。
 */

import { rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";
import { openDatabase } from "@/server/infrastructure/db/open-database";
import { resetRefusalOnDisk } from "@/server/infrastructure/db/reset-target";

const REPO_ROOT = join(import.meta.dir, "..", "..");

const path = resolveDatabasePath(process.env, REPO_ROOT, homedir());
const reason = resetRefusalOnDisk(process.env, REPO_ROOT, path);
if (reason !== undefined) {
  console.error(reason);
  process.exit(1);
}

for (const file of [path, `${path}-wal`, `${path}-shm`]) {
  rmSync(file, { force: true });
}
openDatabase(path, { backup: false }).$client.close();
console.log(`Recreated the development database at ${path}`);
