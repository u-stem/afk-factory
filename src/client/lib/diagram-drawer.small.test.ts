import { afterEach, describe, expect, test } from "bun:test";

import {
  createDiagramDrawer,
  diagramDrawer,
  type DiagramWorker,
  type DiagramWorkerListener,
} from "@/client/lib/diagram-drawer";
import type {
  DiagramDrawing,
  DiagramRequest,
} from "@/client/lib/diagram-message";

const DRAWING: DiagramDrawing = {
  light: "<svg/>",
  dark: "<svg/>",
  width: 100,
  height: 50,
};

type OpenedWorker = DiagramWorkerListener & {
  readonly requests: DiagramRequest[];
  terminated: boolean;
};

// 起こしたスレッドを覚える、偽のスレッド。答えは、テストが返す。
function setUp(timeoutMs = 10_000) {
  const workers: OpenedWorker[] = [];
  const drawer = createDiagramDrawer({
    timeoutMs,
    openWorker: (listener): DiagramWorker => {
      const opened: OpenedWorker = {
        ...listener,
        requests: [],
        terminated: false,
      };
      workers.push(opened);
      return {
        postMessage: (request) => {
          opened.requests.push(request);
        },
        terminate: () => {
          opened.terminated = true;
        },
      };
    },
  });
  // 最後に起こしたスレッドが、最後に受けた頼みに答える。
  const reply = (drawing: DiagramDrawing | null) => {
    const worker = workers.at(-1);
    const request = worker?.requests.at(-1);
    if (worker === undefined || request === undefined) {
      throw new Error("no request to reply to");
    }
    worker.onReply({ id: request.id, drawing });
  };
  const sources = () =>
    workers.map(({ requests }) => requests.map(({ source }) => source));
  return { drawer, workers, reply, sources };
}

