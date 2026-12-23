import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import plugin from "./guide-text-plugin";

const ROOT = join(import.meta.dir, "..", "..");

describe("guide text plugin", () => {
  test.each([
    ["without the text type", "tools/build/guide-text-plugin.fixture.ts"],
    [
      "as the docs screen reads it",
      "src/client/features/docs/lib/doc-pages.ts",
    ],
  ])("keeps a guide page as it is written, %s", async (_name, entry) => {
    const result = await Bun.build({
      entrypoints: [join(ROOT, entry)],
      target: "browser",
      plugins: [plugin],
    });

    expect(await result.outputs[0]?.text()).toContain("# 概要");
  });
});
