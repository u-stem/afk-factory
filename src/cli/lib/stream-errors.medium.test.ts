import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 本物の bun のプロセスを、疑似端末の中で、`main.ts` と同じ形で動かす。
// 更新のように、終わらせてはならない操作が動いている間に、端末を閉じる。
// コマが描かれ、行が書かれ続けるが、書き込みは失敗する。それでも、プロセスは、残りの仕事を終えなければならない。
const STEP = join(import.meta.dir, "step.ts");
const HOST = join(import.meta.dir, "step-host.ts");
const STYLE = join(import.meta.dir, "style.ts");
const ERRORS = join(import.meta.dir, "stream-errors.ts");
const GUARD = join(import.meta.dir, "..", "service", "signal-guard.ts");
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

// 見張りを掛けて、コマを描き、その間に、仕事を5回する。仕事は、ファイルに書いて残す。
const SCRIPT = `
import { appendFileSync } from "node:fs";
import { createScreen, stepMode } from ${JSON.stringify(STEP)};
import { guardCursor, realClock } from ${JSON.stringify(HOST)};
import { createStyle } from ${JSON.stringify(STYLE)};
import { outlivesReader, quietWriter, tolerateOutputErrors } from ${JSON.stringify(ERRORS)};
import { guardSignals, isGuarded } from ${JSON.stringify(GUARD)};
tolerateOutputErrors(
  { stdout: process.stdout, stderr: process.stderr },
  { guarded: isGuarded, outlivesReader, exit: (code) => process.exit(code) },
);
const style = createStyle(false, true);
const screen = createScreen({
  mode: stepMode({ outIsTty: true, errIsTty: true, env: process.env }),
  out: quietWriter(process.stdout, isGuarded),
  err: quietWriter(process.stderr, isGuarded),
  width: () => 80,
  clock: realClock,
  guard: guardCursor,
  style,
  errStyle: style,
});
const guard = guardSignals(() => {});
const step = screen.step("待っています");
for (let index = 1; index <= 5; index += 1) {
  await Bun.sleep(300);
  screen.out("行 " + index + "\\n");
  appendFileSync(process.argv[2] ?? "", "仕事 " + index + "\\n");
}
step.done("終わりました");
appendFileSync(process.argv[2] ?? "", "終わり\\n");
guard.release();
`;

describe("a terminal that closes while an operation must not stop", () => {
  test("lets the operation finish its work and end with 0", async () => {
    const folder = await mkdtemp(join(tmpdir(), "afktory-gone-"));
    folders.push(folder);
    const script = join(folder, "work.ts");
    const record = join(folder, "record.txt");
    await writeFile(script, SCRIPT);
    let seen = "";
    const proc = Bun.spawn([process.execPath, script, record], {
      env: { PATH: process.env["PATH"] ?? "", TERM: "xterm" },
      terminal: {
        data: (_terminal, data) => {
          seen += new TextDecoder().decode(data);
        },
      },
    });
    const deadline = Date.now() + 10_000;
    while (!seen.includes("待っています") && Date.now() < deadline) {
      await Bun.sleep(20);
    }
    proc.terminal?.close();
    const limit = Symbol("limit");
    const result = await Promise.race([
      proc.exited,
      Bun.sleep(10_000).then(() => limit),
    ]);
    if (result === limit) proc.kill("SIGKILL");

    expect([
      result === limit ? "still running" : proc.exitCode,
      (await readFile(record, "utf8").catch(() => "")).split("\n").at(-2),
    ]).toEqual([0, "終わり"]);
  }, 30_000);
});
