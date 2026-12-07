import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildCandidates, type Shot, syncDocImages } from "./docs-files";
import type { DocImage } from "./docs-images";
import type { Candidate } from "./docs-sync";
import type { MaskSet, Rect } from "./masks";
import { encodePng, type RgbaImage } from "./png";
import { decodeWebp, encodeWebp } from "./webp";

let root: string;
let docsDir: string;
let diffDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ui-check-docs-"));
  docsDir = join(root, "images");
  diffDir = join(root, "diff");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function solid(width: number, height: number, value: number): RgbaImage {
  return {
    width,
    height,
    data: new Uint8Array(width * height * 4).fill(value),
  };
}

function withPixel(image: RgbaImage, x: number, y: number): RgbaImage {
  const data = image.data.slice();
  data[(y * image.width + x) * 4] = 7;
  return { ...image, data };
}

// 時刻の形の書き方の並びを、矩形のない時刻の形として持つ表示。
function maskSet(
  rects: readonly Rect[] = [],
  shapes: readonly string[] = [],
): MaskSet {
  return {
    rects: [...rects],
    clocks: shapes.map((shape) => ({ shape, rects: [] })),
  };
}

function candidate(
  name: string,
  image: RgbaImage,
  masks: MaskSet = maskSet(),
): Candidate {
  return { name, image, masks };
}

const NONE = maskSet();

const WHITE = solid(8, 8, 255);
const BLACK = solid(8, 8, 0);

// 画像と矩形を、置き場に書いておく。
async function store(
  images: Record<string, RgbaImage>,
  masks: Record<string, MaskSet>,
): Promise<void> {
  for (const [name, image] of Object.entries(images)) {
    await Bun.write(join(docsDir, `${name}.webp`), await encodeWebp(image));
  }
  // 道具が書くのと同じ整形で書く。違う整形で書くと、書き直しが矩形のファイルを整形し直す。
  await Bun.write(
    join(docsDir, "masks.json"),
    `${JSON.stringify(masks, null, 2)}\n`,
  );
}

// 失敗した理由の文を取り出す。成功したら空の文を返す。
async function failureOf(promise: Promise<unknown>): Promise<string> {
  return promise.then(
    () => "",
    (error: unknown) =>
      error instanceof Error ? error.message : String(error),
  );
}

function run(mode: "update" | "check", candidates: readonly Candidate[]) {
  return syncDocImages({
    mode,
    docsDir,
    label: "docs/ui/images",
    diffDir,
    candidates,
  });
}

