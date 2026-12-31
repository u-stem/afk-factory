import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  LEAK_IGNORE_PATH,
  type LeakScanner,
  type LeakScanResult,
} from "@/server/application/ports/leak-scanner";
import type { CommitLeakFinding } from "@/server/domain/leak-findings";
import {
  LEAKS_FOUND_EXIT_CODE,
  scanOutcome,
  textOutcome,
} from "@/server/infrastructure/betterleaks/betterleaks-outcome";
import {
  parseShaList,
  placeInCommit,
  type RawCommit,
  undecodedEncoding,
} from "@/server/infrastructure/betterleaks/commit-log";
import {
  batchSegments,
  CANARY_RULE,
  joinTexts,
  lineCount,
  locateLine,
  nonEmpty,
  type Segment,
} from "@/server/infrastructure/betterleaks/text-batch";
import { cloneDir } from "@/server/infrastructure/git/clone-path";
import { markBroken } from "@/server/infrastructure/git/clone-repair";
import {
  ISOLATED_GIT_ENV,
  writeIsolatedView,
} from "@/server/infrastructure/git/isolated-view";
import { gitEnv } from "@/server/infrastructure/git/remote-auth";
import {
  BrokenCloneError,
  createVerifiedObjects,
} from "@/server/infrastructure/git/verified-objects";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  runCommand,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

/** 走査に使うルールのファイル。コミットのフックと CI も、同じファイルを読む。 */
const RULES_PATH = join(import.meta.dir, "rules.toml");

// 除外の1行の形。値の SHA-256(16進数の64桁)。
// ほかの行は、Betterleaks が警告を出すので渡さない。警告があると、走査できなかったとみなすため。
const IGNORE_LINE_PATTERN = /^[0-9a-f]{64}$/i;

// 走査するファイルの大きさの上限(MiB)。GitHub が push を断る大きさに揃える。これより大きいファイルは、飛ばされて警告になる。
const MAX_BLOB_MIB = 100;

// 引数、報告の形、入力を切る境目を確かめた版。`mise.toml` の版を上げるときは、テストを通してから、ここも上げる。
const SUPPORTED_VERSION = /^v?2\.0\.\d+$/;

// コミットの SHA の形(SHA-1 は40桁、SHA-256 は64桁の16進数)。
// `-` で始まる値を、git のオプションとして読ませないために、渡す前に確かめる。
const SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

// 失敗の詳細に残す、標準エラーの末尾の長さ(文字数)。
const STDERR_TAIL_LIMIT = 2000;

// 走査の報告と出力の形。差分の走査と文の走査で揃える。
// `--redact` は付けない。2.0.3 は、伏せる値と同じ文字列を、ルールの ID とパスの中でも書き換えるため(betterleaks#690、#696)。
// 値を含む報告は、標準出力から読み、ファイルに残さない。値の欄は読まない(`betterleaks-outcome.ts`)。
function reportArgs(config: string, logLevel: string) {
  return [
    "--no-banner",
    "--no-color",
    "--log-level",
    logLevel,
    "--config",
    config,
    "--no-allow-signatures",
    // 見つけた値を、発行元に送って確かめさせない。既定でも送らないが、既定には頼らない。
    "--validate=false",
    "--analyze=false",
    // 書庫は開かず、生のバイトとして走査する。壊れた書庫の警告で、走査を失敗にしないため。
    "--max-archive-depth=0",
    "--exit-code",
    String(LEAKS_FOUND_EXIT_CODE),
    // `-` は標準出力。端末向けの出力の代わりに、報告だけが出る。
    "--output",
    "-",
  ];
}

