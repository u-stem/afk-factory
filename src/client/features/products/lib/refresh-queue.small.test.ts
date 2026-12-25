import { describe, expect, test } from "bun:test";

import { createRefreshQueue } from "@/client/features/products/lib/refresh-queue";

// 読み直しを、テストが1つずつ終わらせる列。
function setUp() {
  const reads: string[] = [];
  const busy: string[][] = [];
  const pending: PromiseWithResolvers<void>[] = [];
  const queue = createRefreshQueue({
    read: (id) => {
      reads.push(id);
      const read = Promise.withResolvers<void>();
      pending.push(read);
      return read.promise;
    },
    onBusyChange: (ids) => busy.push([...ids]),
  });
  const settle = async (act: (read: PromiseWithResolvers<void>) => void) => {
    const read = pending.shift();
    if (read === undefined) throw new Error("Nothing is being read");
    act(read);
    await Bun.sleep(0);
  };
  return {
    queue,
    reads,
    busy,
    finish: () => settle((read) => read.resolve()),
    fail: () => settle((read) => read.reject(new Error("failed"))),
  };
}

const A = { id: "a", version: "acme/web" };
const B = { id: "b", version: "acme/api" };

describe("createRefreshQueue", () => {
  test("reads one product at a time, and goes on after a failure", async () => {
    const { queue, reads, busy, finish, fail } = setUp();
    queue.sync([A, B]);
    expect(reads).toEqual(["a"]);

    await fail();
    expect(reads).toEqual(["a", "b"]);
    await finish();

    expect(reads).toEqual(["a", "b"]);
    expect(busy).toEqual([["a"], [], ["b"], []]);
  });

  test("does not read again while the repositories stay the same", async () => {
    const { queue, reads, finish } = setUp();
    queue.sync([A]);
    await finish();

    queue.sync([{ ...A }]);

    expect(reads).toEqual(["a"]);
  });

  test("reads what appeared in the meantime after the one under way", async () => {
    const { queue, reads, finish } = setUp();
    queue.sync([A]);
    queue.sync([{ id: "a", version: "acme/web acme/added" }, B]);
    expect(reads).toEqual(["a"]);

    await finish();
    await finish();
    await finish();

    expect(reads).toEqual(["a", "a", "b"]);
  });

  test("reads again when the only repository was removed and added back", async () => {
    const { queue, reads, finish } = setUp();
    queue.sync([A]);
    await finish();

    queue.sync([]);
    queue.sync([{ id: "a", version: "" }]);
    expect(reads).toEqual(["a"]);
    queue.sync([]);
    queue.sync([A]);
    await finish();

    expect(reads).toEqual(["a", "a"]);
  });

  test("reads again when a repository was removed and added back during a reading", async () => {
    const { queue, reads, finish } = setUp();
    const both = { id: "a", version: "acme/web acme/api" };
    queue.sync([both]);
    queue.sync([A]);
    queue.sync([both]);
    await finish();
    await finish();

    expect(reads).toEqual(["a", "a"]);
  });

  test("stops after the one under way when there is nothing left to read", async () => {
    const { queue, reads, finish } = setUp();
    queue.sync([A, B]);
    queue.sync([]);
    await finish();

    expect(reads).toEqual(["a"]);
  });

  test("reads the product that the user asked for before the others", async () => {
    const { queue, reads, busy, finish } = setUp();
    const C = { id: "c", version: "acme/docs" };
    queue.sync([A, B, C]);
    const asked = queue.again("c");
    expect(queue.again("c")).toBe(asked);
    expect(busy.at(-1)).toEqual(["a", "c"]);

    await finish();
    await finish();
    await asked;
    await finish();

    expect(reads).toEqual(["a", "c", "b"]);
  });

  test("joins the reading under way when the user asks for the same product", async () => {
    const { queue, reads, finish } = setUp();
    queue.sync([A]);
    const asked = queue.again("a");
    await finish();
    await asked;

    expect(reads).toEqual(["a"]);
  });

  test("reads a product again when the user asks for it", async () => {
    const { queue, reads, finish } = setUp();
    queue.sync([A]);
    await finish();

    const asked = queue.again("a");
    await finish();
    await asked;

    expect(reads).toEqual(["a", "a"]);
  });

  test("reads what the user asks for after the screen stopped the queue", async () => {
    const { queue, reads, finish } = setUp();
    queue.sync([]);

    const asked = queue.again("a");
    await finish();
    await asked;

    expect(reads).toEqual(["a"]);
  });
});
