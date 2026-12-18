import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type Server, startServerProcess } from "./server-process";

// `startServerProcess` が動かす `src/server/main.ts` の代わりに、小さなスクリプトを置いたフォルダ。
let cwd: string;
const started: Server[] = [];

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "afk-server-process-test-"));
  await mkdir(join(cwd, "src", "server"), { recursive: true });
});

afterEach(async () => {
  for (const server of started.splice(0)) await server.stop();
  await rm(cwd, { recursive: true, force: true });
});

async function writeServer(source: string): Promise<void> {
  await Bun.write(join(cwd, "src", "server", "main.ts"), source);
}

// 固定のポートを開かない。URL の文字列を出すだけで、足りる。
const PRINT_URL = 'console.log("Listening on http://127.0.0.1:4567/");';
const KEEP_ALIVE = "setInterval(() => {}, 1000);";

describe("startServerProcess", () => {
  test("returns the URL that the server printed", async () => {
    await writeServer(`${PRINT_URL}\n${KEEP_ALIVE}`);

    const server = await startServerProcess({}, cwd);
    started.push(server);

    expect(server.url).toBe("http://127.0.0.1:4567/");
  });

  test("rejects when the server exits before printing the URL", async () => {
    await writeServer('console.log("boot failed"); process.exit(1);');

    const message = await startServerProcess({}, cwd).then(
      () => "",
      (error: unknown) => String(error),
    );

    expect(message).toContain(
      "Server exited before printing its URL:\nboot failed",
    );
  });

  test("rejects when the URL does not appear in time", async () => {
    await writeServer(KEEP_ALIVE);

    const message = await startServerProcess({}, cwd, undefined, 200).then(
      () => "",
      (error: unknown) => String(error),
    );

    expect(message).toContain("Server did not print its URL within 200 ms");
  });

  test("stops the server that did not print the URL in time", async () => {
    await writeServer(KEEP_ALIVE);
    let exited: Promise<unknown> | undefined;

    await startServerProcess(
      {},
      cwd,
      (spawned) => {
        exited = spawned.exited;
      },
      200,
    ).catch(() => {});

    expect(await exited).toBeDefined();
  });

  test("hands over the way to stop before the URL appears", async () => {
    await writeServer(`await Bun.sleep(300);\n${PRINT_URL}\n${KEEP_ALIVE}`);
    const events: string[] = [];

    const server = await startServerProcess({}, cwd, () => {
      events.push("spawned");
    });
    started.push(server);
    events.push("url");

    expect(events).toEqual(["spawned", "url"]);
  });
});