// betterleaks を最後まで動かせなかったときの結果。
function unfinished(result: "not_started" | "stopped"): {
  readonly kind: "failed";
  readonly detail: string;
} {
  return {
    kind: "failed",
    detail:
      result === "not_started"
        ? "betterleaks could not be started"
        : "betterleaks was stopped or did not finish in time",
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

/**
 * Betterleaks で、push するコミットを走査する `LeakScanner` を作る。
 *
 * 走査は、一時フォルダの中で、ファクトリーが書いた設定、除外、見るためのリポジトリだけを betterleaks に渡す。
 * 除外は、見るためのリポジトリから、`ignoreFrom` のコミットの `.betterleaksignore` を、中身のハッシュを照らして読んで置く。なければ、除外なしで走査する。
 * 中身が ID と合わなければ、走査できなかったになる。次の `sync` が複製を立て直すよう、印も付ける。
 * 行の `betterleaks:allow` と `gitleaks:allow` は効かせない。作業のフォルダは、cwd にも走査の対象にもしない。
 * Betterleaks は、既定では、マージのコミットが足した内容を走査しない。範囲にマージのコミットがあれば、走査できなかったとみなす。
 * 走査するコミットは、git が並べた SHA の一覧で渡す。git は、複製の commit-graph を読まない。偽の親で、コミットを隠せるため(`writeIsolatedView`)。
 * 複製がないか、範囲のコミットがなければ、git の確かめが誤りを出し、走査できなかったになる。
 * コミットは、生のオブジェクト(作者、コミットした人、ほかのヘッダー、メッセージ)ごと、見るためのリポジトリから読み、一時フォルダのファイルに書いて `betterleaks fs` で走査する。除外は効かせない。
 * PR の題と本文は、`scanText` で同じく走査する。
 * 一時フォルダは、結果によらず消す。
 * 文の走査は、1回の入力を 64 KiB 以下に分けて、まとまりごとに betterleaks を動かす。betterleaks が長い入力を途中で切り、境目をまたぐ値を見落とすため。
 * 1つのコミットか PR の文だけで 64 KiB を超えれば、走査できなかったとみなす。
 * 1回の `scan` は、除外の読み出し(git は、ふつう1回)とマージの確かめ(git 1回)、差分の走査、コミットの一覧、コミットごとの読み出し、まとまりごとの文の走査を続ける。
 * それぞれに `timeoutMs` が掛かるので、最長で `timeoutMs` の(コミットの数 + まとまりの数 + 4)倍までかかりうる。
 * まとまりの数はコミットの数を超えないので、(コミットの数の2倍 + 4)倍が上限になる。
 * 1回の `scanText` は、題と本文を1つか2つのまとまりで走査するので、最長で `timeoutMs` の2倍までかかりうる。
 *
 * @param options `command` は実行する betterleaks のパスか名前。テストは偽物を渡す。
 *   `reposDir` は複製を置くフォルダ。git の portsと同じもの。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを写す。
 *   `timeoutMs` は、走査を諦めるまでのミリ秒。`checkTimeoutMs` は、起動の確かめを諦めるまでのミリ秒。
 *   `registry` があれば、動いている betterleaks を登録し、`stopAll` で止められるようにする。
 * @returns 秘密の値の走査の ports。
 */
export function createBetterleaksScanner(options: {
  readonly command: string;
  readonly reposDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly checkTimeoutMs: number;
  readonly registry?: ProcessRegistry;
}): LeakScanner {
  const env = gitEnv(options.env, false, ISOLATED_GIT_ENV);

  // 文を 64 KiB に収まるまとまりに分け、まとまりごとに入力のファイルを書いて `betterleaks fs` で走査し、報告の行から文と行を引く。
  // まとまりの中では、文を空の行でつなぎ、前後に見張りの行を置く(`joinTexts`)。
  // 標準入力(`betterleaks stdin`)は使わない。パイプやソケットからの1回目の読み出しは、届いている分だけになりうる。短く読まれると、上限の内でも入力が途中で切られうる。
  // 入力を飛ばされたことに気づけるよう、見張りの行が報告に出なければ、`failed` にする(`textOutcome`)。
  // 長い入力は、betterleaks が途中で切り、境目をまたぐ値を見落とす。見張りでは気づけないので、上限で防ぐ(`batchSegments`)。上限を超える文があれば、betterleaks を動かさずに `failed` にする。
  // 除外は渡さない。Betterleaks は、渡さなければ、作業のフォルダの除外も読まない。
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
    // 差分の走査の設定とは別に、見張りのルールを足した設定を渡す。
    const textConfig = join(work, "text-config.toml");
    writeFileSync(
      textConfig,
      `${readFileSync(RULES_PATH, "utf8")}${CANARY_RULE}`,
    );
    const found: SegmentHit<T>[] = [];
    for (const [index, batch] of batches.entries()) {
      const input = joinTexts(batch);
      // 入力のファイルの名前は、組み込みのルールの除外のパス(画像、`go.sum` など)に当たらないものにする。
      const file = join(work, `batch-${index}.txt`);
      writeFileSync(file, input);
      const result = await runCommandResult(
        [options.command, "fs", ...reportArgs(textConfig, "error"), file],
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
      const hits = textOutcome(
        result.exitCode,
        result.stdout,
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

  // 見るためのリポジトリで git を動かし、標準出力を返す。動かなかったか、0 で終わらなければ、失敗の結果を返す。
  async function readGit(
    view: string,
    work: string,
    args: readonly string[],
    signal: AbortSignal,
  ) {
    const run = await runCommand(["git", `--git-dir=${view}`, ...args], {
      cwd: work,
      env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
      signal,
    });
    return run?.exitCode === 0 ? run.stdout : unreadable(run);
  }

  // 除外のファイルを、中身のハッシュをコミットから順に照らしながら読む。
  // 中身が ID と合わなければ、偽の除外で値を隠せるので、その失敗を返す。
  // ほかの理由で読めなければ、除外なしで進む。除外が減る側に倒れるので安全である。止められたときは、次の確かめが失敗にする。
  async function readIgnores(
    view: string,
    work: string,
    sha: string,
    signal: AbortSignal,
  ): Promise<string | BrokenCloneError> {
    const objects = createVerifiedObjects(
      (args, stdin) =>
        runCommand(["git", `--git-dir=${view}`, ...args], {
          cwd: work,
          env,
          timeoutMs: options.timeoutMs,
          registry: options.registry,
          signal,
          stdin,
          latin1Stdout: true,
        }),
      "cat-file",
    );
    try {
      const entry = await objects.find(sha, LEAK_IGNORE_PATH);
      return entry?.kind === "file" || entry?.kind === "symlink"
        ? new TextDecoder().decode(await objects.blob(entry.oid))
        : "";
    } catch (error) {
      return error instanceof BrokenCloneError ? error : "";
    }
  }

  // 走査の範囲のコミットの SHA を、古い順に並べる。
  async function listCommits(
    view: string,
    work: string,
    from: string,
    to: string,
    signal: AbortSignal,
  ): Promise<string[] | ReturnType<typeof unreadable>> {
    const list = await readGit(
      view,
      work,
      ["rev-list", "--reverse", `${from}..${to}`],
      signal,
    );
    if (typeof list !== "string") return list;
    return parseShaList(list) ?? unreadable(undefined);
  }

  // 走査するコミットを、生のオブジェクトのまま、見るためのリポジトリから読む。複製の参照を通さないため。
  // `git log` の `%B` は使わない。コミットの `encoding` のヘッダーで書き換えられ、NUL の後を落とすため、値を隠せる。
  // 生のオブジェクトには、作者、コミットした人、ほかのヘッダーも入る。それらも GitHub に送られる。
  async function readCommits(
    view: string,
    work: string,
    shas: readonly string[],
    signal: AbortSignal,
  ): Promise<RawCommit[] | ReturnType<typeof unreadable>> {
    const commits: RawCommit[] = [];
    for (const sha of shas) {
      const object = await readGit(
        view,
        work,
        ["cat-file", "commit", sha],
        signal,
      );
      if (typeof object !== "string") return object;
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
      return (
        outcome?.exitCode === 0 && SUPPORTED_VERSION.test(outcome.stdout.trim())
      );
    },

    async scan({ fullName, from, ignoreFrom, to, signal }) {
      if (
        !SHA_PATTERN.test(from) ||
        !SHA_PATTERN.test(ignoreFrom) ||
        !SHA_PATTERN.test(to)
      ) {
        return {
          kind: "failed",
          detail: "the commits to scan are not given as SHAs",
        };
      }
      const clone = cloneDir(options.reposDir, fullName);
      const work = mkdtempSync(join(tmpdir(), "afk-leak-scan-"));
      try {
        const view = join(work, "view.git");
        writeIsolatedView(view, clone, ignoreFrom.length);
        // `--ignore-file` には、`ignoreFrom` のコミットから読んだ除外だけを渡す。複製の参照を通さないよう、見るためのリポジトリから読む。
        const ignoreText = await readIgnores(view, work, ignoreFrom, signal);
        if (ignoreText instanceof BrokenCloneError) {
          markBroken(clone);
          return { kind: "failed", detail: ignoreText.message };
        }
        const ignored = ignoreText
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => IGNORE_LINE_PATTERN.test(line));
        const ignoreFile = join(work, "ignored-values");
        writeFileSync(ignoreFile, ignored.join("\n"));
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
              "the commits to push include a merge commit, which the scan does not cover",
          };
        }
        // 範囲(`--revision`)では渡さない。Betterleaks がたどるコミットを、git が確かめた一覧と必ず同じにするため。
        const shas = await listCommits(view, work, from, to, signal);
        if (!Array.isArray(shas)) return shas;
        const commitList = join(work, "commits");
        writeFileSync(commitList, shas.join("\n"));
        const result = await runCommandResult(
          [
            options.command,
            "git",
            // 警告も出させる。大きすぎる中身を飛ばしたことは、警告でしか分からないため(`scanOutcome`)。
            ...reportArgs(RULES_PATH, "warn"),
            "--ignore-file",
            ignoreFile,
            "--commit-list-file",
            commitList,
            "--git-max-blob-mib",
            String(MAX_BLOB_MIB),
            // 見るためのリポジトリは、複製のオブジェクトを外から借りる。
            "--allow-external-objects",
            "--platform=none",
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
          result.stdout,
          result.stderr,
        );
        if (files.kind === "failed") return files;
        const commits = await readCommits(view, work, shas, signal);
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
