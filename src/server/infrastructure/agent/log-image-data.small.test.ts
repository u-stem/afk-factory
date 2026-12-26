import { describe, expect, test } from "bun:test";

import { withoutImageData } from "@/server/infrastructure/agent/log-image-data";

describe("withoutImageData", () => {
  test("removes the image from both places of a result of Read", () => {
    const line = JSON.stringify({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  data: "AAAA",
                  media_type: "image/png",
                },
              },
            ],
          },
        ],
      },
      tool_use_result: {
        type: "image",
        file: { base64: "AAAA", type: "image/png", originalSize: 3 },
      },
    });

    const written = withoutImageData(line);

    expect(written).not.toContain("AAAA");
    expect(JSON.parse(written)).toMatchObject({
      message: {
        content: [
          { content: [{ source: { data: "", media_type: "image/png" } }] },
        ],
      },
      tool_use_result: { file: { base64: "", originalSize: 3 } },
    });
  });

  test.each([
    ["a line without an image", '{ "type": "system" }'],
    ["a line that is not JSON", 'base64 image/png {"data":"AAAA"'],
  ])("keeps %s as it is", (_, line) => {
    expect(withoutImageData(line)).toBe(line);
  });

  test("keeps other values, also when they only talk about an image", () => {
    const line = JSON.stringify({
      text: "base64 of image/png",
      none: null,
      data: { type: "base64", media_type: "application/pdf", data: "AAAA" },
      named: { type: "image/png", base64: 1 },
    });

    expect(withoutImageData(line)).toBe(line);
  });
});
