import { describe, expect, test } from "bun:test";

import { needsNoIdleTimeout } from "@/server/presentation/idle-timeout";

describe("needsNoIdleTimeout", () => {
  test.each([
    ["candidate list", "GET", "/api/github/repositories"],
    ["candidate list by HEAD", "HEAD", "/api/github/repositories"],
    ["registration", "POST", "/api/products/product-a/repositories"],
    ["restore", "POST", "/api/products/product-a/repositories/restore"],
    [
      "recheck of the CI",
      "POST",
      "/api/products/product-a/repositories/repository-a/ci-check",
    ],
    [
      "recheck of the repository",
      "POST",
      "/api/products/product-a/repositories/repository-a/repository-check",
    ],
  ])("lifts the idle timeout (%s)", (_case, method, pathname) => {
    expect(needsNoIdleTimeout(method, pathname)).toBe(true);
  });

  test.each([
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
    [
      "accepting the CI",
      "POST",
      "/api/products/product-a/repositories/repository-a/ci-acceptance",
    ],
    [
      "rechecking the CI by GET",
      "GET",
      "/api/products/product-a/repositories/repository-a/ci-check",
    ],
    [
      "rechecking the repository by GET",
      "GET",
      "/api/products/product-a/repositories/repository-a/repository-check",
    ],
    [
      "rechecking without a repository",
      "POST",
      "/api/products/product-a/repositories//ci-check",
    ],
    [
      "rechecking below a repository",
      "POST",
      "/api/products/product-a/repositories/a/b/ci-check",
    ],
  ])("keeps the idle timeout (%s)", (_case, method, pathname) => {
    expect(needsNoIdleTimeout(method, pathname)).toBe(false);
  });
});
