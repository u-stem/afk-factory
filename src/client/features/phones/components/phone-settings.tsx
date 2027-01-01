import { useId, useState } from "react";

import { CopyableCode } from "@/client/components/copyable-code";
import { ExternalLink } from "@/client/components/external-link";
import { SettingGroup } from "@/client/components/setting-group";
import { SettingRow } from "@/client/components/setting-row";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import {
  type PhonesView,
  removePhone,
} from "@/client/features/phones/api/phones-api";
import { RegistrationPanel } from "@/client/features/phones/components/registration-panel";
import { RemovePhoneDialog } from "@/client/features/phones/components/remove-phone-dialog";
import { usePhones } from "@/client/features/phones/hooks/use-phones";
import { tunnelGuide } from "@/client/features/phones/lib/phone-text";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { formatDateTime } from "@/shared/date-format";

type Phone = PhonesView["phones"][number];

function PhoneList({
  phones,
  onRemove,
}: {
  phones: readonly Phone[];
  onRemove: (phone: Phone) => void;
}) {
  const now = new Date();
  return (
    <ul
      aria-label="登録したデバイス"
      className="mb-4 divide-y divide-border rounded-xl border border-border"
    >
      {phones.map((phone) => (
        <li
          key={phone.id}
          className="flex items-center gap-3 py-2.5 pr-2 pl-4 text-sm"
        >
          <div className="min-w-0 flex-1">
            <p className="break-words">{phone.name}</p>
            <p className="text-note text-muted-foreground">
              最後に使った日時:{" "}
              {formatDateTime(
                new Date(phone.lastUsedAt ?? phone.registeredAt),
                now,
              )}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-muted-foreground"
            aria-label={`${phone.name} を外す`}
            onClick={() => onRemove(phone)}
          >
            外す
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** 「つながり」の行。Tailscale の様子と、次にすることを1つだけ出す。 */
function TunnelRow({ tunnel }: { tunnel: PhonesView["tunnel"] }) {
  const titleId = useId();
  const { state, next, code, link } = tunnelGuide(tunnel);
  return (
    <SettingRow
      labelId={titleId}
      title="接続"
      description="あなたの Tailscale に入っているデバイスだけが接続できます。"
      layout="stack"
    >
      <div className="min-w-0 text-sm">
        <p>
          <WrappedText text={state} />
        </p>
        <p className="pt-1 text-note break-words text-pretty text-muted-foreground">
          <WrappedText text={next} />
        </p>
        {code !== null && (
          <CopyableCode key={code} code={code} className="pt-2" />
        )}
        {link !== null && (
          <p className="pt-2">
            <ExternalLink href={link.href}>{link.label}</ExternalLink>
          </p>
        )}
      </div>
    </SettingRow>
  );
}

/**
 * 設定の画面の「デバイス」のページの本文。デバイスをつなぐ準備と、登録と、取り外しを置く。
 *
 * 開いている間、様子を読み直し続ける。ターミナルでコマンドを流したことも、デバイスが登録を求めたことも、押さずに映る。
 *
 * @param initial ページを開いたときに読めた様子。読めなかったときは null。
 */
export function PhoneSettings({ initial }: { initial: PhonesView | null }) {
  const titleId = useId();
  const { view, failed, run } = usePhones(initial);
  const [removing, setRemoving] = useState<Phone>();
  const dialog = useScreenDialog();

  if (view === null) {
    return (
      <p className="text-sm text-muted-foreground">
        デバイスの状態を読み込めませんでした。
      </p>
    );
  }
  const guide = tunnelGuide(view.tunnel);
  return (
    <>
      <SettingGroup>
        <TunnelRow tunnel={view.tunnel} />
        <SettingRow
          labelId={titleId}
          title="デバイスの登録"
          description="登録したデバイスから、タスクの確認、追加、承認ができます。"
          layout="stack"
        >
          <div className="min-w-0">
            {view.phones.length > 0 && (
              <PhoneList
                phones={view.phones}
                onRemove={(phone) => {
                  setRemoving(phone);
                  dialog.setOpen(true);
                }}
              />
            )}
            {guide.url !== null ? (
              <RegistrationPanel
                url={guide.url}
                registration={view.registration}
                hasPhones={view.phones.length > 0}
                run={run}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                <WrappedText text="接続すると、登録を始められます。" />
              </p>
            )}
            <p role="alert" className="text-sm text-destructive">
              {failed && "できませんでした。もう一度試してください。"}
            </p>
          </div>
        </SettingRow>
      </SettingGroup>
      {removing !== undefined && (
        <RemovePhoneDialog
          name={removing.name}
          dialog={dialog}
          onConfirm={() =>
            void run(removing.id, () => removePhone(removing.id))
          }
        />
      )}
    </>
  );
}
