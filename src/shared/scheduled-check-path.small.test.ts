import { describe, expect, test } from "bun:test";

import {
  scheduledCheckPageId,
  scheduledCheckPath,
} from "@/shared/scheduled-check-path";

const TARGET = {
  productId: "5f0c2c1e-0000-4000-8000-000000000001",
  repository: "acme/web",
  name: "audit",
};

describe("scheduledCheckPageId", () => {
  test.each(["audit", "依存の脆弱性", "..", "a/b?c#d", "", "\ud800"])(
    "is short and plain for the name %j",
    (name) => {
      expect(scheduledCheckPageId({ ...TARGET, name })).toMatch(
        /^[0-9a-f]{16}$/,
      );
    },
  );

  // 通知と履歴に残ったパスが、版を上げても、同じ点検を開くため。
  test("stays the same for the same check", () => {
    expect(scheduledCheckPageId(TARGET)).toBe("55d31bb9c6342c3d");
  });

  test("differs when any of the three parts differs", () => {
    const targets = [
      TARGET,
      { ...TARGET, productId: "5f0c2c1e-0000-4000-8000-000000000002" },
      { ...TARGET, repository: "acme/web2" },
      { ...TARGET, name: "audit2" },
      { ...TARGET, repository: "acme/we", name: "baudit" },
    ];

    expect(new Set(targets.map(scheduledCheckPageId)).size).toBe(
      targets.length,
    );
  });

  test("differs for many names", () => {
    const names = Array.from({ length: 20_000 }, (_, index) => `点検 ${index}`);

    expect(
      new Set(names.map((name) => scheduledCheckPageId({ ...TARGET, name })))
        .size,
    ).toBe(names.length);
  });
});

test("puts the id after the path of the list", () => {
  expect(scheduledCheckPath(TARGET)).toBe(
    `/scheduled-checks/${scheduledCheckPageId(TARGET)}`,
  );
});
