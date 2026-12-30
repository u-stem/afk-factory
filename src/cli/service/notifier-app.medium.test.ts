import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { ServiceHost } from "@/cli/service/host";
import {
  buildNotifier,
  currentBuild,
  launchNotifier,
  notifierPaths,
  readNotifier,
  removeNotifier,
  writeMarker,
} from "@/cli/service/notifier-app";
import { createServiceHost } from "@/cli/service/real-host";

// 通知のアプリを、本物のファイルと、本物の道具(`osacompile`、`iconutil`、`plutil`、`codesign`)で組み立てる。
// ホームは一時フォルダで、組み立てるのも、その中だけである。
// `open` と `osascript` は、一時フォルダに置いた偽の実行ファイルに替える。本物の `open` も、組み立てたアプリも、動かさない。
// 道具は macOS にしかないので、組み立てるテストは、macOS でだけ流す。
const IS_DARWIN = process.platform === "darwin";
const CHECKOUT = join(import.meta.dir, "..", "..", "..");
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function setup(): Promise<{
  host: ServiceHost;
  home: string;
  opened: string;
}> {
  const home = await mkdtemp(join(tmpdir(), "afktory-notifier-"));
  folders.push(home);
  const stub = async (name: string, body: string): Promise<string> => {
    const path = join(home, name);
    placeFakeCommand(path, body);
    return path;
  };
  const opened = join(home, "opened.txt");
  const host = createServiceHost({
    platform: process.platform,
    env: { PATH: "/usr/bin:/bin", LANG: "ja_JP.UTF-8" },
    root: CHECKOUT,
    home,
    uid: 501,
    transport: async () => Response.json({}),
    launchctlPath: await stub("launchctl", "exit 0"),
    osascriptPath: await stub("osascript", "exit 0"),
    openPath: await stub("open", `printf '%s\\n' "$*" >> '${opened}'`),
  });
  return { host, home, opened };
}

// `plutil` で読んだ、Info.plist の値。
function infoOf(app: string): Record<string, unknown> {
  const result = Bun.spawnSync([
    "/usr/bin/plutil",
    "-convert",
    "json",
    "-o",
    "-",
    join(app, "Contents", "Info.plist"),
  ]);
  const parsed: unknown = JSON.parse(result.stdout.toString());
  return typeof parsed === "object" && parsed !== null
    ? Object.fromEntries(Object.entries(parsed))
    : {};
}

