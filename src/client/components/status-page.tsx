import type { ReactNode } from "react";

import { Phrases } from "@/client/components/phrases";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from "@/client/components/ui/empty";
import { useDocumentTitle } from "@/client/hooks/use-document-title";
import { cn } from "@/client/lib/utils";

const LABEL_TONES = {
  accent: "text-primary-text",
  destructive: "text-destructive",
} as const;

/**
 * 404 やエラーのように、本文の代わりに状態だけを伝える画面。本文の領域の中央に置く。
 *
 * 親が縦方向の flex(サイドバーの枠の本文など)なら、残りの高さいっぱいに広がる。
 * 見た目の重心がやや上に来るよう、下の余白を多めに取る。
 * 見出しは `Page` と同じく、画面を移ったあとにフォーカスを受け取る。
 *
 * @param icon 上に置くアイコン。
 * @param label 見出しの上に置く、状態の短い表示(「404」など)。省くと置かず、見出しをアイコンの下に置く。
 * @param tone `label` の色。`accent` はアクセント色、`destructive` は失敗を表す赤。`label` と一緒に渡す。
 * @param title 画面の見出し(h1)。タブのタイトルにも使う。
 * @param figure 見出しと説明の間に、大きく置くもの(スマホの登録の番号)。
 * @param description 見出しの下に置く説明。
 * @param actions 説明の下に並べるボタン。最初のものを主な操作にする。省くと、待てば進む画面として、何も置かない。
 * @param children ボタンの下に置く補足(エラーの詳細など)。
 */
export function StatusPage({
  icon,
  label,
  tone,
  title,
  figure,
  description,
  actions,
  children,
}: {
  icon: ReactNode;
  title: string;
  figure?: ReactNode;
  description: string;
  actions?: ReactNode;
  children?: ReactNode;
} & (
  | { label: string; tone: keyof typeof LABEL_TONES }
  | { label?: undefined; tone?: undefined }
)) {
  useDocumentTitle(title);

  return (
    <Empty className="px-5 pt-12 pb-[18vh]">
      <EmptyHeader className="max-w-md gap-0">
        <EmptyMedia
          variant="icon"
          className="mb-5 size-12 rounded-xl border border-border/60 text-muted-foreground shadow-xs [&_svg:not([class*='size-'])]:size-6"
        >
          {icon}
        </EmptyMedia>
        {label !== undefined && (
          <p
            className={cn(
              "text-sm font-semibold tracking-wide tabular-nums",
              LABEL_TONES[tone],
            )}
          >
            {label}
          </p>
        )}
        <h1
          tabIndex={-1}
          className={cn(
            "text-2xl leading-tight font-bold tracking-tight text-pretty focus:outline-none",
            label !== undefined && "mt-2",
          )}
        >
          <Phrases text={title} />
        </h1>
        {figure}
        <EmptyDescription className="mt-3 text-[15px]/relaxed text-pretty">
          <Phrases text={description} />
        </EmptyDescription>
      </EmptyHeader>
      {actions !== undefined && (
        <EmptyContent className="max-w-lg">
          <div className="flex flex-wrap justify-center gap-3">{actions}</div>
          {children}
        </EmptyContent>
      )}
    </Empty>
  );
}
