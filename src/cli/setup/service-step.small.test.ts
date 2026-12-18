import { describe, expect, test } from "bun:test";

import type { InstallFlags } from "@/cli/service/definition";
import {
  fakeHost,
  fakeSay,
  installedPlist,
  ROOT,
  TOOLS_DIR,
  UNIT,
} from "@/cli/service/service.test-support";
import type { Outcome, Reporter } from "@/cli/setup/outcome";
import { checkService } from "@/cli/setup/service-step";

const LAUNCHER = `${ROOT}/bin/afkctl`;
const NO_FLAGS: InstallFlags = {
  database: undefined,
  dataDir: undefined,
  port: undefined,
};
// 既定の偽の環境の PATH。`installedPlist` が書く PATH と同じで、定義が同じになる。
const PATH = `${TOOLS_DIR}:/usr/bin:/bin`;

// 結果と途中の行を集める。
function collect() {
  const outcomes: Outcome[] = [];
  const lines: string[] = [];
  const report: Reporter = {
    outcome: (outcome) => outcomes.push(outcome),
    line: (text) => lines.push(text),
  };
  return { report, outcomes, lines };
}

async function step(
  options: Parameters<typeof fakeHost>[0] = {},
  step: { check?: boolean; flags?: Partial<InstallFlags> } = {},
) {
  const fake = fakeHost(options);
  const said = fakeSay();
  const collected = collect();
  await checkService(
    { host: fake.host, say: said.say },
    { flags: { ...NO_FLAGS, ...step.flags }, check: step.check ?? false },
    collected.report,
  );
  return { ...fake, ...said, ...collected };
}

const RUNNING = { loaded: true, running: true } as const;

describe("checkService when the service is not installed", () => {
  test("installs it", async () => {
    const run = await step();

    expect(run.memory.texts.get(UNIT)).toContain("<string>production</string>");
  });

  test("says it installed and started the service", async () => {
    const run = await step();

    expect(run.outcomes).toEqual([
      { state: "done", text: "サービスを入れて、起こしました。" },
    ]);
  });

  test("says what it does before the output of the install", async () => {
    const run = await step();

    expect(run.lines).toEqual([
      "  サービスを入れます（afkctl service install と同じ処理です）。",
    ]);
  });

  test("shows the output of the install, indented", async () => {
    const run = await step();

    expect(run.out.slice(0, 2)).toEqual([
      "    サービスを入れました",
      `      定義: ${UNIT}`,
    ]);
  });

  test("indents the notes of the install too", async () => {
    const run = await step();

    expect(run.notes).toEqual([
      "    PATH や Bun の場所が変わったら、afkctl service install をもう一度実行してください。",
    ]);
  });

  test("warns once about a tool that is not needed, from the install", async () => {
    const run = await step({ missingTools: ["gitleaks"] });

    expect(run.notes[0]).toBe(
      "    gitleaks が PATH にありません。なくても動きますが、一部の機能が働きません。",
    );
  });

  test("does not warn about it when it only checks", async () => {
    const run = await step({ missingTools: ["gitleaks"] }, { check: true });

    expect(run.notes).toEqual([]);
  });

  test("passes the options to the install", async () => {
    const run = await step({}, { flags: { port: "23999" } });

    expect(run.memory.texts.get(UNIT)).toContain("<string>23999</string>");
  });

  test("changes nothing when it only checks", async () => {
    const run = await step({}, { check: true });

    expect([run.memory.log, run.launchd.calls]).toEqual([
      [],
      ["print gui/501/afk-factory.server"],
    ]);
  });

  test("says that it is not installed when it only checks", async () => {
    const run = await step({}, { check: true });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "サービスが、入っていません。",
        next: [`${LAUNCHER} setup で入れます。`],
      },
    ]);
  });

  test("says the service does not run when it started but does not answer as running", async () => {
    const run = await step({ launchd: { breakPrintAfterStart: true } });

    expect(run.outcomes[0]).toMatchObject({
      state: "needs",
      text: expect.stringContaining("launchctl"),
    });
  });

  test("says it could not confirm that the service runs after the install", async () => {
    const fake = fakeHost();
    const said = fakeSay();
    const collected = collect();
    const real = fake.host.backend;
    if (real === undefined) throw new Error("the fake host has a backend");
    // 入れた後の問い合わせは、読み込まれているが、動いていない、と答える。
    const host = {
      ...fake.host,
      backend: {
        ...real,
        inspect: async () =>
          fake.launchd.state.started
            ? {
                loaded: true as const,
                running: false,
                pid: undefined,
                runs: undefined,
                lastExit: undefined,
              }
            : real.inspect(),
      },
    };

    await checkService(
      { host, say: said.say },
      { flags: NO_FLAGS, check: false },
      collected.report,
    );

    expect(collected.outcomes).toEqual([
      {
        state: "needs",
        text: "サービスを入れましたが、動いていることを確かめられません。",
        next: ["afkctl service logs で、起動のようすを確かめてください。"],
      },
    ]);
  });

  test("reports a refusal of the install as a thing to do", async () => {
    const run = await step({ missingTools: ["gh"] });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "gh が PATH に見つかりません。",
        next: [
          "サーバーは、これらを PATH から探して動かします。インストールした PATH のシェルで、もう一度実行してください。",
        ],
      },
    ]);
  });

  test("writes nothing when a check of the install refuses", async () => {
    const run = await step({ missingTools: ["gh"] });

    expect(run.memory.log).toEqual([]);
  });

  test("reports a refusal without a hint as a line only", async () => {
    const run = await step({ entryExists: false });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: `サーバーの入口がありません: ${ROOT}/src/server/main.ts`,
        next: [],
      },
    ]);
  });

  test("reports a failure of launchctl as a thing to do", async () => {
    const run = await step({ launchd: { printBroken: true } });

    expect(run.outcomes[0]?.state).toBe("needs");
  });

  test("does not hide a failure that is not a refusal", async () => {
    const fake = fakeHost();
    const real = fake.host.backend;
    if (real === undefined) throw new Error("the fake host has a backend");
    const host = {
      ...fake.host,
      backend: {
        ...real,
        inspect: async () => {
          throw new TypeError("bug");
        },
      },
    };

    const result = checkService(
      { host, say: fakeSay().say },
      { flags: NO_FLAGS, check: false },
      collect().report,
    );

    expect(await result.catch((error: unknown) => error)).toBeInstanceOf(
      TypeError,
    );
  });
});

