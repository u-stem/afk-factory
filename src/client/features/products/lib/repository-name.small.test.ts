import { describe, expect, test } from "bun:test";

import {
  addedRepositoryName,
  githubUrl,
  splitFullName,
} from "@/client/features/products/lib/repository-name";

describe("splitFullName", () => {
  test("splits the owner with its slash from the name", () => {
    const parts = splitFullName("acme/blog-web");

    expect(parts).toEqual({ owner: "acme/", name: "blog-web" });
  });

  test("keeps a name without a slash as the name", () => {
    const parts = splitFullName("blog-web");

    expect(parts).toEqual({ owner: "", name: "blog-web" });
  });
});

describe("githubUrl", () => {
  test("points at the repository on GitHub", () => {
    const url = githubUrl("acme/blog-web");

    expect(url).toBe("https://github.com/acme/blog-web");
  });
});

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
