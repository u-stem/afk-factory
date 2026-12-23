import type { EntryReply } from "@/server/application/ports/change-request-repository";
import {
  askInForm,
  untilRunLimit,
} from "@/server/application/run-work-item-answer";
import {
  mergedCleanly,
  type RunContext,
  RunFailure,
} from "@/server/application/run-work-item-context";
import {
  entryRepliesPrompt,
  type PrBodyAsk,
  prBodyPrompt,
} from "@/server/application/run-work-item-prompts";
import { findTemplate } from "@/server/application/run-work-item-publish";
import {
  type ChangeRequest,
  type ChangeRequestEntry,
  type ChangeRequestReplyKind,
  CLEAN_MERGE_REPLY_BODY,
  CONFLICT_GONE_REPLY_BODY,
  FALLBACK_FIX_REPLY_BODY,
  isConflictEntryKind,
  limitedReplyBody,
} from "@/server/domain/change-request";
import type {
  LaterResolution,
  NumberedFinding,
} from "@/server/domain/pre-pr-review-fix";
import type { RunLimit } from "@/server/domain/run";
import { REPLYING_LAUNCH } from "@/server/domain/work-log";

// 答えを頼む回数。1回目が決まった形でなければ、もう1回だけ頼む。
const MAX_ASKS = 2;

// 保存する、中身1件の答え。
// 衝突の解消の依頼の中身で、衝突がもうなかった(マージしなかった)ときは、エージェントの答えによらず、決まった文で答える。
// 直したと言っても、直すものがなかったので、答えの種別も `answer` にする。
// 衝突なしに取り込めて、そのマージのコミットを push するときも、決まった文で答える。種別は `fix` にする。
function replyOf(
  context: RunContext,
  entry: ChangeRequestEntry,
  kind: ChangeRequestReplyKind,
  body: string,
): EntryReply {
  if (isConflictEntryKind(entry.kind)) {
    if (context.resolution === null) {
      return {
        entryId: entry.id,
        kind: "answer",
        body: CONFLICT_GONE_REPLY_BODY,
      };
    }
    if (mergedCleanly(context)) {
      return { entryId: entry.id, kind: "fix", body: CLEAN_MERGE_REPLY_BODY };
    }
  }
  return { entryId: entry.id, kind, body };
}

/**
 * 既定のブランチの取り込みだけを push する実行の答えを、エージェントに頼まずに、決まった文で保存する。
 *
 * @param context 準備を終えた、衝突なしに取り込めた実行(`mergedCleanly`)。
 * @param request 衝突の解消の依頼だけでできた修正依頼。
 */
export function recordCleanMergeReplies(
  context: RunContext,
  request: ChangeRequest,
): void {
  recordStandIns(context, request.entries, CLEAN_MERGE_REPLY_BODY);
}

/** 答えを書かせた結果。 */
export type RepliesResult = {
  readonly kinds: readonly ChangeRequestReplyKind[];
  readonly prBody: string | undefined;
  /** 後の修正で解けたと答えた PR 前の指摘。確かめる前の答えである。本文を書き直させなかったときは空。 */
  readonly resolvedFindings: readonly LaterResolution[];
  /** 書かせる起動が達した、実行の上限。達しなければ持たない。あれば、`prBody` はない。 */
  readonly limit?: RunLimit;
};

/** コミットを足した実行が、本文の書き直しを頼むときの材料。 */
type PrBodyRequest = {
  /** ファクトリーが前に書いた本文(控え)。なければ null で、頼まない。 */
  readonly current: string | null;
  /** PR ぜんたいで変えた既存のテストのファイル。あれば、本文にテストの節を頼む。省くと、頼まない。 */
  readonly changedTests?: readonly string[];
  /** PR 前のレビューの指摘のうち、直していないもの。あれば、本文と並べて、後の修正で解けたかを頼む。省くと、頼まない。 */
  readonly openFindings?: readonly NumberedFinding[];
};

