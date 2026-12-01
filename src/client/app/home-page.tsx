import { useDocumentTitle } from "@/client/hooks/use-document-title";

/** `/` の画面。中身ができるまでは、見えない見出しだけを置く。 */
export function HomePage() {
  useDocumentTitle();
  return <h1 className="sr-only">AFK Factory</h1>;
}
