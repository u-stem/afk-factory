import { describe, expect, test } from "bun:test";

import {
  IMAGE_ACCEPT,
  IMAGE_FIELD_NOTE,
  IMAGE_LIMITS,
  imageMediaTypeOf,
  imageRefusalText,
  lostImagesText,
  pastedFiles,
  readImageFiles,
} from "@/client/features/work-items/lib/image-file";
import {
  imageMediaTypeOf as serverImageMediaTypeOf,
  isImageMediaType,
  readWorkItemImages,
  WORK_ITEM_IMAGE_LIMITS,
} from "@/server/domain/work-item-image";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

// 先頭が `head` で、大きさが `size` の中身。
function bytesOf(head: readonly number[], size = 16): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set(head.slice(0, size));
  return bytes;
}

const ascii = (text: string) =>
  Array.from(text, (letter) => letter.charCodeAt(0));

const fileOf = (name: string, head: readonly number[], size?: number) =>
  new File([bytesOf(head, size)], name);

const many = (count: number) =>
  Array.from({ length: count }, (_, index) => fileOf(`${index}.png`, PNG));

const namesOf = (items: readonly { readonly name: string }[]) =>
  items.map(({ name }) => name);

// 画面は、サーバーの値を import できないので、画像の決まりは写しである。
// 写しが、サーバーの決まりと食い違わないことを、ここで確かめる(テストはどの層も import できる)。
describe("the copies of the rules on the images", () => {
  test("have the limits of the server", () => {
    expect(IMAGE_LIMITS).toEqual(WORK_ITEM_IMAGE_LIMITS);
  });

  test("let only the types of the server be chosen", () => {
    expect(IMAGE_ACCEPT.split(",").every(isImageMediaType)).toBe(true);
  });

  test.each([
    ["PNG", PNG, "image/png"],
    ["JPEG", JPEG, "image/jpeg"],
    ["GIF87a", ascii("GIF87a"), "image/gif"],
    ["GIF89a", ascii("GIF89a"), "image/gif"],
    ["WebP", ascii("RIFF\0\0\0\0WEBP"), "image/webp"],
    ["another GIF version", ascii("GIF88a"), undefined],
    ["AVI", ascii("RIFF\0\0\0\0AVI "), undefined],
    ["WEBP without RIFF", ascii("\0\0\0\0\0\0\0\0WEBP"), undefined],
    ["SVG", ascii("<svg xmlns="), undefined],
    ["a PNG cut in the signature", PNG.slice(0, 7), undefined],
    ["zeros", [], undefined],
  ])("tell the type of %s as the server does", (_case, head, expected) => {
    const bytes = bytesOf(head);

    expect<unknown>(imageMediaTypeOf(bytes)).toBe(expected);
    expect<unknown>(serverImageMediaTypeOf(bytes)).toBe(expected);
  });

  test.each([
    ["at the limit", PNG, IMAGE_LIMITS.bytes],
    ["over the limit", PNG, IMAGE_LIMITS.bytes + 1],
    ["over the limit and of another type", [], IMAGE_LIMITS.bytes + 1],
    ["empty", [], 0],
  ])("judge a file %s as the server does", async (_case, head, size) => {
    const { refusals } = await readImageFiles([fileOf("a.png", head, size)], 0);
    const server = readWorkItemImages([bytesOf(head, size)]);

    expect(refusals.map(({ reason }) => reason)).toEqual(
      server.ok
        ? []
        : server.errors.map(
            ({ field: _field, index: _index, ...reason }) => reason,
          ),
    );
  });
});

