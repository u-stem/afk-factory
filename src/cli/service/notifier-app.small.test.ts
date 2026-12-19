import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import {
  buildNotifier,
  currentBuild,
  launchNotifier,
  notifierPaths,
  readNotifier,
  removeMarker,
  removeNotifier,
  toolEnv,
  writeMarker,
} from "@/cli/service/notifier-app";
import { rejection } from "@/cli/service/rejection.test-support";
import {
  fakeHost,
  HOME,
  ICON,
  OSACOMPILE_KEYS,
  TOOLS_DIR,
  USER,
} from "@/cli/service/service.test-support";

// 通知のアプリの組み立てと、印と、起こし方。
// 道具(`osacompile`、`plutil`、`iconutil`、`codesign`、`open`)は、偽物である。本物は動かさない。

const PATHS = notifierPaths(HOME);
const WORK = `${PATHS.folder}/.build-4321`;
const BUILT = `${WORK}/AFK Factory.app`;
const PLIST = `${BUILT}/Contents/Info.plist`;
const RESOURCES = `${BUILT}/Contents/Resources`;
const MARKER_TEXT = (build: string) =>
  `${JSON.stringify({ format: 1, build })}\n`;

// ツールの呼び出しを、1行の文にして並べる。
function sentences(fake: ReturnType<typeof fakeHost>): string[] {
  return fake.toolCalls.map((call) => call.command.join(" "));
}

// 使ってよいアプリがある偽の環境。
function installed(
  options: Parameters<typeof fakeHost>[0] = {},
  build = "abc",
) {
  return fakeHost({
    directories: [PATHS.app],
    ...options,
    texts: { [PATHS.marker]: MARKER_TEXT(build), ...options?.texts },
  });
}

// 偽の環境のファイルの1つを、投げるものに替える。
function throwing(
  host: ServiceHost,
  name: "readText" | "removeTree" | "rename",
): ServiceHost {
  return {
    ...host,
    files: {
      ...host.files,
      [name]: async () => {
        throw new Error("denied");
      },
    },
  };
}

describe("notifierPaths", () => {
  test("puts the app and the marker in one folder under the home", () => {
    expect(notifierPaths("/Users/x")).toEqual({
      folder: "/Users/x/Library/Application Support/afk-factory",
      app: "/Users/x/Library/Application Support/afk-factory/AFK Factory.app",
      marker: "/Users/x/Library/Application Support/afk-factory/notifier.json",
    });
  });
});

describe("toolEnv", () => {
  test("gives the path of the system tools and the home only", () => {
    const { host } = fakeHost({
      env: { PATH: TOOLS_DIR, HOME, USER, SECRET: "x" },
    });

    expect(toolEnv(host)).toEqual({ PATH: "/usr/bin:/bin", HOME });
  });

  test("passes the language on", () => {
    const { host } = fakeHost({ env: { HOME, LANG: "ja_JP.UTF-8" } });

    expect(toolEnv(host)).toEqual({
      PATH: "/usr/bin:/bin",
      HOME,
      LANG: "ja_JP.UTF-8",
    });
  });
});

describe("currentBuild", () => {
  test("is a SHA-256 in hex", async () => {
    const { host } = fakeHost();

    expect(await currentBuild(host)).toMatch(/^[0-9a-f]{64}$/);
  });

  test("is the same for the same icon", async () => {
    const first = await currentBuild(fakeHost().host);

    expect(await currentBuild(fakeHost().host)).toBe(first);
  });

  test("changes with the content of the icon", async () => {
    const first = await currentBuild(fakeHost().host);
    const other = fakeHost({ noIcon: true });
    await other.host.files.writeBytes(ICON, new Uint8Array([1, 2, 3]), 0o644);

    expect(await currentBuild(other.host)).not.toBe(first);
  });

  test("fails when the checkout has no icon", async () => {
    const { host } = fakeHost({ noIcon: true });

    expect((await rejection(currentBuild(host))).message).toBe(
      `アイコンの画像がありません: ${ICON}`,
    );
  });
});

