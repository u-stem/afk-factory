import type { InferResponseType } from "hono/client";

import { factoryAnswers } from "@/client/features/factory/lib/factory-answers";
import { createApiClient } from "@/client/lib/api-client";
import { readFieldErrors } from "@/client/lib/api-result";
import type { AppType } from "@/server/presentation/api";
import type { Factory, GithubIntake } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/factory` のような、オリジンからのパスになる。
const api = createApiClient<AppType>().api;
const factory = api.factory;

// ファクトリー全体の今の状態。設定、ログイン、利用の上限、進行中の実行があるか、などを含む。`afkctl` と同じ `shared/api-types` から導く。
export type { Factory };

/** ファクトリーの設定の項目。 */
export type FactorySettings = Factory["settings"];

/** 設定の更新の API が 400 で返す、欄のエラーの1件。 */
export type SettingsFieldError = InferResponseType<
  typeof factory.settings.$patch,
  400
>["errors"][number];

/**
 * 設定の更新の失敗。
 *
 * `invalid` は欄のエラー(400)、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答を表す。
 */
export type SettingsSaveFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly SettingsFieldError[];
    }
  | { readonly ok: false; readonly reason: "network" | "server" };

/**
 * ファクトリー全体の今の状態を読む。
 *
 * @returns ファクトリーの状態。
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchFactory(): Promise<Factory> {
  // 答えなかったことは、更新の間のサーバーの停止を見分けるために、覚える(`factoryAnswers`)。
  const response = await factory.$get().catch((error: unknown) => {
    factoryAnswers.failed();
    throw error;
  });
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) {
    factoryAnswers.failed();
    throw new Error(`Failed to load the factory: ${status}`);
  }
  factoryAnswers.answered();
  return response.json();
}

/**
 * ファクトリーの設定を更新する。失敗しても例外は投げず、理由を返す。画面が、入力を残したまま理由を出すため。
 *
 * @param changes 変える項目だけ。省いた項目は変わらない。範囲の判断はサーバーが行う。
 * @returns 成功か、失敗の理由。`invalid` は欄のエラー(400)、`network` は通信そのものの失敗、`server` はそれ以外の失敗の応答。
 */
export async function updateFactorySettings(
  changes: Partial<FactorySettings>,
): Promise<{ readonly ok: true } | SettingsSaveFailure> {
  // fetch が投げるのは、通信そのものが失敗したときだけである。
  const response = await factory.settings
    .$patch({ json: changes })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "network" };
  if (response.status === 204) return { ok: true };
  if (response.status === 400) return readFieldErrors(response);
  // RPC の型にない状態(500、403、415 など)も届きうる。
  return { ok: false, reason: "server" };
}

/**
 * 更新の予約と取り消しの結果。
 *
 * `conflict` は、今の状態ではできなかったこと(409)。画面が古くなっている。
 * `failed` は、通信の失敗と、それ以外の失敗の応答。
 */
export type UpdateRequestResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: "conflict" | "failed" };

/**
 * 更新を予約する。失敗しても例外は投げず、理由を返す。
 *
 * @returns 予約した更新の状態(二度押しなら、同じ状態)。
 */
export async function reserveUpdate(): Promise<
  UpdateRequestResult<Factory["update"]>
> {
  const response = await factory.update
    .$post({ json: {} })
    .catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "failed" };
  if (response.status === 409) return { ok: false, reason: "conflict" };
  if (response.status !== 200) return { ok: false, reason: "failed" };
  const value = await response.json().catch(() => undefined);
  return value === undefined
    ? { ok: false, reason: "failed" }
    : { ok: true, value };
}

/**
 * 更新の予約を取り消す。失敗しても例外は投げず、理由を返す。
 *
 * 予約していなくても成功する。更新が始まっていれば、`conflict` になる。
 */
export async function cancelUpdate(): Promise<UpdateRequestResult<null>> {
  const response = await factory.update.$delete().catch(() => undefined);
  if (response === undefined) return { ok: false, reason: "failed" };
  if (response.status === 204) return { ok: true, value: null };
  return { ok: false, reason: response.status === 409 ? "conflict" : "failed" };
}

/**
 * ラベルを付けた Issue と PR を、次の間隔を待たずに読むよう頼む。失敗しても例外は投げない。
 *
 * 読み終えるのは待たない。読み終えたことは、ファクトリーの状態の読み直しで知る。
 *
 * @returns 頼んだ直後の、読み込みの様子。頼めなかったとき(通信の失敗と、200 以外の応答)は undefined。
 */
export async function readGithubNow(): Promise<GithubIntake | undefined> {
  const response = await api["github-intake"]
    .$post({ json: {} })
    .catch(() => undefined);
  // RPC の型にない状態(500 など)も届きうるが、200 で絞り込めば、本文の型が決まる。
  if (response === undefined || response.status !== 200) return undefined;
  return response.json().catch(() => undefined);
}

/**
 * この画面を、人が使っていることを知らせる。見ている人のデバイスに、同じことを通知しないために使う。
 *
 * 届かなくても、画面の操作には関わらない。次の回でまた送るので、失敗は捨てる。
 */
export function reportScreenUse(): void {
  void api.presence.$post({ json: {} }).catch(() => undefined);
}
