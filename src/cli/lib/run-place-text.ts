import type { Run } from "@/shared/api-types";

// この Mac でそのまま動いた回は、ふつうのことなので、文を持たない。
const RUN_PLACE_TEXTS: Readonly<
  Record<NonNullable<Run["placeKind"]>, string | undefined>
> = {
  mac: undefined,
  confined: "囲いの中で実行",
  sandbox: "VM の中で実行",
};

/**
 * 囲いか VM の中で動いた回に出す文。`afktory show` が、費用の隣に出す。画面は出さない(docs/ui/detail.md の「詳細の実行の情報」)。
 *
 * @param run 実行の、コマンドを動かした場所(`placeKind`)。場所が決まる前に終わった実行と、記録のない古い実行は null。欄を持たない古いサーバーの応答では、省かれている。
 * @returns 文。この Mac でそのまま動いた回と、分からない回は undefined。
 */
export function runPlaceText(
  run: Partial<Pick<Run, "placeKind">>,
): string | undefined {
  return run.placeKind == null ? undefined : RUN_PLACE_TEXTS[run.placeKind];
}