describe("buildNotifier", () => {
  test("runs the tools in order, by their absolute paths", async () => {
    const fake = fakeHost();

    await buildNotifier(fake.host);

    expect(sentences(fake)).toEqual([
      `/usr/bin/osacompile -o ${BUILT} ${WORK}/notifier.applescript`,
      `/usr/bin/plutil -convert json -o - ${PLIST}`,
      `/usr/bin/plutil -replace CFBundleIdentifier -string afk-factory.notifier ${PLIST}`,
      `/usr/bin/plutil -replace CFBundleName -string AFK Factory ${PLIST}`,
      `/usr/bin/plutil -replace LSUIElement -bool true ${PLIST}`,
      `/usr/bin/plutil -remove CFBundleIconName ${PLIST}`,
      `/usr/bin/plutil -remove NSAppleEventsUsageDescription ${PLIST}`,
      `/usr/bin/plutil -remove NSCameraUsageDescription ${PLIST}`,
      `/usr/bin/plutil -remove NSHomeKitUsageDescription ${PLIST}`,
      `/usr/bin/iconutil -c icns -o ${RESOURCES}/applet.icns ${WORK}/icon.iconset`,
      `/usr/bin/codesign --force -s - ${BUILT}`,
      `/usr/bin/codesign --verify --strict ${BUILT}`,
    ]);
  });

  test("removes only the keys that ask for permissions or point at the removed images", async () => {
    const fake = fakeHost({ notifierTools: { plistKeys: OSACOMPILE_KEYS } });

    await buildNotifier(fake.host);

    expect(
      sentences(fake).filter((line) => line.includes("-remove ")).length,
    ).toBe(4);
  });

  test("gives the tools the environment of the notification", async () => {
    const fake = fakeHost({
      env: { PATH: TOOLS_DIR, HOME, LANG: "ja_JP.UTF-8" },
    });

    await buildNotifier(fake.host);

    expect(fake.toolCalls[0]?.env).toEqual({
      PATH: "/usr/bin:/bin",
      HOME,
      LANG: "ja_JP.UTF-8",
    });
  });

  test("gives each tool a limit of a minute", async () => {
    const fake = fakeHost();

    await buildNotifier(fake.host);

    expect(new Set(fake.toolCalls.map((call) => call.timeoutMs))).toEqual(
      new Set([60_000]),
    );
  });

  test("compiles a script that takes the arguments of the app", async () => {
    const fake = fakeHost();
    let script: string | undefined;
    const host: ServiceHost = {
      ...fake.host,
      runTool: async (command, options) => {
        if (command[0] === "/usr/bin/osacompile") {
          script = await fake.host.files.readText(
            `${WORK}/notifier.applescript`,
          );
        }
        return await fake.host.runTool(command, options);
      },
    };

    await buildNotifier(host);

    expect(script).toContain('if (item 2 of a) is "--request-permission" then');
  });

  test("puts the icon into the iconset as the image of 512 pixels", async () => {
    const fake = fakeHost();
    let icon: Uint8Array | undefined;
    const host: ServiceHost = {
      ...fake.host,
      runTool: async (command, options) => {
        if (command[0] === "/usr/bin/iconutil") {
          icon = await fake.host.files.readBytes(
            `${WORK}/icon.iconset/icon_512x512.png`,
          );
        }
        return await fake.host.runTool(command, options);
      },
    };

    await buildNotifier(host);

    expect(icon).toEqual(await fake.host.files.readBytes(ICON));
  });

  test("removes the images of the asset catalog", async () => {
    const fake = fakeHost();
    let before: string | undefined;
    const host: ServiceHost = {
      ...fake.host,
      runTool: async (command, options) => {
        if (command[0] === "/usr/bin/iconutil") {
          before = await fake.host.files.readText(`${RESOURCES}/Assets.car`);
        }
        return await fake.host.runTool(command, options);
      },
    };

    await buildNotifier(host);

    expect(before).toBeUndefined();
  });

  test("puts the app at its place", async () => {
    const fake = fakeHost();

    await buildNotifier(fake.host);

    expect(await fake.host.files.isDirectory(PATHS.app)).toBe(true);
  });

  test("makes the folder of the app readable by the owner only", async () => {
    const fake = fakeHost();

    await buildNotifier(fake.host);

    expect(fake.memory.log).toContain(`mkdir ${PATHS.folder} 700`);
  });

  test("leaves no folder of the work behind", async () => {
    const fake = fakeHost();

    await buildNotifier(fake.host);

    expect(await fake.host.files.listDirectory(PATHS.folder)).toEqual([
      "AFK Factory.app",
    ]);
  });

  test("gives the build that currentBuild gives", async () => {
    const fake = fakeHost();

    expect(await buildNotifier(fake.host)).toBe(await currentBuild(fake.host));
  });

  test("replaces the old app", async () => {
    const fake = fakeHost({
      directories: [PATHS.app],
      texts: { [`${PATHS.app}/Contents/old`]: "old" },
    });

    await buildNotifier(fake.host);

    expect(
      await fake.host.files.readText(`${PATHS.app}/Contents/old`),
    ).toBeUndefined();
  });

  test("does not write the marker", async () => {
    const fake = fakeHost();

    await buildNotifier(fake.host);

    expect(await fake.host.files.readText(PATHS.marker)).toBeUndefined();
  });

  test("clears the folder of a build of another process that was stopped", async () => {
    const fake = fakeHost({
      directories: [`${PATHS.folder}/.build-777`],
      texts: { [`${PATHS.folder}/.build-777/left-over`]: "x" },
    });

    await buildNotifier(fake.host);

    expect(
      await fake.host.files.readText(`${PATHS.folder}/.build-777/left-over`),
    ).toBeUndefined();
  });

  test("touches nothing else in the folder", async () => {
    const fake = fakeHost({
      directories: [PATHS.folder],
      texts: { [`${PATHS.folder}/other`]: "x", [PATHS.marker]: "m" },
    });

    await buildNotifier(fake.host);

    expect([
      await fake.host.files.readText(`${PATHS.folder}/other`),
      await fake.host.files.readText(PATHS.marker),
    ]).toEqual(["x", "m"]);
  });

  test("clears the folder that an earlier build left behind", async () => {
    const fake = fakeHost({
      directories: [WORK],
      texts: { [`${WORK}/left-over`]: "x" },
    });

    await buildNotifier(fake.host);

    expect(await fake.host.files.readText(`${WORK}/left-over`)).toBeUndefined();
  });

  describe("when a tool fails", () => {
    const failing = [
      ["osacompile", "/usr/bin/osacompile"],
      ["plutil convert", "plutil -convert"],
      ["plutil replace", "plutil -replace"],
      ["plutil remove", "plutil -remove"],
      ["iconutil", "/usr/bin/iconutil"],
      ["codesign", "codesign --force"],
      ["codesign verify", "codesign --verify"],
    ] as const;

    test.each(failing)(
      "says which tool and how it ended (%s)",
      async (_name, part) => {
        const fake = fakeHost({ notifierTools: { failOn: [part] } });

        expect((await rejection(buildNotifier(fake.host))).message).toMatch(
          /^(osacompile|plutil|iconutil|codesign) の終了コードは 1 です$/,
        );
      },
    );

    test.each(failing)("leaves the old app (%s)", async (_name, part) => {
      const fake = fakeHost({
        directories: [PATHS.app],
        texts: { [`${PATHS.app}/Contents/old`]: "old" },
        notifierTools: { failOn: [part] },
      });
      await buildNotifier(fake.host).catch(() => undefined);

      expect(await fake.host.files.readText(`${PATHS.app}/Contents/old`)).toBe(
        "old",
      );
    });

    test.each(failing)("leaves the marker (%s)", async (_name, part) => {
      const fake = installed({ notifierTools: { failOn: [part] } });
      await buildNotifier(fake.host).catch(() => undefined);

      expect(await fake.host.files.readText(PATHS.marker)).toBe(
        MARKER_TEXT("abc"),
      );
    });

    test.each(failing)(
      "removes the folder of the work (%s)",
      async (_name, part) => {
        const fake = fakeHost({ notifierTools: { failOn: [part] } });
        await buildNotifier(fake.host).catch(() => undefined);

        expect(await fake.host.files.isDirectory(WORK)).toBe(false);
      },
    );
  });

  test("says when a tool cannot be started", async () => {
    const fake = fakeHost({ notifierTools: { missing: ["osacompile"] } });

    expect((await rejection(buildNotifier(fake.host))).message).toBe(
      "osacompile を起動できないか、時間内に終わりませんでした",
    );
  });

  test.each([
    ["not JSON", "not json"],
    ["not an object", "[1, 2]"],
  ])("fails when Info.plist is read as %s", async (_name, plistOutput) => {
    const fake = fakeHost({ notifierTools: { plistOutput } });

    expect((await rejection(buildNotifier(fake.host))).message).toBe(
      "Info.plist を読めませんでした",
    );
  });

  test("fails before it writes anything when the checkout has no icon", async () => {
    const fake = fakeHost({ noIcon: true });
    await buildNotifier(fake.host).catch(() => undefined);

    expect(fake.memory.log).toEqual([]);
  });

  test("fails when the app cannot be put at its place", async () => {
    const fake = fakeHost();
    const host = throwing(fake.host, "rename");

    expect((await rejection(buildNotifier(host))).message).toBe("denied");
  });

  describe("when the new app cannot be put at its place", () => {
    // 新しいアプリを置く移動だけが、失敗する環境。前のアプリがある。
    async function refusing() {
      const fake = fakeHost({
        directories: [PATHS.app],
        texts: { [`${PATHS.app}/Contents/old`]: "old" },
      });
      const host: ServiceHost = {
        ...fake.host,
        files: {
          ...fake.host.files,
          rename: async (from, to) => {
            if (from === BUILT) throw new Error("denied");
            await fake.host.files.rename(from, to);
          },
        },
      };
      const error = await rejection(buildNotifier(host));
      return { fake, error };
    }

    test("fails with the reason", async () => {
      const { error } = await refusing();

      expect(error.message).toBe("denied");
    });

    test("puts the old app back", async () => {
      const { fake } = await refusing();

      expect(await fake.host.files.readText(`${PATHS.app}/Contents/old`)).toBe(
        "old",
      );
    });

    test("leaves no folder of the work", async () => {
      const { fake } = await refusing();

      expect(await fake.host.files.isDirectory(WORK)).toBe(false);
    });
  });

  test("keeps the old app until the new one is built", async () => {
    const fake = fakeHost({
      directories: [PATHS.app],
      texts: { [`${PATHS.app}/Contents/old`]: "old" },
    });
    let during: string | undefined;
    const host: ServiceHost = {
      ...fake.host,
      runTool: async (command, options) => {
        if (command[0] === "/usr/bin/codesign") {
          during = await fake.host.files.readText(`${PATHS.app}/Contents/old`);
        }
        return await fake.host.runTool(command, options);
      },
    };

    await buildNotifier(host);

    expect(during).toBe("old");
  });
});