describe("checkService when the service is installed", () => {
  const same = { texts: { [UNIT]: installedPlist() } };

  test("leaves a running service as it is", async () => {
    const run = await step({ ...same, launchd: RUNNING });

    expect(run.outcomes).toEqual([
      { state: "ok", text: "サービスは、入っていて、動いています。" },
    ]);
  });

  test("does not touch launchd or the files of a running service", async () => {
    const run = await step({ ...same, launchd: RUNNING });

    expect([run.memory.log, run.launchd.calls]).toEqual([
      [],
      ["print gui/501/afk-factory.server"],
    ]);
  });

  test("leaves it as it is when it only checks", async () => {
    const run = await step({ ...same, launchd: RUNNING }, { check: true });

    expect(run.outcomes[0]?.state).toBe("ok");
  });

  test("tells how to start a service that stopped", async () => {
    const run = await step({
      ...same,
      launchd: { loaded: true, running: false },
    });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "サービスは、入っていますが、止まっています。",
        next: [
          "afkctl service start で起こせます。",
          "起こしても止まるときは、afkctl service logs で、理由を確かめてください。",
        ],
      },
    ]);
  });

  test("does not start a service that stopped", async () => {
    const run = await step({
      ...same,
      launchd: { loaded: true, running: false },
    });

    expect(run.launchd.calls).toEqual(["print gui/501/afk-factory.server"]);
  });

  test("says it could not read whether the service runs", async () => {
    const run = await step({
      ...same,
      launchd: { loaded: true, unreadable: true },
    });

    expect(run.outcomes[0]?.text).toBe(
      "サービスは入っていますが、動いているかを読めませんでした。",
    );
  });

  test("tells how to start a definition that is not loaded", async () => {
    const run = await step({ ...same });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "サービスの定義はありますが、読み込まれていません。",
        next: ["afkctl service start で起こせます。"],
      },
    ]);
  });

  test("does not rewrite a definition that differs", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist({ PATH: "/other" }) },
      launchd: RUNNING,
    });

    expect(run.memory.log).toEqual([]);
  });

  test("tells how to install again when the shell differs", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist({ PATH: "/other" }) },
      launchd: RUNNING,
    });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "入っているサービスの定義が、今のシェルと設定で作る定義と違います。",
        next: [
          "書き替えません。",
          `PATH や Bun の場所が変わったときは、入れ直してください: ${LAUNCHER} service install`,
        ],
      },
    ]);
  });

  test("tells where the service points when it is another checkout", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist({ PATH }, "/Users/example/other") },
      launchd: RUNNING,
    });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "サービスは、別のチェックアウトを指しています: /Users/example/other",
        next: [
          "書き替えません。",
          `このチェックアウトに移すときは、実行してください: ${LAUNCHER} service install`,
        ],
      },
    ]);
  });

  test("tells how to rewrite a definition that cannot be read", async () => {
    const run = await step({ texts: { [UNIT]: "garbage" }, launchd: RUNNING });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "入っているサービスの定義を読めません。",
        next: [
          "書き替えません。",
          `書き直すときは、実行してください: ${LAUNCHER} service install`,
        ],
      },
    ]);
  });

  test("tells how to remove a service that has no definition", async () => {
    const run = await step({ launchd: RUNNING });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "launchd には読み込まれていますが、定義のファイルがありません。",
        next: [
          "書き替えません。",
          "afkctl service uninstall で外してから、もう一度実行してください。",
        ],
      },
    ]);
  });
});

describe("checkService off macOS", () => {
  test("skips the service and tells how to start the server", async () => {
    const run = await step({ supported: false });

    expect(run.outcomes).toEqual([
      {
        state: "skipped",
        text: "サービスは、macOS だけが対象です。この環境では、入れません。",
        next: [
          "サーバーは、リポジトリで bun start を実行して起動してください。",
        ],
      },
    ]);
  });
});
