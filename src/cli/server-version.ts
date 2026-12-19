import { z } from "zod";

import { isCommit, isReleaseTag } from "@/cli/version";

// サーバーが返した版。欄は、形が合うものだけを使う。
const ServerBody = z.object({
  version: z.object({ tag: z.unknown(), commit: z.unknown() }),
});

// 形の合う文字列だけを返す。サーバーの文字列は、そのまま端末に出さない。
function known(
  value: unknown,
  fits: (text: string) => boolean,
): string | undefined {
  return typeof value === "string" && fits(value) ? value : undefined;
}

/**
 * ファクトリーの状態の応答から、サーバーの版を取り出す。
 *
 * 欄は、形の合うものだけを返す。版を知らせない古いサーバーや、形の合わない値のときは、全体を undefined にする。
 * 版は飾りであり、読めなくても、それを出すコマンドは動き続ける。
 *
 * @param body `GET /api/factory` の応答。形は確かめていない値として受ける。
 * @returns タグとコミット。読めなければ undefined。
 */
export function parseServerVersion(body: unknown):
  | {
      readonly tag: string | undefined;
      readonly commit: string | undefined;
    }
  | undefined {
  const parsed = ServerBody.safeParse(body);
  if (!parsed.success) return undefined;
  return {
    tag: known(parsed.data.version.tag, isReleaseTag),
    commit: known(parsed.data.version.commit, isCommit),
  };
}