describe("writeMarker", () => {
  test("writes the format and the build", async () => {
    const { host } = fakeHost();

    await writeMarker(host, "abc");

    expect(await host.files.readText(PATHS.marker)).toBe(MARKER_TEXT("abc"));
  });

  test("makes the marker readable by the owner only", async () => {
    const fake = fakeHost();

    await writeMarker(fake.host, "abc");

    expect(fake.memory.modes.get(PATHS.marker)).toBe(0o600);
  });
});

describe("readNotifier", () => {
  test("gives the build of the marker when the app is there", async () => {
    const { host } = installed({}, "abc");

    expect(await readNotifier(host)).toBe("abc");
  });

  test("gives nothing without the marker", async () => {
    const { host } = fakeHost({ directories: [PATHS.app] });

    expect(await readNotifier(host)).toBeUndefined();
  });

  test("gives nothing without the app", async () => {
    const { host } = fakeHost({
      texts: { [PATHS.marker]: MARKER_TEXT("abc") },
    });

    expect(await readNotifier(host)).toBeUndefined();
  });

  test.each([
    ["not JSON", "{"],
    ["an unknown format", JSON.stringify({ format: 2, build: "abc" })],
    ["no build", JSON.stringify({ format: 1 })],
    ["an empty build", JSON.stringify({ format: 1, build: "" })],
    ["a build that is not text", JSON.stringify({ format: 1, build: 1 })],
  ])("takes %s for no marker", async (_name, text) => {
    const { host } = fakeHost({
      directories: [PATHS.app],
      texts: { [PATHS.marker]: text },
    });

    expect(await readNotifier(host)).toBeUndefined();
  });

  test("throws what the file system throws", async () => {
    const { host } = installed();

    expect(
      (await rejection(readNotifier(throwing(host, "readText")))).message,
    ).toBe("denied");
  });
});

