import { describe, expect, test } from "bun:test";
import { join } from "node:path";

// エージェントの Bash の道具は、コマンドの前に `shell-env.sh` を読み込む。
// ここでは、本物のファイルを `/bin/zsh` で読み込み、読み込んだ後の振る舞いを確かめる。
const SHELL_ENV = join(import.meta.dir, "factory-stage", "shell-env.sh");

// 止まったとみなすまでのミリ秒。
const HANG_LIMIT_MS = 5000;

// `script` を `/bin/zsh` で動かし、標準出力を返す。親は標準入力を開いたままにする。
// スクリプトは、`$SHELL_ENV` で本物のファイルを指せる。
// 時間内に終わらなければ、止まったとみなして `"hung"` を返す。
async function run(script: string): Promise<string> {
  const child = Bun.spawn(["/bin/zsh", "-f", "-c", script], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
    env: { PATH: "/usr/bin:/bin", SHELL_ENV },
  });
  const finished = new Response(child.stdout).text();
  const result = await Promise.race([
    finished,
    Bun.sleep(HANG_LIMIT_MS).then(() => "hung"),
  ]);
  child.kill();
  return result;
}

describe("shell-env.sh", () => {
  test("lets a command that reads the standard input return at once while the parent keeps it open", async () => {
    expect(await run('. "$SHELL_ENV"\ncat\necho done')).toBe("done\n");
  });

  test("still passes a here-document to its command", async () => {
    expect(await run('. "$SHELL_ENV"\ncat <<EOF\nhello\nEOF')).toBe("hello\n");
  });

  test("drops an alias that was defined before it", async () => {
    expect(
      await run('alias ll="ls -l"\n. "$SHELL_ENV"\nalias | grep "^ll"'),
    ).toBe("");
  });

  test("drops the functions of the user that run when the folder changes", async () => {
    expect(
      await run(
        'chpwd() { echo moved }\nhook() { echo hook }\nchpwd_functions=(hook)\n. "$SHELL_ENV"\ncd /\npwd',
      ),
    ).toBe("/\n");
  });

  test("passes a glob that matches nothing to the command as it is", async () => {
    expect(
      await run('. "$SHELL_ENV"\necho --include=*.no-such-extension'),
    ).toBe("--include=*.no-such-extension\n");
  });

  test("splits a variable into words at the spaces", async () => {
    expect(
      await run('. "$SHELL_ENV"\ncommand_line="echo two words"\n$command_line'),
    ).toBe("two words\n");
  });
});
