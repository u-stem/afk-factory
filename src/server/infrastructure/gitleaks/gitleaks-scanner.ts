import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  LEAK_IGNORE_PATH,
  type LeakScanner,
} from "@/server/application/ports/leak-scanner";
import { cloneDir } from "@/server/infrastructure/git/clone-path";
import { gitEnv } from "@/server/infrastructure/git/remote-auth";
import {
  LEAKS_FOUND_EXIT_CODE,
  scanOutcome,
} from "@/server/infrastructure/gitleaks/gitleaks-outcome";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  runCommand,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

// gitleaks の組み込みのルールだけを使う設定。リポジトリの `.gitleaks.toml` の代わりに渡す。
const CONFIG = "[extend]\nuseDefault = true\n";

// gitleaks の中の git に、利用者とシステムの設定、システムの属性を読ませない。
// `diff.noprefix` などで差分の形が変わり、`* -diff` などで差分が省かれるため。
// 利用者の属性(`~/.config/git/attributes`)は、見るためのリポジトリの設定で外す(`writeView`)。
// 置き換えのオブジェクト(`refs/replace/`)も使わせない。エージェントが複製に書くと、走査するコミットや除外のファイルを差し替えられるため。
// 見るためのリポジトリには参照がないので、置き換えは元から効かない。変数は、その前提が崩れたときのために足す。
const ISOLATED_GIT = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ATTR_NOSYSTEM: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
};

// コミットの SHA の形(SHA-1 は 40 桁、SHA-256 は 64 桁の 16 進数)。
// `-` で始まる値を、git のオプションとして読ませないために、渡す前に確かめる。
const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// 失敗の詳細に残す、標準エラーの末尾の長さ(文字数)。
const STDERR_TAIL_LIMIT = 2000;

