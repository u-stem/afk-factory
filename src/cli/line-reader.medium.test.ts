import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 本物の bun のプロセスを、疑似端末の中で動かして、行を読んだ後に、プロセスが終わることを確かめる。
// 標準入力を開いたままにすると、終了コードを決めた後も、プロセスが終わらない。
// 動かすのは、`main.ts` と同じ形(読む口を作り、`finally` で閉じる)の小さなスクリプトである。
const INPUT = join(import.meta.dir, "input.ts");
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(
    folders
      .splice(0)
      .map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

// 疑似端末の中でスクリプトを動かし、問いの表示を待っては、キーを送る。
// 時間内に終わらなければ、止めて、終わらなかったことを返す。
async function drive(
  keys: readonly string[],
  script: string,
): Promise<{
  exited: boolean;
  code: number | null;
  signal: number | string | null;
}> {
  const folder = await mkdtemp(join(tmpdir(), "afktory-line-"));
  folders.push(folder);
  const file = join(folder, "ask.ts");
  await writeFile(file, script);
  let seen = "";
  const proc = Bun.spawn([process.execPath, file], {
    env: { PATH: process.env["PATH"] ?? "" },
    terminal: {
      data: (_terminal, data) => {
        seen += new TextDecoder().decode(data);
      },
    },
  });
  for (const [index, key] of keys.entries()) {
    const deadline = Date.now() + 10_000;
    while (!seen.includes(`q${index + 1}> `) && Date.now() < deadline) {
      await Bun.sleep(20);
    }
    proc.terminal?.write(key);
  }
  const limit = Symbol("limit");
  const result = await Promise.race([
    proc.exited,
    Bun.sleep(5_000).then(() => limit),
  ]);
  const exited = result !== limit;
  if (!exited) proc.kill("SIGKILL");
  proc.terminal?.close();
  return { exited, code: proc.exitCode, signal: proc.signalCode };
}

const ASK = `
import { createLineReader } from ${JSON.stringify(INPUT)};
const lines = createLineReader(() => Bun.stdin.stream());
try {
  process.stdout.write("q1> ");
  await lines.read();
  process.stdout.write("q2> ");
  await lines.read();
  process.exitCode = 7;
} finally {
  await lines.close();
}
`;

// 1つ目の問いだけに答えて、2つ目は聞かずに終わる。
const ASK_ONCE = ASK.replace(
  'process.stdout.write("q2> ");\n  await lines.read();\n',
  "",
);

describe("reading lines from a terminal", () => {
  test("ends with its own exit code after two answers", async () => {
    expect(await drive(["はい\n", "いいえ\n"], ASK)).toEqual({
      exited: true,
      code: 7,
      signal: null,
    });
  }, 30_000);

  test("ends with its own exit code after an answer and the end of the input", async () => {
    expect(await drive(["はい\n", "\u0004"], ASK)).toEqual({
      exited: true,
      code: 7,
      signal: null,
    });
  }, 30_000);

  test("ends with its own exit code when it asked once", async () => {
    expect(await drive(["はい\n"], ASK_ONCE)).toEqual({
      exited: true,
      code: 7,
      signal: null,
    });
  }, 30_000);

  test("is interrupted by Ctrl-C", async () => {
    expect(await drive(["はい\n", "\u0003"], ASK)).toEqual({
      exited: true,
      code: null,
      signal: "SIGINT",
    });
  }, 30_000);
});
