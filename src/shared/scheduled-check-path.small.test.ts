import { describe, expect, test } from "bun:test";

import {
  scheduledCheckParams,
  scheduledCheckPath,
} from "@/shared/scheduled-check-path";

const TARGET = {
  productId: "5f0c2c1e-0000-4000-8000-000000000001",
  repository: "acme/web",
  name: "audit",
};

describe("scheduledCheckPath", () => {
  test("names the product, the repository and the check", () => {
    expect(scheduledCheckPath(TARGET)).toBe(
      "/scheduled-checks/5f0c2c1e-0000-4000-8000-000000000001/acme~2Fweb/audit",
    );
  });

  test.each([
    "依存の脆弱性",
    ".",
    "..",
    "a/b",
    "100%",
    "a b?c=d#e",
    "~E3",
    "(it's) *new*!",
  ])("keeps the name %s in one part that no browser rewrites", (name) => {
    const path = scheduledCheckPath({ ...TARGET, name });

    expect(new URL(path, "http://127.0.0.1").pathname).toBe(path);
    expect(path.split("/").at(-1)).toMatch(/^[A-Za-z0-9_~-]+$/);
  });

  test("gives different names different paths", () => {
    const names = ["リ", "~E3~83~AA", "%E3%83%AA", "~", "~7E", "a.b", "a~2Eb"];
    const paths = names.map((name) => scheduledCheckPath({ ...TARGET, name }));

    expect(new Set(paths).size).toBe(names.length);
  });
});

describe("scheduledCheckParams", () => {
  test("gives the parts that the router puts into the path", () => {
    expect(scheduledCheckParams({ ...TARGET, name: "a b" })).toEqual({
      productId: TARGET.productId,
      repository: "acme~2Fweb",
      name: "a~20b",
    });
  });
});
