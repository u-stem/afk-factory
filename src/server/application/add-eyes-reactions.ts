import type { GithubReactions } from "@/server/application/ports/github-reactions";

/** 1回の回で、リアクションをつける数の上限。残りは、つけない。GitHub の、書き込みの続けて出す数の決まりに、近づけないため。 */
export const MAX_REACTIONS_PER_ROUND = 10;

/** 続けてつける2つの間に置く長さ(ミリ秒)。GitHub は、書き込みを1秒以上空けるよう求めている。 */
export const REACTION_PAUSE_MS = 1000;

/**
 * 1回の回の、リアクションをつけた数。回ごとに1つ作り、その回のすべての PR で、同じものを渡す。
 * 上限と間を、PR ごとでなく、回ぜんたいで守るため。
 */
export type ReactionRound = { reacted: number };

/** 新しい回の、数を作る。 */
export function newReactionRound(): ReactionRound {
  return { reacted: 0 };
}

/**
 * 受け取ったコメントに、目(`EYES`)のリアクションをつける。受け取ったことを、書いた人に伝えるためである。
 *
 * 1つのコメントに、1回だけ試す。つけられなくても、受け取りと再レビューは、止めない。
 * 試し直す仕組みは持たない。受け取ったコメントを、次の回に拾い直さないためである。
 * 数は、1回の回に `MAX_REACTIONS_PER_ROUND` 件までで、続けてつける2つの間に `REACTION_PAUSE_MS` を置く。上限を超えた分は、つけない。
 * 上限と間は、回(`ReactionRound`)ぜんたいで数える。PR をまたいでも、続けてつける2つの間は空く。つけられなかったものも、数に入れる。
 * 回数の上限に当たったら、残りをつけずに、`backoff` を返す。
 * ログには、固定の文と、場所と、結果の区分だけを書く。コメントの本文と ID は書かない。
 *
 * @param round この回の数。呼ぶたびに増える。
 * @param deps `reactions` はリアクションをつける ports。`pause` は、続けてつける2つの間の待ち(ミリ秒を渡す)。`log` は、英語の1行を渡す。
 * @param subjectIds リアクションをつけるコメントの ID(GraphQL のノードの ID)。古い順に渡す。
 * @param where ログに書く、PR の場所(`owner/name#番号`)。
 * @returns `backoff` は、回数の上限に当たったことを表す。呼ぶ側は、しばらく GitHub に問い合わせない。
 */
export async function addEyesReactions(
  round: ReactionRound,
  deps: {
    readonly reactions: GithubReactions;
    readonly pause: (ms: number) => Promise<void>;
    readonly log: (message: string) => void;
  },
  subjectIds: readonly string[],
  where: string,
): Promise<"done" | "backoff"> {
  const kept = subjectIds.slice(
    0,
    Math.max(0, MAX_REACTIONS_PER_ROUND - round.reacted),
  );
  const dropped = subjectIds.length - kept.length;
  if (dropped > 0) {
    deps.log(
      `Did not react to ${dropped} comment(s) of ${where}: more than ${MAX_REACTIONS_PER_ROUND} in a round`,
    );
  }
  for (const subjectId of kept) {
    if (round.reacted > 0) await deps.pause(REACTION_PAUSE_MS);
    round.reacted += 1;
    const answer = await deps.reactions.addEyes({ subjectId });
    if (answer.ok) continue;
    deps.log(`Could not react to a comment of ${where}: ${answer.outcome}`);
    if (answer.outcome === "rate_limited") return "backoff";
  }
  return "done";
}
