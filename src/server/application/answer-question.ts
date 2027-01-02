import { agentUnavailable } from "@/server/application/agent-availability";
import {
  assistantQuestionPrompt,
  assistantSystemPrompt,
  type AssistantTurn,
} from "@/server/application/assistant-prompts";
import type { AssistantSessions } from "@/server/application/assistant-sessions";
import {
  factoryStatusPart,
  openWorkItemsPart,
  viewPart,
  workItemParts,
} from "@/server/application/assistant-status";
import type { FactoryHold } from "@/server/application/factory-hold";
import type { GetFactory } from "@/server/application/get-factory";
import type { InFlightWork } from "@/server/application/in-flight-work";
import type { ListWorkItems } from "@/server/application/list-work-items";
import { NameOnly } from "@/server/application/loggable-error";
import type {
  AssistantAgent,
  AssistantAgentEvent,
  AssistantOutcome,
  AssistantRequest,
} from "@/server/application/ports/assistant-agent";
import type { Clock } from "@/server/application/ports/clock";
import type { CodexLogin } from "@/server/application/ports/codex-login";
import type {
  DocumentLibrary,
  GuidePage,
} from "@/server/application/ports/document-library";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type {
  ScratchSpace,
  ScratchSpaces,
} from "@/server/application/ports/scratch-spaces";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { AssistantWorkItems } from "@/server/application/use-assistant-tools";
import {
  type AnswerFilter,
  ASSISTANT_LIMITS,
  type AssistantEvent,
  type AssistantFailure,
  createAnswerFilter,
  resolveSources,
} from "@/server/domain/assistant";
import { isCodexModel } from "@/server/domain/codex-model";

/** 画面が送る質問。長さと件数の上限は、入口が確かめている。 */
export type AssistantQuestion = {
  /** 質問した画面の会話の ID。画面は、答えている間は次を送らないので、同じ会話の次の質問は、前の答えを止めたことを示す。 */
  readonly conversation: string;
  readonly question: string;
  /** 見ている画面。 */
  readonly view: { readonly path: string };
  /** 今までの会話。古い順。 */
  readonly turns: readonly AssistantTurn[];
};

/**
 * エージェントを起こさずに断った理由。
 *
 * - `held`: 更新の準備で、新しい作業を止めている
 * - `not_logged_in`: Claude にログインしていない
 * - `codex_not_logged_in`: 基本のモデルが codex のもので、codex にログインしていないか、確かめられない
 * - `usage_limited`: 利用の上限に達している。`untilMs` は解ける時刻(UTC のミリ秒)
 * - `assistant_busy`: ほかの質問に答えている
 */
export type AssistantRefusal =
  | {
      readonly reason:
        "held" | "not_logged_in" | "codex_not_logged_in" | "assistant_busy";
    }
  | { readonly reason: "usage_limited"; readonly untilMs: number };

/** 質問を受けた結果。`done` は、答え終えて後片付けを済ませたときに解ける。拒否はしない。 */
type AnswerQuestionResult =
  | { readonly ok: true; readonly done: Promise<void> }
  | { readonly ok: false; readonly refusal: AssistantRefusal };

export type AnswerQuestion = (
  question: AssistantQuestion,
  emit: (event: AssistantEvent) => void,
  signal: AbortSignal,
) => Promise<AnswerQuestionResult>;

type Deps = {
  readonly status: Pick<
    FactoryStatus,
    "login" | "lastRateLimit" | "recordRateLimit"
  >;
  readonly codexLogin: Pick<CodexLogin, "check">;
  readonly runs: Pick<RunRepository, "listPaused">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  /** 起こすときの設定から、モデルと effort を選ぶ。 */
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly clock: Clock;
  readonly hold: Pick<FactoryHold, "active">;
  /** 答えている間を数える。応答を返し始めた後も答えは続くので、API の要求の数え方では足りない。 */
  readonly inFlight: Pick<InFlightWork, "begin">;
  readonly agent: AssistantAgent;
  readonly scratch: ScratchSpaces;
  readonly sessions: Pick<AssistantSessions, "open" | "close">;
  readonly library: Pick<DocumentLibrary, "guide">;
  readonly getFactory: GetFactory;
  readonly listWorkItems: ListWorkItems;
  readonly items: AssistantWorkItems;
  /** 区切りの名前に付ける、推測できない値を作る。 */
  readonly ids: IdGenerator;
  /** 終わり方の1行を残す。質問も、答えも、状況も渡さない。 */
  readonly log: (message: string) => void;
  /** 失敗を残す。`error` は、例外の呼び方だけの文字列である。 */
  readonly logError: (message: string, error: unknown) => void;
};

// タスクの詳細の画面のパス。後ろには、タブの名前が続く。
const ITEM_PATH = /^\/items\/([0-9a-f-]{36})(?:\/|$)/i;

