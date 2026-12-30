import { describe, expect, test } from "bun:test";

import { readConfigText } from "@/server/application/read-config-text";

const NOW = ".afktory/config.json";
const FORMER = ".afk-factory/config.json";

describe("readConfigText", () => {
  const read = (files: Readonly<Record<string, string>>) =>
    readConfigText(
      {
        readFile: async (fullName, sha, path) =>
          fullName === "acme/web" && sha === "abc" ? files[path] : undefined,
      },
      "acme/web",
      "abc",
    );

  test.each([
    ["the present name", { [NOW]: "now" }, "now"],
    ["the former name", { [FORMER]: "former" }, "former"],
    ["the present name first", { [NOW]: "now", [FORMER]: "former" }, "now"],
    // 空のファイルは、「ない」ではない。前の名前へ逃がさず、形の誤りとして伝える。
    ["an empty file as it is", { [NOW]: "", [FORMER]: "former" }, ""],
  ])("reads %s", async (_case, files, expected) => {
    expect(await read(files)).toBe(expected);
  });

  test("returns undefined when neither exists", async () => {
    expect(await read({})).toBeUndefined();
  });
});
