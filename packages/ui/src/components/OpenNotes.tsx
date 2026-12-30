import { useI18n } from "../i18n.ts";
import type { LeftOpen } from "../model.ts";

/**
 * What is still open on finished tasks: calm, as the work is done. How many there are, and apart from
 * that how many of them ask the person something.
 */
export function OpenNotes({ open }: { open: LeftOpen }) {
  const { t } = useI18n();
  if (!open.n) return null;
  return (
    <span className="open-notes" title={open.titles.join("\n")}>
      {t(open.n === 1 ? "openNote" : "openNotes", { n: open.n })}
      {open.asks > 0 && <span className="open-asks"> · {t(open.asks === 1 ? "openAsk" : "openAsks", { n: open.asks })}</span>}
    </span>
  );
}
