import {
  isJoinedResolution,
  mergedForCi,
} from "@/server/application/join-conflict-resolution";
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
  type PrBodySince,
} from "@/server/application/run-work-item-prompts";
import { findTemplate } from "@/server/application/run-work-item-publish";
import {
  type ChangeRequest,
  type ChangeRequestEntry,
  type ChangeRequestReplyKind,
  CI_FIX_DECLINED_REPLY_BODY,
  CLEAN_MERGE_FOR_CI_REPLY_BODY,
  CLEAN_MERGE_REPLY_BODY,
  CONFLICT_GONE_REPLY_BODY,
  CONFLICT_UNCONFIRMED_REPLY_BODY,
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

/**
 * 取り込みのマージをしなかった実行の、衝突の解消の依頼の中身1件の答えを作る。
 *
 * GitHub の判断を確かめられなかった実行は、準備が、その文を先に保存している(`recordConflictView`)。保存した文がなければ、衝突していなかったと答える。
 * 直したと言っても、直すものがなかったので、種別は `answer` にする。
 *
 * @param entry 衝突の解消の依頼の中身。
 * @returns 保存する答え。
 */
export function unmergedReplyOf(entry: ChangeRequestEntry): EntryReply {
  return {
    entryId: entry.id,
    kind: "answer",
    body: entry.reply?.body ?? CONFLICT_GONE_REPLY_BODY,
  };
}

/**
 * 取り込みのマージをしないと決めた準備が、GitHub の判断を確かめられなかったことを、衝突の解消の依頼の答えとして保存する。
 *
 * 確かめた結果は、準備だけが知っている。再開した実行も同じ文で答えられるよう、答えとして残す。
 * 答えのない中身は、衝突していなかったと答えるので(`unmergedReplyOf`)、答えが変わる中身だけを書く。準備をやり直して、判断が変わったときも、書き直す。
 *
 * @param deps ports。
 * @param request 実行を始めた修正依頼。
 * @param confirmed GitHub も、衝突していないと確かめられたか。
 */
export function recordConflictView(
  deps: Pick<RunContext["deps"], "changeRequests" | "clock">,
  request: ChangeRequest,
  confirmed: boolean,
): void {
  const body = confirmed
    ? CONFLICT_GONE_REPLY_BODY
    : CONFLICT_UNCONFIRMED_REPLY_BODY;
  const replies = request.entries
    .filter(
      (entry) =>
        isConflictEntryKind(entry.kind) && unmergedReplyOf(entry).body !== body,
    )
    .map((entry) => ({ entryId: entry.id, kind: "answer" as const, body }));
  if (replies.length > 0) {
    deps.changeRequests.recordReplies(replies, deps.clock.now());
  }
}

/**
 * 取り込みのマージに進むと決めた準備が、前の準備の保存した、衝突の解消の依頼の答えを消す。
 *
 * 準備をやり直して、判断が「マージしない」から変わったときのためである。残すと、「衝突していませんでした」などの古い答えを、済んだ答えとして数えてしまう(`settledKind`)。
 *
 * @param deps ports。
 * @param request 実行を始めた修正依頼。
 */
export function clearConflictReplies(
  deps: Pick<RunContext["deps"], "changeRequests">,
  request: ChangeRequest,
): void {
  const answered = request.entries
    .filter((entry) => isConflictEntryKind(entry.kind) && entry.reply !== null)
    .map((entry) => entry.id);
  if (answered.length > 0) deps.changeRequests.clearReplies(answered);
}

/**
 * 落ちた CI の修正を見送らせるかを決めた結果を、その中身の答えに残す。
 *
 * 見送らせるなら、`decline` を決まった文で先に保存する。エージェントの答えを得られなくても、直した回数に数えないため(`ciFixStreak`)。
 * 見送らせないなら、前の準備が保存した答えを消す。準備をやり直して、判断が変わったときのためである。
 *
 * @param deps ports。
 * @param entry 落ちた CI の修正の中身。
 * @param declined 見送らせるか。
 */
export function recordCiFixDecline(
  deps: Pick<RunContext["deps"], "changeRequests" | "clock">,
  entry: ChangeRequestEntry,
  declined: boolean,
): void {
  if (declined) {
    deps.changeRequests.recordReplies(
      [
        {
          entryId: entry.id,
          kind: "decline",
          body: CI_FIX_DECLINED_REPLY_BODY,
        },
      ],
      deps.clock.now(),
    );
  } else if (entry.reply !== null) {
    deps.changeRequests.clearReplies([entry.id]);
  }
}

/**
 * ファクトリーが先に保存した、CI の修正の見送り(`recordCiFixDecline`)が、答えとして残っているか。
 *
 * @param entry 依頼の中身。
 */
export function hasCiFixDecline(entry: ChangeRequestEntry): boolean {
  return entry.reply?.body === CI_FIX_DECLINED_REPLY_BODY;
}

// 取り込みのマージを push した後に答える中身か。答えの文が「push しました」と言うので、push が通るまで保存しない。
function awaitsPush(context: RunContext, entry: ChangeRequestEntry): boolean {
  return mergedCleanly(context) && isConflictEntryKind(entry.kind);
}

// 答えを頼まなくてよい中身の、答えの種別。頼む必要があれば undefined。
function settledKind(
  context: RunContext,
  entry: ChangeRequestEntry,
): ChangeRequestReplyKind | undefined {
  return awaitsPush(context, entry) ? "fix" : entry.reply?.kind;
}

// 保存する、中身1件の答え。
// 衝突の解消の依頼の中身で、マージしなかったときは、エージェントの答えによらず、決まった文で答える。
function replyOf(
  context: RunContext,
  entry: ChangeRequestEntry,
  kind: ChangeRequestReplyKind,
  body: string,
): EntryReply {
  return context.resolution === null && isConflictEntryKind(entry.kind)
    ? unmergedReplyOf(entry)
    : { entryId: entry.id, kind, body };
}

/**
 * 衝突なしに取り込めたマージのコミットを push した後に、衝突の解消の依頼の答えを、決まった文で保存する。
 *
 * push の前に保存すると、push しなかった実行にも「push しました」が残るためである。ほかの実行では、何もしない。
 * 落ちた CI の修正のために取り込んだ実行は、GitHub の判断を確かめていないので、それに触れない文にする。
 *
 * @param context push を終えた、修正の実行。
 * @param request 実行を始めた修正依頼。
 */
export function recordPushedMergeReplies(
  context: RunContext,
  request: ChangeRequest,
): void {
  const body = mergedForCi(context.resolution, request)
    ? CLEAN_MERGE_FOR_CI_REPLY_BODY
    : CLEAN_MERGE_REPLY_BODY;
  const replies = request.entries
    .filter((entry) => awaitsPush(context, entry))
    .map((entry) => ({
      entryId: entry.id,
      kind: "fix" as const,
      body,
    }));
  if (replies.length === 0) return;
  const { changeRequests, clock } = context.deps;
  changeRequests.recordReplies(replies, clock.now());
}

// 答えを保存し、すべての中身の種別を並び順に返す。push の後に答える中身は、保存せずに `fix` とする。
function saveReplies(
  context: RunContext,
  entries: readonly ChangeRequestEntry[],
  replies: readonly EntryReply[],
): readonly ChangeRequestReplyKind[] {
  const { changeRequests, clock } = context.deps;
  const held = new Set(
    entries
      .filter((entry) => awaitsPush(context, entry))
      .map((entry) => entry.id),
  );
  changeRequests.recordReplies(
    replies.filter((reply) => !held.has(reply.entryId)),
    clock.now(),
  );
  return replies.map((reply) => (held.has(reply.entryId) ? "fix" : reply.kind));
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
  /** 今の本文を書いた時点と、その後に変わったファイル。省くと、前の実行の確認を、本文に残させない。 */
  readonly since?: PrBodySince | undefined;
  /** PR 前のレビューの指摘のうち、まだ解けていないもの。あれば、本文と並べて、後の修正で解けたかを頼む。省くと、頼まない。 */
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
    since: body.since,
    merged: context.resolution !== null,
  };
}

