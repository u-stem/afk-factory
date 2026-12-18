/**
 * 失敗するはずの処理を待って、投げられたエラーを返す。
 *
 * `expect(...).rejects` は、型が Promise でないので、lint の `await-thenable` に当たる。
 * 代わりに、このエラーを取り出して、通常の検査をする。
 *
 * @param run 失敗するはずの処理。
 * @throws 失敗しなかったとき、または投げられた値が `Error` でないとき。
 */
export async function rejection(run: Promise<unknown>): Promise<Error> {
  try {
    await run;
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("expected the promise to reject");
}
