import { describe, expect, test } from "bun:test";

import { isWorkItemsPath } from "@/client/lib/work-items-path";

describe("isWorkItemsPath", () => {
  test.each([
    "/",
    "/attention",
    "/auto",
    "/held",
    "/done",
    "/done/",
    "/items/0190-item",
    "/items/0190-item/",
    "/items/0190-item/runs",
    "/items/0190-item/runs/",
    "/items/0190-item/result",
    "/items/0190-item/result/",
    "/items/0190-item/log",
    "/items/0190-item/log/",
  ])("selects the work items on a screen under them (%s)", (pathname) => {
    expect(isWorkItemsPath(pathname)).toBe(true);
  });

  test.each([
    "/settings",
    "/products/0190-product",
    "/products/0190-product/done",
    "/products/0190-product/attention",
    "/items",
    "/items/0190-item/other",
  ])("leaves the work items unselected elsewhere (%s)", (pathname) => {
    expect(isWorkItemsPath(pathname)).toBe(false);
  });
});
