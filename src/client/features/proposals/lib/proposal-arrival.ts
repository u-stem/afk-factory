/**
 * 詳細から一覧へ戻ったとき、行がフォーカスを受ける詳細のパスを決める。
 *
 * 行は、自分の詳細から戻ったときに受ける。
 * 詳細で決めたものは、畳んだ区切りへ移って、行が見えなくなる。その詳細から戻ったときは、続けて次を決められるよう、
 * 前に見えていた並びで、その次にある行が代わりに受ける。次がなければ、前にある行が受ける。
 *
 * @param before 一覧を離れる前に見えていた行の、詳細のパス。上から順。
 * @param now 今見えている行の、詳細のパス。上から順。
 * @returns 今見えている行ごとの、どの詳細から戻ったときに受けるか。先頭は、その行自身の詳細である。
 */
export function arrivalPaths(
  before: readonly string[],
  now: readonly string[],
): ReadonlyMap<string, readonly string[]> {
  const shown = new Set(now);
  const arrivals = new Map(now.map((path) => [path, [path]]));
  before.forEach((path, index) => {
    if (shown.has(path)) return;
    const neighbor =
      before.slice(index + 1).find((next) => shown.has(next)) ??
      before.slice(0, index).findLast((previous) => shown.has(previous));
    if (neighbor !== undefined) arrivals.get(neighbor)?.push(path);
  });
  return arrivals;
}
