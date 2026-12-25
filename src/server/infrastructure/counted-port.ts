import type { ReturnedFailure } from "@/server/domain/internal-error";

/**
 * port のメソッドごとの、答えから失敗の種類を読む関数。失敗でなければ undefined を返す。
 *
 * 2つ目の引数は、呼んだときの引数の並び。
 */
export type FailureJudges<Port> = {
  readonly [Name in keyof Port]: Port[Name] extends (
    ...args: infer Args
  ) => Promise<infer Answer>
    ? (answer: Answer, args: Args) => ReturnedFailure | undefined
    : never;
};

/**
 * 例外でなく値で返る失敗を、答え1つにつき1件と数えるように、port を包む。
 *
 * 答えは変えずに返す。投げられた例外は、外側のログの口が数えるので、ここでは数えない。
 * 呼び出し側ごとに数えると、新しい呼び出しで漏れるので、つなぎ目で数える。
 *
 * @param port 包む port。
 * @param judges メソッドごとの、失敗の種類の読み方。ないメソッドは、数えない。
 * @param count 失敗を1件数える関数。
 * @returns 同じ動きをする port。
 */
export function countReturnedFailures<Port extends object>(
  port: Port,
  judges: Partial<FailureJudges<Port>>,
  count: (kind: ReturnedFailure) => void,
): Port {
  return new Proxy(port, {
    get(target, name) {
      const method: unknown = Reflect.get(target, name);
      // 表が受け継ぐ `toString` などを、読み方と取り違えない。
      const judge: unknown = Object.hasOwn(judges, name)
        ? Reflect.get(judges, name)
        : undefined;
      if (typeof method !== "function" || typeof judge !== "function") {
        return method;
      }
      return async (...args: readonly unknown[]): Promise<unknown> => {
        const answer: unknown = await Reflect.apply(method, target, args);
        const kind: ReturnedFailure | undefined = Reflect.apply(
          judge,
          undefined,
          [answer, args],
        );
        if (kind !== undefined) count(kind);
        return answer;
      };
    },
  });
}