describe("readImageFiles", () => {
  test("keeps the good images in order and names each refused one", async () => {
    const { accepted, refusals } = await readImageFiles(
      [
        fileOf("a.png", PNG),
        fileOf("b.svg", ascii("<svg>")),
        fileOf("c.png", PNG, IMAGE_LIMITS.bytes + 1),
        fileOf("d.jpg", JPEG),
      ],
      0,
    );

    expect(namesOf(accepted)).toEqual(["a.png", "d.jpg"]);
    expect(refusals).toEqual([
      { name: "b.svg", reason: { code: "unsupported_type" } },
      {
        name: "c.png",
        reason: { code: "too_large", max: IMAGE_LIMITS.bytes },
      },
    ]);
  });

  test("copies the content and takes the type from it", async () => {
    const { accepted } = await readImageFiles([fileOf("photo.png", JPEG)], 0);

    expect(accepted[0]?.type).toBe("image/jpeg");
    expect(await accepted[0]?.bytes()).toEqual(bytesOf(JPEG));
  });

  test("refuses only the images over the number that is allowed", async () => {
    const { accepted, refusals } = await readImageFiles(many(3), 3);

    expect(namesOf(accepted)).toEqual(["0.png", "1.png"]);
    expect(refusals).toEqual([
      { name: "2.png", reason: { code: "too_many", max: 5 } },
    ]);
  });

  test("does not count a refused file as an image", async () => {
    const { accepted } = await readImageFiles(
      [fileOf("a.svg", ascii("<svg>")), ...many(1)],
      4,
    );

    expect(namesOf(accepted)).toEqual(["0.png"]);
  });

  test("refuses a file that cannot be read", async () => {
    const folder = Object.assign(new File([], "folder"), {
      slice: () => {
        throw new Error("not readable");
      },
    });

    expect((await readImageFiles([folder], 0)).refusals).toEqual([
      { name: "folder", reason: { code: "unsupported_type" } },
    ]);
  });
});

describe("the texts of the image field", () => {
  test("states the types and the limits", () => {
    expect(IMAGE_FIELD_NOTE).toBe(
      "貼り付けるか、ここに落としても付けられます。PNG、JPEG、GIF、WebP を5枚まで、1枚 5 MB まで。",
    );
  });

  test.each([
    [
      { code: "unsupported_type" } as const,
      "a.svg: PNG、JPEG、GIF、WebP のどれでもないため、付けられません。",
    ],
    [
      { code: "too_large", max: IMAGE_LIMITS.bytes } as const,
      "a.svg: 5 MB を超えているため、付けられません。",
    ],
    [
      { code: "too_many", max: 5 } as const,
      "a.svg: 5枚を超えるため、付けられません。",
    ],
  ])("says why an image is refused (%o)", (reason, expected) => {
    expect(imageRefusalText({ name: "a.svg", reason })).toBe(expected);
  });

  test.each([
    ["画".repeat(20) + ".png", "画".repeat(20) + ".png"],
    [
      "画".repeat(20) + "1.png2",
      "画".repeat(12) + "…" + "画".repeat(5) + "1.png2",
    ],
  ])("leaves out the middle of a long name (%s)", (name, shown) => {
    const text = imageRefusalText({
      name,
      reason: { code: "unsupported_type" },
    });

    expect(text.startsWith(`${shown}: `)).toBe(true);
  });

  test("says how many images were lost", () => {
    expect(lostImagesText(3)).toBe(
      "付けていた画像3枚は、ページを読み込み直したため消えました。もう一度付けてください。",
    );
  });
});

describe("pastedFiles", () => {
  const image = fileOf("image.png", PNG);
  // macOS のファイルの名前は、濁点を分けた形(NFD)で届くことがある。
  const named = fileOf("がめん.png".normalize("NFD"), PNG);

  test.each<[string, string, readonly File[], readonly File[]]>([
    ["an image alone", "", [image], [image]],
    ["a copied file with its name", "がめん.png", [named], [named]],
    ["a copied file with its path", "/tmp/image.png\n", [image], [image]],
    ["cells with their picture", "売上\t120", [image], []],
    ["plain text", "説明", [], []],
  ])("chooses what to take from %s", (_case, text, files, expected) => {
    expect(pastedFiles(text, files)).toEqual(expected);
  });
});
