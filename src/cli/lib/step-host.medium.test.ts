import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 本物の bun のプロセスを、疑似端末の中で動かして、待つ間の1行が、端末にどう見えるかを確かめる。
// 描いたコマが消えて最後の行だけが残ること、カーソルが戻ること、シグナルで終わっても戻ること、
// タイマーがプロセスの終わりを止めないことを見る。
const STEP = join(import.meta.dir, "step.ts");
const HOST = join(import.meta.dir, "step-host.ts");
const STYLE = join(import.meta.dir, "style.ts");
const folders: string[] = [];

const HIDE = "\u001b[?25l";
const SHOW = "\u001b[?25h";

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

// 動かすスクリプトの前置き。`main.ts` と同じ部品で、画面を作る。
const PRELUDE = `
import { createScreen, stepMode } from ${JSON.stringify(STEP)};
import { guardCursor, realClock } from ${JSON.stringify(HOST)};
import { createStyle } from ${JSON.stringify(STYLE)};
const style = createStyle(false, true);
const screen = createScreen({
  mode: stepMode({
    outIsTty: process.stdout.isTTY === true,
    errIsTty: process.stderr.isTTY === true,
    env: process.env,
  }),
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  width: () => 80,
  clock: realClock,
  guard: guardCursor,
  style,
  errStyle: style,
});
`;

type Driven = {
  readonly seen: string;
  readonly exited: boolean;
  readonly code: number | null;
  readonly signal: number | string | null;
};

// 疑似端末の中でスクリプトを動かす。コマが描かれたら、`afterDrawn` を呼ぶ。終わらなければ、止めて、終わらなかったことを返す。
async function drive(
  script: string,
  afterDrawn: (proc: Bun.Subprocess) => void = () => {},
): Promise<Driven> {
  const folder = await mkdtemp(join(tmpdir(), "afktory-step-"));
  folders.push(folder);
  const file = join(folder, "wait.ts");
  await writeFile(file, `${PRELUDE}${script}`);
  let seen = "";
  const proc = Bun.spawn([process.execPath, file], {
    env: { PATH: process.env["PATH"] ?? "", TERM: "xterm" },
    terminal: {
      data: (_terminal, data) => {
        seen += new TextDecoder().decode(data);
      },
    },
  });
  const deadline = Date.now() + 10_000;
  while (
    !seen.includes("待っています") &&
    proc.exitCode === null &&
    Date.now() < deadline
  ) {
    await Bun.sleep(20);
  }
  afterDrawn(proc);
  const limit = Symbol("limit");
  const result = await Promise.race([
    proc.exited,
    Bun.sleep(5_000).then(() => limit),
  ]);
  const exited = result !== limit;
  if (!exited) proc.kill("SIGKILL");
  proc.terminal?.close();
  return { seen, exited, code: proc.exitCode, signal: proc.signalCode };
}

const WAIT_THEN_DONE = `
const step = screen.step("待っています");
await Bun.sleep(1200);
step.done("待ちました");
`;

// 終わらせず、長く待つ。シグナルで終わらせる。
const WAIT_FOREVER = `
screen.step("待っています");
await Bun.sleep(60_000);
`;

describe("a step on a terminal", () => {
  test("keeps only the last line and brings the cursor back", async () => {
    const { seen, code } = await drive(WAIT_THEN_DONE);

    expect([
      code,
      seen.includes(HIDE),
      seen.lastIndexOf(SHOW) > seen.indexOf(HIDE),
      /✓ 待ちました {2}\d\.\d秒\r?\n$/.test(seen.replaceAll(SHOW, "")),
    ]).toEqual([0, true, true, true]);
  }, 30_000);

  test("brings the cursor back and ends with SIGINT on Ctrl-C", async () => {
    const { seen, exited, signal } = await drive(WAIT_FOREVER, (proc) =>
      proc.terminal?.write("\u0003"),
    );

    expect([exited, signal, seen.endsWith(SHOW)]).toEqual([
      true,
      "SIGINT",
      true,
    ]);
  }, 30_000);

  test.each(["SIGTERM", "SIGHUP"] as const)(
    "brings the cursor back and ends with %s",
    async (name) => {
      const { seen, exited, signal } = await drive(WAIT_FOREVER, (proc) =>
        proc.kill(name),
      );

      expect([exited, signal, seen.endsWith(SHOW)]).toEqual([true, name, true]);
    },
    30_000,
  );

  test("brings the cursor back when the process just ends", async () => {
    const { seen, code } = await drive(`
screen.step("待っています");
await Bun.sleep(400);
`);

    expect([code, seen.endsWith(SHOW)]).toEqual([0, true]);
  }, 30_000);

  test("does not end the process when something else handles the signal", async () => {
    const { seen, code } = await drive(
      `
let received = false;
process.on("SIGINT", () => { received = true; });
const step = screen.step("待っています");
while (!received) await Bun.sleep(20);
await Bun.sleep(100);
step.clear();
process.stdout.write("STILL\\n");
`,
      (proc) => proc.terminal?.write("\u0003"),
    );

    expect([code, seen.includes("STILL"), seen.includes(SHOW)]).toEqual([
      0,
      true,
      true,
    ]);
  }, 30_000);

  test("does not keep the process alive with its timer", async () => {
    const { exited } = await drive(`
screen.step("待っています");
`);

    expect(exited).toBe(true);
  }, 30_000);
});
