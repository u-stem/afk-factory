import { describe, expect, test } from "bun:test";

import {
  mockupDocument,
  PLACE_MARK_TAG,
} from "@/client/features/work-items/lib/mockup-document";

// 隔離が実際に効くことは、本物のブラウザで確かめる(`e2e/interactions/design-mockup.e2e.ts`)。
describe("mockupDocument", () => {
  test("puts the policy before the mockup, so that nothing in the mockup loads before it", () => {
    expect(mockupDocument("<!doctype html><p>Hi</p>")).toBe(
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>:where(a){color:LinkText;text-decoration:underline;cursor:pointer}</style><!doctype html><p>Hi</p>`,
    );
  });

  test("adds the look of the numbers only to a numbered mockup, after the same policy", () => {
    const plain = mockupDocument("<p>Hi</p>");
    const numbered = mockupDocument("<p>Hi</p>", true);

    expect(plain).not.toContain(PLACE_MARK_TAG);
    expect(numbered).toContain(`${PLACE_MARK_TAG}::after`);
    expect(numbered.split("<style>")[0]).toBe(plain.split("<style>")[0]);
  });
});
