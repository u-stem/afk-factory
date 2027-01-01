/**
 * 画面へのリンクを、指すか触れたときに、押すのを待たずに読み始めるかを決める。リンクの `preload` に渡す。
 *
 * 登録したデバイスでは読まない。時間のかかる画面は、前もって読んであり、前の内容ですぐ開ける(`createKeptScreens`)。
 * 触れたときに読み始めると、ルーターがその答えを待ってから移るので、すぐ開けなくなる。
 *
 * @param link.readsAhead 読むのに時間のかかる画面か。
 * @param link.isActive 開いている画面へのリンクか。開いていれば、読まない。
 * @param link.onPhone 登録したデバイスの画面か(`useOnPhone`)。
 * @returns 読み始めるなら `intent`。読まないなら false。
 */
export function intentPreload(link: {
  readonly readsAhead: boolean;
  readonly isActive: boolean;
  readonly onPhone: boolean;
}): "intent" | false {
  return link.readsAhead && !link.isActive && !link.onPhone ? "intent" : false;
}
