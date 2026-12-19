import { afterEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
  // PATH は空のフォルダだけなので、偽の afkctl が使う sleep だけを、置く。
  await symlink("/bin/sleep", join(folder, "bin", "sleep"));
  for (const [name, text] of Object.entries(files(folder))) {
    const path = join(folder, name);
    await writeFile(path, text);
    await chmod(path, 0o755);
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
  const result = { folder, url, pid: server.pid, server };
  started.push(result);
  return result;
}

async function updateOf(url: string): Promise<{ kind: string; tag?: string }> {
  const response = await fetch(`${url}api/factory`);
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
  const body: unknown = await (await fetch(`${url}api/factory`)).json();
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
          afkctl: `#!/bin/sh\nprintf '%s' "$*" > '${dir}/args'\nprintf '%s\\n' '${REPORT}'\n`,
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
        () => ({ afkctl: `#!/bin/sh\nprintf '%s\\n' '${current}'\n` }),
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
        () => ({ afkctl: `#!/bin/sh\nprintf '%s\\n' '${current}'\n` }),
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
        () => ({ afkctl: "#!/bin/sh\nexit 1\n" }),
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
        () => ({ afkctl: "#!/bin/sh\nsleep 30 &\nwait\n" }),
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
        () => ({ afkctl: "#!/bin/sh\nsleep 30 &\nwait\n" }),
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
          afkctl: `#!/bin/sh\nsleep 60 &\necho $! > '${dir}/child'\nwait\n`,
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
