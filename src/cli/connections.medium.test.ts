import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { createConnections } from "@/cli/connections";
import { createLaunchdBackend } from "@/cli/service/launchd";

// 鍵の値は、置き場ごとに変えて、どこから読んだかを見分ける。
const OF_THE_SHELL = "s".repeat(43);
const OF_THE_SERVICE = "v".repeat(43);
const OF_THE_DEFAULT = "d".repeat(43);

let home: string;
let server: ReturnType<typeof Bun.serve>;
let headers: (string | null)[];

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "afktory-connections-"));
  headers = [];
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      headers.push(request.headers.get("Authorization"));
      return Response.json({ running: false });
    },
  });
});

afterEach(async () => {
  await server.stop(true);
  rmSync(home, { recursive: true, force: true });
});

function port(): number {
  return server.port ?? 0;
}

function placeKey(dataHome: string, key: string): void {
  const folder = join(dataHome, "afk-factory", "access-keys");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, String(port())), `${key}\n`);
}

const launchd = () =>
  createLaunchdBackend({
    run: async () => ({ code: 1, stdout: "", stderr: "" }),
    uid: 501,
    home,
  });

function placeDefinition(text: string): void {
  const { unitPath } = launchd();
  mkdirSync(dirname(unitPath), { recursive: true });
  writeFileSync(unitPath, text);
}

function install(environment: Record<string, string>): void {
  placeDefinition(
    launchd().render({
      programArguments: ["/b/bun", "src/server/main.ts"],
      workingDirectory: home,
      environment,
    }),
  );
}

// シェルの `XDG_DATA_HOME` は `<home>/shell` である。
function connect() {
  placeKey(join(home, "shell"), OF_THE_SHELL);
  placeKey(join(home, "service"), OF_THE_SERVICE);
  placeKey(join(home, ".local", "share"), OF_THE_DEFAULT);
  return createConnections({
    platform: "darwin",
    env: { XDG_DATA_HOME: join(home, "shell") },
    root: home,
    home,
    uid: 501,
    transport: (input, init) => fetch(input, init),
  });
}

type Connections = ReturnType<typeof createConnections>;

// `afktory update`、`service stop`、`service restart` は、この3つでサーバーに触れる。
const SERVICE_CALLS = [
  ["probe", ({ service }: Connections) => service.probeServer(port())],
  ["hold", ({ service }: Connections) => service.holdServer(port(), 30)],
  ["release", ({ service }: Connections) => service.releaseServer(port())],
] as const;

describe("createConnections", () => {
  test("adds the key of the shell's data home to an ordinary request", async () => {
    install({ XDG_DATA_HOME: join(home, "service") });
    const { transport } = connect();

    await transport(`http://127.0.0.1:${port()}/api/factory`);

    expect(headers).toEqual([`Bearer ${OF_THE_SHELL}`]);
  });

  test.each(SERVICE_CALLS)(
    "takes the key from the data home of the installed service for the %s",
    async (_case, call) => {
      install({ XDG_DATA_HOME: join(home, "service") });

      await call(connect());

      expect(headers).toEqual([`Bearer ${OF_THE_SERVICE}`]);
    },
  );

  test("ignores the shell when the installed service has no XDG_DATA_HOME", async () => {
    install({});

    await connect().service.probeServer(port());

    expect(headers).toEqual([`Bearer ${OF_THE_DEFAULT}`]);
  });

  test.each([
    ["no definition", () => {}],
    ["an unreadable definition", () => placeDefinition("not a plist")],
    [
      "a folder in place of the definition",
      () => mkdirSync(launchd().unitPath, { recursive: true }),
    ],
  ])("uses the shell for the service with %s", async (_case, arrange) => {
    arrange();

    await connect().service.probeServer(port());

    expect(headers).toEqual([`Bearer ${OF_THE_SHELL}`]);
  });

  test("uses the shell for the service off macOS", async () => {
    install({ XDG_DATA_HOME: join(home, "service") });
    placeKey(join(home, "shell"), OF_THE_SHELL);
    const { service } = createConnections({
      platform: "linux",
      env: { XDG_DATA_HOME: join(home, "shell") },
      root: home,
      home,
      uid: 501,
      transport: (input, init) => fetch(input, init),
    });

    await service.probeServer(port());

    expect(headers).toEqual([`Bearer ${OF_THE_SHELL}`]);
  });
});
