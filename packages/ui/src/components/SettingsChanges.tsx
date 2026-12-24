import type { SettingsChange } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { formatTime } from "../model.ts";
import { shownChange } from "../settingsChanges.ts";
import { InfoTip } from "./Info.tsx";

/** What the person changed in the project's settings, newest first: only to read. */
export function SettingsChanges({ changes, nameOf }: { changes: SettingsChange[]; nameOf: (chat: string) => string }) {
  const { t, lang } = useI18n();
  return (
    <section className="section">
      <h3 className="row">
        <span>{t("chg_title")}</span>
        <InfoTip text={t("chg_hint")} />
      </h3>
      {changes.length === 0 ? (
        <p className="small muted">{t("chg_none")}</p>
      ) : (
        <ul className="facts changes">
          {changes.map((c, i) => {
            const { chat, what, phone } = shownChange(c.text, t);
            return (
              <li key={`${c.at}-${i}`}>
                <time className="small muted" dateTime={c.at}>
                  {formatTime(c.at, lang)}
                </time>
                <span className="grow">
                  {chat && <b>{nameOf(chat)}</b>}
                  {chat && " · "}
                  {what}
                </span>
                {phone && (
                  <span className="pill" title={t("chg_phoneHint")}>
                    {t("chg_phone")}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
