import {
  type AgentSession,
  RunFailure,
} from "@/server/application/run-work-item-context";
import type { AnswerForm } from "@/server/application/run-work-item-prompts";
import type { RunLaunchPurpose } from "@/server/domain/launch-purpose";
import { parseJsonAnswer } from "@/server/domain/pr-text-answer";
import type { RunLimit } from "@/server/domain/run";
import type { LaunchLabel } from "@/server/domain/work-log";

/** `askInForm` が返す、答えた起動の結果。 */
export type FormAnswer = {
  /** 答えの渡し方。`text` は文で答えさせ、`structured` は形に沿った結果で答えさせた。 */
  readonly form: AnswerForm;
  /**
   * 答えの値。どちらの渡し方でも、形に沿った結果(`structuredOutput`)と同じ形で、中身は検証していない。
   * `text` では、結果の文の `json` の囲み1つを読んだ値で、読めなければ undefined。
   */
  readonly value: unknown;
  /** エージェントの最後の文。`text` では、決まった形の囲みを含むので、そのまま人や GitHub に見せない。 */
  readonly resultText: string;
};

/**
 * 同じセッションに、形の決まった答えを書かせる起動を流す。
 *
 * 起動は、2通りある。
 * - 続けるセッションのキャッシュを読める(`keepsCache`)ときは、直前の起動(作業か、読むだけ)と同じ道具で、呼び出しを断り、答えを `json` の囲み1つの文で書かせる(`answerKeepingCache`)
 * - 読めないとき(答えのモデルが直前の起動のモデルと違うか、プロダクトの拡張がフックを持つ)は、道具を渡さず、`--json-schema` で答えさせる(`answer`)
 *
 * どちらも、読んだ答えを `value` に返す。呼ぶ側は、渡し方によらず、同じ検査で読める。
 * 検査に通らない答えを、人や GitHub に見せないのは、呼ぶ側である。
 *
 * @param session 答えを書かせるセッション。
 * @param request `prompt` は、答えの渡し方(`AnswerForm`)を受け取り、その形を頼む文を返す。`jsonSchema` は `structured` で渡す形。`purpose` と `label` は起動の目的と名前。
 * @returns 答えの渡し方と、読んだ値と、最後の文。
 */
export async function askInForm(
  session: AgentSession,
  request: {
    readonly prompt: (form: AnswerForm) => Promise<string>;
    readonly jsonSchema: string;
    readonly purpose: RunLaunchPurpose;
    readonly label?: LaunchLabel;
  },
): Promise<FormAnswer> {
  const { purpose, label } = request;
  if (session.keepsCache(purpose)) {
    const outcome = await session.answerKeepingCache(
      await request.prompt("text"),
      purpose,
      label,
    );
    return {
      form: "text",
      value: parseJsonAnswer(outcome.resultText),
      resultText: outcome.resultText,
    };
  }
  const outcome = await session.answer(
    await request.prompt("structured"),
    request.jsonSchema,
    purpose,
    label,
  );
  return {
    form: "structured",
    value: outcome.structuredOutput,
    resultText: outcome.resultText,
  };
}

/**
 * 検証を通った後に、文(PR の題と本文、修正依頼への答え)を書かせる起動を流す。実行の金額か時間の上限に達したときだけ、投げずに、達した上限を返す。
 *
 * 検証を通ったコミットを、文が書けないことで失わないため。代わりの文を決めるのは、呼ぶ側である。
 * 達するのは、起動の途中と、起動の前に残りがなかったときである。どちらも、数えるもの(`RunUsage`)が `RunFailure` で知らせる。
 * 一時停止と中止(`RunStopped`、`RunPaused`)、利用の上限(`UsageLimitReached`)、ほかの失敗の種類は、そのまま投げる。
 * 主のセッションに役割の上限はないので、役割の上限(`SessionCapReached`)は受けない。
 *
 * @param ask 書かせる起動。
 * @returns 起動の結果か、達した上限。
 */
export async function untilRunLimit<T>(
  ask: () => Promise<T>,
): Promise<
  | { readonly kind: "answered"; readonly outcome: T }
  | { readonly kind: "limited"; readonly limit: RunLimit }
> {
  try {
    return { kind: "answered", outcome: await ask() };
  } catch (error) {
    if (error instanceof RunFailure) {
      switch (error.kind) {
        case "budget_exceeded":
        case "time_exceeded":
          return { kind: "limited", limit: error.kind };
      }
    }
    throw error;
  }
}
