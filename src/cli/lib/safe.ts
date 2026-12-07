import { stripControl } from "@/cli/lib/text";

declare const safeBrand: unique symbol;

/**
 * 端末に出してよい文字列。サーバーが返した文字列を、`toSafe` で洗ったものだけがこの型を持つ。
 *
 * 画面に出す関数は、サーバーの値を `Safe` の型でだけ受ける。洗い忘れた値は、型検査が通らない。
 */
export type SafeText = string & { readonly [safeBrand]: true };

/**
 * サーバーの値の型の、広い文字列(`string`)を `SafeText` に替えたもの。
 *
 * 取りうる値が決まっている文字列(`"todo" | "failed"` など)は、そのまま残す。表を引く鍵に使えなくなるのを避けるため。
 * 実行時には、その文字列も洗う。
 */
export type Safe<T> = T extends string
  ? string extends T
    ? SafeText
    : T
  : T extends readonly (infer Item)[]
    ? readonly Safe<Item>[]
    : T extends object
      ? { readonly [Key in keyof T]: Safe<T[Key]> }
      : T;

// JSON に直して読み戻す途中で、文字列の値と、オブジェクトの鍵を洗う。読み戻した値は any なので、型の主張を使わずに `Safe` として返せる。
function sanitizeEntry(_key: string, value: unknown): unknown {
  if (typeof value === "string") return stripControl(value);
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [stripControl(key), entry]),
    );
  }
  return value;
}

/**
 * サーバーが返した値の、すべての文字列(値と、オブジェクトの鍵)から、端末の制御に使える文字を取り除く。
 *
 * 改行とタブは残す。複数行の文(説明)があるためで、1行に出す文字列は、出す側が `toOneLine` で1行にする。
 * 出力を整える関数は、サーバーの値をこの関数を通した型(`Safe`)でだけ受けるので、新しい欄が増えても洗い忘れない。
 * `--json` の出力は、値を変えずに、別の方法で守る(`escapeJson`)。
 *
 * @param value サーバーが返した JSON の値。
 * @returns 文字列を洗った、同じ形の値。元の値は変えない。
 */
export function toSafe<T>(value: T): Safe<T> {
  return JSON.parse(JSON.stringify(value), sanitizeEntry);
}
