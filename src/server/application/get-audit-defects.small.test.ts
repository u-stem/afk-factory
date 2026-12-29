import { describe, expect, test } from "bun:test";

import {
  createGetAuditDefect,
  createGetAuditDefects,
} from "@/server/application/get-audit-defects";
import type { AuditDefect } from "@/server/domain/audit-defect";

const DEFECT: AuditDefect = {
  number: 3,
  severity: "moderate",
  treatment: "open",
  title: "Saving twice loses the text",
  body: "Press save twice.",
  references: [],
  at: new Date("2026-12-01T00:00:00.000Z"),
  audit: { id: "audit-1", number: 41 },
  pullRequest: "acme/blog#7",
  originId: "origin-1",
  product: { id: "product-a", name: "ブログ" },
  repository: "acme/blog",
  workItem: null,
};

describe("createGetAuditDefects", () => {
  test("returns what the store lists", () => {
    const get = createGetAuditDefects({ defects: { list: () => [DEFECT] } });

    expect(get()).toEqual([DEFECT]);
  });
});

describe("createGetAuditDefect", () => {
  const get = createGetAuditDefect({
    defects: { find: (number) => (number === 3 ? DEFECT : undefined) },
  });

  test("returns the defect of the number", () => {
    expect(get(3)).toEqual(DEFECT);
  });

  test("returns undefined for a number that does not exist", () => {
    expect(get(4)).toBeUndefined();
  });
});
