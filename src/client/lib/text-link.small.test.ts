import { describe, expect, test } from "bun:test";

import { TEXT_LINK_CLASS_NAME } from "@/client/lib/text-link";

describe("TEXT_LINK_CLASS_NAME", () => {
  test("always underlines the link", () => {
    expect(TEXT_LINK_CLASS_NAME.split(" ")).toContain("underline");
  });

  test("does not wait for hover to underline", () => {
    expect(TEXT_LINK_CLASS_NAME).not.toContain("hover:underline");
  });

  test("keeps the focus ring", () => {
    expect(TEXT_LINK_CLASS_NAME.split(" ")).toContain(
      "focus-visible:ring-[3px]",
    );
  });
});
