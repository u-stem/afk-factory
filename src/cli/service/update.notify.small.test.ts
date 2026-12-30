import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import {
  fakeSay,
  HOME,
  TOOLS_DIR,
  USER,
} from "@/cli/service/service.test-support";
import { updateService } from "@/cli/service/update";
import { parseUpdateRecord } from "@/cli/service/update-record";
import {
  fakeUpdate,
  type UpdateFakeOptions,
  WRONG_VERSION_AFTER_START,
} from "@/cli/service/update.test-support";

// 記録する更新が、サービスを止めたまま終わったときと、状態を確かめられないまま終わったときに、通知を出すこと。
// 本物の `osascript` は動かさない。偽の環境の `runTool` が、呼ばれた引数を残すだけである。

const REPORT = "/Users/example/.local/share/afk-factory/update.json";
const OSASCRIPT = "/usr/bin/osascript";
const OPEN = "/usr/bin/open";
const APP = `${HOME}/Library/Application Support/afk-factory/AFK Factory.app`;
const LEFT_STOPPED =
  "更新に失敗し、ファクトリーが止まっています。ターミナルで afktory service status を実行してください。";
const UNCONFIRMED =
  "更新の後、ファクトリーが動いているか確認できません。ターミナルで afktory service status を実行してください。";

// マイグレーションを始めた疑いで、止めたままにする失敗。
const LEFT_STOPPED_RUN: UpdateFakeOptions = {
  ...WRONG_VERSION_AFTER_START,
  backupOnNewStart: true,
};

// サービスを外せなかった失敗。状態を確かめられない。
const UNCONFIRMED_RUN: UpdateFakeOptions = { unloadFailsOn: [1] };

// 更新を動かして、通知の呼び出しと、通知を出した時点の記録を集める。
async function run(
  options: UpdateFakeOptions = {},
  report: string | null = REPORT,
) {
  const fake = fakeUpdate(options);
  const said = fakeSay();
  const outcomesWhenShown: (string | null | undefined)[] = [];
  const host: ServiceHost = {
    ...fake.host,
    runTool: async (command, toolOptions) => {
      if (command[0] === OSASCRIPT) {
        const text = await fake.host.files.readText(REPORT);
        outcomesWhenShown.push(
          text === undefined ? undefined : parseUpdateRecord(text)?.outcome,
        );
      }
      return await fake.host.runTool(command, toolOptions);
    },
  };
  const error = await updateService(
    { host, say: said.say },
    { check: false, now: false, report: report ?? undefined },
  ).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  const shown = fake.world.toolCalls.filter(
    (call) => call.command[0] === OSASCRIPT,
  );
  const opened = fake.world.toolCalls.filter(
    (call) => call.command[0] === OPEN,
  );
  const record = parseUpdateRecord(
    (await fake.host.files.readText(REPORT)) ?? "",
  );
  return { fake, said, error, shown, opened, outcomesWhenShown, record };
}

describe("the notification of an update that left the factory stopped", () => {
  test("runs osascript with the texts as arguments of a fixed script", async () => {
    const { shown } = await run(LEFT_STOPPED_RUN);

    expect(shown.map((call) => call.command)).toEqual([
      [
        OSASCRIPT,
        "-e",
        "on run argv",
        "-e",
        "display notification (item 2 of argv) with title (item 1 of argv)",
        "-e",
        "end run",
        "AFK Factory",
        LEFT_STOPPED,
      ],
    ]);
  });

  test("gives the environment nothing but the path of the system tools and the home", async () => {
    const { shown } = await run(LEFT_STOPPED_RUN);

    expect(shown[0]?.env).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/Users/example",
    });
  });

  test("passes the language of the job on to osascript", async () => {
    const { shown } = await run({
      ...LEFT_STOPPED_RUN,
      fakeOptions: {
        env: { PATH: TOOLS_DIR, HOME, USER, LANG: "ja_JP.UTF-8" },
      },
    });

    expect(shown[0]?.env).toEqual({
      PATH: "/usr/bin:/bin",
      HOME: "/Users/example",
      LANG: "ja_JP.UTF-8",
    });
  });

  test("gives osascript a short time limit", async () => {
    const { shown } = await run(LEFT_STOPPED_RUN);

    expect(shown[0]?.timeoutMs).toBe(5_000);
  });

  test("is shown after the outcome was written to the record", async () => {
    const { outcomesWhenShown } = await run(LEFT_STOPPED_RUN);

    expect(outcomesWhenShown).toEqual(["left-stopped"]);
  });

  test("is shown once when the failure that was recorded is thrown on", async () => {
    const { shown } = await run(LEFT_STOPPED_RUN);

    expect(shown).toHaveLength(1);
  });

  test("is shown when a tool throws and the rollback fails the same way", async () => {
    const { shown } = await run({ miseThrows: true });

    expect(shown.map((call) => call.command.at(-1))).toEqual([LEFT_STOPPED]);
  });

  test("is shown when a signal came after the service was stopped and the rollback failed", async () => {
    const { shown } = await run({ signalOnMise: true, rewindFails: true });

    expect(shown.map((call) => call.command.at(-1))).toEqual([LEFT_STOPPED]);
  });
});

