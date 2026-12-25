import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

// 本物の `main.ts` を本番モードで起動し、新しい版の見張りが、どの `afkctl` を、どんな引数で動かすかを確かめる。
// 本物の `bin/afkctl`、git、gh、launchd には触れない。PATH は空のフォルダだけにし、HOME は使い捨てにする。
// 偽の `afkctl` は、シェルのスクリプトである。

const ROOT = join(import.meta.dir, "..", "..");
const FIXED_VERSION = `v0.2.0@${"0123456789abcdef".repeat(2)}01234567`;
const STARTUP_TIMEOUT_MS = 30_000;

type Started = {
  readonly folder: string;
  readonly url: string;
  readonly pid: number;
  readonly server: Bun.Subprocess<"ignore", "pipe", "pipe">;
};

const started: Started[] = [];

// 起こしたサーバーの URL ごとのアクセスキー。
const accessKeys = new Map<string, string>();

// サーバーの API を、そのサーバーの鍵を添えて呼ぶ。`path` は、`url` からのパス。
function call(
  url: string,
  path: string,
  init: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  } = {},
): Promise<Response> {
  return fetch(`${url}${path}`, {
    ...init,
    headers: {
      ...init.headers,
      Authorization: `Bearer ${accessKeys.get(url)}`,
    },
  });
}

afterEach(async () => {
  for (const { server, folder } of started.splice(0)) {
    server.kill("SIGKILL");
    await server.exited;
    await rm(folder, { recursive: true, force: true });
  }
});

const REPORT = JSON.stringify({
  format: 1,
  service: { port: 23500 },
  head: { tag: "v0.2.0", commit: "ab".repeat(20) },
  latest: { tag: "v0.22.0", commit: "cd".repeat(20) },
  update: true,
  blocker: null,
});

