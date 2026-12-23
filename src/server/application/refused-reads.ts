/** 本文を GitHub に断られたコメントの控え。メモリだけに持つ。 */
export type RefusedReads = {
  /**
   * 今回、本文を読むものを選ぶ。断られたことのないものを先に取り、空きが残れば、断られたものを、最後に試したのが古い順に取る。
   *
   * @param candidates 候補の ID。先に読みたい順に並べる。
   * @param room 選ぶ数の上限。
   * @returns 選んだ ID。
   */
  pick(candidates: readonly string[], room: number): ReadonlySet<string>;
  /**
   * 前に読んだとき、断られたか。
   *
   * @param id コメントの ID。
   */
  has(id: string): boolean;
  /**
   * 読んだ結果を控える。断られなかったものは、控えから外す。
   *
   * @param asked 本文を頼んだコメントの ID。
   * @param refused そのうち、断られたものの ID。
   */
  record(asked: Iterable<string>, refused: ReadonlySet<string>): void;
};

/**
 * 断られたコメントの控えを作る。
 *
 * 断られたコメントは、記録せずに読み直すので、候補の先頭に残り続ける。1回に読む数の枠をふさぎ、読めるコメントを妨げないように、後ろに回す。
 * サーバーを起動し直すと消える。次に断られた回に、また控える。
 *
 * @returns 空の控え。
 */
export function createRefusedReads(): RefusedReads {
  // 並びは、最後に試した順。
  const known = new Set<string>();
  return {
    pick(candidates, room) {
      const wanted = new Set(candidates);
      return new Set(
        [
          ...candidates.filter((id) => !known.has(id)),
          ...[...known].filter((id) => wanted.has(id)),
        ].slice(0, Math.max(0, room)),
      );
    },
    has: (id) => known.has(id),
    record(asked, refused) {
      for (const id of asked) {
        known.delete(id);
        if (refused.has(id)) known.add(id);
      }
    },
  };
}
