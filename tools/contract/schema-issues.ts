// アダプターは zod の失敗の中身を捨てて `gh_unexpected` にする。
// 失敗したスキーマのパスを知るため、zod の `safeParse` を包んで、失敗を控える。
// パスと種類と期待する型だけを控え、値は持たない。zod の中の作りに頼るので、使う前に `installSchemaRecorder` が効くことを確かめる。

import { z } from "zod";

// 失敗を控える先。
const recorded: string[] = [];

type Issue = z.core.$ZodIssue;

// 合併の失敗は、枝ごとの失敗まで下りる。
function describeIssue(issue: Issue, prefix: readonly PropertyKey[]): string[] {
  const path = [...prefix, ...issue.path];
  if (issue.code === "invalid_union" && issue.errors.length > 0) {
    return issue.errors.flatMap((branch) =>
      branch.flatMap((inner) => describeIssue(inner, path)),
    );
  }
  const expected = "expected" in issue ? ` (expected ${issue.expected})` : "";
  return [`${path.map(String).join(".")} ${issue.code}${expected}`];
}

// `safeParse` の持ち主になる、各クラスの見本。
function samples(): z.ZodType[] {
  const entry = z.object({ t: z.literal("a") });
  return [
    z.object({}),
    z.array(z.string()),
    z.union([z.string(), z.null()]),
    z.discriminatedUnion("t", [entry]),
    z.string().transform((value) => value),
    z.record(z.string(), z.string()),
    z.enum(["a"]),
  ];
}

/**
 * zod の `safeParse` を、失敗を控えるものに替える。
 *
 * @returns 控えが働くことを確かめられたか。偽なら、スキーマのパスは出せない。
 */
export function installSchemaRecorder(): boolean {
  const patched = new Set<object>();
  for (const sample of samples()) {
    const prototype: object = Object.getPrototypeOf(sample);
    if (patched.has(prototype)) continue;
    patched.add(prototype);
    // 受け手なしで読むと、束ねる前の関数が返る。
    const descriptor = Object.getOwnPropertyDescriptor(prototype, "safeParse");
    const getter: unknown = Reflect.get(descriptor ?? {}, "get");
    const original: unknown =
      typeof getter === "function" ? Reflect.apply(getter, null, []) : null;
    if (typeof original !== "function") continue;
    Object.defineProperty(prototype, "safeParse", {
      configurable: true,
      get(this: object) {
        return (data: unknown) => {
          const result: z.ZodSafeParseResult<unknown> = Reflect.apply(
            original,
            this,
            [data],
          );
          if (!result.success) {
            for (const issue of result.error.issues) {
              recorded.push(...describeIssue(issue, []));
            }
          }
          return result;
        };
      },
    });
  }
  z.object({ probe: z.number() }).safeParse({ probe: "text" });
  return takeSchemaIssues().includes("probe invalid_type (expected number)");
}

/** 控えた失敗を、重ならないようにして取り出し、控えを空にする。 */
export function takeSchemaIssues(): string[] {
  return [...new Set(recorded.splice(0))];
}