describe("the notification of an update that left the state unconfirmed", () => {
  test("says that it cannot tell whether the factory runs", async () => {
    const { shown } = await run(UNCONFIRMED_RUN);

    expect(shown.map((call) => call.command.at(-1))).toEqual([UNCONFIRMED]);
  });

  test("is shown when the new server is still starting", async () => {
    const { shown } = await run({
      answerAfterStart: () => ({ kind: "none" }),
      backupOnNewStart: true,
    });

    expect(shown.map((call) => call.command.at(-1))).toEqual([UNCONFIRMED]);
  });

  test("is shown when the service could not be stopped", async () => {
    const { shown } = await run({
      ...LEFT_STOPPED_RUN,
      fakeOptions: {
        fail: { disable: { code: 1, stdout: "", stderr: "busy" } },
      },
    });

    expect(shown.map((call) => call.command.at(-1))).toEqual([UNCONFIRMED]);
  });
});

describe("an update that ended in another way", () => {
  test("shows nothing when it updated", async () => {
    const { shown } = await run();

    expect(shown).toEqual([]);
  });

  test("shows nothing when the checkout is already the newest", async () => {
    const { shown } = await run({ head: 2 });

    expect(shown).toEqual([]);
  });

  test("shows nothing when it refused", async () => {
    const { shown } = await run({ dirty: true });

    expect(shown).toEqual([]);
  });

  test("shows nothing when a signal came before the service was touched", async () => {
    const { shown } = await run({ signalOnFetch: true });

    expect(shown).toEqual([]);
  });

  test("shows nothing when it rolled back", async () => {
    const { shown } = await run({ bunInstallFailsOn: [1] });

    expect(shown).toEqual([]);
  });

  test("shows nothing when the service was not loaded and stays stopped", async () => {
    const { shown } = await run({ stopped: true });

    expect(shown).toEqual([]);
  });
});

describe("an update without a record", () => {
  test("shows nothing even when it left the factory stopped", async () => {
    const { shown } = await run(LEFT_STOPPED_RUN, null);

    expect(shown).toEqual([]);
  });
});

describe("a notification that cannot be shown", () => {
  const reasons = ["denied", "missing", "throws"] as const;

  test.each(reasons)(
    "keeps the failure that is thrown (%s)",
    async (notifier) => {
      const shown = await run(LEFT_STOPPED_RUN);
      const broken = await run({ ...LEFT_STOPPED_RUN, notifier });

      expect(String(broken.error)).toBe(String(shown.error));
    },
  );

  test.each(reasons)("keeps the record (%s)", async (notifier) => {
    const shown = await run(LEFT_STOPPED_RUN);
    const broken = await run({ ...LEFT_STOPPED_RUN, notifier });

    expect(broken.record?.outcome).toBe(shown.record?.outcome);
  });

  test.each(reasons)(
    "tells once on the log that it was not shown (%s)",
    async (notifier) => {
      const { said } = await run({ ...LEFT_STOPPED_RUN, notifier });

      expect(
        said.notes.filter((note) => note.startsWith("通知を出せませんでした")),
      ).toHaveLength(1);
    },
  );

  test.each(reasons)("adds nothing else to the log (%s)", async (notifier) => {
    const shown = await run(LEFT_STOPPED_RUN);
    const broken = await run({ ...LEFT_STOPPED_RUN, notifier });

    expect(broken.said.notes).toHaveLength(shown.said.notes.length + 1);
  });

  test("says nothing on the log when it was shown", async () => {
    const { said } = await run(LEFT_STOPPED_RUN);

    expect(said.notes.some((note) => note.includes("通知"))).toBe(false);
  });
});

