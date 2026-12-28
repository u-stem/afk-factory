/**
 * 詳細から一覧へ戻ったとき、行がフォーカスを受ける案の番号を決める。
 *
 * 行は、自分の詳細から戻ったときに受ける。
 * 詳細で決めた案は、畳んだ区切りへ移って、行が見えなくなる。その案の詳細から戻ったときは、続けて次の案を決められるよう、
 * 前に見えていた並びで、その次にある行が代わりに受ける。次がなければ、前にある行が受ける。
 *
 * @param before 一覧を離れる前に見えていた案の番号。上から順。
 * @param now 今見えている案の番号。上から順。
 * @returns 今見えている案ごとの、どの案の詳細から戻ったときに受けるか。先頭は、その案自身である。
 */
export function arrivalNumbers(
  before: readonly number[],
  now: readonly number[],
): ReadonlyMap<number, readonly number[]> {
  const shown = new Set(now);
  const arrivals = new Map(now.map((number) => [number, [number]]));
  before.forEach((number, index) => {
    if (shown.has(number)) return;
    const neighbor =
      before.slice(index + 1).find((next) => shown.has(next)) ??
      before.slice(0, index).findLast((previous) => shown.has(previous));
    if (neighbor !== undefined) arrivals.get(neighbor)?.push(number);
  });
  return arrivals;
}
