import { describe, expect, test } from "bun:test";

import { sideNavLink } from "@/client/components/side-nav";

describe("sideNavLink", () => {
  test("fills the page that is open", () => {
    expect(sideNavLink(true).split(" ")).toContain("bg-accent");
  });

  test("leaves the other pages quiet", () => {
    expect(sideNavLink(false).split(" ")).toContain("text-muted-foreground");
  });
});
