import type { Issue } from "@aitrack/core";
import type { ProjectDetail } from "../api.ts";
import { useI18n } from "../i18n.ts";
import { localProblems } from "../model.ts";

/** Why a project's file cannot be used at all: it does not open, it is not JSON, or something in it is not as the format asks. */
export function unreadable({ project, issues }: Pick<ProjectDetail, "project" | "issues">): "closed" | "json" | "format" | null {
  if (project || !issues.length) return null;
  const { path, message } = issues[0]!;
  if (path) return "format";
  return message.startsWith("Cannot read ") ? "closed" : message.startsWith("Not valid JSON") ? "json" : "format";
}

/** The problems of the project's file. When it cannot be read: first what that means and what to do, the program's own words under it. */
export function FileIssues({ detail }: { detail: Pick<ProjectDetail, "project" | "issues"> }) {
  const { t } = useI18n();
  const of = (level: Issue["level"]) => detail.issues.filter((i) => i.level === level);
  const list = [...of("error"), ...of("warning")].slice(0, 8);
  if (!list.length) return null;
  const why = unreadable(detail);
  const lines = (
    <ul>
      {list.map((i, n) => (
        <li key={n}>
          {i.level === "error" ? "⛔" : "⚠"} {localProblems(i.message, t)} {i.path && <span className="mono muted">({i.path})</span>}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="issues">
      <strong>{t(why ? `file_${why}` : "issues")}</strong>
      {why ? (
        <>
          <p>{t(`file_${why}Do`)}</p>
          <details className="small">
            <summary>{t("file_detail")}</summary>
            {lines}
          </details>
        </>
      ) : (
        lines
      )}
    </div>
  );
}