// 頼む答えが残っていない実行(答えを保存済みか、push の後に決まった文で答える実行)に、本文だけを書かせる。前のセッションを続ける。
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
// ファクトリーが見送らせた CI の修正は、直したことにせず、先に保存した見送りのままにする。
function recordStandIns(
  context: RunContext,
  entries: readonly ChangeRequestEntry[],
  body: string,
): RepliesResult {
  const replies = entries.map((entry) =>
    hasCiFixDecline(entry)
      ? replyOf(context, entry, "decline", CI_FIX_DECLINED_REPLY_BODY)
      : replyOf(context, entry, "fix", body),
  );
  return {
    kinds: saveReplies(context, entries, replies),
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
 * どちらのときも、ファクトリーが見送らせた CI の修正だけは、先に保存した見送りのままにする(`recordCiFixDecline`)。
 * 取り込みのマージをしなかった衝突の解消の依頼の中身には、エージェントの答えによらず、決まった文の `answer` を書く(`unmergedReplyOf`)。
 * 衝突なしに取り込めたマージのコミットを push する実行(`mergedCleanly`)では、同じ中身の答えを保存せず、種別だけを `fix` として返す。保存は、push の後に行う(`recordPushedMergeReplies`)。
 * 保存は、残りのすべての中身を1つのトランザクションで書く。その後に実行が失敗しても、答えは残る。
 * 頼む中身がないとき(すべての答えを保存した後に再開した実行と、push の後に答える中身だけの依頼)は、答えを頼まない。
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
  const settled = entries.flatMap((entry) => settledKind(context, entry) ?? []);
  const bodyAsk = await prBodyAsk(context, body);
  if (settled.length === entries.length) {
    // 頼む答えはない。本文だけを頼む。
    return {
      kinds: settled,
      ...(bodyAsk?.kind === "revise"
        ? await askPrBodyAlone(context, bodyAsk)
        : { prBody: undefined, resolvedFindings: [] }),
    };
  }
  for (let ask = 0; ask < MAX_ASKS; ask += 1) {
    const launch = () =>
      askInForm(context.session, {
        prompt: async (form) =>
          entryRepliesPrompt(
            entries.length,
            ask > 0,
            bodyAsk,
            form,
            isJoinedResolution(context.resolution, request),
            mergedCleanly(context) && mergedForCi(context.resolution, request),
          ),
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
      return {
        kinds: saveReplies(context, entries, replies),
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
