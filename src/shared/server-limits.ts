// サーバーの入口の上限の写し。画面と `afkctl` は、ここから読む。
// `typeof` で、サーバーの値の型(数のリテラル)と結んである。
// サーバーの値を変えると、ここの数が合わなくなり、型検査が落ちる。
// サーバーの値は `server/presentation/request-limits.ts` にある。
import type {
  LIST_DEFAULT_LIMIT as ServerListDefaultLimit,
  LIST_MAX_LIMIT as ServerListMaxLimit,
  MAX_REQUEST_BODY_BYTES as ServerMaxRequestBodyBytes,
  SEARCH_MAX_LENGTH as ServerSearchMaxLength,
} from "@/server/presentation/request-limits";

/** 一覧の API が、件数を省かれたときに返す件数。 */
export const LIST_DEFAULT_LIMIT: typeof ServerListDefaultLimit = 50;

/** 一覧の API が一度に返す件数の上限。 */
export const LIST_MAX_LIMIT: typeof ServerListMaxLimit = 1000;

/** 作業項目を探す文の、長さの上限。 */
export const SEARCH_MAX_LENGTH: typeof ServerSearchMaxLength = 200;

/** サーバーが受け取れる、要求の本文の上限(バイト)。 */
export const MAX_REQUEST_BODY_BYTES: typeof ServerMaxRequestBodyBytes = 524_288;