describe("launchNotifier", () => {
  test("opens a new instance of the app in the background with the arguments", async () => {
    const fake = fakeHost();

    await launchNotifier(fake.host, ["AFK Factory", "本文"], 5_000);

    expect(sentences(fake)).toEqual([
      `/usr/bin/open -n -g ${PATHS.app} --args AFK Factory 本文`,
    ]);
  });

  test("keeps the arguments apart from each other", async () => {
    const fake = fakeHost();

    await launchNotifier(fake.host, ["a b", "-c"], 5_000);

    expect(fake.toolCalls[0]?.command.slice(-2)).toEqual(["a b", "-c"]);
  });

  test("gives open the environment and the limit", async () => {
    const fake = fakeHost();

    await launchNotifier(fake.host, [], 5_000);

    expect([fake.toolCalls[0]?.env, fake.toolCalls[0]?.timeoutMs]).toEqual([
      { PATH: "/usr/bin:/bin", HOME },
      5_000,
    ]);
  });

  test("fails when open ends with a code", async () => {
    const fake = fakeHost({ notifierTools: { failOn: ["/usr/bin/open"] } });

    expect(
      (await rejection(launchNotifier(fake.host, [], 5_000))).message,
    ).toBe("open の終了コードは 1 です");
  });

  test("fails when open cannot be started", async () => {
    const fake = fakeHost({ notifierTools: { missing: ["open"] } });

    expect(
      (await rejection(launchNotifier(fake.host, [], 5_000))).message,
    ).toBe("open を起動できないか、時間内に終わりませんでした");
  });
});

