import { describe, expect, test } from "bun:test";

import { yamlOnlyLowlight } from "./highlight-plugin";

const HIGHLIGHTER =
  "/repo/node_modules/@git-diff-view/lowlight/dist/esm/index.mjs";

describe("yamlOnlyLowlight", () => {
  test.each([
    ["another package", "/repo/node_modules/rehype-highlight/index.js"],
    ["the app", "/repo/src/client/main.tsx"],
  ])("leaves other importers alone (%s)", (_case, importer) => {
    expect(yamlOnlyLowlight(importer)).toBeUndefined();
  });

  test("sends the highlighter of the diff view to the YAML-only module", () => {
    expect(yamlOnlyLowlight(HIGHLIGHTER)).toEndWith(
      "/tools/build/lowlight-yaml.ts",
    );
  });
});
