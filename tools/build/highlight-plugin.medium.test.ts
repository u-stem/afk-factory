import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import plugin from "./highlight-plugin";

// 差分の部品が読む色分けを、プラグインを通して包んだ中身。
async function bundle(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "highlight-plugin.fixture.ts")],
    target: "browser",
    minify: true,
    plugins: [plugin],
  });
  const [output] = result.outputs;
  if (output === undefined) throw new Error("No bundle output");
  return output.text();
}

describe("highlight plugin", () => {
  test("drops the languages other than YAML", async () => {
    expect((await bundle()).includes("kotlin")).toBe(false);
  });

  // `YAML` は highlight.js の YAML の定義の名前(`name`)。入り口のファイル名の `yml` は、定義がなくても包みに残るので使わない。
  test("keeps the YAML language", async () => {
    expect((await bundle()).includes("YAML")).toBe(true);
  });
});
