// 開始日時の入力(`input type="datetime-local"`)の値と、API の時刻(ISO 8601)を行き来する。
// 入力の値は、この端末の時間帯の壁の時計の読み(`2026-12-24T17:00`)で、空の文字列は、開始日時を付けないことを表す。

function twoDigits(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * API の開始日時を、入力の値にする。
 *
 * 秒は落とす。入力は、分までしか選ばせないため。
 *
 * @param iso 開始日時(ISO 8601)。待たないなら null。古いサーバーの応答では undefined。
 * @returns 入力の値。待たないなら空の文字列。
 */
export function startAfterInputOf(iso: string | null | undefined): string {
  if (iso == null) return "";
  const at = new Date(iso);
  const day = [
    String(at.getFullYear()).padStart(4, "0"),
    twoDigits(at.getMonth() + 1),
    twoDigits(at.getDate()),
  ].join("-");
  return `${day}T${twoDigits(at.getHours())}:${twoDigits(at.getMinutes())}`;
}

/**
 * 入力の値を、API に送る開始日時にする。過ぎていないかと、先すぎないかは、サーバーが決める。
 *
 * @param input 入力の値。
 * @returns 開始日時(ISO 8601)。空なら null(待たない)。
 *   日時として読めない値は、そのまま返す。付けたつもりの日時を、黙って捨てず、サーバーに断らせるため。
 */
export function startAfterToSend(input: string): string | null {
  if (input === "") return null;
  const at = new Date(input);
  return Number.isNaN(at.getTime()) ? input : at.toISOString();
}