describe("syncDocImages in update mode", () => {
  test("writes an image that was not stored", async () => {
    await run("update", [candidate("a", WHITE)]);

    expect(
      await decodeWebp(await Bun.file(join(docsDir, "a.webp")).bytes()),
    ).toEqual(WHITE);
  });

  test("records the masks of an image it writes", async () => {
    const rect = { x: 1, y: 1, width: 2, height: 2 };

    await run("update", [candidate("a", WHITE, maskSet([rect], ["0:0"]))]);

    expect(await Bun.file(join(docsDir, "masks.json")).json()).toEqual({
      a: { rects: [rect], clocks: [{ shape: "0:0", rects: [] }] },
    });
  });

  test("rewrites an image whose pixels changed", async () => {
    await store({ a: WHITE }, { a: NONE });

    await run("update", [candidate("a", withPixel(WHITE, 3, 3))]);

    expect(
      await decodeWebp(await Bun.file(join(docsDir, "a.webp")).bytes()),
    ).toEqual(withPixel(WHITE, 3, 3));
  });

  test("leaves the stored file untouched when only a masked area differs", async () => {
    const mask = { x: 3, y: 3, width: 1, height: 1 };
    await store({ a: WHITE }, { a: maskSet([mask]) });
    const before = await Bun.file(join(docsDir, "a.webp")).bytes();

    await run("update", [
      candidate("a", withPixel(WHITE, 3, 3), maskSet([mask])),
    ]);

    expect(
      Buffer.compare(await Bun.file(join(docsDir, "a.webp")).bytes(), before),
    ).toBe(0);
  });

  test("leaves the stored masks untouched when the image is kept", async () => {
    const stored = { x: 3, y: 3, width: 1, height: 1 };
    await store({ a: WHITE }, { a: maskSet([stored]) });
    const before = await Bun.file(join(docsDir, "masks.json")).text();

    await run("update", [
      candidate(
        "a",
        withPixel(WHITE, 3, 3),
        maskSet([{ x: 3, y: 3, width: 2, height: 2 }]),
      ),
    ]);

    expect(await Bun.file(join(docsDir, "masks.json")).text()).toBe(before);
  });

  test("rewrites an image whose masked text changed its format and records the new shapes", async () => {
    await store({ a: WHITE }, { a: maskSet([], ["0年0月0日 0:0"]) });

    await run("update", [candidate("a", WHITE, maskSet([], ["0月0日 0:0"]))]);

    expect(await Bun.file(join(docsDir, "masks.json")).json()).toEqual({
      a: { rects: [], clocks: [{ shape: "0月0日 0:0", rects: [] }] },
    });
  });

  test("reports an image whose masked text changed its format as written", async () => {
    await store({ a: WHITE }, { a: maskSet([], ["0年0月0日 0:0"]) });

    const { report } = await run("update", [
      candidate("a", WHITE, maskSet([], ["0月0日 0:0"])),
    ]);

    expect(report).toContain("written  a  (changed,");
  });

  test("keeps an image whose masked text only changed its digits", async () => {
    await store({ a: WHITE }, { a: maskSet([], ["0月0日 0:0"]) });

    const { report } = await run("update", [
      candidate("a", WHITE, maskSet([], ["0月0日 0:0"])),
    ]);

    expect(report).toContain("kept     a");
  });

  test("reports a kept image as kept", async () => {
    await store({ a: WHITE }, { a: NONE });

    const { report } = await run("update", [candidate("a", WHITE)]);

    expect(report).toContain("kept     a");
  });

  test("reports a written image with its reason", async () => {
    const { report } = await run("update", [candidate("a", WHITE)]);

    expect(report).toContain("written  a  (new,");
  });

  test("removes a stored image that left the set", async () => {
    await store({ a: WHITE, gone: BLACK }, { a: NONE, gone: NONE });

    await run("update", [candidate("a", WHITE)]);

    expect(readdirSync(docsDir).sort()).toEqual(["a.webp", "masks.json"]);
  });

  test("removes the masks of an image that left the set", async () => {
    await store({ a: WHITE, gone: BLACK }, { a: NONE, gone: NONE });

    await run("update", [candidate("a", WHITE)]);

    expect(await Bun.file(join(docsDir, "masks.json")).json()).toEqual({
      a: { rects: [], clocks: [] },
    });
  });

  test("reports a removed image", async () => {
    await store({ a: WHITE, gone: BLACK }, { a: NONE, gone: NONE });

    const { report } = await run("update", [candidate("a", WHITE)]);

    expect(report).toContain("removed  gone");
  });

  test("succeeds", async () => {
    const { ok } = await run("update", [
      candidate("a", withPixel(WHITE, 0, 0)),
    ]);

    expect(ok).toBe(true);
  });

  test("reports the total size against the cap", async () => {
    const { report } = await run("update", [candidate("a", WHITE)]);

    expect(report).toMatch(/Total: 1 images, [\d.]+ KiB of 2048\.0 KiB/);
  });

  test("rejects a stored file that is not an image", async () => {
    await Bun.write(join(docsDir, "a.webp"), "not an image");

    expect(await failureOf(run("update", [candidate("a", WHITE)]))).toContain(
      "Cannot read",
    );
  });

  test("rejects a masks file in the wrong shape", async () => {
    await Bun.write(join(docsDir, "masks.json"), '{"a":[{"x":1.5}]}');

    expect(await failureOf(run("update", [candidate("a", WHITE)]))).toContain(
      "Cannot read",
    );
  });
});