async function start(
  extraEnv: (folder: string) => Record<string, string>,
  files: (folder: string) => Readonly<Record<string, string>> = () => ({}),
): Promise<Started> {
  const folder = await mkdtemp(join(tmpdir(), "afk-release-watch-"));
  for (const name of ["bin", "home", "xdg"]) await mkdir(join(folder, name));
  // PATH は空のフォルダだけなので、偽の afkctl が使う sleep と date だけを、置く。
  await symlink("/bin/sleep", join(folder, "bin", "sleep"));
  await symlink("/bin/date", join(folder, "bin", "date"));
  for (const [name, text] of Object.entries(files(folder))) {
    placeFakeCommand(join(folder, name), text);
  }
  const server = Bun.spawn(
    [process.execPath, join(ROOT, "src/server/main.ts")],
    {
      cwd: ROOT,
      env: {
        PATH: join(folder, "bin"),
        HOME: join(folder, "home"),
        XDG_DATA_HOME: join(folder, "xdg"),
        NODE_ENV: "production",
        PORT: "0",
        DATABASE_PATH: join(folder, "afk-factory.db"),
        AFK_FACTORY_DATA_DIR: join(folder, "data"),
        AFK_FACTORY_VERSION_OVERRIDE: FIXED_VERSION,
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
        ...extraEnv(folder),
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  // 標準エラーは、読み捨てる。詰まって、サーバーが止まらないため。
  void new Response(server.stderr).text();
  const reader = server.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let url: string | undefined;
  while (url === undefined) {
    const chunk = await reader.read();
    if (chunk.done) {
      server.kill("SIGKILL");
      throw new Error(`the server exited early:\n${text}`);
    }
    text += decoder.decode(chunk.value, { stream: true });
    url = /Server running at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(text)?.[1];
  }
  reader.releaseLock();
  const keyFile = join(
    folder,
    "xdg",
    "afk-factory",
    "access-keys",
    new URL(url).port,
  );
  accessKeys.set(url, (await readFile(keyFile, "utf8")).trim());
  const result = { folder, url, pid: server.pid, server };
  started.push(result);
  return result;
}

async function updateOf(url: string): Promise<{ kind: string; tag?: string }> {
  const response = await call(url, "api/factory");
  const body: unknown = await response.json();
  if (
    typeof body !== "object" ||
    body === null ||
    !("update" in body) ||
    typeof body.update !== "object" ||
    body.update === null ||
    !("kind" in body.update) ||
    typeof body.update.kind !== "string"
  ) {
    throw new Error("the response has no update");
  }
  const { kind } = body.update;
  const tag =
    "tag" in body.update && typeof body.update.tag === "string"
      ? body.update.tag
      : undefined;
  return tag === undefined ? { kind } : { kind, tag };
}

async function inFlightOf(url: string): Promise<boolean> {
  const body: unknown = await (await call(url, "api/factory")).json();
  if (
    typeof body !== "object" ||
    body === null ||
    !("inFlight" in body) ||
    typeof body.inFlight !== "boolean"
  ) {
    throw new Error("the response has no inFlight");
  }
  return body.inFlight;
}

async function untilKind(url: string, kinds: readonly string[]) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const update = await updateOf(url);
    if (kinds.includes(update.kind)) return update;
    await Bun.sleep(50);
  }
  throw new Error(`the state did not become one of ${kinds.join(", ")}`);
}

describe("the release watch of a real server", () => {
  test(
    "does not run any afkctl when the version is fixed and none is given",
    async () => {
      // 動かしていれば、チェックアウトの `bin/afkctl` が、mise が見つからず失敗して、「確認できない」になる。
      const { url } = await start(() => ({}));
      await Bun.sleep(1500);

      expect(await updateOf(url)).toEqual({ kind: "not-service" });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "does not run any afkctl in the development mode, even without a fixed version",
    async () => {
      // 版は、チェックアウトの git から読む(読むだけ)。動かしていれば、「確認できない」になる。
      const { url } = await start(() => ({
        NODE_ENV: "development",
        AFK_FACTORY_VERSION_OVERRIDE: "",
      }));
      await Bun.sleep(1500);

      expect(await updateOf(url)).toEqual({ kind: "not-service" });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "runs the afkctl that is given, with the pid of the server, and shows what it reports",
    async () => {
      const { url, pid, folder } = await start(
        (dir) => ({ AFK_FACTORY_AFKCTL_PATH: join(dir, "afkctl") }),
        (dir) => ({
          afkctl: `printf '%s' "$*" > '${dir}/args'\nprintf '%s\\n' '${REPORT}'`,
        }),
      );
      const update = await untilKind(url, ["available"]);

      expect([update, await readFile(join(folder, "args"), "utf8")]).toEqual([
        { kind: "available", tag: "v0.22.0" },
        `update --check --json --server-pid ${pid}`,
      ]);
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "asks for a restart when the checkout is not the commit that the server runs",
    async () => {
      const current = JSON.stringify({
        format: 1,
        service: { port: 23500 },
        head: { tag: "v0.22.0", commit: "ab".repeat(20) },
        latest: { tag: "v0.22.0", commit: "ab".repeat(20) },
        update: false,
        blocker: null,
      });
      const { url } = await start(
        (dir) => ({ AFK_FACTORY_AFKCTL_PATH: join(dir, "afkctl") }),
        () => ({ afkctl: `printf '%s\\n' '${current}'` }),
      );

      expect(await untilKind(url, ["restart-needed"])).toEqual({
        kind: "restart-needed",
        tag: "v0.22.0",
      });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "says current when the checkout is the commit that the server runs",
    async () => {
      const current = JSON.stringify({
        format: 1,
        service: { port: 23500 },
        head: {
          tag: "v0.2.0",
          commit: "0123456789abcdef".repeat(2) + "01234567",
        },
        latest: {
          tag: "v0.2.0",
          commit: "0123456789abcdef".repeat(2) + "01234567",
        },
        update: false,
        blocker: null,
      });
      const { url } = await start(
        (dir) => ({ AFK_FACTORY_AFKCTL_PATH: join(dir, "afkctl") }),
        () => ({ afkctl: `printf '%s\\n' '${current}'` }),
      );

      expect(await untilKind(url, ["current"])).toEqual({ kind: "current" });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "says unknown when the afkctl fails",
    async () => {
      const { url } = await start(
        (dir) => ({ AFK_FACTORY_AFKCTL_PATH: join(dir, "afkctl") }),
        () => ({ afkctl: "exit 1" }),
      );

      expect(await untilKind(url, ["unknown"])).toEqual({ kind: "unknown" });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "is checking while the afkctl has not answered",
    async () => {
      const { url } = await start(
        (dir) => ({ AFK_FACTORY_AFKCTL_PATH: join(dir, "afkctl") }),
        () => ({ afkctl: "sleep 30 &\nwait" }),
      );

      expect(await updateOf(url)).toEqual({ kind: "checking" });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "does not count a check that is still running as work in flight",
    async () => {
      const { url } = await start(
        (dir) => ({ AFK_FACTORY_AFKCTL_PATH: join(dir, "afkctl") }),
        () => ({ afkctl: "sleep 30 &\nwait" }),
      );
      await Bun.sleep(500);

      expect([await updateOf(url), await inFlightOf(url)]).toEqual([
        { kind: "checking" },
        false,
      ]);
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "stops the afkctl and its child when the server is stopped",
    async () => {
      const { server, folder } = await start(
        (dir) => ({ AFK_FACTORY_AFKCTL_PATH: join(dir, "afkctl") }),
        (dir) => ({
          afkctl: `sleep 60 &\necho $! > '${dir}/child'\nwait`,
        }),
      );
      let child = 0;
      for (let attempt = 0; attempt < 200 && child === 0; attempt += 1) {
        const text = await readFile(join(folder, "child"), "utf8").catch(
          () => "",
        );
        if (/^\d+\n/.test(text)) child = Number(text.trim());
        else await Bun.sleep(50);
      }
      server.kill("SIGTERM");
      await server.exited;
      let alive = true;
      for (let attempt = 0; attempt < 200 && alive; attempt += 1) {
        try {
          process.kill(child, 0);
          await Bun.sleep(50);
        } catch {
          alive = false;
        }
      }

      expect([child > 0, alive]).toEqual([true, false]);
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "refuses to start with an afkctl path that is not absolute",
    async () => {
      const folder = await mkdtemp(join(tmpdir(), "afk-release-watch-"));
      try {
        const child = Bun.spawn(
          [process.execPath, join(ROOT, "src/server/main.ts")],
          {
            cwd: ROOT,
            env: {
              PATH: join(folder, "bin"),
              HOME: join(folder, "home"),
              NODE_ENV: "production",
              PORT: "0",
              DATABASE_PATH: join(folder, "afk-factory.db"),
              AFK_FACTORY_DATA_DIR: join(folder, "data"),
              AFK_FACTORY_VERSION_OVERRIDE: FIXED_VERSION,
              AFK_FACTORY_AFKCTL_PATH: "bin/afkctl",
              BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
            },
            stdin: "ignore",
            stdout: "pipe",
            stderr: "pipe",
          },
        );
        const [stderr, code] = await Promise.all([
          new Response(child.stderr).text(),
          child.exited,
        ]);

        expect([code, stderr]).toEqual([
          1,
          expect.stringContaining(
            'Invalid AFK_FACTORY_AFKCTL_PATH "bin/afkctl": expected an absolute path.',
          ),
        ]);
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
    STARTUP_TIMEOUT_MS,
  );
});

// 更新の登録(`--background`)に答える偽の afkctl。確かめ(`--check`)には報告を出し、登録には、引数を残して、更新の記録を書く。
// 記録の時刻は、ミリ秒を 999 にする。サーバーが始めると決めた時刻より前に見えないためである。
function updatingAfkctl(dir: string): string {
  const record = [
    '{"format":1,"pid":4321,"from":null,"to":null,"phase":"tools","outcome":null,"message":null,',
    '"startedAt":"\'"$now"\'","updatedAt":"\'"$now"\'"}',
  ].join("");
  return [
    'case "$2" in',
    `  --check) printf '%s\\n' '${REPORT}' ;;`,
    "  --background)",
    `    printf '%s' "$*" > '${dir}/background-args'`,
    "    now=$(date -u +%Y-%m-%dT%H:%M:%S.999Z)",
    `    printf '%s\\n' '${record}' > '${dir}/data/update.json' ;;`,
    "  *) exit 2 ;;",
    "esac",
    "",
  ].join("\n");
}

async function sendUpdate(url: string, method: "POST" | "DELETE") {
  const response = await call(url, "api/factory/update", {
    method,
    headers: { "Content-Type": "application/json" },
    ...(method === "POST" ? { body: "{}" } : {}),
  });
  return {
    status: response.status,
    body:
      method === "POST" || response.status === 409
        ? await response.json()
        : null,
  };
}

async function holdOf(url: string): Promise<unknown> {
  const body: unknown = await (await call(url, "api/factory")).json();
  if (typeof body !== "object" || body === null || !("hold" in body)) {
    throw new Error("the response has no hold");
  }
  return body.hold;
}

// 偽の afkctl が、更新の記録を書き終えるのを待つ。書く前に、記録を書き換えると、後から上書きされる。
async function untilRecorded(folder: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const text = await readFile(
      join(folder, "data", "update.json"),
      "utf8",
    ).catch(() => "");
    if (text.endsWith("\n")) return;
    await Bun.sleep(50);
  }
  throw new Error("the fake afkctl did not write the record");
}

async function startUpdatable() {
  const result = await start(
    (dir) => ({ AFK_FACTORY_AFKCTL_PATH: join(dir, "afkctl") }),
    (dir) => ({ afkctl: updatingAfkctl(dir) }),
  );
  await untilKind(result.url, ["available"]);
  return result;
}

describe("the update that the screen starts, on a real server", () => {
  test(
    "answers a press with a reservation",
    async () => {
      const { url } = await startUpdatable();

      expect(await sendUpdate(url, "POST")).toEqual({
        status: 200,
        body: { kind: "waiting", tag: "v0.22.0" },
      });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "starts the update with the pid of the server when no work is running",
    async () => {
      const { url, pid, folder } = await startUpdatable();
      await sendUpdate(url, "POST");
      await untilRecorded(folder);

      expect(await readFile(join(folder, "background-args"), "utf8")).toBe(
        `update --background --server-pid ${pid}`,
      );
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "holds new work while the update runs",
    async () => {
      const { url } = await startUpdatable();
      await sendUpdate(url, "POST");
      await untilKind(url, ["updating"]);

      expect(await holdOf(url)).toMatchObject({ until: expect.any(String) });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "does not count the start of the update as work in flight",
    async () => {
      const { url } = await startUpdatable();
      await sendUpdate(url, "POST");
      await untilKind(url, ["updating"]);

      expect(await inFlightOf(url)).toBe(false);
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "refuses to cancel once the update started",
    async () => {
      const { url } = await startUpdatable();
      await sendUpdate(url, "POST");
      await untilKind(url, ["updating"]);

      expect(await sendUpdate(url, "DELETE")).toEqual({
        status: 409,
        body: { error: "Conflict", reason: "update_started" },
      });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "shows the failure that the record ends with, and lets go of the hold",
    async () => {
      const { url, folder } = await startUpdatable();
      await sendUpdate(url, "POST");
      await untilRecorded(folder);
      const ended = {
        format: 1,
        pid: 4321,
        from: null,
        to: null,
        phase: "hold",
        outcome: "refused",
        message: "実行が進行中です。",
        startedAt: "2099-01-01T00:00:00.000Z",
        updatedAt: "2099-01-01T00:00:01.000Z",
      };
      await writeFile(
        join(folder, "data", "update.json"),
        JSON.stringify(ended),
      );
      await untilKind(url, ["failed"]);
      // 止めを解くのは、見張りの次の回(5秒ごと)である。
      let hold = await holdOf(url);
      for (let attempt = 0; attempt < 200 && hold !== null; attempt += 1) {
        await Bun.sleep(50);
        hold = await holdOf(url);
      }

      expect(hold).toBeNull();
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "cancels without a reservation without trouble",
    async () => {
      const { url } = await startUpdatable();

      expect((await sendUpdate(url, "DELETE")).status).toBe(204);
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "refuses a press when the server has no afkctl to run, and runs nothing",
    async () => {
      const { url } = await start(() => ({}));

      expect(await sendUpdate(url, "POST")).toEqual({
        status: 409,
        body: { error: "Conflict", reason: "not_updatable" },
      });
    },
    STARTUP_TIMEOUT_MS,
  );

  test(
    "refuses a press from another site, and runs nothing",
    async () => {
      const { url, folder } = await startUpdatable();
      const response = await call(url, "api/factory/update", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://evil.example",
        },
        body: "{}",
      });
      await Bun.sleep(300);

      expect([
        response.status,
        await readFile(join(folder, "background-args"), "utf8").catch(
          () => "none",
        ),
      ]).toEqual([403, "none"]);
    },
    STARTUP_TIMEOUT_MS,
  );
});

async function changeSettings(
  url: string,
  changes: Readonly<Record<string, boolean | number>>,
): Promise<void> {
  const response = await call(url, "api/factory/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  if (response.status !== 204) {
    throw new Error(`the settings were refused: ${await response.text()}`);
  }
}

// 自動進行を入れた後の、着手の確かめが1回終わるのを待つ。
// 着手しない理由は、回の終わりに記録される。自動進行が切れている間の回は、`auto_run_off` を残す。
async function untilStartRound(url: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const body: unknown = await (await call(url, "api/factory")).json();
    if (typeof body !== "object" || body === null || !("idleReason" in body)) {
      throw new Error("the response has no idleReason");
    }
    if (body.idleReason !== null && body.idleReason !== "auto_run_off") return;
    await Bun.sleep(50);
  }
  throw new Error("the start of work was not checked");
}

describe("the interval between automatic updates, on a real server", () => {
  test(
    "waits after the last update that afkctl wrote, and starts once the interval is 0",
    async () => {
      const { url, pid, folder } = await startUpdatable();
      await writeFile(
        join(folder, "data", "last-update.json"),
        JSON.stringify({
          format: 1,
          at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
        }),
      );
      // 自動進行も入れる。入れると、次の間隔を待たずに、着手の確かめが流れる。
      await changeSettings(url, { autoUpdate: true, autoRun: true });
      await untilStartRound(url);
      // 予約していれば、`available` ではなくなる。更新を始めるのは見張りの次の回なので、引数の有無では、まだ分からない。
      const waiting = await updateOf(url);

      // 同時に進める数も変える。間隔だけの変更では、着手の確かめが、次の間隔まで流れない。
      await changeSettings(url, {
        autoUpdateIntervalHours: 0,
        parallelRuns: 2,
      });
      await untilRecorded(folder);

      expect([
        waiting,
        await readFile(join(folder, "background-args"), "utf8"),
      ]).toEqual([
        { kind: "available", tag: "v0.22.0" },
        `update --background --server-pid ${pid}`,
      ]);
    },
    STARTUP_TIMEOUT_MS,
  );
});
