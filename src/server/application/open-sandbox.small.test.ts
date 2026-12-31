import { describe, expect, test } from "bun:test";

import {
  createOpenSandbox,
  type SandboxRequest,
} from "@/server/application/open-sandbox";
import type {
  SandboxOutcome,
  SandboxSpec,
} from "@/server/application/ports/run-sandbox";
import { sandboxNameOf } from "@/server/domain/run-place";

const NOW = new Date("2026-12-30T09:00:00.000Z");
const BUSY: SandboxOutcome = { ok: false, reason: "refused", output: "busy" };

type World = {
  /** 作業のフォルダを持つ実行の ID。省くと、自分である。 */
  owner?: string;
  mode?: SandboxRequest["mode"];
  /** 今ある VM の名前。null なら、一覧を読めない。 */
  existing?: readonly string[] | null;
  /** 残っている VM が、書けるように見せているフォルダ。省くと、今の版が見せるものである。 */
  writable?: readonly string[];
  /** 失敗する操作の名前。 */
  fails?: string;
  authorMissing?: boolean;
  /** 残っている VM が、準備の途中で止まったものか。 */
  unprepared?: boolean;
  /** 自分の実行の場所だけ、作れないか。 */
  ownFolderFails?: boolean;
  /** ひな形を用意する間に、止める合図が出るか。 */
  aborts?: boolean;
};

async function open(world: World = {}) {
  const calls: string[] = [];
  let sharing = 2;
  const controller = new AbortController();
  const specs: SandboxSpec[] = [];
  const step = async (name: string, ...rest: readonly string[]) => {
    calls.push([name, ...rest].join(" "));
    return world.fails === name ? BUSY : ({ ok: true } as const);
  };
  const { existing = [], owner = "run-2" } = world;
  const openSandbox = createOpenSandbox({
    sandbox: {
      list: async () =>
        existing === null
          ? undefined
          : existing.map((name) => ({
              name,
              running: true,
              cpus: 2,
              memoryMib: 2048,
              createdAt: NOW,
              writable:
                world.writable ??
                ["worktree", "clone.git", "out"].map(
                  (folder) => `/runs/${owner}/${folder}`,
                ),
            })),
      create: (spec) => {
        specs.push(spec);
        return step("create", spec.name);
      },
      start: (name) => step("start", name),
      stop: (name) => step("stop", name),
      remove: (name) => step("remove", name),
      mount: (name, { path, readOnly }) =>
        step("mount", name, path, String(readOnly)),
    },
    templates: {
      prepare: async () => {
        // ひな形を作る間に、人が台数の設定を変えたことにする。VM の大きさには効かない。
        sharing = 4;
        const outcome = await step("template");
        if (world.aborts === true) controller.abort();
        return outcome.ok
          ? { ok: true, template: "afktory:1" }
          : { ok: false, reason: "refused", output: "busy" };
      },
    },
    records: {
      add: (ownerId, { at, sharedBy }) =>
        calls.push(`record ${ownerId} ${at.getTime()} ${sharedBy}`),
      markPrepared: (ownerId) => calls.push(`prepared ${ownerId}`),
      isPrepared: () => world.unprepared !== true,
    },
    turn: async (name, task) => {
      calls.push(`turn ${name}`);
      return task();
    },
    commands: {
      run: async (cwd, _command, _timeoutMs, _signal, { place, env }) => {
        const outcome = await step(
          "author",
          cwd,
          JSON.stringify(place),
          Object.values(env ?? {}).join(","),
        );
        return outcome.ok
          ? { ok: true, output: "" }
          : { ok: false, output: "no git" };
      },
    },
    git: {
      readIdentity: async () => {
        if (world.authorMissing === true) throw new Error("no author");
        return { name: "Someone", email: "someone@example.com" };
      },
    },
    folders: {
      create: async (runId) => {
        calls.push(`folder ${runId}`);
        if (world.ownFolderFails === true && runId === "run-2") {
          throw new Error("ENOSPC");
        }
        return `/runs/${runId}`;
      },
    },
    dirs: { runs: "/runs" },
    clock: { now: () => NOW },
    sharedBy: () => sharing,
    sizeOf: (sharedBy) => ({ cpus: 5, memoryMib: 16_384 / sharedBy }),
    hostPort: () => 23500,
  });
  const opened = await openSandbox({
    run: {
      id: "run-2",
      originRunId: null,
      continuesRunId: world.owner ?? null,
      repository: "acme/web",
    },
    mode: world.mode ?? "new",
    signal: controller.signal,
  });
  return { opened, calls: calls.slice(1), all: calls, specs };
}

