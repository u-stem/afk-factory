// 例外の文が、内部エラーの記録、画面、CLI、通知のどこにも出ないことを、本物のサーバーを起こして通しで確かめる。
// サーバー、CLI、画面の3つの層を通すので、どの層のテストにも置けず、ここに置く。

import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createClient } from "@/cli/client";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { renderStatus } from "@/cli/render/factory";
import { renderMetrics } from "@/cli/render/metrics";
import { statsRange } from "@/client/features/stats/lib/stats-period";
import { statsTabView } from "@/client/features/stats/lib/stats-tabs";
import type { Factory, Metrics, MetricsSeries } from "@/shared/api-types";
import { notificationContent } from "@/shared/notification-content";

const ROOT = join(import.meta.dir, "..");
const TIMEOUT_MS = 60_000;

// タスクの題と本文、パス、秘密の値に当たる目印。例外の名前、文、code、原因に入れる。
const MARKS = [
  "MARKTITLE",
  "MARKBODY",
  "/Users/MARKPATH",
  "ghp_MARKTOKEN",
] as const;

// 急増とみなす件数(20件)より多く起こす。
const ERRORS = 24;

// 入口のルートから、目印を持つ例外を続けて投げ、数え終えてから、合図で終わらせる。
const PRELOAD = `
const serve = Bun.serve;
Bun.serve = (options) => {
  const fail = () => {
    const cause = Object.assign(new Error("${MARKS[1]} ${MARKS[2]}/x.ts"), { name: "SQLiteError", code: "SQLITE_BUSY" });
    throw Object.assign(new Error("${MARKS.join(" ")}", { cause }), { name: "${MARKS[0]} failed", code: "${MARKS[3]}" });
  };
  const server = serve({ ...options, routes: { ...options.routes, "/fail": fail } });
  setTimeout(async () => {
    for (let turn = 0; turn < ${ERRORS}; turn++) await (await fetch(server.url + "fail")).text();
    process.kill(process.pid, "SIGTERM");
  }, 200);
  return server;
};
`;

function spawnServer(root: string, bunArgs: readonly string[]) {
  return Bun.spawn(
    [process.execPath, ...bunArgs, join(ROOT, "src/server/main.ts")],
    {
      cwd: ROOT,
      env: {
        // 空のフォルダだけにして、`gh` や `claude` に触れないようにする。
        PATH: join(root, "bin"),
        HOME: join(root, "home"),
        XDG_DATA_HOME: join(root, "xdg"),
        NODE_ENV: "production",
        PORT: "0",
        DATABASE_PATH: join(root, "db", "afktory.db"),
        AFKTORY_DATA_DIR: join(root, "data"),
        AFKTORY_VERSION_OVERRIDE: `v0.2.0@${"0123456789abcdef".repeat(2)}01234567`,
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    },
  );
}

async function listeningUrl(
  server: ReturnType<typeof spawnServer>,
): Promise<string> {
  const reader = server.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error(`the server exited early:\n${text}`);
    text += decoder.decode(chunk.value, { stream: true });
    const url = /Server running at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(
      text,
    )?.[1];
    if (url !== undefined) {
      reader.releaseLock();
      return url;
    }
  }
}

describe("the text of an exception on a real server", () => {
  let root = "";
  let server: ReturnType<typeof spawnServer> | undefined;
  let read:
    | {
        readonly factory: Factory;
        readonly metrics: Metrics;
        readonly series: MetricsSeries;
      }
    | undefined;
  const range = statsRange("7d", Date.now());

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "afktory-privacy-"));
    for (const name of ["bin", "home", "xdg", "db"]) {
      await mkdir(join(root, name));
    }
    const preload = join(root, "fail.ts");
    await Bun.write(preload, PRELOAD);
    const failing = spawnServer(root, ["--preload", preload]);
    // 読まない出力でパイプが詰まらないよう、最後まで流す。
    await Promise.all([new Response(failing.stdout).text(), failing.exited]);

    // ふだんを決めるには1日の記録が要るので、記録の始まりを2日前にする。
    const db = new Database(join(root, "db", "afktory.db"));
    db.run(
      "UPDATE failure_recording SET since = since - 172800000 WHERE subject = 'internal_errors'",
    );
    db.close();

    // 次の起動の、見張りの最初の回が、残った件数から急増と決める。
    server = spawnServer(root, []);
    const url = await listeningUrl(server);
    const port = new URL(url).port;
    const key = await Bun.file(
      join(root, "xdg", "afktory", "access-keys", port),
    ).text();
    const client = createClient(url, (input, init) => {
      const request = new Request(input, init);
      request.headers.set("Authorization", `Bearer ${key.trim()}`);
      return fetch(request);
    });
    const [factory, metrics, series] = await Promise.all([
      client.getFactory(),
      client.getMetrics(range),
      client.getMetricsSeries(range),
    ]);
    if (series.kind !== "ok") throw new Error("the series was refused");
    read = { factory, metrics, series: series.series };
  }, TIMEOUT_MS);

  afterAll(async () => {
    server?.kill("SIGKILL");
    await server?.exited;
    await rm(root, { recursive: true, force: true });
  });

  function answers() {
    if (read === undefined) throw new Error("the server was not read");
    return read;
  }

  test("leaves only the names and the codes in the numbers, and the surge is told", () => {
    const { factory, metrics } = answers();

    expect([
      metrics.internalErrorGroups.rows.filter(
        ({ source }) => source === "route",
      ),
      factory.attention.map(({ kind }) => kind),
    ]).toEqual([
      [
        {
          source: "route",
          kind: "Error, caused by SQLiteError SQLITE_BUSY",
          count: ERRORS,
        },
      ],
      expect.arrayContaining(["internal_error_surge"]),
    ]);
  });

  test("is not in the database", async () => {
    const folder = join(root, "db");
    const files = await Promise.all(
      (await readdir(folder)).map((name) =>
        Bun.file(join(folder, name)).bytes(),
      ),
    );
    const bytes = Buffer.concat(files);

    // 記録そのものは、このファイルのどれかにある。
    expect(bytes.includes("SQLiteError SQLITE_BUSY")).toBe(true);
    expect(MARKS.filter((mark) => bytes.includes(mark))).toEqual([]);
  });

  test("is not in the answers of the API, the screen, the CLI or the notifications", () => {
    const { factory, metrics, series } = answers();
    const env = {
      style: createStyle(false),
      width: undefined,
      now: new Date(),
      timeZone: "Asia/Tokyo",
    };
    const outputs = JSON.stringify([
      factory,
      metrics,
      series,
      statsTabView(
        "failures",
        { range, scope: {}, metrics, series },
        "internalErrors",
      ),
      renderStatus(toSafe(factory), env),
      renderMetrics(metrics, range, env),
      factory.attention.map(notificationContent),
    ]);

    expect(outputs).toContain("内部エラーが急に増えています");
    expect(MARKS.filter((mark) => outputs.includes(mark))).toEqual([]);
  });
});
