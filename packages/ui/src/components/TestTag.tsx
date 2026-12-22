import { desktop } from "../api.ts";
import { useI18n } from "../i18n.ts";

/** Marks the windows of the test version (`npm run desktop:test`); nothing in the installed app. */
export function TestTag() {
  const { t } = useI18n();
  if (!desktop?.test) return null;
  return (
    <span className="test-tag" title={t("test_hint")}>
      TEST
    </span>
  );
}
