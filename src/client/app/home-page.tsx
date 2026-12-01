import { useDocumentTitle } from "@/client/hooks/use-document-title";

/** `/` の画面。中身ができるまでは、見えない見出しだけを置く。 */
export function HomePage() {
  useDocumentTitle();
  return (
    <h1 tabIndex={-1} className="sr-only focus:outline-none">
      AFK Factory
    </h1>
  );
}