describe("createDiagramDrawer", () => {
  test("opens no worker before the first diagram", () => {
    expect(setUp().workers).toEqual([]);
  });

  test("resolves with the drawing of the worker", async () => {
    const { drawer, reply } = setUp();
    const drawn = drawer.draw("a", 500);

    reply(DRAWING);

    expect(await drawn).toEqual(DRAWING);
  });

  test("hands the source and the width to the worker", () => {
    const { drawer, workers } = setUp();

    void drawer.draw("a", 500);

    expect(workers[0]?.requests).toEqual([
      { id: 0, source: "a", availableWidth: 500 },
    ]);
  });

  test("draws one diagram at a time in the same worker", () => {
    const { drawer, reply, sources } = setUp();
    void drawer.draw("a", 500);
    void drawer.draw("b", 500);
    const before = sources();

    reply(DRAWING);

    expect([before, sources()]).toEqual([[["a"]], [["a", "b"]]]);
  });

  test("draws the same diagram once while it waits", () => {
    const { drawer, reply, sources } = setUp();
    void drawer.draw("a", 500);
    void drawer.draw("a", 500);

    reply(DRAWING);

    expect(sources()).toEqual([["a"]]);
  });

  test("does not draw a drawn diagram again", async () => {
    const { drawer, reply, sources } = setUp();
    void drawer.draw("a", 500);
    reply(DRAWING);

    await drawer.draw("a", 500);

    expect(sources()).toEqual([["a"]]);
  });

  test.each([
    ["drawn", DRAWING],
    ["cannot be drawn", null],
  ])("remembers the result without waiting (%s)", (_case, result) => {
    const { drawer, reply } = setUp();
    void drawer.draw("a", 500);

    reply(result);

    expect(drawer.peek("a", 500)).toBe(result);
  });

  test("does not take a drawing of another width", () => {
    const { drawer, reply } = setUp();
    void drawer.draw("a", 500);

    reply(DRAWING);

    expect(drawer.peek("a", 300)).toBeUndefined();
  });

  test("forgets the oldest drawing after 100 of them", () => {
    const { drawer, reply } = setUp();
    for (let index = 0; index <= 100; index++) {
      void drawer.draw(`d${index}`, 500);
      reply(DRAWING);
    }

    expect([drawer.peek("d0", 500), drawer.peek("d1", 500)]).toEqual([
      undefined,
      DRAWING,
    ]);
  });

  test("ignores a late reply to an earlier diagram while it draws the next", () => {
    const { drawer, workers } = setUp();
    void drawer.draw("a", 500);
    void drawer.draw("b", 500);
    workers[0]?.onReply({ id: 0, drawing: DRAWING });

    workers[0]?.onReply({ id: 0, drawing: null });

    expect(drawer.peek("b", 500)).toBeUndefined();
  });

  test("does not count the time of a drawn diagram against the next", async () => {
    const { drawer, workers, reply } = setUp(400);
    void drawer.draw("a", 500);
    await Bun.sleep(250);
    reply(DRAWING);
    void drawer.draw("b", 500);

    await Bun.sleep(200);

    expect(workers[0]?.terminated).toBe(false);
  });

  describe("when a diagram takes too long", () => {
    test("gives up on it and stops the worker", async () => {
      const { drawer, workers } = setUp(5);

      const drawn = await drawer.draw("slow", 500);

      expect([drawn, workers[0]?.terminated]).toEqual([null, true]);
    });

    test("does not try it again", async () => {
      const { drawer, reply } = setUp(5);
      void drawer.draw("a", 500);
      reply(DRAWING);

      await drawer.draw("slow", 500);

      expect(drawer.peek("slow", 500)).toBeNull();
    });

    test("tries it again later when the worker has never answered", async () => {
      const { drawer } = setUp(5);

      await drawer.draw("first", 500);

      expect(drawer.peek("first", 500)).toBeUndefined();
    });

    test("tries the first one of a new worker again later", async () => {
      const { drawer, reply } = setUp(5);
      void drawer.draw("a", 500);
      reply(DRAWING);
      await drawer.draw("slow", 500);

      await drawer.draw("first of the new worker", 500);

      expect(drawer.peek("first of the new worker", 500)).toBeUndefined();
    });

    test("draws the next one in a new worker", async () => {
      const { drawer, sources } = setUp(5);
      const slow = drawer.draw("slow", 500);
      void drawer.draw("next", 500);

      await slow;

      expect(sources()).toEqual([["slow"], ["next"]]);
    });
  });

  describe("when the worker fails", () => {
    test("gives up on the diagram but tries it again later", async () => {
      const { drawer, workers } = setUp();
      const drawn = drawer.draw("a", 500);

      workers[0]?.onError();

      expect([await drawn, drawer.peek("a", 500)]).toEqual([null, undefined]);
    });

    test("draws the next one in a new worker when the worker fails while idle", () => {
      const { drawer, workers, reply, sources } = setUp();
      void drawer.draw("a", 500);
      reply(DRAWING);
      workers[0]?.onError();

      void drawer.draw("b", 500);

      expect(sources()).toEqual([["a"], ["b"]]);
    });

    test("ignores a failure of a worker that was already stopped", () => {
      const { drawer, workers } = setUp();
      void drawer.draw("a", 500);
      workers[0]?.onError();
      void drawer.draw("b", 500);

      workers[0]?.onError();

      expect(workers.map(({ terminated }) => terminated)).toEqual([
        true,
        false,
      ]);
    });
  });
});

describe("diagramDrawer", () => {
  const original = Reflect.get(globalThis, "Worker");
  afterEach(() => {
    Object.defineProperty(globalThis, "Worker", {
      configurable: true,
      writable: true,
      value: original,
    });
  });

  // 頼みを受けると、すぐに1枚を返すか、誤りを知らせる、偽の Worker。
  function installWorker(type: "message" | "error") {
    const opened: unknown[] = [];
    class FakeWorker extends EventTarget {
      constructor(path: string, options: unknown) {
        super();
        opened.push([path, options]);
      }
      postMessage({ id }: DiagramRequest) {
        this.dispatchEvent(
          type === "error"
            ? new Event("error")
            : new MessageEvent("message", { data: { id, drawing: DRAWING } }),
        );
      }
      terminate() {}
    }
    Object.defineProperty(globalThis, "Worker", {
      configurable: true,
      writable: true,
      value: FakeWorker,
    });
    return opened;
  }

  // 画面のすべてが共有するスレッドなので、誤りを先に確かめる。誤りの後は、次の図が新しいスレッドを起こす。
  test("gives up on a diagram when the worker cannot start", async () => {
    installWorker("error");

    expect(await diagramDrawer.draw("a", 500)).toBeNull();
  });

  test("draws in the module worker that the server hands out", async () => {
    const opened = installWorker("message");

    const drawn = await diagramDrawer.draw("b", 500);

    expect([drawn, opened]).toEqual([
      DRAWING,
      [["/diagram-worker.js", { type: "module" }]],
    ]);
  });
});
