import { describe, expect, test } from "bun:test";

import type { InstallFlags } from "@/cli/service/definition";
import {
  BUN,
  fakeHost,
  fakeSay,
  installedPlist,
  ROOT,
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
  const PLACES = {
    DATABASE_PATH: "/Users/example/t/a.db",
    AFK_FACTORY_DATA_DIR: "/Users/example/t",
  };
  const ASK = `${LAUNCHER} service install`;
  // 場所とポートが既定のサービスを入れ直すコマンド。既定の値も、省かずに書く。
  const DEFAULT_ASK = `${ASK} --database /Users/example/.local/share/afk-factory/afk-factory.db --data-dir /Users/example/.local/share/afk-factory --port 23500`;

  test("leaves a running service as it is", async () => {
    const run = await step({ ...same, launchd: RUNNING });

    expect(run.outcomes).toEqual([
      {
        state: "ok",
        text: "サービスは、入っていて、動いています。",
        next: [
          "データベース: /Users/example/.local/share/afk-factory/afk-factory.db",
          "データのフォルダ: /Users/example/.local/share/afk-factory",
        ],
      },
    ]);
  });

  test("shows the places that the service runs on", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist(PLACES) },
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.next).toEqual([
      "データベース: /Users/example/t/a.db",
      "データのフォルダ: /Users/example/t",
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

  test("ignores a PATH that is not the one of the install", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist({ PATH: "/other", LANG: "C" }) },
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.state).toBe("ok");
  });

  test("accepts the options that are the same as the installed ones", async () => {
    const run = await step(
      {
        texts: { [UNIT]: installedPlist({ ...PLACES, PORT: "23999" }) },
        launchd: RUNNING,
      },
      {
        flags: {
          database: "/Users/example/t/a.db",
          dataDir: "/Users/example/t",
          port: "23999",
        },
      },
    );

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

  test("writes nothing, whatever it finds", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist({}, "/Users/example/other") },
      launchd: RUNNING,
    });

    expect(run.memory.log).toEqual([]);
  });

  test("tells where the service points when it is another checkout", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist({}, "/Users/example/other") },
      launchd: RUNNING,
    });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "サービスは、別のチェックアウトを指しています: /Users/example/other",
        next: [
          "書き替えません。",
          "このチェックアウトに移すときは、次を実行してください。",
          "場所とポートは、入っているサービスと同じものを、全部付けてあります。",
          DEFAULT_ASK,
        ],
      },
    ]);
  });

  test("copies the places and the port of the installed service into the command", async () => {
    const run = await step({
      texts: {
        [UNIT]: installedPlist(
          { ...PLACES, PORT: "23999" },
          "/Users/example/other",
        ),
      },
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.next?.at(-1)).toBe(
      `${ASK} --database /Users/example/t/a.db --data-dir /Users/example/t --port 23999`,
    );
  });

  test("quotes a place with a space in the command", async () => {
    const run = await step({
      texts: {
        [UNIT]: installedPlist(
          {
            DATABASE_PATH: "/Users/my name/a.db",
            AFK_FACTORY_DATA_DIR: "/Users/my name",
          },
          "/Users/example/other",
        ),
      },
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.next?.at(-1)).toBe(
      `${ASK} --database '/Users/my name/a.db' --data-dir '/Users/my name' --port 23500`,
    );
  });

  test("writes the places even when they are the defaults", async () => {
    const run = await step({
      texts: {
        [UNIT]: installedPlist(
          {
            DATABASE_PATH:
              "/Users/example/.local/share/afk-factory/afk-factory.db",
            AFK_FACTORY_DATA_DIR: "/Users/example/.local/share/afk-factory",
            PORT: "23500",
          },
          "/Users/example/other",
        ),
      },
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.next?.at(-1)).toBe(DEFAULT_ASK);
  });

  test("writes a place that the installed service finds through XDG_DATA_HOME", async () => {
    const run = await step({
      texts: {
        [UNIT]: installedPlist(
          { XDG_DATA_HOME: "/Users/example/xdg" },
          "/Users/example/other",
        ),
      },
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.next?.at(-1)).toBe(
      `${ASK} --database /Users/example/xdg/afk-factory/afk-factory.db --data-dir /Users/example/xdg/afk-factory --port 23500`,
    );
  });

  test("names the option that differs from what was asked", async () => {
    const run = await step(
      { texts: { [UNIT]: installedPlist(PLACES) }, launchd: RUNNING },
      { flags: { port: "23999" } },
    );

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "入っているサービスの場所かポートが、指定と違います。",
        next: [
          "--port: 入っているのは 23500、指定は 23999",
          "書き替えません。",
          "指定どおりに入れ直すときは、次を実行してください。",
          `${ASK} --database /Users/example/t/a.db --data-dir /Users/example/t --port 23999`,
        ],
      },
    ]);
  });

  test("names the places that differ from what was asked", async () => {
    const run = await step(
      { texts: { [UNIT]: installedPlist(PLACES) }, launchd: RUNNING },
      {
        flags: {
          database: "/Users/example/u/b.db",
          dataDir: "/Users/example/u",
          port: undefined,
        },
      },
    );

    expect(run.outcomes[0]?.next?.slice(0, 2)).toEqual([
      "--database: 入っているのは /Users/example/t/a.db、指定は /Users/example/u/b.db",
      "--data-dir: 入っているのは /Users/example/t、指定は /Users/example/u",
    ]);
  });

  test("does not ask about an option that was not given", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist({ ...PLACES, PORT: "23999" }) },
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.state).toBe("ok");
  });

  test("tells that the Bun of the service is gone", async () => {
    const run = await step({ ...same, bunExecutable: false, launchd: RUNNING });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: `サービスが使う Bun が、見つかりません: ${BUN}`,
        next: [
          "書き替えません。",
          "入れ直すときは、次を実行してください。",
          "場所とポートは、入っているサービスと同じものを、全部付けてあります。",
          DEFAULT_ASK,
        ],
      },
    ]);
  });

  test("tells that the Bun of the service is not the Bun of this checkout", async () => {
    const pinned = "/Users/example/.mise/other/bun";
    const run = await step({
      ...same,
      bun: pinned,
      extraExecutables: [BUN],
      launchd: RUNNING,
    });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "サービスが使う Bun が、このチェックアウトの Bun と違います。",
        next: [
          `入っているサービス: ${BUN}`,
          `このチェックアウト: ${pinned}`,
          "書き替えません。",
          "入れ直すときは、次を実行してください。",
          "場所とポートは、入っているサービスと同じものを、全部付けてあります。",
          DEFAULT_ASK,
        ],
      },
    ]);
  });

  test("puts the installed places in the command for a Bun that changed", async () => {
    const run = await step({
      texts: { [UNIT]: installedPlist(PLACES) },
      bun: "/Users/example/.mise/other/bun",
      extraExecutables: [BUN],
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.next?.at(-1)).toBe(
      `${ASK} --database /Users/example/t/a.db --data-dir /Users/example/t --port 23500`,
    );
  });

  test("does not compare the Bun when this checkout has none", async () => {
    const run = await step({
      ...same,
      bun: undefined,
      extraExecutables: [BUN],
      launchd: RUNNING,
    });

    expect(run.outcomes[0]?.state).toBe("ok");
  });

  test("shows the definition file and does not hide the places when it cannot be read", async () => {
    const run = await step({ texts: { [UNIT]: "garbage" }, launchd: RUNNING });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "入っているサービスの定義を読めません。",
        next: [
          "書き替えません。",
          `定義のファイル: ${UNIT}`,
          "このファイルから、データベース、データのフォルダ、ポートを読み取ってください。",
          "入れ直すときは、それを --database、--data-dir、--port として渡します。",
          "渡さないと、場所が既定に戻ります。",
          `${ASK} --database <パス> --data-dir <パス> --port <ポート>`,
        ],
      },
    ]);
  });

  test("does not show a bare install when the definition cannot be read", async () => {
    const run = await step({ texts: { [UNIT]: "garbage" }, launchd: RUNNING });

    expect(run.outcomes[0]?.next).not.toContain(ASK);
  });

  test("says the places cannot be read for a service that has no definition", async () => {
    const run = await step({ launchd: RUNNING });

    expect(run.outcomes).toEqual([
      {
        state: "needs",
        text: "launchd には読み込まれていますが、定義のファイルがありません。",
        next: [
          "書き替えません。",
          "元の場所とポートは、読み取れません。",
          "afkctl service uninstall で外します。",
          "入れ直すときは、場所とポートを自分で決めて、渡してください。",
          "渡さないと、場所が既定になります。",
          `${ASK} --database <パス> --data-dir <パス> --port <ポート>`,
        ],
      },
    ]);
  });

  test("reports a refusal of an option that cannot be used", async () => {
    const run = await step(
      { ...same, launchd: RUNNING },
      { flags: { database: "relative.db", dataDir: "/Users/example/t" } },
    );

    expect(run.outcomes[0]?.text).toBe(
      "--database は絶対パスで指定してください: relative.db",
    );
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
