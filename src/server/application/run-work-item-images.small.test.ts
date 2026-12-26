import { describe, expect, test } from "bun:test";

import { createRunControl, RunStopped } from "@/server/application/run-control";
import {
  createFakeRunImages,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import {
  clearRunImages,
  writeRunImages,
} from "@/server/application/run-work-item-images";
import type { StoredWorkItemImage } from "@/server/domain/work-item-image";

const DIR = "/data/runs/run-1/images";

function image(
  id: string,
  byte: number,
  more: Partial<StoredWorkItemImage> = {},
) {
  return {
    id,
    mediaType: "image/png" as const,
    data: new Uint8Array([byte]),
    sourceUrl: null,
    ...more,
  };
}

function setUp(
  fake: ReturnType<typeof createFakeRunImages>,
  parentId?: string,
) {
  const { deps, run, item } = fakeContext(new Date("2026-12-26T00:00:00Z"));
  const control = createRunControl();
  const stop = control.begin("run-1");
  const logged: string[] = [];
  const context = {
    run: { ...run, id: "run-1" },
    item: { ...item, id: "child" },
    stop,
    deps: {
      ...deps,
      ...fake.deps,
      dirs: { runs: "/data/runs" },
      splits: { ...deps.splits, findParentOf: () => parentId },
      logError: (message: string) => {
        logged.push(message);
      },
    },
  };
  return { context, control, logged };
}

describe("writeRunImages", () => {
  test("writes the images of the item in their order, named by number and type", async () => {
    const fake = createFakeRunImages({
      child: [image("a", 1), image("b", 2, { mediaType: "image/jpeg" })],
    });

    await writeRunImages(setUp(fake).context);

    expect([...fake.files]).toEqual([
      [`${DIR}/image-1.png`, new Uint8Array([1])],
      [`${DIR}/image-2.jpg`, new Uint8Array([2])],
    ]);
  });

  test("writes the images of the parent after those of the item", async () => {
    const fake = createFakeRunImages({
      child: [image("a", 1)],
      parent: [image("b", 2, { sourceUrl: "https://e.com/x" })],
    });

    const { files } = await writeRunImages(setUp(fake, "parent").context);

    expect(files).toEqual([
      {
        number: 1,
        path: `${DIR}/image-1.png`,
        sourceUrl: null,
        fromParent: false,
      },
      {
        number: 2,
        path: `${DIR}/image-2.png`,
        sourceUrl: "https://e.com/x",
        fromParent: true,
      },
    ]);
  });

  test("adds up the missed images of the item and the parent by reason", async () => {
    const fake = createFakeRunImages(
      {},
      {
        child: [{ reason: "too_large", count: 1 }],
        parent: [
          { reason: "too_large", count: 2 },
          { reason: "fetch_failed", count: 1 },
        ],
      },
    );

    const { missing } = await writeRunImages(setUp(fake, "parent").context);

    expect(missing).toEqual([
      { reason: "too_large", count: 3 },
      { reason: "fetch_failed", count: 1 },
    ]);
  });

  test("removes what an earlier flow left", async () => {
    const fake = createFakeRunImages({ child: [image("a", 1)] });
    fake.files.set(`${DIR}/image-2.png`, new Uint8Array([9]));

    await writeRunImages(setUp(fake).context);

    expect([...fake.files.keys()]).toEqual([`${DIR}/image-1.png`]);
  });

  test("leaves out an image that was removed after the list was read, and keeps the numbers", async () => {
    const fake = createFakeRunImages({
      child: [image("a", 1), image("b", 2)],
    });
    const { find } = fake.deps.images;
    fake.deps.images.find = (itemId, id) =>
      id === "a" ? undefined : find(itemId, id);

    const images = await writeRunImages(setUp(fake).context);

    expect([images.files.map(({ number }) => number), images.missing]).toEqual([
      [2],
      [],
    ]);
  });

  test("counts an image that cannot be written, and goes on with the next", async () => {
    const fake = createFakeRunImages({
      child: [image("a", 1), image("b", 2)],
    });
    const files = { ...fake.deps.imageFiles };
    fake.deps.imageFiles.write = async (path, data) => {
      if (path.endsWith("image-1.png")) throw new Error("disk full");
      await files.write(path, data);
    };
    const { context, logged } = setUp(fake);

    const images = await writeRunImages(context);

    expect([
      images.files.map(({ number }) => number),
      images.missing,
      logged,
    ]).toEqual([
      [2],
      [{ reason: "not_written", count: 1 }],
      ["Failed to write an image for run run-1:"],
    ]);
  });

  test("hands over no image when the old ones cannot be removed", async () => {
    const fake = createFakeRunImages({ child: [image("a", 1)] });
    fake.deps.imageFiles.clear = async () => {
      throw new Error("busy");
    };

    const images = await writeRunImages(setUp(fake).context);

    expect([images, fake.written]).toEqual([
      { files: [], missing: [{ reason: "not_written", count: 1 }] },
      [],
    ]);
  });

  test("stops between two images when a person stops the run", async () => {
    const fake = createFakeRunImages({
      child: [image("a", 1), image("b", 2)],
    });
    const { context, control } = setUp(fake);
    const files = { ...fake.deps.imageFiles };
    fake.deps.imageFiles.write = async (path, data) => {
      await files.write(path, data);
      control.stop("run-1");
    };

    const stopped = await writeRunImages(context).catch(
      (error: unknown) => error,
    );

    expect([stopped, fake.written]).toEqual([
      expect.any(RunStopped),
      [`${DIR}/image-1.png`],
    ]);
  });
});

describe("clearRunImages", () => {
  test("removes the images of the run", async () => {
    const fake = createFakeRunImages({ child: [image("a", 1)] });
    const { context } = setUp(fake);
    await writeRunImages(context);

    expect([
      await clearRunImages(context.deps, "run-1"),
      fake.files.size,
    ]).toEqual([true, 0]);
  });

  test("logs and does not throw when the images cannot be removed", async () => {
    const fake = createFakeRunImages({});
    fake.deps.imageFiles.clear = async () => {
      throw new Error("busy");
    };
    const { context, logged } = setUp(fake);

    expect([await clearRunImages(context.deps, "run-1"), logged]).toEqual([
      false,
      ["Failed to clear the images of run run-1:"],
    ]);
  });
});
