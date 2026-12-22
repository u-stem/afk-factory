import { z } from "zod";

// サーバーが作る番号は43文字である。長さの上限は、それより大きい値を読み切らずに断るためだけにある。
const CODE_MAX_LENGTH = 128;

/** サインインの番号を鍵と取り替える要求の本文。 */
export const signInKeyBody = z.object({
  code: z.string().min(1).max(CODE_MAX_LENGTH),
});
