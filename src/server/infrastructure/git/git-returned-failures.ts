import type {
  ExtensionTemplate,
  TemplatePushAnswer,
} from "@/server/application/ports/extension-template";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { ReturnedFailure } from "@/server/domain/internal-error";
import type { FailureJudges } from "@/server/infrastructure/counted-port";

// git(libcurl)が、GitHub につながらないときに出す文と、通信が途中で切れたときの文。LC_ALL=C で訳させない。
// `unable to access` は、403 や 404 でも出るので、見分けに使わない。GitHub の側の障害(5xx)は、答えが返らないものとして含める。
const NETWORK_TEXT =
  /Could not resolve host|Failed to connect|Couldn't connect|Connection (?:refused|reset|timed out)|Operation (?:timed out|too slow)|Resolving timed out|Network is unreachable|SSL_ERROR|SSL_connect|early EOF|the remote end hung up unexpectedly|requested URL returned error: 5\d\d/i;

// 通信する git が、終わりを返さなかった。止まった通信を待って、時間切れになったものである。
const REMOTE_NOT_FINISHED =
  /^git (?:clone|fetch|ls-remote|push) could not run or did not finish/;

/**
 * git の失敗の理由が、GitHub につながらなかったことか。
 *
 * @param detail git の標準エラーを含む、失敗の理由。
 */
export function isGitNetworkFailure(detail: string): boolean {
  return NETWORK_TEXT.test(detail) || REMOTE_NOT_FINISHED.test(detail);
}

// 理由の文は、種類を見分けるためだけに読み、残さない。
function ofDetail(
  answer:
    { readonly ok: true } | { readonly ok: false; readonly detail: string },
): ReturnedFailure | undefined {
  if (answer.ok) return undefined;
  return isGitNetworkFailure(answer.detail) ? "git_network" : "git_failed";
}

/** 複製の git のうち、GitHub とつなぐメソッドの、失敗の種類の読み方。ほかのメソッドの失敗は、例外で届く。 */
export const GIT_FAILURE_JUDGES: Partial<FailureJudges<GitWorkspace>> = {
  // 空のリポジトリ(`empty`)は、通信も git も失敗していない。
  sync: (answer) =>
    !answer.ok && answer.empty === true ? undefined : ofDetail(answer),
  pullRequestCommits: ofDetail,
  fetchPullRequestHead: ofDetail,
};

/**
 * 拡張リポジトリのテンプレートの push の失敗を、答え1つにつき1件と数えるように包む。
 *
 * @param template 包むテンプレート。
 * @param count 失敗を1件数える関数。
 * @returns 同じ動きをするテンプレート。
 */
export function countTemplatePushFailures(
  template: ExtensionTemplate,
  count: (kind: ReturnedFailure) => void,
): ExtensionTemplate {
  return {
    prepare(author, signature) {
      const prepared = template.prepare(author, signature);
      if (!prepared.ok) return prepared;
      return {
        ok: true,
        push: async (fullName): Promise<TemplatePushAnswer> => {
          const answer = await prepared.push(fullName);
          const kind = ofDetail(answer);
          if (kind !== undefined) count(kind);
          return answer;
        },
      };
    },
  };
}
