// サーバーの入口の上限の写し。画面と CLI は、ここから読む。
// `typeof` で、サーバーの値の型(数のリテラル)と結んである。
// サーバーの値を変えると、ここの数が合わなくなり、型検査が落ちる。
// サーバーの値は `server/presentation/request-limits.ts` にある。
import type {
  ASSISTANT_QUESTION_MAX_LENGTH as ServerAssistantQuestionMaxLength,
  ASSISTANT_TURN_TEXT_MAX_LENGTH as ServerAssistantTurnTextMaxLength,
  ASSISTANT_TURNS_MAX as ServerAssistantTurnsMax,
  ASSISTANT_VIEW_PATH_MAX_LENGTH as ServerAssistantViewPathMaxLength,
  GATE_ANSWER_MAX_LENGTH as ServerGateAnswerMaxLength,
  LIST_DEFAULT_LIMIT as ServerListDefaultLimit,
  LIST_MAX_LIMIT as ServerListMaxLimit,
  MAX_REQUEST_BODY_BYTES as ServerMaxRequestBodyBytes,
  SEARCH_MAX_LENGTH as ServerSearchMaxLength,
} from "@/server/presentation/request-limits";

/** 一覧の API が、件数を省かれたときに返す件数。 */
export const LIST_DEFAULT_LIMIT: typeof ServerListDefaultLimit = 50;

/** 一覧の API が一度に返す件数の上限。 */
export const LIST_MAX_LIMIT: typeof ServerListMaxLimit = 1000;

/** タスクを探す文の、長さの上限。 */
export const SEARCH_MAX_LENGTH: typeof ServerSearchMaxLength = 200;

/** サーバーが受け取れる、要求の本文の上限(バイト)。 */
export const MAX_REQUEST_BODY_BYTES: typeof ServerMaxRequestBodyBytes = 524_288;

/** アシスタントへの質問の長さの上限(UTF-16 の単位)。超えた質問は、断られる。 */
export const ASSISTANT_QUESTION_MAX_LENGTH: typeof ServerAssistantQuestionMaxLength = 2000;

/** アシスタントへ送れる、今までの会話の往復の数。 */
export const ASSISTANT_TURNS_MAX: typeof ServerAssistantTurnsMax = 6;

/** 今までの会話の、1つの文の長さの上限(UTF-16 の単位)。 */
export const ASSISTANT_TURN_TEXT_MAX_LENGTH: typeof ServerAssistantTurnTextMaxLength = 8000;

/** アシスタントに伝える、見ている画面のパスの長さの上限。 */
export const ASSISTANT_VIEW_PATH_MAX_LENGTH: typeof ServerAssistantViewPathMaxLength = 500;

/** 設計の確認の、1つの答えの長さの上限。 */
export const GATE_ANSWER_MAX_LENGTH: typeof ServerGateAnswerMaxLength = 500;
