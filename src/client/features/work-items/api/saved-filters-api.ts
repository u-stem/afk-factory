import type { InferResponseType } from "hono/client";

import type { SavedFilter } from "@/client/features/work-items/lib/saved-filter";
import {
  readFilter,
  type WorkFilter,
} from "@/client/features/work-items/lib/work-filter";
import { createApiClient } from "@/client/lib/api-client";
import { settle, toFieldErrors } from "@/client/lib/api-result";
import { RequestFailure } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import { noBody } from "@/shared/response-reading";

const savedFilters = createApiClient<AppType>().api["saved-filters"];

/** 名前か本文の誤り。足す API と変える API が、400 と 409 で返す。 */
type SavedFilterError = InferResponseType<
  typeof savedFilters.$post,
  400
>["errors"][number];

/** 保存したフィルターを足すか変えるのに失敗したこと。`invalid` は、名前の誤りか、同じ名前があること。 */
export type SavedFilterFailure =
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly SavedFilterError[];
    }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" };

const DONE = noBody({ ok: true } as const);
const NOT_FOUND = noBody({ ok: false, reason: "not_found" } as const);
const invalidOf = toFieldErrors<SavedFilterError>;

/**
 * 保存したフィルターを、並び順に読む。
 *
 * @throws 通信に失敗したときと、200 以外の応答のとき。読めなかったときの扱いは、ルートの loader が決める。
 */
export async function fetchSavedFilters(): Promise<readonly SavedFilter[]> {
  const response = await savedFilters.$get();
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load saved filters: ${status}`);
  }
  const { filters } = await response.json();
  // 新しいサーバーの条件のうち、この画面が知らないものは除く(`readFilter`)。
  return filters.map(({ id, name, filter }) => ({
    id,
    name,
    filter: readFilter(filter) ?? [],
  }));
}

/**
 * 条件に名前を付けて保存する。失敗しても例外は投げず、理由を返す。
 *
 * @param input 名前と条件。名前の前後の空白は、サーバーが除く。
 * @returns 足したフィルターの ID か、失敗の理由。
 */
export async function addSavedFilter(input: {
  readonly name: string;
  readonly filter: WorkFilter;
}): Promise<{ readonly ok: true; readonly id: string } | SavedFilterFailure> {
  return settle(savedFilters.$post({ json: input }), {
    201: (payload) => ({ ok: true, id: payload.id }) as const,
    400: invalidOf,
    409: invalidOf,
  });
}

/**
 * 保存したフィルターの、名前か条件を変える。失敗しても例外は投げず、理由を返す。
 *
 * @param id フィルターの ID。
 * @param changes 変えるもの。省いたものは変えない。
 */
export async function changeSavedFilter(
  id: string,
  changes: { readonly name?: string; readonly filter?: WorkFilter },
): Promise<{ readonly ok: true } | SavedFilterFailure> {
  return settle(
    savedFilters[":id"].$patch({
      param: { id: encodeURIComponent(id) },
      json: changes,
    }),
    { 204: DONE, 400: invalidOf, 404: NOT_FOUND, 409: invalidOf },
  );
}

/**
 * 保存したフィルターを消す。失敗しても例外は投げず、理由を返す。
 *
 * @param id フィルターの ID。
 */
export async function deleteSavedFilter(
  id: string,
): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "network" | "server" }
> {
  return settle(
    savedFilters[":id"].$delete({ param: { id: encodeURIComponent(id) } }),
    { 204: DONE, 404: NOT_FOUND },
  );
}
