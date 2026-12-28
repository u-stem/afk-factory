import { CountedFailure } from "@/server/application/loggable-error";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import type { ProductStageRead } from "@/server/application/ports/product-stage";
import { BLOCKED_RECHECK_MS } from "@/server/application/repository-configs";
import {
  mergeExtensions,
  type StageExtensions,
} from "@/server/domain/extension";
import {
  boundIssues,
  type ExtensionIssues,
  mergeErrorIssues,
} from "@/server/domain/extension-issue";
import type { GhFailure } from "@/server/domain/gh-failure";
import { isFreshAnswer } from "@/server/domain/github-cache";
import type { ProductExtension } from "@/server/domain/product";
import {
  judgeRepositoryAccess,
  type RepositoryDenial,
} from "@/server/domain/repository-access";

/** 拡張リポジトリのあるコミットの、中身の判定。 */
type ExtensionVerdict =
  | { readonly kind: "valid" }
  /** `issues` は、悪いファイルと、上限を超えて持たなかった件数。中身は持たない。 */
  | { readonly kind: "invalid"; readonly issues: ExtensionIssues };

/**
 * 1つの拡張リポジトリの確かめの答え。覚えるのは、この3つである。
 *
 * - `denied`: GitHub が、使ってはいけないと答えた。消されたか、別の持ち主に移ったか、権限を失ったか、アーカイブされた
 * - `unsynced`: 取り込めなかった。gh と git の失敗である。読めなかったときも、これにする。`empty` は、コミットが1つもないこと
 * - `checked`: 既定のブランチの先頭(`sha`)の中身を判定した。`fullName` は、GitHub が答えた今の正式な名前
 */
export type ExtensionCheckOutcome =
  | { readonly kind: "denied"; readonly reason: RepositoryDenial }
  | { readonly kind: "unsynced"; readonly empty: boolean }
  | {
      readonly kind: "checked";
      readonly fullName: string;
      readonly sha: string;
      readonly verdict: ExtensionVerdict;
    };

/**
 * 回の中の確かめの答え。覚える答えに、gh で問い合わせられなかったことを足す。
 *
 * `unverified` は、使ってよいか確かめられなかったこと。覚えず、着手を見送らせる。
 */
export type ExtensionRoundOutcome =
  | ExtensionCheckOutcome
  | { readonly kind: "unverified"; readonly failure: GhFailure };

/** 1回の着手の確かめの中の、拡張リポジトリの確かめ。同じ回では、同じ拡張リポジトリを1回だけ問い合わせて取り込む。 */
export type ExtensionRound = {
  /**
   * 拡張リポジトリを GitHub の ID で確かめ、取り込み、既定のブランチの先頭の中身を判定する。
   *
   * 使ってよいと確かめて10分以内なら、GitHub には問い合わせない。名前が変わっていたら、保存先に今の名前を書き戻す。
   *
   * @param link プロダクトに結んである拡張リポジトリ。
   * @param options `throttle` が真なら、この回でまだ確かめておらず、最後に確かめてから `BLOCKED_RECHECK_MS` 経っていないときに、確かめずに、最後の答えを返す。
   */
  check(
    link: ProductExtension,
    options: { readonly throttle: boolean },
  ): Promise<ExtensionRoundOutcome>;
};

/** 拡張リポジトリの単位(GitHub の ID)の、確かめの記憶。メモリにだけ持ち、サーバーを起こし直すと消える。 */
export type ProductExtensionChecks = {
  /** 1回の着手の確かめを始める。 */
  beginRound(): ExtensionRound;
  /** 最後の答え。まだ確かめていなければ undefined。 */
  last(githubId: string): ExtensionCheckOutcome | undefined;
  /**
   * 拡張リポジトリの、最後の答えを残したまま、次の確かめが、間隔と覚えた答えによらず、GitHub に問い合わせ、取り込んで読み直すようにする。
   * 画面の「再確認」が使う。問い合わせられなかったときも、行が、前の答えを出し続けるため。
   * 確かめを頼まれた時刻(`requestedAt`)を覚える。
   */
  invalidate(githubId: string): void;
  /**
   * 拡張リポジトリの、最後の答えも含めて、覚えたものをすべて忘れる。結んだとき、結び直したときに使う。
   * 確かめを頼まれた時刻(`requestedAt`)を覚える。
   */
  forget(githubId: string): void;
  /** `forget` で確かめを頼まれた時刻(UTC のミリ秒)。頼まれていなければ undefined。 */
  requestedAt(githubId: string): number | undefined;
};

