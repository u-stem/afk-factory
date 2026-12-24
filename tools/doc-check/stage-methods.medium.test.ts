import { expect, test } from "bun:test";
import { join } from "node:path";

import { METHOD_NAMES } from "@/server/domain/stage-methods";
import { FACTORY_STAGE } from "@/server/infrastructure/agent/extension-files";

// 差し替えられる手法のファイルの一覧が、利用者向けの表と食い違わないかを確かめる。
// 落ちたときは、テストを緩めず、表を直す。
const DOCUMENT = join(import.meta.dir, "../../docs/reference/repositories.md");

test("the reference lists every method file that can be replaced, and which are bundled", async () => {
  const text = await Bun.file(DOCUMENT).text();
  const rows = [
    ...text.matchAll(/^\| `(afk-[a-z-]+\.md)` +\|[^|]+\| (あり|なし) +\|$/gm),
  ].map((row) => [row[1], row[2]]);
  const bundled = new Set(
    (FACTORY_STAGE.methods ?? []).map((method) => method.name),
  );

  expect(rows).toEqual(
    METHOD_NAMES.map((name) => [name, bundled.has(name) ? "あり" : "なし"]),
  );
});
