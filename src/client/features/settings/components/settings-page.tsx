import { type ReactNode, useId } from "react";
import { AccentPicker } from "@/client/features/settings/components/accent-picker";
import { ThemePicker } from "@/client/features/settings/components/theme-picker";

function SettingRow({
  labelId,
  title,
  description,
  children,
}: {
  labelId: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-3.5 border-t border-border py-6 @xl:grid-cols-[240px_minmax(0,1fr)] @xl:gap-6">
      <div>
        <h3 id={labelId} className="text-sm font-semibold">
          {title}
        </h3>
        <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}

/** 設定画面。選んだ値はその場で画面に当て、このブラウザに保存する。 */
export function SettingsPage() {
  const appearanceId = useId();
  const themeId = useId();
  const accentId = useId();

  return (
    // 行の組み方は、サイドバーの開閉で変わる本文の幅に合わせる。
    // 読みやすい幅に収めた列を中央に置き、広い画面で片側だけが空かないようにする。
    // 日本語は文節で折り返し、1 文字だけが次の行に落ちるのを防ぐ(lang="ja" が前提)。
    <div className="@container mx-auto w-full max-w-4xl px-5 pt-2 pb-12 [word-break:auto-phrase] md:px-12">
      <h1 className="text-[28px] leading-tight font-bold tracking-tight">
        設定
      </h1>
      <p className="mt-1.5 text-muted-foreground">
        設定はこのブラウザに保存されます。
      </p>
      <section aria-labelledby={appearanceId} className="mt-9">
        <h2
          id={appearanceId}
          className="mb-1 text-[13px] font-semibold text-muted-foreground"
        >
          外観
        </h2>
        <SettingRow
          labelId={themeId}
          title="テーマ"
          description="「自動」は OS の設定に合わせます。"
        >
          <ThemePicker labelledBy={themeId} />
        </SettingRow>
        <SettingRow
          labelId={accentId}
          title="アクセント色"
          description="選択中の項目、フォーカスの枠、ボタンに使います。"
        >
          <AccentPicker labelledBy={accentId} />
        </SettingRow>
      </section>
    </div>
  );
}
