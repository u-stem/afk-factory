import { loggableError } from "@/server/application/loggable-error";

/** 想定外の例外を書く口。`main.ts` が、その入口の件数に入れる口を渡す。 */
export type LogEntryError = (message: string, error: unknown) => void;

/**
 * 口を渡されなかったときに、想定外の例外を標準エラーに書く。件数には入れない。
 *
 * @param message どこで起きたかの英語の文。
 * @param error 投げられた値。
 */
export const writeEntryError: LogEntryError = (message, error) => {
  console.error(message, loggableError(error));
};
