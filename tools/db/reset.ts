/**
 * 開発用の DB を作り直す道具。`bun run db:reset` で動かす。
 *
 * DB のファイルと `-wal`、`-shm` を消し、マイグレーションを当て直した空の DB を作る。
 * リポジトリの `data/` の外のファイルと、本番モードでは何もせずに失敗する。
 */

import { existsSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { resolveDatabasePath } from "@/server/infrastructure/db/database-path";
import { openDatabase } from "@/server/infrastructure/db/open-database";
import { resetRefusal } from "./reset-target";

const REPO_ROOT = join(import.meta.dir, "..", "..");

// シンボリックリンクをたどった先の場所を返す。
// まだないフォルダの分は、いちばん近くにある親をたどった先に、そのままつなぐ。
function realLocation(path: string): string {
  const parent = dirname(path);
  if (existsSync(parent)) return join(realpathSync(parent), basename(path));
  return join(realLocation(parent), basename(path));
}

function refusal(path: string): string | undefined {
  // 見かけのパスに加えて、たどった先でも確かめる。
  // data/ がリンクで、普段使う DB のフォルダを指していることがあるため。
  return (
    resetRefusal(process.env, REPO_ROOT, path) ??
    resetRefusal(process.env, realpathSync(REPO_ROOT), realLocation(path))
  );
}

const path = resolveDatabasePath(process.env, REPO_ROOT, homedir());
const reason = refusal(path);
if (reason !== undefined) {
  console.error(reason);
  process.exit(1);
}

for (const file of [path, `${path}-wal`, `${path}-shm`]) {
  rmSync(file, { force: true });
}
openDatabase(path, { backup: false }).$client.close();
console.log(`Recreated the development database at ${path}`);
