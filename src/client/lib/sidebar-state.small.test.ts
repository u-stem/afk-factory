import { describe, expect, test } from "bun:test";

import { readSidebarOpen } from "@/client/lib/sidebar-state";

describe("readSidebarOpen", () => {
  test.each([
    ["closed", "sidebar_state=false", false],
    ["open", "sidebar_state=true", true],
    ["among other cookies", "a=1; sidebar_state=false; b=2", false],
  ])("reads the saved state (%s)", (_case, cookie, open) => {
    expect(readSidebarOpen(cookie)).toBe(open);
  });

  test.each([
    ["no cookie", ""],
    ["name that only ends with the key", "my_sidebar_state=false"],
  ])("is open without a saved state (%s)", (_case, cookie) => {
    expect(readSidebarOpen(cookie)).toBe(true);
  });
});
