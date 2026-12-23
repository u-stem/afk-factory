// `toMatchObject` が中身を比べない値を、期待値に入れたテストを落とす。
// 決まり、理由、見直す時期は docs/development/testing.md の「toMatchObject の期待値」にある。

import { expect } from "bun:test";
import { isDate, isMap, isNativeError, isRegExp, isSet } from "node:util/types";

/** `toMatchObject` が、中身の違いを見逃す値と、その場所。 */
type UncomparedValue = {
  readonly kind: "Date" | "Set" | "Map" | "RegExp" | "Error";
  /** 期待値そのものを `value` とした場所（例: `value.comments[0].createdAt`）。 */
  readonly path: string;
};

function uncomparedKind(value: object): UncomparedValue["kind"] | undefined {
  if (isDate(value)) return "Date";
  if (isSet(value)) return "Set";
  if (isMap(value)) return "Map";
  if (isRegExp(value)) return "RegExp";
  // 継承したエラーも当たる。欄を足していても、メッセージと種類の違いは見逃される。
  if (isNativeError(value)) return "Error";
  return undefined;
}

function childPath(parent: string, key: string | symbol, inArray: boolean) {
  if (typeof key === "symbol") return `${parent}[${String(key)}]`;
  if (inArray) return `${parent}[${key}]`;
  return /^[A-Za-z_$][\w$]*$/.test(key)
    ? `${parent}.${key}`
    : `${parent}[${JSON.stringify(key)}]`;
}

/**
 * 期待値をたどり、`toMatchObject` が中身を比べない値を、最初の1つだけ探す。
 *
 * `expect.any(Date)` や `expect.objectContaining(...)` の中には入らない。
 * 自分の欄を持たないので、たどっても何も見つからないためである。
 */
function findUncomparedValue(
  value: unknown,
  path: string,
  seen: WeakSet<object>,
): UncomparedValue | undefined {
  if (typeof value !== "object" || value === null || seen.has(value)) {
    return undefined;
  }
  seen.add(value);
  const kind = uncomparedKind(value);
  if (kind !== undefined) return { kind, path };
  // バイト列は `toMatchObject` が中身を比べる。要素が多いので、たどらない。
  if (ArrayBuffer.isView(value)) return undefined;
  const inArray = Array.isArray(value);
  for (const key of Reflect.ownKeys(value)) {
    if (!Object.prototype.propertyIsEnumerable.call(value, key)) continue;
    const found = findUncomparedValue(
      Reflect.get(value, key),
      childPath(path, key, inArray),
      seen,
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * `expect` の `toMatchObject` を、期待値を調べてから元の関数を呼ぶものに差し替える。
 *
 * `.not`、`.resolves`、`.rejects` も同じプロトタイプを使うので、どれにも効く。
 * 差し替えられないときは投げる。検査が効かないまま、テストが通るのを防ぐためである。
 */
export function installMatchObjectGuard(): void {
  const prototype: unknown = Object.getPrototypeOf(expect(undefined));
  if (typeof prototype !== "object" || prototype === null) {
    throw new Error("expect() has no prototype to guard toMatchObject on");
  }
  const original: unknown = Reflect.get(prototype, "toMatchObject");
  if (typeof original !== "function") {
    throw new Error("expect() has no toMatchObject to guard");
  }

  const guarded = function toMatchObject(
    this: unknown,
    ...args: unknown[]
  ): unknown {
    const found = findUncomparedValue(args[0], "value", new WeakSet());
    if (found !== undefined) {
      const error = new Error(
        `toMatchObject does not compare ${found.kind} contents (at ${found.path}). ` +
          "Use toEqual, toEqual(expect.objectContaining({ ... })), " +
          "or compare that field on its own with toEqual.",
      );
      // 差し替えた関数ではなく、呼んだテストの行を指させる。
      Error.captureStackTrace(error, guarded);
      throw error;
    }
    return Reflect.apply(original, this, args);
  };

  if (!Reflect.set(prototype, "toMatchObject", guarded)) {
    throw new Error("Could not replace toMatchObject of expect()");
  }
}
