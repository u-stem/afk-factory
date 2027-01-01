import { useOnPhone } from "@/client/components/phone-mode";

/**
 * 画面へのリンクを、指すか触れたときに、押すのを待たずに読み始めるかを決める。リンクの `preload` に渡す。
 *
 * 登録したデバイスでは読まない。時間のかかる画面は、前もって読んであり、前の内容ですぐ開ける(`createKeptScreens`)。
 * 触れたときに読み始めると、ルーターがその答えを待ってから移るので、すぐ開けなくなる。
 *
 * @param link.readsAhead 読むのに時間のかかる画面か。
 * @param link.isActive 開いている画面へのリンクか。開いていれば、読まない。
 */
export function useIntentPreload({
  readsAhead,
  isActive,
}: {
  readonly readsAhead: boolean;
  readonly isActive: boolean;
}): "intent" | false {
  const onPhone = useOnPhone();
  return readsAhead && !isActive && !onPhone ? "intent" : false;
}
