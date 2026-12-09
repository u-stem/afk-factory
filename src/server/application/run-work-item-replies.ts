import {
  type RunContext,
  RunFailure,
} from "@/server/application/run-work-item-context";
import { entryRepliesPrompt } from "@/server/application/run-work-item-prompts";
import {
  type ChangeRequest,
  type ChangeRequestReplyKind,
  FALLBACK_FIX_REPLY_BODY,
} from "@/server/domain/change-request";

// 答えを頼む回数。1回目が決まった形でなければ、もう1回だけ頼む。
const MAX_ASKS = 2;

/**
 * 修正の実行の作業の後に、依頼の中身ごとの答えを、エージェントに書かせて保存する。
 *
 * 道具を渡さずに、作業と同じセッションで頼む(`AgentSession.answer`)。
 * 答えは、中身の番号が過不足なく揃った決まった形だけを受ける(`EntryRepliesFormat`)。形に沿わなければ、1回だけ頼み直す。
 * 2回とも形に沿わなければ、コミットがあるときは、すべての中身を「直した」(`fix`)にし、決まった文を答えにする。
 * コミットがないときは、答えが決まらないので、`no_commits` の失敗にする。何も保存しない。
 * 保存は、すべての中身を1つのトランザクションで書く。その後に実行が失敗しても、答えは残る。
 * すべての中身が答えを持っているとき(一時停止から再開した実行)は、頼まずに、保存した答えを返す。
 *
 * @param context 準備を終えた修正の実行。
 * @param request 実行を始めた修正依頼。中身の並びが、答えの番号(1 から)になる。
 * @param committed この実行がコミットを足したか。形に沿った答えが得られないときの扱いを決める。
 * @returns 中身の並び順の、答えの種別。
 */
export async function recordEntryReplies(
  context: RunContext,
  request: ChangeRequest,
  committed: boolean,
): Promise<readonly ChangeRequestReplyKind[]> {
  const { deps } = context;
  const { entries } = request;
  const stored = entries.flatMap((entry) =>
    entry.reply === null ? [] : [entry.reply.kind],
  );
  if (stored.length === entries.length) return stored;
  for (let ask = 0; ask < MAX_ASKS; ask += 1) {
    const outcome = await context.session.answer(
      entryRepliesPrompt(entries.length, ask > 0),
      deps.entryReplies.jsonSchema,
    );
    const drafts = deps.entryReplies.parse(
      outcome.structuredOutput,
      entries.length,
    );
    // 形に沿った答えは、中身の数と同じ数になる。食い違えば、形に沿わない答えとして、頼み直す。
    const replies = entries.flatMap((entry, index) => {
      const draft = drafts?.[index];
      return draft === undefined
        ? []
        : [{ entryId: entry.id, kind: draft.kind, body: draft.body }];
    });
    if (replies.length === entries.length) {
      deps.changeRequests.recordReplies(replies, deps.clock.now());
      return replies.map((reply) => reply.kind);
    }
  }
  if (!committed) {
    throw new RunFailure(
      "no_commits",
      "the agent made no commits and did not answer the request in the expected form",
    );
  }
  deps.changeRequests.recordReplies(
    entries.map((entry) => ({
      entryId: entry.id,
      kind: "fix",
      body: FALLBACK_FIX_REPLY_BODY,
    })),
    deps.clock.now(),
  );
  return entries.map(() => "fix");
}
