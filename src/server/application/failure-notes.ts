// 予期しない例外を、握りつぶさずにログに残すための道具。
// 例外の文は、GitHub やエージェントの文、保存先の問い合わせの値を含みうるので、書かない。書くのは、段の名前と、例外の呼び方(`errorLabel`)と、投げた場所だけである。

import { errorLabel, topFrameOf } from "@/server/application/loggable-error";

/** 失敗の記録。同じキーの同じ行は、成功を挟むか、行が変わるまで、書き直さない。 */
export type FailureNotes = {
  /**
   * 失敗を書く。前に書いた行と同じなら、書かない。投げた場所は、行に添えるが、同じかは比べない。
   *
   * @param key 失敗した場所を分ける値。
   * @param message 何が失敗したかの英語の文。例外の呼び方(`errorLabel`)を括弧で添える。
   * @param error 投げられた値。
   */
  failed(key: string, message: string, error: unknown): void;
  /** 成功したことを覚える。次の失敗は、また書く。 */
  succeeded(key: string): void;
  /**
   * 接頭辞が同じキーのうち、渡したものにないキーを忘れる。対象がなくなった失敗を、覚え続けないため。
   *
   * @param prefix 忘れる対象を分ける、キーの接頭辞。
   * @param keys 今もある対象のキー。
   */
  keepOnly(prefix: string, keys: ReadonlySet<string>): void;
  /**
   * 処理を流す。投げたら `failed` で書いて `fallback` を返し、投げなければ `succeeded` にする。
   *
   * @param key 失敗した場所を分ける値。
   * @param message 投げたときに書く英語の文。
   * @param task 流す処理。
   * @param fallback 投げたときの戻り値。
   * @returns 処理の戻り値か、`fallback`。投げない。
   */
  guard<T>(
    key: string,
    message: string,
    task: () => Promise<T>,
    fallback: T,
  ): Promise<T>;
};

/**
 * 毎回の回で繰り返す失敗が、ログを埋めないように記録する道具を作る。覚えるのはメモリだけで、サーバーを起こし直すと忘れる。
 *
 * @param log 英語の1行を渡す記録の出し先。
 * @param onFailure 失敗のたびに、投げられた値を渡す先。ログに書き直さない失敗でも呼ぶ。内部エラーの件数に使う。
 * @returns 失敗の記録。
 */
export function createFailureNotes(
  log: (message: string) => void,
  onFailure: (error: unknown) => void,
): FailureNotes {
  const noted = new Map<string, string>();
  const failed: FailureNotes["failed"] = (key, message, error) => {
    onFailure(error);
    const line = `${message} (${errorLabel(error)})`;
    if (noted.get(key) === line) return;
    noted.set(key, line);
    const frame = topFrameOf(error);
    log(frame === undefined ? line : `${line} ${frame}`);
  };
  const succeeded: FailureNotes["succeeded"] = (key) => {
    noted.delete(key);
  };
  return {
    failed,
    succeeded,
    keepOnly(prefix, keys) {
      for (const key of noted.keys()) {
        if (key.startsWith(prefix) && !keys.has(key)) succeeded(key);
      }
    },
    async guard(key, message, task, fallback) {
      try {
        const value = await task();
        succeeded(key);
        return value;
      } catch (error) {
        failed(key, message, error);
        return fallback;
      }
    },
  };
}