const OWN = sandboxNameOf("run-2");
const OWNERS = sandboxNameOf("run-1");

describe("createOpenSandbox making a sandbox", () => {
  // 作った後に落ちると、使われない VM が残るため。
  test("makes no sandbox when the folder of the run cannot be made", async () => {
    const { opened, calls } = await open({
      owner: "run-1",
      ownFolderFails: true,
    });

    expect([opened, calls]).toEqual([
      { ok: false, detail: "Error: ENOSPC" },
      ["folder run-2"],
    ]);
  });

  // 控えを先に書くのは、作る途中でサーバーが終わっても、残った VM を見つけるため。
  test("removes what is left, writes it down, and makes it with an author", async () => {
    const { opened, calls } = await open({ existing: [OWN] });

    expect(opened).toMatchObject({
      ok: true,
      place: { kind: "sandbox", name: OWN },
      needsSetup: true,
    });
    expect(calls).toEqual([
      `remove ${OWN}`,
      `record run-2 ${NOW.getTime()} 2`,
      "template",
      "folder run-2",
      `create ${OWN}`,
      `author /runs/run-2/worktree {"kind":"sandbox","name":"${OWN}"} Someone,someone@example.com`,
    ]);
  });

  // Mac で動くファクトリーとエージェントが使うファイルを、差し替えさせないため。
  test("shows only the folder of the run, lets it write only where it must, and opens only the port of the factory", async () => {
    expect((await open()).specs).toEqual([
      {
        name: OWN,
        mounts: [
          { path: "/runs/run-2/worktree", readOnly: false },
          { path: "/runs/run-2/clone.git", readOnly: false },
          { path: "/runs/run-2/out", readOnly: false },
          { path: "/runs/run-2", readOnly: true },
        ],
        cpus: 5,
        memoryMib: 8192,
        template: "afktory:1",
        hostPort: 23500,
      },
    ]);
  });

  test("waits for the turn of the sandbox first", async () => {
    expect((await open({ owner: "run-1" })).all[0]).toBe(`turn ${OWNERS}`);
  });

  test("makes one when none is left to reuse", async () => {
    const { opened } = await open({ mode: "reuse" });

    expect(opened).toMatchObject({ ok: true, needsSetup: true });
  });

  test.each([
    ["remove", "refused: busy"],
    ["template", "refused: busy"],
    ["create", "refused: busy"],
    ["author", "no git"],
  ])("tells why when it fails to %s", async (fails, detail) => {
    expect((await open({ fails })).opened).toEqual({ ok: false, detail });
  });

  // 作者か、自分の場所のない VM を、次に開く実行に使わせないため。
  test.each(["author", "mount"])(
    "leaves no half made sandbox when it fails to %s",
    async (fails) => {
      const { calls } = await open({ mode: "reuse", owner: "run-1", fails });

      expect(calls.at(-1)).toBe(`remove ${OWNERS}`);
    },
  );

  test("makes nothing more after it was told to stop", async () => {
    const { opened, calls } = await open({ aborts: true });

    expect([opened, calls.some((call) => call.startsWith("create"))]).toEqual([
      { ok: false, detail: "stopped before the sandbox was made" },
      false,
    ]);
  });

  test("writes down that the preparation has ended when it is told", async () => {
    const { opened, all } = await open();

    if (opened.ok) opened.markPrepared();

    expect(all.at(-1)).toBe("prepared run-2");
  });

  // 作者がないと、エージェントのコミットが、終わりになって失敗する。
  test("makes nothing without an author of the commits", async () => {
    const { opened, calls } = await open({ authorMissing: true });

    expect([opened, calls]).toEqual([
      { ok: false, detail: "Error: no author" },
      [],
    ]);
  });
});

