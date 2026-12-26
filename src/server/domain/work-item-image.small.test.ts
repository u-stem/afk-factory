import { describe, expect, test } from "bun:test";

import {
  imageMediaTypeOf,
  isImageFailureReason,
  isImageMediaType,
  readWorkItemImages,
  runImageFileName,
  WORK_ITEM_IMAGE_LIMITS,
} from "@/server/domain/work-item-image";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MIB = 1024 * 1024;

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function png(size: number = PNG.length): Uint8Array {
  const data = new Uint8Array(size);
  data.set(PNG);
  return data;
}

describe("runImageFileName", () => {
  test.each([
    ["image/png", "image-3.png"],
    ["image/jpeg", "image-3.jpg"],
    ["image/gif", "image-3.gif"],
    ["image/webp", "image-3.webp"],
  ] as const)("names a file of the type %s", (type, name) => {
    expect(runImageFileName(3, type)).toBe(name);
  });
});

describe("imageMediaTypeOf", () => {
  test.each([
    ["PNG", new Uint8Array(PNG), "image/png"],
    ["JPEG", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"],
    ["GIF87a", ascii("GIF87a.."), "image/gif"],
    ["GIF89a", ascii("GIF89a.."), "image/gif"],
    ["WebP", ascii("RIFF1234WEBPVP8 "), "image/webp"],
  ] as const)(
    "reads the type from the first bytes (%s)",
    (_case, data, type) => {
      expect(imageMediaTypeOf(data)).toBe(type);
    },
  );

  test.each([
    ["nothing", new Uint8Array()],
    ["a PNG that is cut in its signature", new Uint8Array(PNG.slice(0, 7))],
    ["SVG", ascii('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ["AVI, which also starts with RIFF", ascii("RIFF1234AVI LIST")],
    ["MP4", ascii("\0\0\0\x18ftypmp42")],
    ["WebM", new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])],
    ["an unknown version of GIF", ascii("GIF88a..")],
    ["text", ascii("image.png")],
  ])("knows no type for anything else (%s)", (_case, data) => {
    expect(imageMediaTypeOf(data)).toBeUndefined();
  });
});

describe("readWorkItemImages", () => {
  test("accepts as many images as the limit, each as large as the limit", () => {
    const images = Array.from({ length: 5 }, () => png(5 * MIB));

    expect(readWorkItemImages(images)).toEqual({
      ok: true,
      value: images.map((data) => ({ mediaType: "image/png", data })),
    });
  });

  test("tells the reason for each image that it refuses", () => {
    const images = [
      png(),
      png(5 * MIB + 1),
      ascii("<svg/>"),
      png(),
      png(),
      png(),
    ];

    expect(readWorkItemImages(images)).toEqual({
      ok: false,
      errors: [
        { field: "images", index: 1, code: "too_large", max: 5 * MIB },
        { field: "images", index: 2, code: "unsupported_type" },
        { field: "images", index: 5, code: "too_many", max: 5 },
      ],
    });
  });

  test("keeps one image within 10 MB", () => {
    expect(WORK_ITEM_IMAGE_LIMITS.bytes).toBeLessThanOrEqual(10_000_000);
  });
});

test.each([
  ["image/webp", true],
  ["image/svg+xml", false],
])(
  "isImageMediaType tells the types that can be attached (%s)",
  (value, expected) => {
    expect(isImageMediaType(value)).toBe(expected);
  },
);

test.each([
  ["not_rendered", true],
  ["unknown", false],
])("isImageFailureReason tells the known reasons (%s)", (value, expected) => {
  expect(isImageFailureReason(value)).toBe(expected);
});
