/** What .github/workflows says: when each one runs and what its jobs do. No value of an "env" and no secret's name is taken along. */

import { parse as parseYaml } from "yaml";
import { JOB_KINDS, PROJECT_INFO_LIMITS as L, type JobKind, type ProjectInfo, type ProjectWorkflow, type WorkflowEvent } from "@aitrack/core";
import { WORKFLOWS, type Folder, type ProjectFiles } from "./files.ts";
import { DOES } from "./kinds.ts";
import { all, rec } from "./parse.ts";
import { line } from "./text.ts";

const USES: Partial<Record<JobKind, RegExp>> = {
  check: /codeql-action|gitleaks|dependency-review|golangci-lint/i,
  build: /build-push-action/i,
  deploy: /deploy|publish|gh-release|release-action|upload-pages/i,
};
/** By the name the project gave the job, when nothing in it tells. */
const NAMED: Record<JobKind, RegExp> = {
  test: /\b(?:tests?|e2e)\b/i,
  build: /\b(?:build|compile)\b/i,
  check: /\b(?:lint|checks?|audit|typecheck|scan|security|codeql)\b/i,
  deploy: /\b(?:deploy|deployment|publish|release)\b/i,
};

function jobKinds(id: string, job: Record<string, unknown>): JobKind[] {
  const steps = all(job.steps).slice(0, 200).map(rec);
  // One line at a time and only its beginning: a long one takes no time.
  const lines = steps.flatMap((s) => (typeof s.run === "string" ? s.run.split("\n") : [])).map((l) => l.trim().slice(0, 400)).filter((l) => !l.startsWith("#")).slice(0, 2000);
  const uses = [job.uses, ...steps.map((s) => s.uses)].filter((u): u is string => typeof u === "string").map((u) => u.slice(0, 200));
  const pushes = steps.some((s) => typeof s.uses === "string" && /build-push-action/i.test(s.uses) && [true, "true"].includes(rec(s.with).push as boolean));
  const found = JOB_KINDS.filter((k) => lines.some((l) => DOES[k].test(l)) || uses.some((u) => USES[k]?.test(u)) || (k === "deploy" && (job.environment !== undefined || pushes)));
  const name = `${id} ${typeof job.name === "string" ? job.name.slice(0, 200) : ""}`.replaceAll("_", " ");
  return found.length ? found : JOB_KINDS.filter((k) => NAMED[k].test(name));
}

const few = (v: unknown): string[] => all(v).slice(0, L.few).flatMap((x) => line(typeof x === "number" ? String(x) : x) ?? []);

function eventsOf(on: unknown): WorkflowEvent[] {
  const named = typeof on === "string" || Array.isArray(on) ? all(on).map((e): [unknown, unknown] => [e, undefined]) : Object.entries(rec(on));
  return named.slice(0, L.events).flatMap(([name, value]) => {
    const event = line(name);
    if (!event) return [];
    const [branches, tags] = [few(rec(value).branches), few(rec(value).tags)];
    const cron = name === "schedule" ? few(all(value).map((v) => rec(v).cron)) : [];
    return [{ event, ...(branches.length && { branches }), ...(tags.length && { tags }), ...(cron.length && { cron }) }];
  });
}

export function readWorkflow(file: string, text: string): ProjectWorkflow {
  const doc = rec(parseYaml(text, { logLevel: "error", maxAliasCount: 50 }));
  if (doc.jobs === undefined) throw new Error("no jobs");
  // In the older form of YAML the word "on" is a yes.
  const on = doc.on ?? doc.true;
  return {
    file,
    name: line(doc.name) ?? file.slice(file.lastIndexOf("/") + 1),
    on: eventsOf(on),
    jobs: Object.entries(rec(doc.jobs)).slice(0, L.jobs).flatMap(([key, value]) => {
      const id = line(key);
      return id ? [{ id, name: line(rec(value).name) ?? id, kinds: jobKinds(key, rec(value)) }] : [];
    }),
  };
}

const OTHERS: Array<[string, string]> = [[".gitlab-ci.yml", "GitLab CI"], ["azure-pipelines.yml", "Azure Pipelines"], ["Jenkinsfile", "Jenkins"], ["bitbucket-pipelines.yml", "Bitbucket Pipelines"], [".travis.yml", "Travis CI"]];

export async function readCi(files: ProjectFiles, root: Folder): Promise<ProjectInfo["ci"]> {
  const workflows: ProjectWorkflow[] = [];
  const names = [...((await files.folder(WORKFLOWS))?.files ?? [])].sort();
  if (names.length > L.workflows) files.more = true;
  for (const name of names.slice(0, L.workflows)) {
    const file = `${WORKFLOWS}/${name}`;
    const read = await files.parsed(file, (text) => readWorkflow(file, text));
    if (read) workflows.push(read);
  }
  const others = OTHERS.filter(([file]) => root.files.has(file)).map(([, name]) => name);
  if (await files.isThere(".circleci/config.yml")) others.push("CircleCI");
  return { workflows, others };
}
