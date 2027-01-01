// sonner の既定の時間。短い文は、これで読める。
const USUAL_MS = 4000;
// いちばん長い時間。「元に戻す」を持つトーストと同じである。
const LONGEST_MS = 10_000;
// 読み始めるまでの時間と、1文字を読む時間。
const NOTICE_MS = 2000;
const CHARACTER_MS = 120;

/**
 * エラーのトーストを出しておく時間を、文の長さで決める。
 *
 * エラーの文は、理由の後に、することを言うので、長いものがある。消えると、ほかでは読めない。
 * 一律に長くはしない。スマホの幅では、押したボタンの上に重なるため。
 *
 * @param message トーストの文。
 * @returns ミリ秒。
 */
export function errorToastMs(message: string): number {
  const reading = NOTICE_MS + message.length * CHARACTER_MS;
  return Math.min(Math.max(reading, USUAL_MS), LONGEST_MS);
}