describe("createOpenSandbox with a sandbox that is left", () => {
  // サーバーが強制終了した後は、前のコマンドが中で動き続けているため。
  test.each(["reuse", "resume"] as const)(
    "stops it before it starts it again (%s)",
    async (mode) => {
      const { opened, calls } = await open({ mode, existing: [OWN] });

      expect(opened).toMatchObject({
        ok: true,
        place: { kind: "sandbox", name: OWN },
        needsSetup: false,
      });
      expect(calls).toEqual([`stop ${OWN}`, `start ${OWN}`]);
    },
  );

  test("makes one anew when the preparation of the left one did not end", async () => {
    const { opened, calls } = await open({
      mode: "reuse",
      existing: [OWN],
      unprepared: true,
    });

    expect([opened.ok && opened.needsSetup, calls[0]]).toEqual([
      true,
      `remove ${OWN}`,
    ]);
  });

  // 会話の記録が中にあるので、作り直せない。準備のコマンドだけを、もう1度流させる。
  test("keeps the left one for a session, and asks for the setup that did not end", async () => {
    const { opened, calls } = await open({
      mode: "resume",
      existing: [OWN],
      unprepared: true,
    });

    expect([opened.ok && opened.needsSetup, calls]).toEqual([
      true,
      [`stop ${OWN}`, `start ${OWN}`],
    ]);
  });

  test("shows the folder of a run that continues another one", async () => {
    const { opened, calls } = await open({
      mode: "reuse",
      owner: "run-1",
      existing: [OWNERS],
    });

    expect(opened).toMatchObject({
      ok: true,
      place: { kind: "sandbox", name: OWNERS },
      needsSetup: false,
    });
    expect(calls).toEqual([
      "folder run-2",
      `stop ${OWNERS}`,
      `start ${OWNERS}`,
      `mount ${OWNERS} /runs/run-2 true`,
    ]);
  });

  // 会話の記録は、その VM の中にしかない。
  test("does not make another one to resume a session", async () => {
    const { opened, calls } = await open({ mode: "resume" });

    expect([opened, calls]).toEqual([
      {
        ok: false,
        detail: `the sandbox ${OWN} is gone or was made by an older version, so the session in it cannot continue`,
      },
      [],
    ]);
  });

  // 前の版は、実行の場所のすべてを書かせた。
  describe("when it may write to more than it must", () => {
    const WHOLE = { existing: [OWN], writable: ["/runs/run-2"] };

    test("makes one anew", async () => {
      const { opened, calls } = await open({ ...WHOLE, mode: "reuse" });

      expect([opened.ok && opened.needsSetup, calls[0]]).toEqual([
        true,
        `remove ${OWN}`,
      ]);
    });

    test("does not resume a session in it", async () => {
      const { opened, calls } = await open({ ...WHOLE, mode: "resume" });

      expect([opened.ok, calls]).toEqual([false, []]);
    });
  });

  test("makes one anew when the one that is left shows no folder", async () => {
    const { calls } = await open({
      existing: [OWN],
      writable: [],
      mode: "reuse",
    });

    expect(calls[0]).toBe(`remove ${OWN}`);
  });

  test("does nothing when the sandboxes cannot be listed", async () => {
    const { opened, calls } = await open({ existing: null });

    expect([opened, calls]).toEqual([
      { ok: false, detail: "the list of sandboxes could not be read" },
      [],
    ]);
  });

  // 続ける会話の記録と、サービスのデータは、その VM の中にしかない。
  test.each(["stop", "start", "mount"])(
    "tells why when it fails to %s, and keeps the sandbox",
    async (fails) => {
      const { opened, calls } = await open({
        mode: "reuse",
        owner: "run-1",
        existing: [OWNERS],
        fails,
      });

      expect([
        opened,
        calls.filter((call) => call.startsWith("remove")),
      ]).toEqual([{ ok: false, detail: "refused: busy" }, []]);
    },
  );
});
