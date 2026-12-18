import type { ServerVersion } from "@/server/application/ports/server-version";
import { isReleaseTag } from "@/server/domain/release-tag";

/**
 * サーバーの版を、git から読まずに決める環境変数。`bun preview` と e2e が、チェックアウトの状態に画面が左右されないよう、決まった版を渡すために使う。
 *
 * 値は `<タグ>@<コミット>` で、どちらも空にできる。本物のファクトリーは、この変数を使わない。
 */
export const VERSION_OVERRIDE_VARIABLE = "AFK_FACTORY_VERSION_OVERRIDE";

/** `AFK_FACTORY_VERSION_OVERRIDE` が、`<タグ>@<コミット>` の形でないときに投げる。 */
export class InvalidVersionOverrideError extends Error {
  constructor(value: string) {
    super(
      `Invalid ${VERSION_OVERRIDE_VARIABLE} "${value}": expected <tag>@<40 hex digits>, where each part may be empty.`,
    );
    this.name = "InvalidVersionOverrideError";
  }
}

// 小文字の16進で40桁。git が出すコミットと同じ形だけを受ける。
const FULL_COMMIT = /^[0-9a-f]{40}$/;

/**
 * 環境変数から、決まった版を読む。
 *
 * @param env 環境変数。空文字は、ないものとみなす。
 * @returns 決まった版。ないか空文字なら undefined。
 * @throws {InvalidVersionOverrideError} `<タグ>@<コミット>` の形でないとき。
 */
export function resolveVersionOverride(
  env: Readonly<Record<string, string | undefined>>,
): ServerVersion | undefined {
  const value = env[VERSION_OVERRIDE_VARIABLE];
  if (value === undefined || value === "") return undefined;
  const parts = value.split("@");
  const [tag, commit] = parts;
  if (
    parts.length !== 2 ||
    tag === undefined ||
    commit === undefined ||
    (tag !== "" && !isReleaseTag(tag)) ||
    (commit !== "" && !FULL_COMMIT.test(commit))
  ) {
    throw new InvalidVersionOverrideError(value);
  }
  return {
    tag: tag === "" ? null : tag,
    commit: commit === "" ? null : commit,
  };
}