describe("syncDocImages in check mode", () => {
  test("writes nothing under the images folder", async () => {
    await store({ a: WHITE }, { a: NONE });
    const before = readdirSync(docsDir).sort();

    await run("check", [
      candidate("a", withPixel(WHITE, 1, 1)),
      candidate("b", WHITE),
    ]);

    expect(readdirSync(docsDir).sort()).toEqual(before);
  });

  test("succeeds when every image is the same", async () => {
    await store({ a: WHITE }, { a: NONE });

    const { ok } = await run("check", [candidate("a", WHITE)]);

    expect(ok).toBe(true);
  });

  test("fails when an image changed", async () => {
    await store({ a: WHITE }, { a: NONE });

    const { ok } = await run("check", [candidate("a", withPixel(WHITE, 1, 1))]);

    expect(ok).toBe(false);
  });

  test("fails when an image is missing", async () => {
    const { ok } = await run("check", [candidate("a", WHITE)]);

    expect(ok).toBe(false);
  });

  test("lists a changed image with the path of its diff image", async () => {
    await store({ a: WHITE }, { a: NONE });

    const { report } = await run("check", [
      candidate("a", withPixel(WHITE, 1, 1)),
    ]);

    expect(report).toContain(join(diffDir, "a.png"));
  });

  test("saves the diff image of a changed image", async () => {
    await store({ a: WHITE }, { a: NONE });

    await run("check", [candidate("a", withPixel(WHITE, 1, 1))]);

    expect(existsSync(join(diffDir, "a.png"))).toBe(true);
  });

  test("fails when only the format of a masked text changed", async () => {
    await store({ a: WHITE }, { a: maskSet([], ["0年0月0日 0:0"]) });

    const { ok } = await run("check", [
      candidate("a", WHITE, maskSet([], ["0月0日 0:0"])),
    ]);

    expect(ok).toBe(false);
  });

  test("lists the shapes of an image whose masked text changed its format", async () => {
    await store({ a: WHITE }, { a: maskSet([], ["0年0月0日 0:0"]) });

    const { report } = await run("check", [
      candidate("a", WHITE, maskSet([], ["0月0日 0:0"])),
    ]);

    expect(report).toContain('masked text: #1 "0年0月0日 0:0" -> "0月0日 0:0"');
  });

  test("saves no diff image when only the format of a masked text changed", async () => {
    await store({ a: WHITE }, { a: maskSet([], ["0年0月0日 0:0"]) });

    await run("check", [candidate("a", WHITE, maskSet([], ["0月0日 0:0"]))]);

    expect(existsSync(join(diffDir, "a.png"))).toBe(false);
  });

  test("lists a missing image", async () => {
    const { report } = await run("check", [candidate("a", WHITE)]);

    expect(report).toContain("No baseline for 1:\n  a");
  });

  test("names the command that refreshes the images", async () => {
    const { report } = await run("check", [candidate("a", WHITE)]);

    expect(report).toContain("bun ui-check --update-docs");
  });

  test("lists a stored image that is not in the set", async () => {
    await store({ a: WHITE, gone: BLACK }, { a: NONE, gone: NONE });

    const { report } = await run("check", [candidate("a", WHITE)]);

    expect(report).toContain("Not in the set (1):\n  gone");
  });

  test("does not fail for a stored image that is not in the set", async () => {
    await store({ a: WHITE, gone: BLACK }, { a: NONE, gone: NONE });

    const { ok } = await run("check", [candidate("a", WHITE)]);

    expect(ok).toBe(true);
  });
});

describe("buildCandidates", () => {
  const whole: DocImage = {
    name: "page",
    path: "/settings",
    theme: "light",
    accent: "blue",
    width: 1280,
  };
  const part: DocImage = { ...whole, name: "part", cropTo: ".part" };
  const source = "settings-light-blue-1280";
  const mask = { x: 2, y: 2, width: 2, height: 2 };
  const shotMasks: MaskSet = {
    rects: [mask],
    clocks: [{ shape: "0:0", rects: [mask] }],
  };

  async function shoot(): Promise<void> {
    await Bun.write(join(root, `${source}.png`), encodePng(solid(10, 6, 200)));
  }

  function shots(regions: Map<string, Rect>): Map<string, Shot> {
    return new Map([[source, { masks: shotMasks, regions }]]);
  }

  test("keeps the whole shot for an image with no crop", async () => {
    await shoot();

    const [result] = await buildCandidates([whole], root, shots(new Map()));

    expect(result).toMatchObject({
      name: "page",
      image: { width: 10, height: 6 },
      masks: shotMasks,
    });
  });

  test("crops the shot to the measured region", async () => {
    await shoot();
    const regions = new Map([[".part", { x: 0, y: 0, width: 4, height: 6 }]]);

    const [result] = await buildCandidates([part], root, shots(regions));

    expect(result).toMatchObject({
      image: { width: 4, height: 6 },
      masks: shotMasks,
    });
  });

  test("moves the masks into the crop's coordinates", async () => {
    await shoot();
    const regions = new Map([[".part", { x: 1, y: 1, width: 6, height: 5 }]]);

    const [result] = await buildCandidates([part], root, shots(regions));

    expect(result?.masks.rects).toEqual([{ x: 1, y: 1, width: 2, height: 2 }]);
  });

  test("drops the clocks that do not show in the crop", async () => {
    await shoot();
    const regions = new Map([[".part", { x: 6, y: 0, width: 4, height: 6 }]]);

    const [result] = await buildCandidates([part], root, shots(regions));

    expect(result?.masks.clocks).toEqual([]);
  });

  test("throws when the screen was not shot", async () => {
    expect(
      await failureOf(buildCandidates([whole], root, new Map())),
    ).toContain(`${source} was not shot`);
  });

  test("throws when the region was not measured", async () => {
    await shoot();

    expect(
      await failureOf(buildCandidates([part], root, shots(new Map()))),
    ).toContain(`${source} has no region for .part`);
  });
});
