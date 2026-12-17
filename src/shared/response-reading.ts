/** 応答のうち、読み方が使う部分。`hc<AppType>` の応答は、これに合う。 */
export type ReadableResponse = {
  readonly status: number;
  readonly json: () => Promise<unknown>;
};

// 応答の型の中から、状態 `S` のものを選び、その本文の型を取り出す。
type BodyOf<R, S> =
  Extract<R, { status: S }> extends { json: () => infer Json }
    ? Awaited<Json>
    : never;

/** 本文を読まずに、`value` にする状態の読み方。 */
type NoBodyRule<T> = { readonly kind: "no_body"; readonly value: T };

/** 本文を JSON として読む状態の読み方。読めなければ、`read` に undefined を渡す。 */
type TolerantRule<T, B> = {
  readonly kind: "tolerant";
  readonly read: (body: B | undefined) => T;
};

/** ルートが返しうるが、この操作は想定しない状態の読み方。想定外にする。 */
type UnexpectedRule = { readonly kind: "unexpected" };

/**
 * 1つの状態の読み方。
 *
 * - 関数: 本文を JSON として読み、関数で値にする。JSON として読めなければ、想定外にする
 * - `noBody`: 本文を読まずに、決まった値にする
 * - `tolerant`: 関数と同じに読むが、JSON として読めなければ、関数に undefined を渡す
 * - `unexpectedStatus`: ルートが返しうるが、この操作は想定しない。想定外にする
 */
type StatusRule<T, B> =
  ((body: B) => T) | NoBodyRule<T> | TolerantRule<T, B> | UnexpectedRule;

/**
 * 操作ごとの、状態の意味の表。
 *
 * ルートの型が返しうる状態を、すべて書く。1つでも欠けると、型検査が通らない。
 * ルートの型が返さない状態を書いても、型検査が通らない(`NoExtraStatus`)。
 * 型にない状態(500、403 など)は、書かない。`readResponse` が想定外として返す。
 */
export type StatusRules<R extends ReadableResponse, T> = {
  readonly [S in R["status"]]: StatusRule<T, BodyOf<R, S>>;
};

/**
 * 表に、ルートが返さない状態があれば、その状態の読み方を `never` にして、型検査を落とす。
 *
 * `readResponse` と、それを包む関数が、表の型 `Rules` の制約に `StatusRules` と並べて書く。
 * 引数の型に交差させると、表の関数の `body` の型を、文脈から決められなくなる。制約の中に置くと、決められる。
 */
export type NoExtraStatus<R extends ReadableResponse, Rules> = {
  readonly [K in Exclude<keyof Rules, R["status"]>]: never;
};

// 表の1つの読み方から、読んだ値の型を取り出す。
type ValueOf<Rule> = Rule extends (...args: never) => infer Value
  ? Value
  : Rule extends { readonly kind: "no_body"; readonly value: infer Value }
    ? Value
    : Rule extends {
          readonly kind: "tolerant";
          readonly read: (...args: never) => infer Value;
        }
      ? Value
      : never;

/** 読んだ結果。`unexpected` の `status` は、HTTP の状態コード。 */
export type ReadOutcome<T> =
  | { readonly kind: "matched"; readonly value: T }
  | { readonly kind: "unexpected"; readonly status: number };

/**
 * 本文を読まずに、`value` にする状態の読み方を作る。
 *
 * @param value 状態が表す値。
 * @returns 読み方。
 */
export function noBody<T>(value: T): NoBodyRule<T> {
  return { kind: "no_body", value };
}

/**
 * 本文を JSON として読む状態の読み方を作る。JSON として読めなければ、`read` に undefined を渡す。
 *
 * @param read 本文から値を作る関数。本文が読めなかったときは undefined を受け取る。
 * @returns 読み方。
 */
export function tolerant<T, B>(
  read: (body: B | undefined) => T,
): TolerantRule<T, B> {
  return { kind: "tolerant", read };
}

/** ルートが返しうるが、この操作は想定しない状態の読み方。表には、ルートが返す状態だけを書けるので、返さない状態には使えない。 */
export const unexpectedStatus: UnexpectedRule = { kind: "unexpected" };

/**
 * 応答を、状態ごとの表で読む。
 *
 * 想定外の状態と、読めない本文の扱い(投げるか、失敗の値にするか)は、呼ぶ側が決める。
 * 読み方の関数が例外を投げたときは、返す Promise がその例外で拒否される。握りつぶさない。
 *
 * @param response 応答。
 * @param rules 状態ごとの読み方。ルートの型が返しうる状態を、過不足なく書く。
 * @returns 表にあった状態は `matched` と読んだ値。表にない状態と、読めなかった本文(`tolerant` を除く)は `unexpected` と状態コード。
 */
export function readResponse<
  R extends ReadableResponse,
  Rules extends StatusRules<R, unknown> & NoExtraStatus<R, Rules>,
>(response: R, rules: Rules): Promise<ReadOutcome<ValueOf<Rules[keyof Rules]>>>;
// 実装の型は緩い。表と応答の型の対応は、上の型で確かめている。
export async function readResponse(
  response: ReadableResponse,
  rules: object,
): Promise<ReadOutcome<unknown>> {
  // 型にない状態も届くので、数値として引く。
  const status: number = response.status;
  const rule: StatusRule<unknown, unknown> | undefined = Reflect.get(
    rules,
    status,
  );
  if (rule === undefined) return { kind: "unexpected", status };
  if (typeof rule !== "function") {
    if (rule.kind === "unexpected") return { kind: "unexpected", status };
    if (rule.kind === "no_body") return { kind: "matched", value: rule.value };
  }
  // 本文が JSON として読めないとき、`body` は undefined になる。JSON の `null` とは区別する。
  const body: { readonly json: unknown } | undefined = await response
    .json()
    .then((json: unknown) => ({ json }))
    .catch(() => undefined);
  if (typeof rule !== "function") {
    return { kind: "matched", value: rule.read(body?.json) };
  }
  if (body === undefined) return { kind: "unexpected", status };
  return { kind: "matched", value: rule(body.json) };
}
