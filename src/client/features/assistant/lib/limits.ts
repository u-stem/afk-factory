// サーバーの AFK アシスタントの上限の写し。画面だけが使うので、`src/shared/` には置かない。
// 食い違いは、`limits-server-parity.small.test.ts` が見つける。サーバーは、超えた質問を 400 で断る。

/** 質問の長さの上限(UTF-16 の単位)。 */
export const QUESTION_MAX_LENGTH = 2000;

/** 送れる、今までの会話の往復の数。 */
export const HISTORY_TURNS = 6;

/** 今までの会話の、1つの文の長さの上限(UTF-16 の単位)。 */
export const TURN_TEXT_MAX_LENGTH = 8000;

// 見ている画面のパスの長さの上限(`presentation/schemas/assistant.ts`)。画面のパスは、これより十分に短い。
export const VIEW_PATH_MAX_LENGTH = 500;
