import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readSidebarOpen } from "@/client/lib/sidebar-state";

describe("readSidebarOpen", () => {
  test("is open when no cookie is set", () => {
    expect(readSidebarOpen("")).toBe(true);
  });

  test("is closed when the saved state is false", () => {
    expect(readSidebarOpen("sidebar_state=false")).toBe(false);
  });

  test("is open when the saved state is true", () => {
    expect(readSidebarOpen("sidebar_state=true")).toBe(true);
  });

  test("finds the state among other cookies", () => {
    expect(readSidebarOpen("a=1; sidebar_state=false; b=2")).toBe(false);
  });

  test("ignores a cookie whose name only ends with the key", () => {
    expect(readSidebarOpen("my_sidebar_state=false")).toBe(true);
  });
});

describe("cookie name", () => {
  test("matches the cookie the shadcn/ui sidebar writes", async () => {
    const source = await Bun.file(
      join(import.meta.dir, "..", "components", "ui", "sidebar.tsx"),
    ).text();
    const name = /SIDEBAR_COOKIE_NAME = "([^"]+)"/.exec(source)?.[1];
    expect(readSidebarOpen(`${name}=false`)).toBe(false);
  });
});