// 複製のオブジェクトだけを借りる、空の bare リポジトリを、git を起動せずに書く。
// 複製の設定、`info/attributes`、直下の `.gitleaks.toml` と `.gitleaksignore` を、gitleaks と git に読ませないため。
// エージェントは複製にも書ける。
// `core.attributesFile` は、利用者の属性のファイルを読ませないために、空にする。
function writeView(view: string, clone: string): void {
  mkdirSync(join(view, "objects", "info"), { recursive: true });
  mkdirSync(join(view, "refs"));
  writeFileSync(join(view, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(
    join(view, "config"),
    "[core]\n\trepositoryformatversion = 0\n\tbare = true\n\tattributesFile = /dev/null\n",
  );
  writeFileSync(
    join(view, "objects", "info", "alternates"),
    `${join(clone, "objects")}\n`,
  );
}

/**
 * gitleaks で、push するコミットを走査する `LeakScanner` を作る。
 *
 * 走査は、一時フォルダの中で、ファクトリーが書いた設定、除外、見るためのリポジトリだけを gitleaks に渡す。
 * 除外は、見るためのリポジトリから、着手のコミットの `.gitleaksignore` を読んで置く。なければ、除外なしで走査する。
 * 行の `gitleaks:allow` は効かせない。作業フォルダは、cwd にも走査の対象にもしない。
 * cwd を一時フォルダにするのは、mise の shims が、作業するリポジトリの `mise.toml` で版を選ばないためでもある。
 * gitleaks は、マージのコミットが足した内容を走査しない。範囲にマージのコミットがあれば、走査できなかったとみなす。
 * 複製がないか、範囲のコミットがなければ、git の確かめが誤りを出し、走査できなかったになる。
 * 一時フォルダは、結果によらず消す。
 *
 * @param options `command` は実行する gitleaks のパスか名前。テストは偽物を渡す。
 *   `reposDir` は複製を置くフォルダ。git の作業場所と同じもの。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを写す。
 *   `timeoutMs` は、走査を諦めるまでのミリ秒。`checkTimeoutMs` は、起動の確かめを諦めるまでのミリ秒。
 *   `registry` があれば、動いている gitleaks を登録し、`stopAll` で止められるようにする。
 * @returns 秘密の値の走査の ports。
 */
export function createGitleaksScanner(options: {
  readonly command: string;
  readonly reposDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly checkTimeoutMs: number;
  readonly registry?: ProcessRegistry;
}): LeakScanner {
  const env = gitEnv(options.env, false, ISOLATED_GIT);
  return {
    async available() {
      const outcome = await runCommand([options.command, "version"], {
        cwd: tmpdir(),
        env,
        timeoutMs: options.checkTimeoutMs,
        registry: options.registry,
      });
      return outcome?.exitCode === 0;
    },

    async scan({ fullName, from, to, signal }) {
      if (!SHA_PATTERN.test(from) || !SHA_PATTERN.test(to)) {
        return {
          kind: "failed",
          detail: "the commits to scan are not given as SHAs",
        };
      }
      const clone = cloneDir(options.reposDir, fullName);
      const work = mkdtempSync(join(tmpdir(), "afk-leak-scan-"));
      try {
        const view = join(work, "view.git");
        writeView(view, clone);
        const config = join(work, "config.toml");
        writeFileSync(config, CONFIG);
        // `-i` には、着手のコミットから読んだ除外だけを置く。複製の参照を通さないよう、見るためのリポジトリから読む。
        // 読めなければ、除外なしで進む。除外が減る側に倒れるので安全である。止められたときは、次の確かめが失敗にする。
        const ignore = await runCommand(
          [
            "git",
            `--git-dir=${view}`,
            "cat-file",
            "blob",
            `${from}:${LEAK_IGNORE_PATH}`,
          ],
          {
            cwd: work,
            env,
            timeoutMs: options.timeoutMs,
            registry: options.registry,
            signal,
          },
        );
        if (ignore?.exitCode === 0) {
          writeFileSync(join(work, LEAK_IGNORE_PATH), ignore.stdout);
        }
        const merges = await runCommand(
          [
            "git",
            `--git-dir=${view}`,
            "rev-list",
            "--merges",
            "--max-count=1",
            `${from}..${to}`,
          ],
          {
            cwd: work,
            env,
            timeoutMs: options.timeoutMs,
            registry: options.registry,
            signal,
          },
        );
        if (merges === undefined || merges.exitCode !== 0) {
          const tail = merges?.stderr.trim().slice(-STDERR_TAIL_LIMIT) ?? "";
          const head = "git could not list the commits to scan";
          return {
            kind: "failed",
            detail: tail === "" ? head : `${head}\n\n${tail}`,
          };
        }
        if (merges.stdout.trim() !== "") {
          return {
            kind: "failed",
            detail:
              "the commits to push include a merge commit, which gitleaks does not scan",
          };
        }
        const report = join(work, "report.json");
        const result = await runCommandResult(
          [
            options.command,
            "git",
            "--no-banner",
            "--no-color",
            // 標準エラーに誤りだけを出させる。中の git が失敗しても、gitleaks は 0 で終わるため(`scanOutcome`)。
            "--log-level",
            "error",
            "--config",
            config,
            "--gitleaks-ignore-path",
            work,
            "--ignore-gitleaks-allow",
            "--redact",
            "--exit-code",
            String(LEAKS_FOUND_EXIT_CODE),
            "--report-format",
            "json",
            "--report-path",
            report,
            "--log-opts",
            `${from}..${to}`,
            view,
          ],
          {
            cwd: work,
            env,
            timeoutMs: options.timeoutMs,
            registry: options.registry,
            signal,
          },
        );
        if (result === "not_started") {
          return { kind: "failed", detail: "gitleaks could not be started" };
        }
        if (result === "stopped") {
          return {
            kind: "failed",
            detail: "gitleaks was stopped or did not finish in time",
          };
        }
        return scanOutcome(
          result.exitCode,
          existsSync(report) ? readFileSync(report, "utf8") : undefined,
          result.stderr,
        );
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
  };
}
