import { describe, expect, test } from "bun:test";

import { addedRepositoryName } from "@/client/features/products/lib/repository-name";

describe("addedRepositoryName", () => {
  test("names the repository as the reloaded list spells it", () => {
    const name = addedRepositoryName("r2", "https://github.com/acme/Blog-Web", [
      { id: "r1", fullName: "acme/api" },
      { id: "r2", fullName: "acme/blog-web" },
    ]);

    expect(name).toBe("acme/blog-web");
  });

  test("falls back to the input when the list does not have it", () => {
    const name = addedRepositoryName("r2", "  acme/blog-web ", [
      { id: "r1", fullName: "acme/api" },
    ]);

    expect(name).toBe("acme/blog-web");
  });
});