// 本文をどう頼むか。控えがあれば、テンプレートを添えて書き直させ、なければ書き換えないと伝える。頼まないとき(コミットを足していない)は undefined。
async function prBodyAsk(
  context: RunContext,
  body: PrBodyRequest | undefined,
): Promise<PrBodyAsk | undefined> {
  if (body === undefined) return undefined;
  if (body.current === null) return { kind: "keep" };
  return {
    kind: "revise",
    current: body.current,
    template: await findTemplate(context),
    nextNonce: () => context.deps.ids.generate(),
    changedTests: body.changedTests ?? [],
    openFindings: body.openFindings ?? [],
  };
}

// 答えを保存済みの実行に、本文だけを書かせる。前のセッションを続ける。
// セッションがなければ、新しいセッションで頼む。そのセッションは、今の本文とテンプレートだけを知っているので、本文は、今の本文に近い文になる。
// 実行の金額か時間の上限に達したときと、形に沿わない答えは、本文なしとして扱う。ほかの理由で完了しなければ、その失敗をそのまま投げる。
async function askPrBodyAlone(
  context: RunContext,
  ask: Extract<PrBodyAsk, { kind: "revise" }>,
): Promise<Omit<RepliesResult, "kinds">> {
  const { entryReplies } = context.deps;
  const asked = await untilRunLimit(() =>
    askInForm(context.session, {
      prompt: async (form) => prBodyPrompt(ask, form),
      jsonSchema: entryReplies.prBodyJsonSchema,
      purpose: "text",
      label: REPLYING_LAUNCH,
    }),
  );
  if (asked.kind === "limited") {
    return { prBody: undefined, resolvedFindings: [], limit: asked.limit };
  }
  const { value } = asked.outcome;
  return {
    prBody: entryReplies.parsePrBody(value),
    resolvedFindings: entryReplies.parseResolvedFindings(value),
  };
}

// コミットを足した実行が、答えを得られなかったときに、すべての中身へ決まった文の答えを保存する。本文は書き直さない。
function recordStandIns(
  context: RunContext,
  entries: readonly ChangeRequestEntry[],
  body: string,
): RepliesResult {
  const { deps } = context;
  const replies = entries.map((entry) => replyOf(context, entry, "fix", body));
  deps.changeRequests.recordReplies(replies, deps.clock.now());
  return {
    kinds: replies.map((reply) => reply.kind),
    prBody: undefined,
    resolvedFindings: [],
  };
}

/**
 * 修正の実行の作業の後に、依頼の中身ごとの答えを、エージェントに書かせて保存する。
 *
 * 作業と同じセッションで頼む。続けるセッションのキャッシュを読めるときは、作業と同じ道具で、呼び出しを断り、`json` の囲み1つの文で答えさせる。読めないときは、道具を渡さず、形に沿った結果で答えさせる(`askInForm`)。
 * 答えは、中身の番号が過不足なく揃った決まった形だけを受ける(`EntryRepliesFormat`)。どちらの渡し方でも、同じ検査で読む。形に沿わなければ、同じ渡し方で、1回だけ頼み直す。
 * 読めなかった答えの文は、どこにも載せない。保存する答えは、検査に通ったものか、決まった文だけである。
 * 2回とも形に沿わなければ、コミットがあるときは、すべての中身を「直した」(`fix`)にし、決まった文を答えにする。
 * 頼む起動が、実行の金額か時間の上限に達したときも、コミットがあれば投げず、答えを書けなかったと分かる決まった文を、すべての中身の答えにする(`limitedReplyBody`)。検証を通ったコミットを、答えが書けないことで失わないため。コミットがなければ、上限の失敗をそのまま投げる。
 * コミットがないときは、答えが決まらないので、`no_commits` の失敗にする。何も保存しない。
 * 衝突がもうなかった衝突の解消の依頼の中身には、エージェントの答えによらず、決まった文の `answer` を書く(`CONFLICT_GONE_REPLY_BODY`)。
 * 衝突なしに取り込めたマージのコミットを push する実行(`mergedCleanly`)では、同じ中身に、決まった文の `fix` を書く(`CLEAN_MERGE_REPLY_BODY`)。
 * 保存は、すべての中身を1つのトランザクションで書く。その後に実行が失敗しても、答えは残る。
 * すべての中身が答えを持っているとき(一時停止から再開した実行)は、答えを頼まずに、保存した答えを返す。
 * このとき、本文を頼む場合(コミットを足した実行で、控えがある)は、本文だけを1回頼む(`prBodyPrompt`)。頼み直さない。この起動が上限に達したら、本文なしとして、保存した答えを返す。
 *
 * @param context 準備を終えた修正の実行。
 * @param request 実行を始めた修正依頼。中身の並びが、答えの番号(1 から)になる。
 * @param committed この実行がコミットを足したか。形に沿った答えが得られないときと、上限に達したときの扱いを決める。
 * @param body コミットを足した実行が、PR の本文の書き直しを頼むときの材料。`current` はファクトリーが前に書いた本文で、控えがなければ null で、頼まない。`changedTests` は、変えた既存のテストのファイル。`openFindings` は、後の修正で解けたかを頼む PR 前の指摘。省くと、本文のことを頼まない。
 * @returns `kinds` は中身の並び順の、答えの種別。`prBody` は、エージェントが書き直した本文。頼まなかったとき、書かなかったとき、形に沿った答えが得られなかったときは undefined。`resolvedFindings` は、本文と並べて答えた、後の修正で解けた PR 前の指摘で、確かめる前のもの。`limit` は、起動が達した上限で、達しなければ持たない。
 */
