import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { Transport } from "@/cli/client";
import { OPEN } from "@/cli/service/notifier-app";
import { createServiceHost } from "@/cli/service/real-host";
import { OSASCRIPT } from "@/cli/service/update-notify";

// 本物の `launchctl` と `osascript`、ホームフォルダには触れない。
// ホームは一時フォルダで、`launchctl` と `osascript` は、その中に置いた偽の実行ファイルである。
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

const transport: Transport = async () =>
  Response.json({
    running: true,
    version: { tag: "v1.2.3", commit: "abcdef1" },
  });

// ポートは、OS に選ばせる(0)。ファクトリーのポートは使わない。
function listening(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => socket.destroy());
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port =
        typeof address === "object" && address !== null ? address.port : 0;
      resolve({
        port,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

async function setup(
  overrides: { platform?: string; uid?: number | undefined } = {},
) {
  const home = await mkdtemp(join(tmpdir(), "afktory-home-"));
  folders.push(home);
  const record = join(home, "calls.txt");
  const launchctl = join(home, "launchctl");
  placeFakeCommand(
    launchctl,
    `printf '%s\\n' "$*" >> '${record}'\nprintf '\\tstate = running\\n\\tpid = 321\\n'`,
  );
  const osascript = join(home, "osascript");
  const notified = join(home, "notified.txt");
  placeFakeCommand(osascript, `printf '%s\\n' "$*" >> '${notified}'`);
  const open = join(home, "open");
  const opened = join(home, "opened.txt");
  placeFakeCommand(open, `printf '%s\\n' "$*" >> '${opened}'`);
  const host = createServiceHost({
    platform: overrides.platform ?? "darwin",
    env: { PATH: join(home, "nowhere") },
    root: join(home, "repo"),
    home,
    uid: "uid" in overrides ? overrides.uid : 501,
    transport,
    launchctlPath: launchctl,
    osascriptPath: osascript,
    openPath: open,
  });
  return { host, home, record, notified, opened };
}

describe("createServiceHost", () => {
  test("has no backend off macOS", async () => {
    const { host } = await setup({ platform: "linux" });

    expect(host.backend).toBeUndefined();
  });

  test("knows the pid of its own process", async () => {
    const { host } = await setup();

    expect(host.pid).toBe(process.pid);
  });

  test("says that its own process is alive", async () => {
    const { host } = await setup();

    expect(await host.isProcessAlive(process.pid)).toBe(true);
  });

  test("says that a pid without a process is not alive", async () => {
    const { host } = await setup();

    expect(await host.isProcessAlive(2 ** 22 + 12345)).toBe(false);
  });

  test("has no backend without a uid", async () => {
    const { host } = await setup({ uid: undefined });

    expect(host.backend).toBeUndefined();
  });

  test("puts the plist in the LaunchAgents folder of the given home", async () => {
    const { host, home } = await setup();

    expect(host.backend?.unitPath).toBe(
      join(home, "Library", "LaunchAgents", "afktory.server.plist"),
    );
  });

  test("talks to the launchctl that it was given", async () => {
    const { host, record } = await setup();

    await host.backend?.inspect();

    expect(await readFile(record, "utf8")).toBe(
      "print gui/501/afktory.server\n",
    );
  });

  test("reads the answer of the stub as a running service", async () => {
    const { host } = await setup();

    expect(await host.backend?.inspect()).toMatchObject({
      loaded: true,
      running: true,
    });
  });

  test("looks at the lock of a database that no server ever used", async () => {
    const { host, home } = await setup();

    expect(await host.databaseLock(join(home, "afktory.db"))).toEqual({
      kind: "free",
    });
  });

  test("falls back to the launchctl of the system when no path is given", async () => {
    const home = await mkdtemp(join(tmpdir(), "afktory-home-"));
    folders.push(home);
    const host = createServiceHost({
      platform: "darwin",
      env: {},
      root: home,
      home,
      uid: 501,
      transport,
    });

    // 本物の `launchctl` は、動かさない。バックエンドを持つことだけを確かめる。
    expect(host.backend?.logPath).toBe(
      join(home, "Library", "Logs", "afktory", "server.log"),
    );
  });

  test("gives nothing for bun when mise is not on the PATH", async () => {
    const { host } = await setup();

    expect(await host.resolveBun(host.root)).toBeUndefined();
  });

  test("reads the version of a server through the transport", async () => {
    const { host } = await setup();
    const server = await listening();

    const answer = await host.probeServer(server.port);

    await server.close();
    expect(answer).toEqual({
      kind: "factory",
      running: true,
      inFlight: true,
      tag: "v1.2.3",
      commit: "abcdef1",
    });
  });

  test("asks a server to hold new work through the transport", async () => {
    const { host } = await setup();

    expect(await host.holdServer(23500, 60)).toBe("held");
  });

  test("asks a server to release the hold through the transport", async () => {
    const { host } = await setup();

    expect(await host.releaseServer(23500)).toBeUndefined();
  });

  test("says that nobody answers on a port that nobody listens on", async () => {
    const { host } = await setup();
    const server = await listening();
    await server.close();

    expect(await host.probeServer(server.port)).toEqual({ kind: "none" });
  });

  test("says a port that nobody listens on is free", async () => {
    const { host } = await setup();
    const server = await listening();
    await server.close();

    expect(await host.portHeld(server.port)).toBe(false);
  });

  test("hands over the uid that it was given", async () => {
    const { host } = await setup();

    expect(host.uid).toBe(501);
  });

  test("sleeps and counts time with the real clock", async () => {
    const { host } = await setup();
    const before = host.now();
    await host.sleep(15);

    expect(host.now() - before).toBeGreaterThanOrEqual(10);
  });

  test("reads and writes files through the real files", async () => {
    const { host, home } = await setup();
    await host.files.writeText(join(home, "x"), "y", 0o600);

    expect(await host.files.readText(join(home, "x"))).toBe("y");
  });

  test("runs a tool with only the environment it was given", async () => {
    const { host, home } = await setup();
    const tool = join(home, "tool");
    placeFakeCommand(tool, "printf '%s' \"$ONLY\"");

    const result = await host.runTool([tool], {
      env: { ONLY: "yes" },
      timeoutMs: 5000,
    });

    expect(result).toEqual({ code: 0, stdout: "yes" });
  });

  test("runs the given osascript instead of the one of the system", async () => {
    const { host, notified } = await setup();

    await host.runTool([OSASCRIPT, "-e", "return 0", "title"], {
      env: {},
      timeoutMs: 5000,
    });

    expect(await readFile(notified, "utf8")).toBe("-e return 0 title\n");
  });

  test("runs the given open instead of the one of the system", async () => {
    const { host, opened } = await setup();

    await host.runTool([OPEN, "-n", "-g", "/app", "--args", "title"], {
      env: {},
      timeoutMs: 5000,
    });

    expect(await readFile(opened, "utf8")).toBe("-n -g /app --args title\n");
  });

  test("does not replace a tool that is named after an argument", async () => {
    const { host, home, notified } = await setup();
    const tool = join(home, "tool");
    placeFakeCommand(tool, "exit 0");

    await host.runTool([tool, OSASCRIPT], { env: {}, timeoutMs: 5000 });

    expect(await Bun.file(notified).exists()).toBe(false);
  });

  test("asks the server on the port about the phones", async () => {
    const { host } = await setup();

    // 偽のサーバーは、どこへの要求にも、ファクトリーの状態を答える。デバイスの様子ではないので、読まない。
    expect(await host.readPhones(23500)).toBeUndefined();
  });

  test("asks the server on the port about Docker", async () => {
    const { host } = await setup();

    // 偽のサーバーの答えは、上と同じく、Docker の様子ではない。
    expect(await host.readDocker(23500)).toBeUndefined();
  });

  test("runs a command on the terminal with the environment of the shell", async () => {
    const { host } = await setup();

    // このシェルの PATH は、何もないフォルダだけである。名前だけでは見つからない。
    expect([
      await host.runAttached(["/bin/sh", "-c", "exit 4"]),
      await host.runAttached(["sh", "-c", "exit 4"]),
    ]).toEqual([4, undefined]);
  });
});
