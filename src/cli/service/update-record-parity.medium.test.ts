import { describe, expect, test } from "bun:test";
import { join } from "node:path";

// サーバーは、更新の失敗の文から、前置き(「更新に失敗しました: 」)を除いて、理由だけを画面に出す
// (`src/server/infrastructure/afkctl/update-record-file.ts`)。前置きは、更新が失敗の文を作る箇所に、1つだけある。
// 前置きを変えたときに、サーバーが、除けなくならないよう、ソースの文字を突き合わせる。
describe("the failure sentence of the update", () => {
  test("starts with the front that the server takes off", async () => {
    const source = await Bun.file(join(import.meta.dir, "update.ts")).text();

    expect(source).toContain("`更新に失敗しました: ${reasonOf(error)}`");
  });
});