export async function recordEntryReplies(
  context: RunContext,
  request: ChangeRequest,
  committed: boolean,
  body?: PrBodyRequest,
): Promise<RepliesResult> {
  const { deps } = context;
  const { entries } = request;
  const stored = entries.flatMap((entry) =>
    entry.reply === null ? [] : [entry.reply.kind],
  );
  const bodyAsk = await prBodyAsk(context, body);
  if (stored.length === entries.length) {
    // 答えは、もう保存してある。本文だけを頼む。
    return {
      kinds: stored,
      ...(bodyAsk?.kind === "revise"
        ? await askPrBodyAlone(context, bodyAsk)
        : { prBody: undefined, resolvedFindings: [] }),
    };
  }
  for (let ask = 0; ask < MAX_ASKS; ask += 1) {
    const launch = () =>
      askInForm(context.session, {
        prompt: async (form) =>
          entryRepliesPrompt(entries.length, ask > 0, bodyAsk, form),
        jsonSchema: deps.entryReplies.jsonSchema,
        purpose: "text",
        // 答えを書く起動は、段階ではなく、答えを書く起動として区切る。起動した時点の段階は、何のための起動かを言わないため。
        label: REPLYING_LAUNCH,
      });
    // コミットがなければ、送るものがないので、上限の失敗も受け止めない。
    const asked = committed
      ? await untilRunLimit(launch)
      : { kind: "answered" as const, outcome: await launch() };
    if (asked.kind === "limited") {
      return {
        ...recordStandIns(context, entries, limitedReplyBody(asked.limit)),
        limit: asked.limit,
      };
    }
    const { value } = asked.outcome;
    const drafts = deps.entryReplies.parse(value, entries.length);
    // 形に沿った答えは、中身の数と同じ数になる。食い違えば、形に沿わない答えとして、頼み直す。
    const replies = entries.flatMap((entry, index) => {
      const draft = drafts?.[index];
      return draft === undefined
        ? []
        : [replyOf(context, entry, draft.kind, draft.body)];
    });
    if (replies.length === entries.length) {
      deps.changeRequests.recordReplies(replies, deps.clock.now());
      return {
        kinds: replies.map((reply) => reply.kind),
        // 控えがないか、コミットを足していなければ、本文は頼んでいないので、書いてあっても受けない。
        prBody:
          bodyAsk?.kind === "revise"
            ? deps.entryReplies.parsePrBody(value)
            : undefined,
        resolvedFindings:
          bodyAsk?.kind === "revise"
            ? deps.entryReplies.parseResolvedFindings(value)
            : [],
      };
    }
  }
  if (!committed) {
    throw new RunFailure(
      "no_commits",
      "the agent made no commits and did not answer the request in the expected form",
    );
  }
  return recordStandIns(context, entries, FALLBACK_FIX_REPLY_BODY);
}
