import { ASSISTANT_LIMITS } from "@/server/domain/assistant";
import { ANSWER_MAX_LENGTH } from "@/server/domain/gate-answers";

// 画面と CLI が、同じ値を写して持つ、サーバーの入口の上限。
// 写しは `src/shared/server-limits.ts` にある。型でこの値と結んであるので、ここを変えると型検査が落ちる。
// 値を変えるときは、写しも同じ値に直す。

/** 一覧の API が、件数を省かれたときに返す件数。 */
export const LIST_DEFAULT_LIMIT = 50;

/** 一覧の API が一度に返す件数の上限。 */
export const LIST_MAX_LIMIT = 1000;

/** タスクを探す文の、長さの上限(UTF-16 の単位)。題の長さの上限と同じにする。 */
export const SEARCH_MAX_LENGTH = 200;

/** タスクを絞る条件の、JSON の文字数の上限。URL の問い合わせに載せて送るので、URL が長くなりすぎないようにする。 */
export const FILTER_TEXT_MAX_LENGTH = 8000;

/** タスクを絞る条件の1つに並べる、値の数の上限。 */
export const FILTER_VALUES_MAX = 100;

/** タスクを絞る「N日以内」の、日数の上限。約10年である。 */
export const FILTER_DAYS_MAX = 3650;

/**
 * 画像を受けない要求の、本文の上限(バイト)。512 KiB である。`createBodyLimit` が掛ける。
 *
 * 正しい入力の最大は、エスケープを含めても約 300 KB である(日本語の質問と、アシスタントの会話の6往復)。
 * 写しが型で結べるよう、式ではなく数のまま書く。
 */
export const MAX_REQUEST_BODY_BYTES = 524_288;

/**
 * サーバー全体の、要求の本文の上限(バイト)。26 MiB である。`Bun.serve` が掛ける。
 *
 * 画像つきでタスクを足す要求の最大に合わせる。画像の 25 MiB(`WORK_ITEM_IMAGE_LIMITS`)に、タスクの値(`MAX_REQUEST_BODY_BYTES` まで)と、multipart の区切りを足しても収まる。
 */
export const MAX_IMAGE_REQUEST_BODY_BYTES = 27_262_976;

/** アシスタントへの質問の長さの上限(UTF-16 の単位)。 */
export const ASSISTANT_QUESTION_MAX_LENGTH = ASSISTANT_LIMITS.question;

/** アシスタントへ送れる、今までの会話の往復の数。 */
export const ASSISTANT_TURNS_MAX = ASSISTANT_LIMITS.turns;

/** 今までの会話の、1つの文の長さの上限(UTF-16 の単位)。 */
export const ASSISTANT_TURN_TEXT_MAX_LENGTH = ASSISTANT_LIMITS.turnText;

/** 見ている画面のパスの長さの上限。画面のパスは、タスクの ID を含んでも、これより十分に短い。 */
export const ASSISTANT_VIEW_PATH_MAX_LENGTH = 500;

/** 設計の確認の、1つの答えの長さの上限(コードポイントの数)。 */
export const GATE_ANSWER_MAX_LENGTH = ANSWER_MAX_LENGTH;