/**
 * 拡張リポジトリの確かめの記憶を作る。
 *
 * 確かめは、GitHub の ID で GitHub に問い合わせて、使ってよいか(`judgeRepositoryAccess`)を決めてから、取り込む。
 * 使ってよいと確かめた答えは、10分間(`isFreshAnswer`)使い回し、その間は問い合わせない。使ってはいけない答えは、使い回さない。
 * 問い合わせると、名前が変わっていれば、今の名前を保存先に書き戻す。取り込みと読み出しは、今の名前で行う。
 * 問い合わせられなければ、取り込まず、答えも覚えない(`unverified`)。確かめられない拡張リポジトリの中身は、使わせない。
 * 判定は、拡張リポジトリごとに、読んだ既定のブランチの先頭の SHA と一緒に覚える。SHA が同じなら、読み直さない。
 * ただし、コミットにあるのに読めないファイルがあった判定は、読み出しの一時的な失敗かもしれないので、覚えない。
 * 判定は、拡張を読めるか(`readStage`)と、初期設定のタスクの本体に重ねて名前がぶつからないかで決める。
 * 初期設定のタスクの本体を使うのは、初期設定の skill の名前を、プロダクトの拡張が使えないようにするため。
 * 取り込めなかったことと、問い合わせられなかったことは、同じ拡張リポジトリでは `BLOCKED_RECHECK_MS` に1回だけ知らせる。
 *
 * @param deps 複製の取り込み、GitHub の問い合わせ、名前の書き戻し、拡張の読み方、本体、時刻、知らせる先。
 */
