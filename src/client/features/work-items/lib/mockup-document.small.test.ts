import { describe, expect, test } from "bun:test";

import { mockupDocument } from "@/client/features/work-items/lib/mockup-document";

// 隔離が実際に効くことは、本物のブラウザで確かめる(`e2e/interactions/design-mockup.e2e.ts`)。
describe("mockupDocument", () => {
  test("puts the policy before the mockup, so that nothing in the mockup loads before it", () => {
    expect(mockupDocument("<!doctype html><p>Hi</p>")).toBe(
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>:where(a){color:LinkText;text-decoration:underline;cursor:pointer}</style><!doctype html><p>Hi</p>`,
    );
  });
});
