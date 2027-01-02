import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { RunStop } from "@/server/application/run-control";
import {
  leakFoundDetail,
  mergeCommitLeakDetail,
  prSourceLeakDetail,
  prTextLeakDetail,
} from "@/server/domain/leak-findings";
import { mergeIdentityLines } from "@/server/domain/merge-commit";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

/**
 * push の前の走査の結果。
 *
 * `found` は秘密の値が見つかったこと、`unscanned` は走査を終えられなかったこと。どちらも `detail` は人が読む文。
 * どちらも push してはいけない。どの失敗の種類にするかは、呼ぶ側が決める。
 * 呼ぶ側は、`clean` のときだけ先へ進む。結果の種類を足したら、ここで写すまで型検査が通らない(関数の末尾に値を返さない道が残るため)。
 */
export type LeakVerdict =
  | { readonly kind: "clean" }
  | { readonly kind: "found"; readonly detail: string }
  | { readonly kind: "unscanned"; readonly detail: string };

/**
 * push するコミットを、秘密の値の走査にかける。
 *
 * 止められた走査は `failed` を返すので、結果を読む前に止める合図を確かめる(`RunStop.check`)。止まっていれば `RunStopped` を投げる。
 * タスクの実行が、push の前に使う。
 *
 * @param leaks 秘密の値の走査。
 * @param stop 走査の間も受ける、止める合図。
 * @param input `fullName` は走査するリポジトリ。`from` の後から `to` までを走査する。`ignoreFrom` は、除外を読むコミット。
 * @returns 走査の結果。
 */
export async function scanCommits(
  leaks: Pick<LeakScanner, "scan">,
  stop: RunStop,
  input: {
    readonly fullName: string;
    readonly from: string;
    readonly ignoreFrom: string;
    readonly to: string;
  },
): Promise<LeakVerdict> {
  const result = await leaks.scan({
    fullName: input.fullName,
    from: input.from,
    ignoreFrom: input.ignoreFrom,
    to: input.to,
    signal: stop.signal,
  });
  stop.check();
  switch (result.kind) {
    case "clean":
      return { kind: "clean" };
    case "found":
      return {
        kind: "found",
        detail: leakFoundDetail(result.findings, SHORT_SHA_LENGTH),
      };
    case "failed":
      return { kind: "unscanned", detail: result.detail };
  }
}

/**
 * PR の題と本文を、秘密の値の走査にかける。
 *
 * 止める合図の扱いと、返す形は `scanCommits` と同じ。
 *
 * @param leaks 秘密の値の走査。
 * @param stop 走査の間も受ける、止める合図。
 * @param input `title` と `body` は走査する文。
 * @returns 走査の結果。
 */
export async function scanPullRequestText(
  leaks: Pick<LeakScanner, "scanText">,
  stop: RunStop,
  input: {
    readonly title: string;
    readonly body: string;
  },
): Promise<LeakVerdict> {
  const result = await leaks.scanText({
    title: input.title,
    body: input.body,
    signal: stop.signal,
  });
  stop.check();
  switch (result.kind) {
    case "clean":
      return { kind: "clean" };
    case "found":
      return {
        kind: "found",
        detail: prTextLeakDetail(result.findings),
      };
    case "failed":
      return { kind: "unscanned", detail: result.detail };
  }
}

/**
 * ファクトリーが節に入れるエージェントの文を、記号を整える前の文のまま、秘密の値の走査にかける。
 *
 * 整えた後の本文では、値の前や途中にバックスラッシュとコードの範囲の印が入り、ルールに当たらないことがあるため。
 * 止める合図の扱いと、返す形は `scanCommits` と同じ。
 *
 * @param leaks 秘密の値の走査。
 * @param stop 走査の間も受ける、止める合図。
 * @param sources 記号を整える前の文(`flatText`)。空なら、走査せずに `clean` を返す。
 * @returns 走査の結果。
 */
export async function scanProseSources(
  leaks: Pick<LeakScanner, "scanText">,
  stop: RunStop,
  sources: readonly string[],
): Promise<LeakVerdict> {
  if (sources.length === 0) return { kind: "clean" };
  const result = await leaks.scanText({
    title: "",
    body: sources.join("\n\n"),
    signal: stop.signal,
  });
  stop.check();
  switch (result.kind) {
    case "clean":
      return { kind: "clean" };
    case "found":
      return { kind: "found", detail: prSourceLeakDetail(result.findings) };
    case "failed":
      return { kind: "unscanned", detail: result.detail };
  }
}

/**
 * push するきれいなマージのコミットの、生のオブジェクトを、秘密の値の走査にかける。
 *
 * マージのコミットは、範囲の走査(`scanCommits`)が通らない(マージは走査しない)ので、文として走査する。
 * オブジェクトの全体を走査する。作者、コミッター、題、ほかのヘッダーを含む。
 * その後ろに、作者とコミッターの、名前、メールアドレスの `@` の前、`@` の後を、1行ずつ足して走査する。
 * 前後に区切りを要るルールは、メールアドレスの中の値を、オブジェクトの全体では見つけないため。
 * 足す値は、走査するオブジェクトのヘッダーから読む。読めなければ、走査せずに `unscanned` を返す。
 * 止める合図の扱いと、返す形は `scanCommits` と同じ。
 *
 * @param leaks 秘密の値の走査。
 * @param stop 走査の間も受ける、止める合図。
 * @param object マージのコミットの生のオブジェクト(`git cat-file commit` の出力)。
 * @returns 走査の結果。
 */
export async function scanMergeCommit(
  leaks: Pick<LeakScanner, "scanText">,
  stop: RunStop,
  object: string,
): Promise<LeakVerdict> {
  const identityLines = mergeIdentityLines(object);
  if (identityLines === undefined) {
    return {
      kind: "unscanned",
      detail:
        "could not read the author and the committer from the merge commit",
    };
  }
  const result = await leaks.scanText({
    title: "",
    body: [object, ...identityLines].join("\n"),
    signal: stop.signal,
  });
  stop.check();
  switch (result.kind) {
    case "clean":
      return { kind: "clean" };
    case "found":
      return {
        kind: "found",
        detail: mergeCommitLeakDetail(result.findings),
      };
    case "failed":
      return { kind: "unscanned", detail: result.detail };
  }
}
