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
  type LeakScanResult,
} from "@/server/application/ports/leak-scanner";
import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import { cloneDir } from "@/server/infrastructure/git/clone-path";
import { gitEnv } from "@/server/infrastructure/git/remote-auth";
import {
  parseShaList,
  placeInCommit,
  type RawCommit,
  undecodedEncoding,
} from "@/server/infrastructure/gitleaks/commit-log";
import {
  LEAKS_FOUND_EXIT_CODE,
  scanOutcome,
  textOutcome,
} from "@/server/infrastructure/gitleaks/gitleaks-outcome";
import {
  batchSegments,
  joinTexts,
  lineCount,
  locateLine,
  nonEmpty,
  type Segment,
  TEXT_CONFIG,
} from "@/server/infrastructure/gitleaks/text-batch";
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

// 走査の報告と出力の形。差分の走査と文の走査で揃える。
function reportArgs(config: string, ignoreDir: string, report: string) {
  return [
    "--no-banner",
    "--no-color",
    // 標準エラーに誤りだけを出させる。中の git が失敗しても、gitleaks は 0 で終わるため(`scanOutcome`)。
    "--log-level",
    "error",
    "--config",
    config,
    "--gitleaks-ignore-path",
    ignoreDir,
    "--ignore-gitleaks-allow",
    "--redact",
    "--exit-code",
    String(LEAKS_FOUND_EXIT_CODE),
    "--report-format",
    "json",
    "--report-path",
    report,
  ];
}

// gitleaks を最後まで動かせなかったときの結果。
function unfinished(result: "not_started" | "stopped"): {
  readonly kind: "failed";
  readonly detail: string;
} {
  return {
    kind: "failed",
    detail:
      result === "not_started"
        ? "gitleaks could not be started"
        : "gitleaks was stopped or did not finish in time",
  };
}

// 文の走査で見つかったもの。どの文の何行目か。
type SegmentHit<T> = {
  readonly rule: string;
  readonly segment: T;
  readonly line: number;
};

// コミットを読めなかったときの結果。git が動かなかったか、出力が読めなかったとき。
function unreadable(run: { readonly stderr: string } | undefined): {
  readonly kind: "failed";
  readonly detail: string;
} {
  const tail = run?.stderr.trim().slice(-STDERR_TAIL_LIMIT) ?? "";
  const head = "git could not read the commits to scan";
  return {
    kind: "failed",
    detail: tail === "" ? head : `${head}\n\n${tail}`,
  };
}