/**
 * 画面の質問に答えるユースケースを作る。
 *
 * 断る理由は、更新の準備、ログイン、利用の上限、ほかの質問の順に見る。自動進行の入切と、確認待ちの上限と、使用率では断らない。人が頼んだ作業なので。
 * 答えるのは、サーバーで1つずつである。
 * エージェントには、使い方の全ページと、今の状況と、読むだけの3つの道具だけを渡す。
 * 起こしてから返すので、返した後に断ることはない。答えは、`emit` で、起きた順に伝える。
 * 作業のフォルダと接続の値は、質問ごとに作り、どの終わり方でも消す。
 *
 * @param deps 断る理由と状況の読み出し、エージェント、使い捨ての場所、接続の値。
 * @returns 質問、起きたことを受ける関数、止める合図を受けて、断る理由か、答え終わりを待つ `Promise` を返す関数。
 *   準備の失敗(場所を作れないなど)は、投げる。
 */
export function createAnswerQuestion(deps: Deps): AnswerQuestion {
  // 同時に答えるのは1つだけ。判定から立てるまでに await を挟まない。
  let answering: Answering | undefined;
  let received = 0;
  return async (question, emit, signal) => {
    // ログインの確かめを待つ間に、後の質問が追い越すことがあるので、受けた順を、待つ前に決める。
    received += 1;
    const asked = { conversation: question.conversation, order: received };
    if (deps.hold.active()) return refused({ reason: "held" });
    const unavailable = await agentUnavailable(
      deps,
      isCodexModel(deps.settings.get().agentModel),
    );
    if (unavailable !== undefined) return refused(unavailable);
    // 止めた答えは、エージェントを片付ける間も残る。「止める」の直後に聞いた人を断らないよう、終わりを待つ。
    while (answering !== undefined && givenUp(answering, asked)) {
      answering.stop.abort();
      await answering.ended;
    }
    if (answering !== undefined) return refused({ reason: "assistant_busy" });
    const ended = Promise.withResolvers<void>();
    const stop = new AbortController();
    const stopped = AbortSignal.any([signal, stop.signal]);
    answering = {
      ...asked,
      stop,
      signal: stopped,
      ended: ended.promise,
    };
    const endWork = deps.inFlight.begin();
    const free = () => {
      answering = undefined;
      endWork();
      ended.resolve();
    };
    try {
      const guide = await deps.library.guide();
      const prompt = await promptOf(deps, question);
      const space = await deps.scratch.open();
      // 準備の間に、止める頼みが来たかもしれない。ここから起こすまでは、await を挟まない。
      if (deps.hold.active()) {
        await removeQuietly(deps, space);
        free();
        return refused({ reason: "held" });
      }
      const last = answerIn(deps, space, { guide, prompt }, emit, stopped);
      // 終わりは、次の質問を受けられるようになってから伝える。画面が、伝えた直後に次を聞いても、断らないため。
      return { ok: true, done: last.finally(free).then(emit) };
    } catch (error) {
      free();
      throw error;
    }
  };
}

/** 質問した会話と、受けた順。 */
type Asked = { readonly conversation: string; readonly order: number };

/** 答えている質問。 */
type Answering = Asked & {
  /** 画面が切れたと分かる前に、止めるためのもの。 */
  readonly stop: AbortController;
  /** 画面が切れたか、`stop` で止めたかを知らせる。 */
  readonly signal: AbortSignal;
  readonly ended: Promise<void>;
};

// 答えを待つ人が、もういないか。画面が切れたことは、次の質問より後に届くことがあるので、同じ会話の後の質問でも分かる。
function givenUp(answering: Answering, next: Asked): boolean {
  return (
    answering.signal.aborted ||
    (answering.conversation === next.conversation &&
      answering.order < next.order)
  );
}

function refused(refusal: AssistantRefusal): AnswerQuestionResult {
  return { ok: false, refusal };
}

// 質問を、今の状況と会話を添えて頼む文にする。
async function promptOf(
  deps: Deps,
  { question, view, turns }: AssistantQuestion,
): Promise<string> {
  const factory = await deps.getFactory();
  const id = ITEM_PATH.exec(view.path)?.[1];
  const viewed = id === undefined ? undefined : deps.items.getWorkItem(id);
  return assistantQuestionPrompt(
    {
      status: [
        factoryStatusPart(factory, deps.clock.now()),
        openWorkItemsPart(deps.listWorkItems().items),
        viewPart(view.path, viewed?.number),
        ...(id === undefined || viewed === undefined
          ? []
          : workItemParts(viewed, deps.items.listRuns(id))),
      ],
      turns,
      question,
    },
    () => deps.ids.generate(),
  );
}

