import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DIAGRAM_WORKER_PATH,
  type DiagramReply,
  type DiagramRequest,
} from "@/client/lib/diagram-message";
import { createDiagramRoutes } from "@/server/presentation/diagram-routes";

const ENTRY = join(import.meta.dir, "../../client/diagram/worker.ts");
const URL = `http://127.0.0.1:23500${DIAGRAM_WORKER_PATH}`;

let folder: string;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "diagram-routes-"));
});
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

const routes = createDiagramRoutes(ENTRY, false);
const get = (headers: Record<string, string> = {}, served = routes) =>
  served[DIAGRAM_WORKER_PATH](new Request(URL, { headers }));

// 配るファイルを、本物のスレッドで動かして、頼みの答えを受ける。
async function ask(requests: readonly DiagramRequest[]) {
  const file = join(folder, "worker.js");
  await Bun.write(file, await (await get()).text());
  const worker = new Worker(file, { type: "module" });
  try {
    const replies: DiagramReply[] = [];
    await new Promise<void>((resolve, reject) => {
      worker.addEventListener("error", reject);
      worker.addEventListener(
        "message",
        ({ data }: MessageEvent<DiagramReply>) => {
          replies.push(data);
          if (replies.length === requests.length) resolve();
        },
      );
      for (const request of requests) worker.postMessage(request);
    });
    return replies;
  } finally {
    worker.terminate();
  }
}

describe("the route of the diagram worker", () => {
  test("serves a script that runs on its own and draws in a worker", async () => {
    const [reply] = await ask([
      { id: 7, source: "flowchart LR\n  A[準備] --> B", availableWidth: 504 },
    ]);

    expect([reply?.id, reply?.drawing?.light.includes("準備")]).toEqual([
      7,
      true,
    ]);
  });

  test("answers null for a text that the worker cannot draw", async () => {
    expect(
      await ask([{ id: 1, source: "hello", availableWidth: 504 }]),
    ).toEqual([{ id: 1, drawing: null }]);
  });

  test("serves it as JavaScript that the browser checks every time", async () => {
    const { headers } = await get();

    expect([headers.get("Content-Type"), headers.get("Cache-Control")]).toEqual(
      ["text/javascript; charset=utf-8", "no-cache"],
    );
  });

  test("answers 304 without a body when the browser has the same script", async () => {
    const etag = (await get()).headers.get("ETag") ?? "";

    const again = await get({ "If-None-Match": etag });

    expect([again.status, await again.text()]).toEqual([304, ""]);
  });

  // 入口のファイルを書き換えて、包み直したかを見る。
  test.each([
    ["production", false, false],
    ["development", true, true],
  ] as const)(
    "bundles again after a change only in development (%s)",
    async (name, development, changed) => {
      const entry = join(folder, `${name}.ts`);
      await Bun.write(entry, 'console.log("first");');
      const served = createDiagramRoutes(entry, development);
      await get({}, served);
      await Bun.write(entry, 'console.log("second");');

      const text = await (await get({}, served)).text();

      expect(text.includes("second")).toBe(changed);
    },
  );

  test("answers 500 for a script that it cannot bundle, and tries again", async () => {
    const entry = join(folder, "late.ts");
    const logged: string[] = [];
    const served = createDiagramRoutes(entry, false, (message) =>
      logged.push(message),
    );
    const failed = await get({}, served);
    await Bun.write(entry, 'console.log("late");');

    const later = await get({}, served);

    expect([failed.status, later.status, logged]).toEqual([
      500,
      200,
      ["Failed to bundle the diagram worker:"],
    ]);
  });
});
