import type { DockerOverview } from "@/shared/api-types";
import { formatByteSize } from "@/shared/byte-size";
import { SANDBOX_STATE_LABELS, sandboxMemoryText } from "@/shared/sandbox-text";

/** 画面が知っている、準備と VM の様子。まだ読んでいなければ `reading`、一度も読めていなければ `unreadable`。 */
export type SeenDocker = DockerOverview | "reading" | "unreadable";

/** 準備の行ごとの、今の様子の文。 */
export type PreparationText = {
  readonly tool: string;
  readonly dockerLogin: string;
  readonly claudeLogin: string;
  /** VM の道具に、GitHub の認証が登録されているか。真のときだけ、行を出す。 */
  readonly hasGithubLogin: boolean;
  /** 足りないものがあって、人が準備をするか。 */
  readonly lacks: boolean;
};

const LOGGED_IN = "ログイン済み";
const UNREADABLE = "確認できません";

// 前の準備が足りないので、確かめられないもの。
const NOT_CHECKED = "未確認";

/**
 * 準備の行に出す文を決める。
 *
 * 前の準備が足りないと、後の準備は確かめられない。足りないのは、`未確認` の1つ前だけである。
 *
 * @param seen 画面が知っている様子。
 */
export function preparationTextOf(seen: SeenDocker): PreparationText {
  if (seen === "reading" || seen === "unreadable") {
    const text = seen === "reading" ? "確認中" : UNREADABLE;
    return {
      tool: text,
      dockerLogin: text,
      claudeLogin: text,
      hasGithubLogin: false,
      lacks: false,
    };
  }
  if (!seen.installed) {
    return {
      tool: "見つかりません",
      dockerLogin: NOT_CHECKED,
      claudeLogin: NOT_CHECKED,
      hasGithubLogin: false,
      lacks: true,
    };
  }
  // 入っていても、答えないことがある。
  const tool = seen.version ?? UNREADABLE;
  switch (seen.problem) {
    case "docker_not_ready":
      // ログインしていないときのほかに、道具が答えないときもある。
      return {
        tool,
        dockerLogin: UNREADABLE,
        claudeLogin: NOT_CHECKED,
        hasGithubLogin: false,
        lacks: true,
      };
    case "docker_login_missing":
      return {
        tool,
        dockerLogin: LOGGED_IN,
        claudeLogin: "未ログイン",
        hasGithubLogin: false,
        lacks: true,
      };
    case "docker_github_login":
    case null: {
      const hasGithubLogin = seen.problem !== null;
      return {
        tool,
        dockerLogin: LOGGED_IN,
        claudeLogin: LOGGED_IN,
        hasGithubLogin,
        lacks: hasGithubLogin,
      };
    }
  }
}

/**
 * VM の行の右端に置く、今の様子の文を決める。
 *
 * @param entry VM の1台。
 */
export function sandboxStateTextOf({
  sandbox,
}: Pick<DockerOverview["sandboxes"][number], "sandbox">): string {
  return sandbox === null ? UNREADABLE : SANDBOX_STATE_LABELS[sandbox.state];
}

/**
 * VM の行の、使っているメモリとディスクの文を決める。
 *
 * @param entry VM の1台。
 * @returns 分かっているものだけの並び。
 */
export function sandboxFactsOf(
  entry: DockerOverview["sandboxes"][number],
): readonly string[] {
  const { sandbox, diskBytes } = entry;
  const memory =
    sandbox?.state === "running" ? (sandbox.usage?.memory ?? null) : null;
  return [
    ...(memory === null ? [] : [sandboxMemoryText(memory)]),
    ...(diskBytes === null ? [] : [`ディスク ${formatByteSize(diskBytes)}`]),
  ];
}
