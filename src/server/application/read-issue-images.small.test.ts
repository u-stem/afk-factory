import { describe, expect, test } from "bun:test";

import type { FetchedIssueImage } from "@/server/application/ports/issue-image-fetcher";
import { createReadIssueImages } from "@/server/application/read-issue-images";

const DATA = new Uint8Array([1]);
const TAKEN: FetchedIssueImage = {
  ok: true,
  image: { mediaType: "image/png", data: DATA },
};

function attached(name: string): string {
  return `https://private-user-images.githubusercontent.com/1/${name}.png`;
}

// 描いた本文の代わりに、住所を空白で区切って並べる。`~` で始まる住所は、別の画像に替わりうる。
function issue(...addresses: string[]) {
  return { title: "T", body: "", bodyHtml: addresses.join(" ") };
}

function setUp(
  answer: (address: string) => FetchedIssueImage = () => TAKEN,
  waitMs = 0,
) {
  const fetched: string[] = [];
  const hold = { active: false };
  let now = 0;
  const start = createReadIssueImages({
    addressesOfRendered: (html) =>
      html
        .split(" ")
        .filter(Boolean)
        .map((text) => ({
          address: text.replace("~", ""),
          replaceable: text.startsWith("~"),
        })),
    fetcher: {
      fetch: async (address) => {
        fetched.push(address);
        now += waitMs;
        return answer(address);
      },
    },
    clock: { now: () => new Date(now) },
    held: () => hold.active,
  });
  return { fetched, hold, start };
}

describe("createReadIssueImages", () => {
  test("takes the attached images in order, with the address without its token", async () => {
    const { start } = setUp();

    const result = await start()(
      issue(`${attached("a")}?jwt=x`, `${attached("b")}?jwt=y`),
    );

    expect(result).toEqual({
      images: [
        { mediaType: "image/png", data: DATA, sourceUrl: attached("a") },
        { mediaType: "image/png", data: DATA, sourceUrl: attached("b") },
      ],
      failures: [],
    });
  });

  test("does not fetch the images of other sites", async () => {
    const { fetched, start } = setUp();

    const result = await start()(
      issue(
        "https://example.com/a.png",
        "https://camo.githubusercontent.com/1/2",
        attached("a"),
      ),
    );

    expect({ fetched, failures: result?.failures }).toEqual({
      fetched: [attached("a")],
      failures: [{ reason: "not_attachment", count: 2 }],
    });
  });

  test("does not fetch the images over the limit", async () => {
    const { fetched, start } = setUp();
    const names = ["a", "b", "c", "d", "e", "f", "g"].map(attached);

    const result = await start()(issue(...names));

    expect({ fetched, failures: result?.failures }).toEqual({
      fetched: names.slice(0, 5),
      failures: [{ reason: "too_many", count: 2 }],
    });
  });

  test("does not fetch an image that another may replace", async () => {
    const { fetched, start } = setUp();

    const result = await start()(
      issue(`~${attached("a")}`, "~https://example.com/b.png", attached("c")),
    );

    expect({ fetched, failures: result?.failures }).toEqual({
      fetched: [attached("c")],
      failures: [
        { reason: "not_attachment", count: 1 },
        { reason: "fetch_failed", count: 1 },
      ],
    });
  });

  test("keeps the other images when one cannot be taken", async () => {
    const { start } = setUp((address) =>
      address === attached("a")
        ? { ok: false, reason: "fetch_failed" }
        : address === attached("b")
          ? { ok: false, reason: "too_large" }
          : TAKEN,
    );

    const result = await start()(
      issue(attached("a"), attached("b"), attached("c")),
    );

    expect({
      taken: result?.images.map((image) => image.sourceUrl),
      failures: result?.failures,
    }).toEqual({
      taken: [attached("c")],
      failures: [
        { reason: "fetch_failed", count: 1 },
        { reason: "too_large", count: 1 },
      ],
    });
  });

  test("counts the written attachments when the rendering was not read", async () => {
    const { start } = setUp();
    const written = `![a](https://github.com/user-attachments/assets/00000000-1111-2222-3333-444444444444)`;

    const result = await start()({
      title: "T",
      body: `${written} <!-- ${written.replace("0000", "1111")} -->`,
      bodyHtml: null,
    });

    expect(result).toEqual({
      images: [],
      failures: [{ reason: "not_rendered", count: 1 }],
    });
  });

  test("has nothing to say about an unread rendering without attachments", async () => {
    const { start } = setUp();

    expect(await start()({ title: "T", body: "text", bodyHtml: null })).toEqual(
      { images: [], failures: [] },
    );
  });

  test("leaves an Issue when the time of the round may run out", async () => {
    const { start } = setUp(undefined, 15_001);
    const read = start();
    const image = issue(attached("a"));

    const results = [];
    for (let n = 0; n < 4; n += 1) results.push(await read(image));

    expect(results.map((result) => result !== undefined)).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  test("still reads an Issue without attached images when the time ran out", async () => {
    const { start } = setUp(undefined, 60_000);
    const read = start();
    await read(issue(attached("a")));

    expect(await read(issue())).toEqual({ images: [], failures: [] });
  });

  test("leaves the Issues with images while the factory is held", async () => {
    const { fetched, hold, start } = setUp();
    const read = start();
    await read(issue(attached("a")));

    hold.active = true;
    const held = await read(issue(attached("b")));
    const withoutImages = await read(issue());
    hold.active = false;
    const released = await read(issue(attached("c")));

    expect({ held, withoutImages, taken: released?.images.length }).toEqual({
      held: undefined,
      withoutImages: { images: [], failures: [] },
      taken: 1,
    });
    expect(fetched).toEqual([attached("a"), attached("c")]);
  });

  test("starts each round with the whole time", async () => {
    const { start } = setUp(undefined, 60_000);
    await start()(issue(attached("a")));

    expect((await start()(issue(attached("b"))))?.images).toHaveLength(1);
  });
});
