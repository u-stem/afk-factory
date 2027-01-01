import { LaptopIcon } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";

import { StatusPage } from "@/client/components/status-page";
import { WrappedText } from "@/client/components/wrapped-text";

const PhoneModeContext = createContext(false);

/**
 * デバイスの入口から開いた画面かを、画面の全体へ渡す。アプリの根に1つだけ置く。
 *
 * デバイスの入口は、設定を変える操作と、この Mac の操作を断る(`src/server/presentation/phone-routes.ts`)。
 * 押してから断られないよう、画面の側でも出さない。守っているのは、サーバーの側である。
 */
export function PhoneModeProvider({
  value,
  children,
}: {
  value: boolean;
  children: ReactNode;
}) {
  return <PhoneModeContext value={value}>{children}</PhoneModeContext>;
}

/**
 * デバイスの入口から開いた画面か。画面の幅ではない。Mac の窓を狭めても、false のままである。
 *
 * @returns 根がなければ(小さなテストなど)false。
 */
export function useOnPhone(): boolean {
  return useContext(PhoneModeContext);
}

/** デバイスで読むだけになる画面の、見出しの下に置く案内。Mac の画面では、何も出さない。 */
export function MacOnlyNote({ text }: { text: string }) {
  if (!useOnPhone()) return null;
  return (
    <p className="pt-4 text-sm text-muted-foreground">
      <WrappedText text={text} />
    </p>
  );
}

/** Mac の画面だけで使える画面の代わりに、デバイスで出す画面。リンクや通知から着くことがある。 */
export function MacOnlyPage() {
  return (
    <StatusPage
      icon={<LaptopIcon />}
      title="Mac の画面で開いてください"
      description="設定を変えられるのは、Mac の画面だけです。"
    />
  );
}
