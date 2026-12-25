// サーバーが例外を標準エラーに書き、内部エラーとして数える口。
// 保存先の例外の文は、問い合わせの値(タイトル、本文、行の値)を含むので、書かない。ほかの例外は、そのまま書く。

import {
  CountedFailure,
  errorKind,
  loggableError,
  NameOnly,
} from "@/server/application/loggable-error";
import type { Clock } from "@/server/application/ports/clock";
import type { InternalErrorStore } from "@/server/application/ports/internal-error-store";
import type {
  InternalErrorSource,
  ReturnedFailure,
} from "@/server/domain/internal-error";

/**
 * 失敗を、どこで何が起きたかの文と一緒に、標準エラーに書く。内部エラーには数えない。
 *
 * 書く値は、`loggableError` が決める。
 * 例外を書くときは、数える口(`SourceErrorLog`)を使う。これを直に使うのは、例外でない知らせと、数えない例外(記録そのものの失敗)と、書いてから別に数える例外(受け止めていない例外)だけである。
 *
 * @param message どこで何が起きたかの英語の文。
 * @param error 投げられた値か、添える値。
 */
export function logError(message: string, error: unknown): void {
  console.error(message, loggableError(error));
}

/** 1つの場所の、例外を書いて数える口。どれも投げない。 */
export type SourceErrorLog = {
  /**
   * 失敗を書く。`error` が例外(か `NameOnly`)なら、数える。
   *
   * 例外でない値(読んだ数、止まった理由の文など)を添えた知らせは、数えない。
   *
   * @param message どこで何が起きたかの英語の文。
   * @param error 投げられた値か、添える値。
   */
  readonly logError: (message: string, error: unknown) => void;
  /**
   * `onError` に渡す関数を作る。例外を書いて、数える。
   *
   * @param message どこで起きたかの英語の文。
   * @returns 投げられた値を受けて書く関数。
   */
  readonly errorLogger: (message: string) => (error: unknown) => void;
  /**
   * `onError` に渡す関数を作る。例外の文は、どの例外でも書かず、呼び方(`errorLabel`)だけを書いて、数える。
   *
   * 保存先の外の例外でも、文に行の値や検証の名前が入りうる場所で使う。
   *
   * @param message どこで起きたかの英語の文。
   * @returns 投げられた値を受けて書く関数。
   */
  readonly errorNameLogger: (message: string) => (error: unknown) => void;
  /** 投げられた値を、書かずに数える。同じ失敗のログを抑えた回でも、件数に入れるために使う。 */
  readonly countError: (error: unknown) => void;
  /** 投げられた値を、書かずに、その場で数える。すぐ後にプロセスが終わり、microtask を待てないときに使う。 */
  readonly countErrorNow: (error: unknown) => void;
  /** 例外でなく値で返った失敗を、書かずに数える。 */
  readonly countFailure: (kind: ReturnedFailure) => void;
};

/**
 * 内部エラーを、場所ごとに書いて数える口を作る。
 *
 * 保存は、`countErrorNow` を除いて microtask で行う。呼び出し元のトランザクションが巻き戻っても、件数が消えないようにするため。
 * 保存に失敗しても投げず、標準エラーに書く。続く失敗は、次に保存できるまで書かない。その分の件数は残らない。
 *
 * @param deps `store` は件数の保存先。`clock` はエラーが起きた時刻を読む時計。
 * @returns 場所を受け取って、その場所の口を返す関数。
 */
export function createErrorLog(deps: {
  readonly store: Pick<InternalErrorStore, "add">;
  readonly clock: Clock;
}): (source: InternalErrorSource) => SourceErrorLog {
  let storeFailing = false;

  function save(error: Parameters<InternalErrorStore["add"]>[0]): void {
    try {
      deps.store.add(error);
      storeFailing = false;
    } catch (failure) {
      // 数える口を通すと、保存の失敗が、新しい記録を呼び続ける。
      if (!storeFailing) {
        logError("Failed to count an internal error:", failure);
      }
      storeFailing = true;
    }
  }

  function record(source: InternalErrorSource, kind: string): void {
    const at = deps.clock.now();
    queueMicrotask(() => {
      save({ at, source, kind });
    });
  }

  return (source) => {
    const countError = (error: unknown): void => {
      // つなぎ目が、値で返ったときに数えている。
      if (error instanceof CountedFailure) return;
      record(source, errorKind(error));
    };
    return {
      logError: (message, error) => {
        logError(message, error);
        if (error instanceof NameOnly) countError(error.error);
        else if (error instanceof Error) countError(error);
      },
      errorLogger: (message) => (error) => {
        logError(message, error);
        countError(error);
      },
      errorNameLogger: (message) => (error) => {
        logError(message, new NameOnly(error));
        countError(error);
      },
      countError,
      countErrorNow: (error) => {
        if (error instanceof CountedFailure) return;
        save({ at: deps.clock.now(), source, kind: errorKind(error) });
      },
      countFailure: (kind) => {
        record(source, kind);
      },
    };
  };
}
