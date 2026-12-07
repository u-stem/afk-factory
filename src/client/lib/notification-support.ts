/**
 * このブラウザが、通知を出せる API(`Notification` とサービスワーカー)を持つか。
 *
 * 持たなければ、コマンドパレットのコマンドを出さず、設定の画面のスイッチは使えないことを伝える。
 */
export function notificationsSupported(): boolean {
  return typeof Notification !== "undefined" && "serviceWorker" in navigator;
}

/**
 * 通知を、実際に出してよいか。
 *
 * 入っていて、APIがあり、ブラウザが許可しているときだけ。許可を外されたら、入のままでも出さず、スイッチは切の見た目にする。
 *
 * @param input `preference` は、このブラウザでの入切。
 *   `supported` は、`notificationsSupported` の答え。
 *   `permission` は、ブラウザの許可(`Notification.permission`)。
 */
export function notificationsEffective(input: {
  readonly preference: boolean;
  readonly supported: boolean;
  readonly permission: NotificationPermission;
}): boolean {
  return input.preference && input.supported && input.permission === "granted";
}

/**
 * 通知を入れるために、ブラウザの許可を得る。
 *
 * 許可がまだ決まっていなければ、許可の確認を出す。確認は、利用者の操作(押す)の中から呼ぶこと。
 * すでに拒否されているときは、確認を出せないので、尋ねずに拒否として返す。
 *
 * @param deps `permission` は今の許可を読む関数。`request` は許可の確認を出す関数。
 * @returns 許可されていれば `granted`。拒否、閉じた、確認を出せなかったときは `blocked`。
 */
export async function requestNotifications(deps: {
  readonly permission: () => NotificationPermission;
  readonly request: () => Promise<NotificationPermission>;
}): Promise<"granted" | "blocked"> {
  const current = deps.permission();
  if (current === "granted") return "granted";
  if (current === "denied") return "blocked";
  const answer = await deps.request().catch(() => "denied");
  return answer === "granted" ? "granted" : "blocked";
}
