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
    expect(
      touchesUiCode([
        "src/client/app.test.tsx",
        "web/Button.spec.jsx",
        "e2e/app.e2e.tsx",
      ]),
    ).toBe(false);
  });
});
