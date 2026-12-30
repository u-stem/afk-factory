import { describe, expect, test } from "bun:test";

import { needsNoIdleTimeout } from "@/server/presentation/idle-timeout";

// API が受ける ID の形(UUID)。
const ITEM_ID = "0192ce07-0000-7000-8000-000000000016";

describe("needsNoIdleTimeout", () => {
  test.each([
    ["candidate list", "GET", "/api/github/repositories"],
    ["candidate list by HEAD", "HEAD", "/api/github/repositories"],
    ["size of the workspace", "GET", "/api/data-location/usage"],
    ["state of Docker", "GET", "/api/docker"],
    ["VM of a work item", "GET", `/api/work-items/${ITEM_ID}/sandbox`],
    [
      "recheck of the repository",
      "POST",
      "/api/products/product-a/repositories/repository-a/repository-check",
    ],
    [
      "creating an extension repository",
      "POST",
      "/api/products/product-a/extension/repository",
    ],
    [
      "checking an extension repository again",
      "POST",
      "/api/products/product-a/extension/check",
    ],
    [
      "reading the scheduled checks again",
      "POST",
      "/api/products/product-a/scheduled-checks/refresh",
    ],
    [
      "saving a scheduled check",
      "PUT",
      "/api/products/product-a/scheduled-checks",
    ],
    [
      "closing a pull request and starting over",
      "POST",
      `/api/work-items/${ITEM_ID}/close-and-retry`,
    ],
    [
      "closing a pull request and canceling",
      "POST",
      `/api/work-items/${ITEM_ID}/close-and-cancel`,
    ],
    [
      "asking for a skipped re-review",
      "POST",
      `/api/work-items/${ITEM_ID}/rereview`,
    ],
  ])("lifts the idle timeout (%s)", (_case, method, pathname) => {
    expect(needsNoIdleTimeout(method, pathname)).toBe(true);
  });

  test.each([
    // 確かめは、検査を通り、本文を読み終えた後に、API が外す。ここでは外さない。
    ["checking before registration", "POST", "/api/work-items/readiness"],
    ["checking before registration by GET", "GET", "/api/work-items/readiness"],
    ["a trailing slash after the check", "POST", "/api/work-items/readiness/"],
    ["listing the work items", "GET", "/api/work-items"],
    ["reading a product", "GET", "/api/products/product-a"],
    [
      "listing the repositories of a product",
      "GET",
      "/api/products/product-a/repositories",
    ],
    [
      "removing a repository",
      "DELETE",
      "/api/products/product-a/repositories/repository-a",
    ],
    ["registering without a product", "POST", "/api/products//repositories"],
    ["registering below a product", "POST", "/api/products/a/b/repositories"],
    ["restoring by GET", "GET", "/api/products/product-a/repositories/restore"],
    ["a trailing slash", "POST", "/api/products/product-a/repositories/"],
    ["registration", "POST", "/api/products/product-a/repositories"],
    ["creating by GET", "GET", "/api/products/product-a/extension/repository"],
    [
      "creating without a product",
      "POST",
      "/api/products//extension/repository",
    ],
    ["restore", "POST", "/api/products/product-a/repositories/restore"],
    [
      "closing and starting over by GET",
      "GET",
      `/api/work-items/${ITEM_ID}/close-and-retry`,
    ],
    [
      "closing and canceling by GET",
      "GET",
      `/api/work-items/${ITEM_ID}/close-and-cancel`,
    ],
    [
      "closing and canceling for an id that is not a UUID",
      "POST",
      "/api/work-items/item-a/close-and-cancel",
    ],
    [
      "closing and starting over for an id that is not a UUID",
      "POST",
      "/api/work-items/item-a/close-and-retry",
    ],
    [
      "closing and starting over for a slice that is not an id",
      "POST",
      "/api/work-items/..%2F..%2Fx/close-and-retry",
    ],
    [
      "closing and starting over below an item",
      "POST",
      `/api/work-items/${ITEM_ID}/x/close-and-retry`,
    ],
    [
      "closing and starting over without an item",
      "POST",
      "/api/work-items//close-and-retry",
    ],
    [
      "listing the scheduled checks",
      "GET",
      "/api/products/product-a/scheduled-checks",
    ],
    [
      "deleting a scheduled check",
      "DELETE",
      "/api/products/product-a/scheduled-checks/check-a",
    ],
    [
      "reading the scheduled checks again without a product",
      "POST",
      "/api/products//scheduled-checks/refresh",
    ],
    ["plain retry", "POST", `/api/work-items/${ITEM_ID}/retry`],
    [
      "rechecking the repository by GET",
      "GET",
      "/api/products/product-a/repositories/repository-a/repository-check",
    ],
    [
      "rechecking without a repository",
      "POST",
      "/api/products/product-a/repositories//repository-check",
    ],
    [
      "rechecking below a repository",
      "POST",
      "/api/products/product-a/repositories/a/b/repository-check",
    ],
  ])("keeps the idle timeout (%s)", (_case, method, pathname) => {
    expect(needsNoIdleTimeout(method, pathname)).toBe(false);
  });
});