// エージェントを起こし、答えを伝え、場所と接続の値を片付ける。終わりの1件は、伝えずに返す。拒否はしない。
async function answerIn(
  deps: Deps,
  space: ScratchSpace,
  input: { readonly guide: readonly GuidePage[]; readonly prompt: string },
  emit: (event: AssistantEvent) => void,
  signal: AbortSignal,
): Promise<AssistantEvent> {
  const startedAt = deps.clock.now().getTime();
  const token = deps.sessions.open();
  const answer = createAnswer(emit);
  try {
    // アシスタントは、基本のモデルと effort で動く。作業の目的ごとの上書きは使わない。
    const { agentModel, agentEffort } = deps.settings.get();
    const request: AssistantRequest = {
      cwd: space.dir,
      systemPrompt: assistantSystemPrompt(input.guide),
      prompt: input.prompt,
      token,
      model: agentModel,
      effort: agentEffort,
      budgetUsd: ASSISTANT_LIMITS.budgetUsd,
      timeoutMs: ASSISTANT_LIMITS.timeoutMs,
    };
    const outcome = await deps.agent.answer(
      request,
      (event) => answer.receive(event),
      signal,
    );
    const durationMs = deps.clock.now().getTime() - startedAt;
    deps.log(
      `Assistant finished: outcome=${outcome.kind} duration=${durationMs}ms costUsd=${outcome.costUsd ?? "unknown"} toolCalls=${answer.toolCalls()}`,
    );
    if (outcome.rateLimit !== null) {
      deps.status.recordRateLimit(outcome.rateLimit);
    }
    return answer.finish(outcome, (line) =>
      resolveSources(line, input.guide, (number) => findItem(deps, number)),
    );
  } catch (error) {
    // 例外の文は、質問やタスクの文を含みうるので、呼び方だけを残す。
    deps.logError("Failed to answer a question", new NameOnly(error));
    return { type: "failed", reason: "failed" };
  } finally {
    deps.sessions.close(token);
    await removeQuietly(deps, space);
  }
}

function findItem(
  deps: Pick<Deps, "items" | "workItems">,
  number: number,
): { readonly id: string; readonly title: string } | undefined {
  const id = deps.items.findIdByNumber(number);
  return id === undefined ? undefined : deps.workItems.findById(id);
}

const FAILURES: Readonly<
  Record<Exclude<AssistantOutcome["kind"], "completed">, AssistantFailure>
> = {
  usage_limited: "usage_limited",
  timed_out: "timed_out",
  budget_exceeded: "budget_exceeded",
  wrong_tools: "failed",
  stopped: "failed",
  error: "failed",
};

// エージェントの文字と道具の呼び出しを、画面へ伝える形にするもの。
function createAnswer(emit: (event: AssistantEvent) => void) {
  let filter: AnswerFilter = createAnswerFilter();
  let calls = 0;
  // 捨てていない文字を、もう流したか。
  let shown = false;
  // 捨てていない文字の、根拠の行を切り取る前のもの。
  let written = "";

  function show(text: string): void {
    if (text === "") return;
    shown = true;
    emit({ type: "text", text });
  }

  function write(text: string): void {
    written += text;
    show(filter.push(text));
  }

  function startOver(): void {
    filter = createAnswerFilter();
    written = "";
    if (shown) emit({ type: "reset" });
    shown = false;
  }

  return {
    receive(event: AssistantAgentEvent): void {
      switch (event.type) {
        case "text":
          write(event.text);
          return;
        case "answer":
          // 途中で通信が切れてやり直すと、流した文字が重なるか欠ける。全文と違うときだけ、書き直す。
          if (event.text === "" || event.text === written) return;
          startOver();
          write(event.text);
          return;
        case "tool":
          calls += 1;
          // 道具を引く前の前置き(「調べます」など)は、答えではない。
          startOver();
          emit(event);
      }
    },
    toolCalls: () => calls,
    finish(
      outcome: AssistantOutcome,
      sourcesOf: (line: string) => ReturnType<typeof resolveSources>,
    ): AssistantEvent {
      show(filter.end());
      if (outcome.kind !== "completed") {
        return { type: "failed", reason: FAILURES[outcome.kind] };
      }
      // 答えの文字が1つも届かないまま終わったら、答えたことにしない。
      return shown
        ? { type: "done", sources: sourcesOf(filter.sources()) }
        : { type: "failed", reason: "failed" };
    },
  };
}

// 場所を消す。消せなくても、答えは変えない。ログにだけ残す。
async function removeQuietly(deps: Deps, space: ScratchSpace): Promise<void> {
  try {
    await space.remove();
  } catch (error) {
    deps.logError(
      "Failed to remove the scratch folder of a question",
      new NameOnly(error),
    );
  }
}