export function createProductExtensionChecks(deps: {
  readonly git: Pick<GitWorkspace, "sync">;
  readonly github: Pick<GithubRepositories, "findById">;
  /** GitHub が答えた今の名前を、その ID を結んだすべてのプロダクトに書き戻す。 */
  readonly renameExtension: (githubId: string, fullName: string) => void;
  /** 複製の中のコミットから、プロダクトの拡張を読む。 */
  readonly readStage: (
    fullName: string,
    sha: string,
  ) => Promise<ProductStageRead>;
  /** 初期設定のタスクに渡す本体。予約した名前を、プロダクトの拡張が使っていないかを調べるために重ねる。 */
  readonly factorySetupStage: StageExtensions;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
  /** 投げられた値を、書かずに数える先。間隔のために知らせない失敗は、`onError` の代わりに、ここへ渡す。 */
  readonly countError: (error: unknown) => void;
}): ProductExtensionChecks {
  const outcomes = new Map<string, ExtensionCheckOutcome>();
  const verdicts = new Map<
    string,
    { readonly sha: string; readonly verdict: ExtensionVerdict }
  >();
  /** 使ってよいと GitHub が答えた時刻と、そのときの名前。 */
  const allowed = new Map<
    string,
    { readonly at: Date; readonly fullName: string }
  >();
  const checkedAt = new Map<string, number>();
  const reportedAt = new Map<string, number>();
  const requested = new Map<string, number>();

  // 失敗の知らせは、同じ拡張リポジトリでは `BLOCKED_RECHECK_MS` に1回にする。成功すると、次の失敗をすぐ知らせる。
  // 知らせない失敗も、件数には入れる(`countError`)。
  function report(
    key: string,
    failed: { readonly error: unknown } | undefined,
  ): void {
    const now = deps.clock.now().getTime();
    if (failed === undefined) {
      reportedAt.delete(key);
      return;
    }
    const reported = reportedAt.get(key);
    if (reported === undefined || now - reported >= BLOCKED_RECHECK_MS) {
      reportedAt.set(key, now);
      deps.onError(failed.error);
    } else {
      deps.countError(failed.error);
    }
  }

  async function judge(
    fullName: string,
    sha: string,
  ): Promise<{ verdict: ExtensionVerdict; keep: boolean }> {
    const read = await deps.readStage(fullName, sha);
    if (!read.ok) {
      return {
        verdict: { kind: "invalid", issues: boundIssues(read.issues) },
        keep: !read.issues.some((issue) => issue.problem === "unreadable"),
      };
    }
    const merged = mergeExtensions([deps.factorySetupStage, read.stage]);
    return {
      verdict: merged.ok
        ? { kind: "valid" }
        : {
            kind: "invalid",
            issues: boundIssues(mergeErrorIssues(merged.errors, read.stage)),
          },
      keep: true,
    };
  }

  async function verdictAt(
    key: string,
    fullName: string,
    sha: string,
  ): Promise<ExtensionCheckOutcome> {
    const kept = verdicts.get(key);
    if (kept?.sha === sha) {
      return { kind: "checked", fullName, sha, verdict: kept.verdict };
    }
    try {
      const { verdict, keep } = await judge(fullName, sha);
      if (keep) verdicts.set(key, { sha, verdict });
      else verdicts.delete(key);
      report(`read ${key}`, undefined);
      return { kind: "checked", fullName, sha, verdict };
    } catch (error) {
      // 読めなかったことは、判定として覚えない。次の確かめで読み直す。知らせは、ほかの失敗と同じく、間隔に1回にする。
      report(`read ${key}`, {
        error: error instanceof Error ? error : new Error(String(error)),
      });
      return { kind: "unsynced", empty: false };
    }
  }

  function recentlyChecked(key: string): boolean {
    const at = checkedAt.get(key);
    return (
      at !== undefined && deps.clock.now().getTime() - at < BLOCKED_RECHECK_MS
    );
  }

  // 使ってはいけない答え。使ってよいと覚えた答えは、捨てる。
  function deny(
    key: string,
    reason: RepositoryDenial,
  ): { readonly kind: "denied"; readonly reason: RepositoryDenial } {
    allowed.delete(key);
    return { kind: "denied", reason };
  }

  // 使ってよいかを、GitHub に ID で問い合わせて決める。使ってよいと確かめた答えは、10分間は問い合わせずに使い回す。
  async function access(
    key: string,
    link: ProductExtension,
  ): Promise<
    | { readonly kind: "allowed"; readonly fullName: string }
    | Extract<ExtensionRoundOutcome, { kind: "denied" | "unverified" }>
  > {
    const known = allowed.get(key);
    if (known !== undefined && isFreshAnswer(known.at, deps.clock.now())) {
      return { kind: "allowed", fullName: known.fullName };
    }
    const answer = await deps.github.findById(link.githubId);
    if (!answer.ok) {
      report(`access ${key}`, {
        error: new CountedFailure(
          `could not check the extension repository ${link.fullName} on GitHub: ${answer.failure}`,
        ),
      });
      return { kind: "unverified", failure: answer.failure };
    }
    report(`access ${key}`, undefined);
    const { repository, viewerLogin } = answer.value;
    if (repository === null) return deny(key, "not_found");
    const denial = judgeRepositoryAccess(repository, viewerLogin);
    if (denial !== null) return deny(key, denial);
    // 名前を書き戻してから、使ってよい答えを覚える。書き戻しが投げたときに、保存先が古い名前のまま、10分間、問い合わせないことを避けるため。
    if (repository.fullName !== link.fullName) {
      deps.renameExtension(link.githubId, repository.fullName);
    }
    allowed.set(key, { at: deps.clock.now(), fullName: repository.fullName });
    return { kind: "allowed", fullName: repository.fullName };
  }

  async function checkOnce(
    key: string,
    link: ProductExtension,
  ): Promise<ExtensionRoundOutcome> {
    const answer = await access(key, link);
    if (answer.kind === "unverified") return answer;
    checkedAt.set(key, deps.clock.now().getTime());
    if (answer.kind === "denied") {
      outcomes.set(key, answer);
      return answer;
    }
    const { fullName } = answer;
    const synced = await deps.git.sync(fullName);
    report(
      `sync ${key}`,
      synced.ok
        ? undefined
        : {
            error: new CountedFailure(
              `could not sync the extension repository ${fullName}: ${synced.detail}`,
            ),
          },
    );
    const outcome: ExtensionCheckOutcome = synced.ok
      ? await verdictAt(key, fullName, synced.sha)
      : { kind: "unsynced", empty: synced.empty === true };
    outcomes.set(key, outcome);
    return outcome;
  }

  return {
    beginRound() {
      const round = new Map<string, ExtensionRoundOutcome>();
      return {
        async check(link, { throttle }) {
          const key = link.githubId;
          const done = round.get(key);
          if (done !== undefined) return done;
          const remembered = outcomes.get(key);
          if (throttle && remembered !== undefined && recentlyChecked(key)) {
            return remembered;
          }
          const outcome = await checkOnce(key, link);
          round.set(key, outcome);
          return outcome;
        },
      };
    },
    last: (githubId) => outcomes.get(githubId),
    invalidate: (githubId) => {
      verdicts.delete(githubId);
      allowed.delete(githubId);
      checkedAt.delete(githubId);
      requested.set(githubId, deps.clock.now().getTime());
    },
    forget: (githubId) => {
      outcomes.delete(githubId);
      verdicts.delete(githubId);
      allowed.delete(githubId);
      checkedAt.delete(githubId);
      requested.set(githubId, deps.clock.now().getTime());
    },
    requestedAt: (githubId) => requested.get(githubId),
  };
}