describe("a notification with the app of the notifier", () => {
  test("opens a new instance of the app in the background with the title and the text", async () => {
    const { opened } = await run({
      ...LEFT_STOPPED_RUN,
      notifierApp: "usable",
    });

    expect(opened.map((call) => call.command)).toEqual([
      [OPEN, "-n", "-g", APP, "--args", "AFK Factory", LEFT_STOPPED],
    ]);
  });

  test("shows the text of an update that left the state unconfirmed", async () => {
    const { opened } = await run({ ...UNCONFIRMED_RUN, notifierApp: "usable" });

    expect(opened.map((call) => call.command.at(-1))).toEqual([UNCONFIRMED]);
  });

  test("does not run osascript when the app was opened", async () => {
    const { shown } = await run({ ...LEFT_STOPPED_RUN, notifierApp: "usable" });

    expect(shown).toEqual([]);
  });

  test("gives open the environment and the limit of osascript", async () => {
    const { opened } = await run({
      ...LEFT_STOPPED_RUN,
      notifierApp: "usable",
      fakeOptions: {
        env: { PATH: TOOLS_DIR, HOME, USER, LANG: "ja_JP.UTF-8" },
      },
    });

    expect([opened[0]?.env, opened[0]?.timeoutMs]).toEqual([
      { PATH: "/usr/bin:/bin", HOME, LANG: "ja_JP.UTF-8" },
      5_000,
    ]);
  });

  test("is opened after the outcome was written to the record", async () => {
    const fake = fakeUpdate({ ...LEFT_STOPPED_RUN, notifierApp: "usable" });
    const outcomes: (string | null | undefined)[] = [];
    const host: ServiceHost = {
      ...fake.host,
      runTool: async (command, toolOptions) => {
        if (command[0] === OPEN) {
          const text = await fake.host.files.readText(REPORT);
          outcomes.push(
            text === undefined ? undefined : parseUpdateRecord(text)?.outcome,
          );
        }
        return await fake.host.runTool(command, toolOptions);
      },
    };
    await updateService(
      { host, say: fakeSay().say },
      { check: false, now: false, report: REPORT },
    ).catch(() => undefined);

    expect(outcomes).toEqual(["left-stopped"]);
  });

  test.each(["denied", "missing", "throws"] as const)(
    "falls back to osascript when open fails (%s)",
    async (opener) => {
      const { shown } = await run({
        ...LEFT_STOPPED_RUN,
        notifierApp: "usable",
        opener,
      });

      expect(shown.map((call) => call.command.at(-1))).toEqual([LEFT_STOPPED]);
    },
  );

  test("falls back to osascript when the marker cannot be read", async () => {
    const { shown, opened } = await run({
      ...LEFT_STOPPED_RUN,
      notifierApp: "unreadable",
    });

    expect([opened.length, shown.length]).toEqual([0, 1]);
  });

  test("says nothing on the log when it fell back and osascript showed it", async () => {
    const { said } = await run({
      ...LEFT_STOPPED_RUN,
      notifierApp: "usable",
      opener: "denied",
    });

    expect(said.notes.some((note) => note.includes("通知"))).toBe(false);
  });

  test("tells once that it was not shown when open and osascript both fail", async () => {
    const { said } = await run({
      ...LEFT_STOPPED_RUN,
      notifierApp: "usable",
      opener: "denied",
      notifier: "denied",
    });

    expect(
      said.notes.filter((note) => note.startsWith("通知を出せませんでした")),
    ).toHaveLength(1);
  });

  test("keeps the failure that is thrown when the app cannot be opened", async () => {
    const shown = await run(LEFT_STOPPED_RUN);
    const broken = await run({
      ...LEFT_STOPPED_RUN,
      notifierApp: "usable",
      opener: "throws",
    });

    expect(String(broken.error)).toBe(String(shown.error));
  });

  test("uses osascript when there is no app", async () => {
    const { opened } = await run(LEFT_STOPPED_RUN);

    expect(opened).toEqual([]);
  });

  test("opens nothing when the update ended in another way", async () => {
    const { opened } = await run({ notifierApp: "usable" });

    expect(opened).toEqual([]);
  });
});
