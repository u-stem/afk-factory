import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import plugin from "./guide-text-plugin";

describe("guide text plugin", () => {
  test("keeps a guide page as it is written, even without the text type", async () => {
    const result = await Bun.build({
      entrypoints: [join(import.meta.dir, "guide-text-plugin.fixture.ts")],
      target: "browser",
      plugins: [plugin],
    });

    expect(await result.outputs[0]?.text()).toContain("# 概要");
  });
});
