import { describe, expect, test } from "bun:test";

import type { AddWorkItem } from "@/server/application/add-work-item";
import { createAddWorkItemWithImages } from "@/server/application/add-work-item-with-images";

const GIF = new TextEncoder().encode("GIF89a");
const INPUT = {
  title: "See it",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
};

function setUp(result: ReturnType<AddWorkItem>) {
  const calls: Parameters<AddWorkItem>[] = [];
  const add = createAddWorkItemWithImages({
    add: (...call) => {
      calls.push(call);
      return result;
    },
  });
  return { add, calls };
}

describe("createAddWorkItemWithImages", () => {
  test("adds the item with the images and their types", () => {
    const { add, calls } = setUp({ ok: true, value: { id: "id-1" } });

    add(INPUT, [GIF], { source: "ui" });

    expect(calls).toEqual([
      [
        { ...INPUT, images: [{ mediaType: "image/gif", data: GIF }] },
        { source: "ui" },
      ],
    ]);
  });

  test("returns what the adding of the item answered", () => {
    const refused = {
      ok: false,
      errors: [{ field: "title", code: "required" }],
    } as const;

    expect(setUp(refused).add(INPUT, [GIF], { source: "ui" })).toEqual(refused);
  });

  test("does not add the item when an image is refused", () => {
    const { add, calls } = setUp({ ok: true, value: { id: "id-1" } });

    const result = add(INPUT, [GIF, new Uint8Array()], { source: "ui" });

    expect([result, calls]).toEqual([
      {
        ok: false,
        errors: [{ field: "images", index: 1, code: "unsupported_type" }],
      },
      [],
    ]);
  });
});
