import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { migrationsFolderOf } from "@/cli/service/update";

// `afktory update` は、`drizzle.config.ts` の `out` から、マイグレーションのフォルダを読む。
// 設定の書き方が変わって読めなくなると、新しい版がマイグレーションを足したかを調べられず、戻す判断が、止めたままの側に倒れる。
// 本物の設定ファイルで、読めることを確かめる。
const ROOT = join(import.meta.dir, "..", "..", "..");

describe("migrationsFolderOf", () => {
  test("reads the migrations folder out of the real drizzle config", async () => {
    const config = await Bun.file(join(ROOT, "drizzle.config.ts")).text();

    expect(migrationsFolderOf(config)).toBe(
      "./src/server/infrastructure/db/migrations",
    );
  });

  test("points at a folder that exists in the repository", async () => {
    const config = await Bun.file(join(ROOT, "drizzle.config.ts")).text();
    const folder = migrationsFolderOf(config) ?? "";

    expect(
      await Bun.file(join(ROOT, folder, "meta/_journal.json")).exists(),
    ).toBe(true);
  });

  test("gives nothing for a config without out", () => {
    expect(migrationsFolderOf("export default {};")).toBeUndefined();
  });
});
