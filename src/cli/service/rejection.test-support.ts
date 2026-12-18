import { CliError } from "@/cli/errors";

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

/**
 * 利用者に見せて終える失敗(`CliError`)を、待って返す。
 *
 * @param run 失敗するはずの処理。
 * @throws `CliError` でない失敗のとき、または失敗しなかったとき。
 */
export async function refusalOf(run: Promise<unknown>): Promise<CliError> {
  const error = await rejection(run);
  if (error instanceof CliError) return error;
  throw error;
}
