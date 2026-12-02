import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { readSidebarOpen } from "@/client/lib/sidebar-state";

describe("cookie name", () => {
  test("matches the cookie the shadcn/ui sidebar writes", async () => {
    const source = await Bun.file(
      join(import.meta.dir, "..", "components", "ui", "sidebar.tsx"),
    ).text();
    const name = /SIDEBAR_COOKIE_NAME = "([^"]+)"/.exec(source)?.[1];
    expect(readSidebarOpen(`${name}=false`)).toBe(false);
  });
});
