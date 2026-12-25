import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import { FACTORY_BUSY, fakeSay } from "@/cli/service/service.test-support";
import { updateService } from "@/cli/service/update";
import {
  fakeUpdate,
  sha,
  type UpdateFakeOptions,
  WRONG_VERSION_AFTER_START,
} from "@/cli/service/update.test-support";

// 更新が、終わった時刻(`last-update.json`)を残すこと。端末の更新と、記録する更新(裏の job)の両方。

const FOLDER = "/Users/example/.local/share/afk-factory";
const LAST_UPDATE = `${FOLDER}/last-update.json`;
const REPORT = `${FOLDER}/update.json`;

const WAYS: readonly [string, string | undefined][] = [
  ["from the terminal", undefined],
  ["with a report", REPORT],
];

type Written = { readonly at: string; readonly calls: number };

// 更新を動かして、書かれた時刻を、書かれた順に集める。時計は、読むたびに1秒進む。
// `calls` は、書いた時までに、launchd へ頼んだ操作の数。
async function updated(
  options: UpdateFakeOptions,
  report: string | undefined,
  writable = true,
) {
  const fake = fakeUpdate(options);
  const said = fakeSay();
  const writes: Written[] = [];
  const modes: number[] = [];
  let nowMs = Date.UTC(2026, 11, 25, 3, 20, 0);
  const host: ServiceHost = {
    ...fake.host,
    now: () => {
      nowMs += 1000;
      return nowMs;
    },
    files: {
      ...fake.host.files,
      writeText: async (path, text, mode) => {
        if (path === LAST_UPDATE) {
          if (!writable) throw new Error("read-only file system");
          const calls = fake.launchd.calls.filter((call) =>
            call.startsWith("boot"),
          ).length;
          writes.push({ at: JSON.parse(text).at, calls });
          modes.push(mode);
        }
        await fake.host.files.writeText(path, text, mode);
      },
    },
  };
  const error = await updateService(
    { host, say: said.say },
    { check: false, now: false, report },
  ).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  return { fake, said, writes, modes, error };
}

describe.each(WAYS)("the time of the last update %s", (_way, report) => {
  test("is written before the service is unloaded, and again at the end", async () => {
    const run = await updated({}, report);

    expect(run.writes.map((write) => write.calls > 0)).toEqual([false, true]);
    expect((run.writes[1]?.at ?? "") > (run.writes[0]?.at ?? "")).toBe(true);
  });

  test("is readable by the owner only", async () => {
    const run = await updated({}, report);

    expect(run.modes).toEqual([0o600, 0o600]);
  });

  test.each<[string, UpdateFakeOptions]>([
    ["went back to the old version", { bunInstallFailsOn: [1] }],
    [
      "was left stopped",
      { ...WRONG_VERSION_AFTER_START, backupOnNewStart: true },
    ],
    ["could not unload the service", { unloadFailsOn: [1] }],
  ])("is written twice for an update that %s", async (_name, options) => {
    const run = await updated(options, report);

    expect([run.error instanceof Error, run.writes.length]).toEqual([true, 2]);
  });

  test.each<[string, UpdateFakeOptions]>([
    ["was refused for local changes", { dirty: true }],
    ["was refused for a run in progress", { server: FACTORY_BUSY }],
    ["found nothing newer", { head: 2 }],
  ])("is not written for an update that %s", async (_name, options) => {
    const run = await updated(options, report);

    expect(run.writes).toEqual([]);
  });

  test("does not stop the update when it cannot be written, and is told once", async () => {
    const run = await updated({}, report, false);

    expect([run.error, run.fake.world.state.head, run.said.notes]).toEqual([
      undefined,
      sha(2),
      [
        `更新の時刻を書けませんでした: ${LAST_UPDATE}（Error: read-only file system）`,
      ],
    ]);
  });
});