describe("removeMarker", () => {
  test("removes the marker", async () => {
    const { host } = installed();
    await removeMarker(host);

    expect(await host.files.readText(PATHS.marker)).toBeUndefined();
  });

  test("keeps the app", async () => {
    const { host } = installed();
    await removeMarker(host);

    expect(await host.files.isDirectory(PATHS.app)).toBe(true);
  });

  test("does not mind a marker that is not there", async () => {
    const { host } = fakeHost();

    expect(await removeMarker(host)).toBeUndefined();
  });
});

describe("removeNotifier", () => {
  test("removes the folders that stopped builds left behind", async () => {
    const fake = installed({
      directories: [PATHS.folder, PATHS.app, `${PATHS.folder}/.build-9`],
      texts: { [`${PATHS.folder}/.build-9/x`]: "x" },
    });
    await removeNotifier(fake.host);

    expect(await fake.host.files.isDirectory(PATHS.folder)).toBe(false);
  });

  test("counts the folders that stopped builds left behind as something to remove", async () => {
    const { host } = fakeHost({
      directories: [PATHS.folder, `${PATHS.folder}/.build-9`],
    });

    expect(await removeNotifier(host)).toBe(true);
  });

  test("removes the folder that only a stopped build left behind", async () => {
    const { host } = fakeHost({
      directories: [PATHS.folder, `${PATHS.folder}/.build-9`],
    });
    await removeNotifier(host);

    expect(await host.files.isDirectory(PATHS.folder)).toBe(false);
  });

  test("touches nothing else in the folder", async () => {
    const fake = installed({
      directories: [PATHS.folder, PATHS.app, `${PATHS.folder}/.build-9`],
      texts: { [`${PATHS.folder}/other`]: "x" },
    });
    await removeNotifier(fake.host);

    expect(await fake.host.files.readText(`${PATHS.folder}/other`)).toBe("x");
  });

  test("does not take a name that only looks like a build for one", async () => {
    const fake = fakeHost({
      directories: [PATHS.folder, `${PATHS.folder}/build-9`],
    });

    expect(await removeNotifier(fake.host)).toBe(false);
  });

  test("says that it removed something", async () => {
    const { host } = installed();

    expect(await removeNotifier(host)).toBe(true);
  });

  test("removes the app", async () => {
    const { host } = installed();
    await removeNotifier(host);

    expect(await host.files.isDirectory(PATHS.app)).toBe(false);
  });

  test("removes the marker", async () => {
    const { host } = installed();
    await removeNotifier(host);

    expect(await host.files.readText(PATHS.marker)).toBeUndefined();
  });

  test("removes the marker before the app", async () => {
    const fake = installed({ directories: [PATHS.folder, PATHS.app] });
    await removeNotifier(fake.host);

    expect(fake.memory.log).toEqual([
      `remove ${PATHS.marker}`,
      `remove tree ${PATHS.app}`,
      `remove tree ${PATHS.folder}`,
    ]);
  });

  test("removes the folder when nothing else is in it", async () => {
    const fake = installed({ directories: [PATHS.folder, PATHS.app] });
    await removeNotifier(fake.host);

    expect(await fake.host.files.isDirectory(PATHS.folder)).toBe(false);
  });

  test("keeps the folder when something else is in it", async () => {
    const fake = installed({
      directories: [PATHS.folder, PATHS.app],
      texts: { [`${PATHS.folder}/other`]: "x" },
    });
    await removeNotifier(fake.host);

    expect(await fake.host.files.readText(`${PATHS.folder}/other`)).toBe("x");
  });

  test("removes a marker whose app is gone", async () => {
    const fake = fakeHost({ texts: { [PATHS.marker]: MARKER_TEXT("abc") } });

    expect(await removeNotifier(fake.host)).toBe(true);
  });

  test("removes an app that has no marker", async () => {
    const fake = fakeHost({ directories: [PATHS.app] });
    await removeNotifier(fake.host);

    expect(await fake.host.files.isDirectory(PATHS.app)).toBe(false);
  });

  test("says that it removed nothing when there is nothing", async () => {
    const { host } = fakeHost();

    expect(await removeNotifier(host)).toBe(false);
  });

  test("touches nothing when there is nothing", async () => {
    const fake = fakeHost();
    await removeNotifier(fake.host);

    expect(fake.memory.log).toEqual([]);
  });

  test("throws what the file system throws", async () => {
    const { host } = installed();

    expect(
      (await rejection(removeNotifier(throwing(host, "removeTree")))).message,
    ).toBe("denied");
  });
});
