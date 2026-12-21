import { describe, expect, test } from "bun:test";

import { touchesUiCode } from "@/server/domain/ui-code";

describe("touchesUiCode", () => {
  test.each([
    "src/client/routes/settings.tsx",
    "web/App.vue",
    "styles/Diff-View.CSS",
    "public/index.html",
  ])("finds the code of a screen in %s", (file) => {
    expect(touchesUiCode(["src/server/main.ts", file])).toBe(true);
  });

  test("finds none in server code, documents and empty changes", () => {
    expect(touchesUiCode(["src/server/main.ts", "docs/ui/principles.md"])).toBe(
      false,
    );
    expect(touchesUiCode([])).toBe(false);
  });
});
