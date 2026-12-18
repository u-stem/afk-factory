/**
 * 開発用の DB を作り直す道具。`bun run db:reset` で動かす。
 *
 * DB のファイルと `-wal`、`-shm` を消し、マイグレーションを当て直した空の DB を作る。
 * リポジトリの `data/` の外のファイルと、本番モードでは何もせずに失敗する。
 * サーバーが DB を使っている間も、何もせずに失敗する。
 */

import { homedir } from "node:os";
import { join } from "node:path";

import { resetDatabase } from "./reset-database";

const result = resetDatabase({
  env: process.env,
  repositoryRoot: join(import.meta.dir, "..", ".."),
  homeDirectory: homedir(),
});
if (!result.ok) {
  console.error(result.message);
  process.exit(1);
}
console.log(`Recreated the development database at ${result.path}`);
