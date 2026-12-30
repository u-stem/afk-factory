import { afterEach, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { Transport } from "@/cli/client";
import { readInstalled } from "@/cli/service/plist";
import { createServiceHost } from "@/cli/service/real-host";
import { rejection } from "@/cli/service/rejection.test-support";
import { fakeSay } from "@/cli/service/service.test-support";
import { startBackgroundUpdate } from "@/cli/service/update-background";

// 本物のファイルと、本物の鍵(SQLite)で、更新の job を登録する。
// 本物の `launchctl` は、動かさない。ホームは一時フォルダで、`launchctl` は、その中に置いた偽の実行ファイルである。
// 偽の `launchctl` は、`bootstrap` で登録の印のファイルを作り、`bootout` で消す。
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

const transport: Transport = async () => {
  throw new Error("the server must not be called");
};

async function setup() {
  const home = await mkdtemp(join(tmpdir(), "afktory-job-"));
  folders.push(home);
  const root = join(home, "My Tools", "repo & <co>");
  await mkdir(join(root, "bin"), { recursive: true });
  await writeFile(join(root, "bin", "afktory"), "#!/bin/sh\n");
  await chmod(join(root, "bin", "afktory"), 0o755);
  const record = join(home, "calls.txt");
  const registered = join(home, "registered");
  const launchctl = join(home, "launchctl");
  placeFakeCommand(
    launchctl,
    [
      `printf '%s\\n' "$*" >> '${record}'`,
      'case "$1" in',
      "  print)",
      `    if [ -f '${registered}' ]; then`,
      "      printf 'gui/501/afk-factory.update = {\\n\\tstate = running\\n\\tpid = 321\\n}\\n'",
      "      exit 0",
      "    fi",
      "    echo 'Could not find service' >&2",
      "    exit 113 ;;",
      `  bootstrap) : > '${registered}' ;;`,
      `  bootout) rm -f '${registered}' ;;`,
      "esac",
      "exit 0",
      "",
    ].join("\n"),
  );
  const host = createServiceHost({
    platform: "darwin",
    env: { PATH: "/usr/bin" },
    root,
    home,
    uid: 501,
    transport,
    launchctlPath: launchctl,
    // 通知は出さない。何も書かない偽の実行ファイルに替える。
    osascriptPath: "/usr/bin/true",
  });
  const backend = host.backend;
  if (backend === undefined) throw new Error("the backend is missing");
  await mkdir(join(home, "Library", "LaunchAgents"), { recursive: true });
  await writeFile(
    backend.unitPath,
    backend.render({
      programArguments: ["/usr/bin/true", "src/server/main.ts"],
      workingDirectory: root,
      environment: { NODE_ENV: "production", PATH: "/usr/bin" },
    }),
  );
  return { host, home, root, record, backend };
}

async function launch(host: Awaited<ReturnType<typeof setup>>["host"]) {
  const said = fakeSay();
  await startBackgroundUpdate(
    { host, say: said.say },
    { serverPid: undefined },
  );
  return said;
}

describe.skipIf(process.platform !== "darwin")(
  "startBackgroundUpdate on real files",
  () => {
    test("writes the plist of the job readable by the owner only", async () => {
      const { host, backend } = await setup();
      await launch(host);

      expect((await stat(backend.updateJob.unitPath)).mode & 0o777).toBe(0o600);
    });

    test("writes a plist that reads back with the strange path of the checkout", async () => {
      const { host, backend, root, home } = await setup();
      await launch(host);

      expect(
        readInstalled(await readFile(backend.updateJob.unitPath, "utf8"))
          ?.programArguments,
      ).toEqual([
        "/usr/bin/caffeinate",
        "-i",
        join(root, "bin", "afktory"),
        "update",
        "--report",
        join(home, ".local", "share", "afk-factory", "update.json"),
      ]);
    });

    test("leaves the folder of LaunchAgents with the plist of the service only", async () => {
      const { host, home } = await setup();
      await launch(host);

      expect(await readdir(join(home, "Library", "LaunchAgents"))).toEqual([
        "afk-factory.server.plist",
      ]);
    });

    test("asks launchctl for its own label and bootstraps the plist, nothing else", async () => {
      const { host, record, backend } = await setup();
      await launch(host);

      expect((await readFile(record, "utf8")).trim().split("\n")).toEqual([
        "print gui/501/afk-factory.update",
        `bootstrap gui/501 ${backend.updateJob.unitPath}`,
      ]);
    });

    test("moves the log of the previous update aside and takes the previous record away", async () => {
      const { host, backend, home } = await setup();
      const report = join(
        home,
        ".local",
        "share",
        "afk-factory",
        "update.json",
      );
      await mkdir(join(home, ".local", "share", "afk-factory"), {
        recursive: true,
      });
      await writeFile(report, "{}");
      await mkdir(dirname(backend.updateJob.logPath), { recursive: true });
      await writeFile(backend.updateJob.logPath, "old output\n");
      await launch(host);

      expect([
        await readFile(`${backend.updateJob.logPath}.1`, "utf8"),
        await Bun.file(report).exists(),
      ]).toEqual(["old output\n", false]);
    });

    test("refuses a second launch while the first job is registered, and boots nothing out", async () => {
      const { host, record } = await setup();
      await launch(host);

      const refusal = await rejection(launch(host));

      expect([
        refusal.message,
        (await readFile(record, "utf8")).includes("bootout"),
      ]).toEqual(["更新は、すでに動いています。（pid 321）", false]);
    });

    test("lets go of its lock, so that the next launch is refused for the job and not for the lock", async () => {
      const { host } = await setup();
      await launch(host);

      expect((await rejection(launch(host))).message).not.toContain(
        "登録しているところ",
      );
    });
  },
);