// PR の文の1つ。
type PrSegment = Segment & { readonly field: "title" | "body" };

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
 * コミットは、生のオブジェクト(作者、コミットした人、ほかのヘッダー、メッセージ)ごと、見るためのリポジトリから読み、一時フォルダのファイルに書いて `gitleaks dir` で走査する。除外は効かせない。
 * 生のオブジェクトに NUL があれば、走査できなかったとみなす。
 * PR の題と本文は、`scanText` で同じく走査する。
 * 一時フォルダは、結果によらず消す。
 * 文の走査は、1回の入力を 64 KiB 以下に分けて、まとまりごとに gitleaks を動かす。gitleaks が長い入力を途中で切り、境目をまたぐ値を見落とすため。
 * 1つのコミットか PR の文だけで 64 KiB を超えれば、走査できなかったとみなす。
 * 1回の `scan` は、除外とマージの確かめ(git 2回)、差分の走査、コミットの一覧、コミットごとの読み出し、まとまりごとの文の走査を続ける。
 * それぞれに `timeoutMs` が掛かるので、最長で `timeoutMs` の(コミットの数 + まとまりの数 + 4)倍までかかりうる。
 * まとまりの数はコミットの数を超えないので、(コミットの数の2倍 + 4)倍が上限になる。
 * 1回の `scanText` は、題と本文を1つか2つのまとまりで走査するので、最長で `timeoutMs` の2倍までかかりうる。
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

  // 文を 64 KiB に収まるまとまりに分け、まとまりごとに入力のファイルを書いて `gitleaks dir` で走査し、報告の行から文と行を引く。
  // まとまりの中では、文を空の行でつなぎ、前後に見張りの行を置く(`joinTexts`)。
  // 標準入力(`gitleaks stdin`)は使わない。パイプやソケットからの1回目の読み出しは、届いている分だけになりうる。短く読まれると、上限の内でも入力が途中で切られる。普通のファイルなら、上限の内の入力は1回で読まれる。
  // gitleaks は、入力がファイルの形式に見えると、入力ぜんたいを走査せずに終わる(印の位置は先頭とは限らない)。見張りの行が報告に出なければ、`failed` にする(`textOutcome`)。
  // 長い入力は、gitleaks が途中で切り、境目をまたぐ値を見落とす。見張りでは気づけないので、上限で防ぐ(`batchSegments`)。上限を超える文があれば、gitleaks を動かさずに `failed` にする。
  // 除外は効かせない。報告の指紋は、ファクトリーが書いた入力のファイルと行を指し、文とは結び付かないため。
  // 作業フォルダには、着手のコミットから読んだ除外を置いている。除外が読まれないよう、cwd と除外のフォルダの両方を空のフォルダにする。
  async function scanTexts<T extends Segment>(
    work: string,
    segments: readonly [T, ...T[]],
    signal: AbortSignal,
  ): Promise<LeakScanResult<SegmentHit<T>>> {
    const batches = batchSegments(segments);
    if (batches === undefined) {
      return {
        kind: "failed",
        detail:
          "a text to scan is larger than 64 KiB, which the scan does not split safely",
      };
    }
    const noIgnore = join(work, "no-ignore");
    mkdirSync(noIgnore);
    // 差分の走査の設定とは別に、見張りのルールを足した設定を渡す。
    const textConfig = join(work, "text-config.toml");
    writeFileSync(textConfig, TEXT_CONFIG);
    const found: SegmentHit<T>[] = [];
    for (const [index, batch] of batches.entries()) {
      const input = joinTexts(batch);
      // 入力のファイルの名前は、組み込みのルールの除外のパス(画像、`go.sum` など)に当たらないものにする。
      const file = join(work, `batch-${index}.txt`);
      writeFileSync(file, input);
      // まとまりごとに報告を分ける。前のまとまりの報告を、書かれなかった報告の代わりに読まないため。
      const report = join(work, `batch-${index}-report.json`);
      const result = await runCommandResult(
        [
          options.command,
          "dir",
          ...reportArgs(textConfig, noIgnore, report),
          file,
        ],
        {
          cwd: noIgnore,
          env,
          timeoutMs: options.timeoutMs,
          registry: options.registry,
          signal,
        },
      );
      if (result === "not_started" || result === "stopped") {
        return unfinished(result);
      }
      const hits = textOutcome(
        result.exitCode,
        existsSync(report) ? readFileSync(report, "utf8") : undefined,
        result.stderr,
        lineCount(input),
      );
      if (hits.kind === "failed") return hits;
      if (hits.kind === "found") {
        found.push(
          ...hits.findings.map((hit) => ({
            rule: hit.rule,
            ...locateLine(batch, hit.line),
          })),
        );
      }
    }
    return found.length === 0
      ? { kind: "clean" }
      : { kind: "found", findings: found };
  }

  // 走査の範囲のコミットを、生のオブジェクトのまま、見るためのリポジトリから読む。複製の参照を通さないため。
  // `git log` の `%B` は使わない。コミットの `encoding` のヘッダーで書き換えられ、NUL の後を落とすため、値を隠せる。
  // 生のオブジェクトには、作者、コミットした人、ほかのヘッダーも入る。それらも GitHub に送られる。
  async function readCommits(
    view: string,
    work: string,
    from: string,
    to: string,
    signal: AbortSignal,
  ): Promise<RawCommit[] | ReturnType<typeof unreadable>> {
    // 標準出力を返す。動かなかったか、0 で終わらなければ、失敗の結果を返す。
    const git = async (args: readonly string[]) => {
      const run = await runCommand(["git", `--git-dir=${view}`, ...args], {
        cwd: work,
        env,
        timeoutMs: options.timeoutMs,
        registry: options.registry,
        signal,
      });
      return run?.exitCode === 0 ? run.stdout : unreadable(run);
    };
    const list = await git(["rev-list", "--reverse", `${from}..${to}`]);
    if (typeof list !== "string") return list;
    const shas = parseShaList(list);
    if (shas === undefined) return unreadable(undefined);
    const commits: RawCommit[] = [];
    for (const sha of shas) {
      const object = await git(["cat-file", "commit", sha]);
      if (typeof object !== "string") return object;
      // gitleaks は NUL を含む入力を走査しない。走査できなかったとみなす。
      if (object.includes("\0")) {
        return {
          kind: "failed",
          detail:
            "a commit to push contains a NUL byte, which gitleaks does not scan",
        };
      }
      // git は、`encoding` のヘッダーの名前で、メッセージを読み替える。読み替えた後だけに現れる値を見落とさないよう、UTF-8 以外は走査しない。
      const encoding = undecodedEncoding(object);
      if (encoding !== undefined) {
        return {
          kind: "failed",
          detail: `a commit to push declares the encoding ${encoding}, which the scan does not decode`,
        };
      }
      commits.push({ sha, text: object });
    }
    return commits;
  }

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
            ...reportArgs(config, work, report),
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
        if (result === "not_started" || result === "stopped") {
          return unfinished(result);
        }
        const files = scanOutcome(
          result.exitCode,
          existsSync(report) ? readFileSync(report, "utf8") : undefined,
          result.stderr,
        );
        if (files.kind === "failed") return files;
        const commits = await readCommits(view, work, from, to, signal);
        if (!Array.isArray(commits)) return commits;
        if (!nonEmpty(commits)) return files;
        const hits = await scanTexts(work, commits, signal);
        if (hits.kind === "failed") return hits;
        const found: CommitLeakFinding[] = [
          ...(files.kind === "found" ? files.findings : []),
          ...(hits.kind === "found"
            ? hits.findings.map((hit): CommitLeakFinding => {
                const commit = hit.segment.sha;
                const place = placeInCommit(hit.segment.text, hit.line);
                return place.kind === "header"
                  ? { kind: "header", rule: hit.rule, commit }
                  : {
                      kind: "message",
                      rule: hit.rule,
                      line: place.line,
                      commit,
                    };
              })
            : []),
        ];
        return found.length === 0
          ? { kind: "clean" }
          : { kind: "found", findings: found };
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },

    async scanText({ title, body, signal }) {
      const work = mkdtempSync(join(tmpdir(), "afk-leak-scan-"));
      try {
        const segments: readonly [PrSegment, ...PrSegment[]] = [
          { field: "title", text: title },
          { field: "body", text: body },
        ];
        const hits = await scanTexts(work, segments, signal);
        if (hits.kind !== "found") return hits;
        return {
          kind: "found",
          findings: hits.findings.map((hit) => ({
            kind: "pr_text",
            rule: hit.rule,
            field: hit.segment.field,
            line: hit.line,
          })),
        };
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
  };
}
