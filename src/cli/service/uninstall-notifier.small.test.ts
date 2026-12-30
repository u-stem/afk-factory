import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import { notifierPaths } from "@/cli/service/notifier-app";
import { rejection } from "@/cli/service/rejection.test-support";
import { uninstallService } from "@/cli/service/service";
import {
  FACTORY_BUSY,
  fakeHost,
  fakeSay,
  HOME,
  installedPlist,
  UNIT,
} from "@/cli/service/service.test-support";

// `afktory service uninstall` が、通知のアプリと印を、どう扱うか。

const PATHS = notifierPaths(HOME);
const MARKER_TEXT = `${JSON.stringify({ format: 1, build: "abc" })}\n`;
const REMOVED = "通知のアプリを消しました。";

type Setup = {
  readonly host?: Parameters<typeof fakeHost>[0];
  /** サービスが入っているか。既定は入っている。 */
  readonly service?: boolean;
  /** 通知のアプリと印があるか。既定はある。 */
  readonly notifier?: boolean;
  /** 消すのに失敗する操作。 */
  readonly failing?: "removeTree" | "remove";
  /** 失敗で投げる値。 */
  readonly thrown?: unknown;
};

function uninstall(setup: Setup = {}, now = false) {
  const installed = setup.service !== false;
  const fake = fakeHost({
    ...(installed
      ? { launchd: { loaded: true, running: true }, server: FACTORY_BUSY }
      : {}),
    ...setup.host,
    directories: [
      ...(setup.notifier === false ? [] : [PATHS.folder, PATHS.app]),
      ...(setup.host?.directories ?? []),
    ],
    texts: {
      ...(installed ? { [UNIT]: installedPlist() } : {}),
      ...(setup.notifier === false ? {} : { [PATHS.marker]: MARKER_TEXT }),
      ...setup.host?.texts,
    },
  });
  const failing = setup.failing;
  const host: ServiceHost =
    failing === undefined
      ? fake.host
      : {
          ...fake.host,
          files: {
            ...fake.host.files,
            [failing]: async (path: string) => {
              if (path === PATHS.app || path === PATHS.marker) {
                throw setup.thrown ?? new Error("denied");
              }
              await fake.host.files[failing](path);
            },
          },
        };
  const said = fakeSay();
  const result = uninstallService({ host, say: said.say }, { now });
  return { ...fake, host, ...said, result };
}

describe("uninstallService and the notifier app", () => {
  test("removes the app", async () => {
    const run = uninstall({}, true);
    await run.result;

    expect(await run.host.files.isDirectory(PATHS.app)).toBe(false);
  });

  test("removes the marker", async () => {
    const run = uninstall({}, true);
    await run.result;

    expect(await run.host.files.readText(PATHS.marker)).toBeUndefined();
  });

  test("tells it in one line after the lines of the service", async () => {
    const run = uninstall({}, true);
    await run.result;

    expect(run.out.at(-1)).toBe(REMOVED);
  });

  test("tells it once", async () => {
    const run = uninstall({}, true);
    await run.result;

    expect(run.out.filter((line) => line === REMOVED)).toHaveLength(1);
  });

  test("removes the app after the service was taken off", async () => {
    const run = uninstall({}, true);
    await run.result;

    expect(run.events.indexOf("remove tree")).toBeGreaterThan(
      run.events.indexOf("remove"),
    );
  });

  test("removes the app of a machine where the service is not installed", async () => {
    const run = uninstall({ service: false });
    await run.result;

    expect(run.out).toEqual(["サービスは、入っていません。", REMOVED]);
  });

  test("says nothing about the app when it was never made", async () => {
    const run = uninstall({ notifier: false }, true);
    await run.result;

    expect(run.out.some((line) => line.includes("通知"))).toBe(false);
  });

  test("says nothing about the app when there is nothing at all", async () => {
    const run = uninstall({ service: false, notifier: false });
    await run.result;

    expect(run.out).toEqual(["サービスは、入っていません。"]);
  });

  test("keeps the app when the uninstall is refused", async () => {
    const run = uninstall({});
    await rejection(run.result);

    expect(await run.host.files.isDirectory(PATHS.app)).toBe(true);
  });
});

describe("uninstallService when the app cannot be removed", () => {
  test("still takes the service off", async () => {
    const run = uninstall({ failing: "removeTree" }, true);
    await run.result;

    expect(run.memory.texts.has(UNIT)).toBe(false);
  });

  test("tells the reason in one line", async () => {
    const run = uninstall({ failing: "removeTree" }, true);
    await run.result;

    expect(run.notes).toEqual([
      "通知のアプリを消せませんでした: Error: denied",
    ]);
  });

  test("does not say that it removed the app", async () => {
    const run = uninstall({ failing: "removeTree" }, true);
    await run.result;

    expect(run.out).not.toContain(REMOVED);
  });

  test("tells it in one line even when the service is not installed", async () => {
    const run = uninstall({ service: false, failing: "removeTree" });
    await run.result;

    expect(run.notes).toEqual([
      "通知のアプリを消せませんでした: Error: denied",
    ]);
  });

  test("tells a thing that was thrown but has a line break", async () => {
    const run = uninstall({ failing: "remove", thrown: "a\nb" }, true);
    await run.result;

    expect(run.notes).toEqual(["通知のアプリを消せませんでした: a b"]);
  });
});
