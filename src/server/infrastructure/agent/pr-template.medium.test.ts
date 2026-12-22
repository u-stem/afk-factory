import { describe, expect, test } from "bun:test";

import { verifiedCommands } from "@/server/domain/body-commands";
import { FACTORY_PR_TEMPLATE } from "@/server/infrastructure/agent/extension-files";

describe("the bundled pull request template", () => {
  // 頼む文と、本文の主張の確かめが、この2つの欄を名前で指す。
  test.each(["## 見てほしい点", "## 確認したこと"])(
    "has the section %s that the prompts and the checks name",
    (heading) => {
      expect(FACTORY_PR_TEMPLATE.split("\n")).toContain(heading);
    },
  );

  test("does not hold a command that would be read as something that was run", () => {
    expect(verifiedCommands(FACTORY_PR_TEMPLATE)).toEqual([]);
  });
});
