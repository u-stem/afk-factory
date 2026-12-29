/**
 * デバイスの入口から開いた画面か。
 *
 * Mac の画面は、`127.0.0.1` だけで開く。ほかの名前は、Tailscale が付けたこの Mac の名前で、デバイスの入口だけが答える。
 *
 * @param hostname 開いている画面のホスト名(`location.hostname`)。
 */
export function isPhoneEntry(hostname: string): boolean {
  return hostname !== "127.0.0.1" && hostname !== "localhost";
}

/**
 * Mac の画面に出す、この端末の名前。何台かあるときに見分けるためのもので、確かめには使わない。
 *
 * @param device ブラウザが名乗る名前と、同時に触れられる指の数(`navigator`)。
 */
export function deviceNameOf(device: {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
}): string {
  const { userAgent, maxTouchPoints } = device;
  if (userAgent.includes("iPhone")) return "iPhone";
  if (userAgent.includes("Android")) return "Android";
  if (userAgent.includes("iPad")) return "iPad";
  if (!userAgent.includes("Macintosh")) return "デバイス";
  // iPad の Safari は、Mac と同じ名前を名乗る。
  return maxTouchPoints > 1 ? "iPad" : "Mac";
}
