import { desktop } from "../api.ts";
import { useI18n } from "../i18n.ts";
import logo from "../logo.svg";

/** In place of the projects, on a page that was opened without the tracker's key: what to do. */
export function Locked({ inApp = Boolean(desktop) }: { inApp?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="empty welcome locked" role="alert">
      <img src={logo} alt="" width={44} height={44} />
      <h2>{t("locked_title")}</h2>
      <p>{t(inApp ? "locked_app" : "locked_link")}</p>
      {!inApp && <p>{t("locked_lost")}</p>}
    </div>
  );
}
