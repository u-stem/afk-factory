import { useEffect, useRef } from "react";

import { StateSwap } from "@/client/components/state-swap";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import {
  allowPhone,
  type PhonesView,
  refusePhone,
  startRegistration,
  stopRegistration,
} from "@/client/features/phones/api/phones-api";
import { QrCode } from "@/client/features/phones/components/qr-code";
import type { RunPhoneAction } from "@/client/features/phones/hooks/use-phones";
import { closesInText } from "@/client/features/phones/lib/phone-text";

type Registration = NonNullable<PhonesView["registration"]>;

// 受け付けそのものを始めるか終える操作の対象。
const REGISTRATION = "registration";

/** デバイスが読む QR。 */
function Invitation({
  url,
  remainingMs,
}: {
  url: string;
  remainingMs: number;
}) {
  return (
    <div className="flex flex-wrap items-center gap-6">
      <QrCode text={url} label="登録するデバイスで開く画面の QR コード" />
      <div className="min-w-0 text-sm">
        <p>
          <WrappedText text="カメラで読み取ってください。" />
        </p>
        <p className="pt-1 text-note text-pretty text-muted-foreground">
          <WrappedText text="先に、登録するデバイスにも Tailscale のアプリを入れて、同じアカウントでログインしておきます。" />
        </p>
        {/* 残りは分ごとに替わるので、読み上げない。 */}
        <p aria-live="off" className="pt-1 text-note text-muted-foreground">
          {closesInText(remainingMs)}
        </p>
      </div>
    </div>
  );
}

/** 登録を求めてきたデバイス。番号を見比べて、許可するか断る。 */
function Requests({
  requests,
  run,
}: {
  requests: Registration["requests"];
  run: RunPhoneAction;
}) {
  return (
    <ul className="space-y-6">
      {requests.map(({ id, name, number }) => (
        <li key={id}>
          <p className="text-note break-words text-muted-foreground">
            「{name}」が登録を求めています
          </p>
          <p className="text-4xl leading-snug font-semibold tracking-[0.14em] tabular-nums">
            {number}
          </p>
          <p className="text-sm text-pretty">
            <WrappedText text="デバイスに同じ番号が出ていれば、許可してください。" />
          </p>
          <div className="flex gap-2 pt-3">
            <Button
              type="button"
              size="sm"
              aria-label={`${number} を許可`}
              onClick={() => void run(id, () => allowPhone(id))}
            >
              許可
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-label={`${number} を拒否`}
              onClick={() => void run(id, () => refusePhone(id))}
            >
              拒否
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * デバイスの登録の受け付け。始める前、QR を出している間、番号を見比べる間の3つを、同じ場所で入れ替える。
 *
 * 番号が出たら、QR は消す。もう使わず、並べると番号が目立たないためである。
 * 押したボタンは、入れ替わると消えるので、フォーカスをこの箱へ移し、今いる場所を失わせない。
 *
 * @param url QR に入れる URL。秘密の値は含めない。
 * @param registration 受け付けの様子。受け付けていなければ null。
 * @param hasPhones 登録したデバイスがあるか。あれば「登録を始める」を目立たせない。
 */
export function RegistrationPanel({
  url,
  registration,
  hasPhones,
  run,
}: {
  url: string;
  registration: Registration | null;
  hasPhones: boolean;
  run: RunPhoneAction;
}) {
  const box = useRef<HTMLDivElement>(null);
  const waiting = registration?.requests ?? [];
  const phase =
    registration === null ? "closed" : waiting.length === 0 ? "open" : "asked";
  const shown = useRef(phase);
  useEffect(() => {
    if (shown.current === phase) return;
    shown.current = phase;
    if (document.activeElement === document.body) box.current?.focus();
  }, [phase]);

  return (
    <div
      ref={box}
      role="group"
      aria-label="デバイスの登録の受け付け"
      aria-live="polite"
      tabIndex={-1}
      className="focus:outline-none"
    >
      <StateSwap swapKey={phase}>
        {registration === null ? (
          <Button
            type="button"
            size="sm"
            variant={hasPhones ? "outline" : "default"}
            onClick={() => void run(REGISTRATION, startRegistration)}
          >
            登録を始める
          </Button>
        ) : (
          <>
            {waiting.length === 0 ? (
              <Invitation url={url} remainingMs={registration.remainingMs} />
            ) : (
              <Requests requests={waiting} run={run} />
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="mt-3 -ml-2.5 text-muted-foreground"
              onClick={() => void run(REGISTRATION, stopRegistration)}
            >
              受け付けを終了
            </Button>
          </>
        )}
      </StateSwap>
    </div>
  );
}