describe.skipIf(!IS_DARWIN)("buildNotifier with the tools of macOS", () => {
  test("sets the bundle id, the name and the agent of the app", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    const info = infoOf(notifierPaths(home).app);

    expect([
      info["CFBundleIdentifier"],
      info["CFBundleName"],
      info["LSUIElement"],
    ]).toEqual(["afk-factory.notifier", "AFK Factory", true]);
  }, 60_000);

  test("asks for no permission but the one of the notification", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    const keys = Object.keys(infoOf(notifierPaths(home).app));

    expect(keys.filter((key) => /^NS.*UsageDescription$/.test(key))).toEqual(
      [],
    );
  }, 60_000);

  test("points at no icon of the asset catalog", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    expect(infoOf(notifierPaths(home).app)["CFBundleIconName"]).toBeUndefined();
  }, 60_000);

  test("keeps the icon file that the plist points at", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    expect(infoOf(notifierPaths(home).app)["CFBundleIconFile"]).toBe("applet");
  }, 60_000);

  test("puts the icon of AFK Factory in the resources", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    const icns = await readFile(
      join(notifierPaths(home).app, "Contents", "Resources", "applet.icns"),
    );

    expect(icns.subarray(0, 4).toString("latin1")).toBe("icns");
  }, 60_000);

  test("removes the asset catalog", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    expect(
      await readdir(join(notifierPaths(home).app, "Contents", "Resources")),
    ).not.toContain("Assets.car");
  }, 60_000);

  test("passes the verification of the signature", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    const result = Bun.spawnSync([
      "/usr/bin/codesign",
      "--verify",
      "--strict",
      notifierPaths(home).app,
    ]);

    expect(result.exitCode).toBe(0);
  }, 60_000);

  test("signs with the bundle id", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    const result = Bun.spawnSync([
      "/usr/bin/codesign",
      "-dv",
      notifierPaths(home).app,
    ]);

    expect(result.stderr.toString()).toContain(
      "Identifier=afk-factory.notifier",
    );
  }, 60_000);

  test("replaces an app that is already there and keeps it signed", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);
    const { app } = notifierPaths(home);
    await writeFile(join(app, "Contents", "stale"), "x");
    await buildNotifier(host);

    const result = Bun.spawnSync([
      "/usr/bin/codesign",
      "--verify",
      "--strict",
      app,
    ]);

    expect([
      result.exitCode,
      await Bun.file(join(app, "Contents", "stale")).exists(),
    ]).toEqual([0, false]);
  }, 60_000);

  test("leaves only the app in the folder", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);

    expect(await readdir(notifierPaths(home).folder)).toEqual([
      "AFK Factory.app",
    ]);
  }, 60_000);

  test("gives the build of the icon and the script of the checkout", async () => {
    const { host } = await setup();

    expect(await buildNotifier(host)).toBe(await currentBuild(host));
  }, 60_000);

  describe("when a tool fails", () => {
    // 署名だけが失敗する、偽の環境。
    async function failing() {
      const fake = await setup();
      await buildNotifier(fake.host);
      const { app } = notifierPaths(fake.home);
      await writeFile(join(app, "Contents", "stale"), "x");
      const broken: ServiceHost = {
        ...fake.host,
        runTool: async (command, options) =>
          command[0] === "/usr/bin/codesign"
            ? { code: 1, stdout: "" }
            : await fake.host.runTool(command, options),
      };
      await buildNotifier(broken).catch(() => undefined);
      return fake;
    }

    test("leaves the old app", async () => {
      const { home } = await failing();

      expect(
        await readFile(
          join(notifierPaths(home).app, "Contents", "stale"),
          "utf8",
        ),
      ).toBe("x");
    }, 60_000);

    test("leaves no folder of the work", async () => {
      const { home } = await failing();

      expect(await readdir(notifierPaths(home).folder)).toEqual([
        "AFK Factory.app",
      ]);
    }, 60_000);
  });

  test("puts the old app back when the new one cannot be put at its place", async () => {
    const { host, home } = await setup();
    await buildNotifier(host);
    const { app, folder } = notifierPaths(home);
    await writeFile(join(app, "Contents", "stale"), "x");
    const refusing: ServiceHost = {
      ...host,
      files: {
        ...host.files,
        rename: async (from, to) => {
          if (to === app && from.endsWith("/AFK Factory.app")) {
            throw new Error("denied");
          }
          await host.files.rename(from, to);
        },
      },
    };
    await buildNotifier(refusing).catch(() => undefined);

    expect([
      await readFile(join(app, "Contents", "stale"), "utf8"),
      await readdir(folder),
    ]).toEqual(["x", ["AFK Factory.app"]]);
  }, 60_000);

  test("clears the folder that a stopped build left behind", async () => {
    const { host, home } = await setup();
    const { folder } = notifierPaths(home);
    await mkdir(join(folder, ".build-1", "AFK Factory.app"), {
      recursive: true,
    });
    await buildNotifier(host);

    expect(await readdir(folder)).toEqual(["AFK Factory.app"]);
  }, 60_000);

  test("opens the app with the arguments through the given open", async () => {
    const { host, home, opened } = await setup();
    await buildNotifier(host);

    await launchNotifier(host, ["AFK Factory", "本文"], 5_000);

    expect(await readFile(opened, "utf8")).toBe(
      `-n -g ${notifierPaths(home).app} --args AFK Factory 本文\n`,
    );
  }, 60_000);
});

describe("the marker and the removal on real files", () => {
  test("reads back the build that was written", async () => {
    const { host, home } = await setup();
    await mkdir(notifierPaths(home).app, { recursive: true });
    await writeMarker(host, "abc");

    expect(await readNotifier(host)).toBe("abc");
  });

  test("makes the marker readable by the owner only", async () => {
    const { host, home } = await setup();
    await mkdir(notifierPaths(home).folder, { recursive: true });
    await writeMarker(host, "abc");

    expect((await stat(notifierPaths(home).marker)).mode & 0o777).toBe(0o600);
  });

  test("takes a marker without the app for no marker", async () => {
    const { host, home } = await setup();
    await mkdir(notifierPaths(home).folder, { recursive: true });
    await writeMarker(host, "abc");

    expect(await readNotifier(host)).toBeUndefined();
  });

  test("removes the app, the marker and the folder that is empty then", async () => {
    const { host, home } = await setup();
    await mkdir(join(notifierPaths(home).app, "Contents"), { recursive: true });
    await writeMarker(host, "abc");
    await removeNotifier(host);

    expect(await readdir(join(home, "Library", "Application Support"))).toEqual(
      [],
    );
  });

  test("removes the folders of stopped builds and keeps the other files", async () => {
    const { host, home } = await setup();
    const { folder } = notifierPaths(home);
    await mkdir(join(folder, ".build-1", "AFK Factory.app"), {
      recursive: true,
    });
    await writeFile(join(folder, "other"), "x");
    await removeNotifier(host);

    expect(await readdir(folder)).toEqual(["other"]);
  });
});
