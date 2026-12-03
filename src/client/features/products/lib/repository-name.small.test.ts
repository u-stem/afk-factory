import { describe, expect, test } from "bun:test";

import {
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
