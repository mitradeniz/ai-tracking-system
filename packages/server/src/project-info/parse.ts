/**
 * What the known files of a folder say: technologies with their versions, commands, a description. Each is read as data;
 * nothing of a project is run, so what a build file works out itself (a version in a variable) stays unknown.
 */

import { parse as parseToml } from "smol-toml";
import { PROJECT_INFO_LIMITS as L, type CommandKind, type ProjectCommand, type TechKind } from "@aitrack/core";
import { join, type Folder, type ProjectFiles } from "./files.ts";
import { kindOf } from "./kinds.ts";
import { line, packageName, version } from "./text.ts";

/** What one folder's files say. */
export interface Said {
  tech: Array<{ kind: TechKind; name: string; version?: string; from: string }>;
  commands: ProjectCommand[];
  /** Names of packages that are the project's own. */
  own: string[];
  name?: string;
  about?: string;
  aboutFrom?: string;
  /** It is a package of its own: one of its files says how it is built. */
  built: boolean;
}

type Rec = Record<string, unknown>;
export const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
export const all = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** What may stand behind a name in "dependencies" when it is the project's own package. */
const OWN = /^(?:workspace|file|link|portal):/;

export async function readFolder(files: ProjectFiles, folder: Folder, runner: string): Promise<Said> {
  const said: Said = { tech: [], commands: [], own: [], built: false };
  const at = (name: string) => join(folder.path, name);
  const tech = (kind: TechKind, name: string | undefined, v: unknown, from: string) => {
    const shown = version(v);
    if (name) said.tech.push({ kind, name, ...(shown && { version: shown }), from });
  };
  const command = (kind: CommandKind, text: string | undefined, from: string, more: { runs?: string; usual?: boolean } = {}) => {
    if (text) said.commands.push({ kind, command: text, ...(folder.path && { in: folder.path }), ...(more.runs && { runs: more.runs }), from, ...(more.usual && { usual: true }) });
  };
  const describe = (name: unknown, about: unknown, from: string) => {
    said.built = true;
    said.name ??= line(name);
    const text = line(about, L.about);
    if (text && !said.about) [said.about, said.aboutFrom] = [text, from];
  };
  const read = async <T>(name: string, parse: (text: string) => T) => (folder.files.has(name) ? files.parsed(at(name), parse) : null);

  const pkg = await read("package.json", (text) => {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
    return v as Rec;
  });
  if (pkg) {
    const from = at("package.json");
    describe(pkg.name, pkg.description, from);
    if (str(pkg.name)) said.own.push(str(pkg.name)!);
    const deps = Object.entries(rec(pkg.dependencies));
    const dev = Object.entries(rec(pkg.devDependencies));
    const typed = [...dev, ...deps].find(([n]) => n === "typescript");
    if (typed || folder.files.has("tsconfig.json")) tech("language", "TypeScript", typed?.[1], typed ? from : at("tsconfig.json"));
    else if (deps.length || dev.length || pkg.main || pkg.scripts) tech("language", "JavaScript", undefined, from);
    for (const [n, v] of deps) if (n !== "typescript" && !(typeof v === "string" && OWN.test(v))) tech("library", packageName(n), v, from);
    for (const [n, v] of dev) if (n !== "typescript" && !n.startsWith("@types/") && !(typeof v === "string" && OWN.test(v))) tech("tool", packageName(n), v, from);
    if (rec(pkg.engines).node) tech("tool", "Node.js", rec(pkg.engines).node, from);
    const manager = /^(npm|pnpm|yarn|bun)@(\d[\w.-]{0,30})/.exec(str(pkg.packageManager) ?? "");
    if (manager) tech("tool", manager[1], manager[2], from);
    for (const [script, body] of Object.entries(rec(pkg.scripts)).slice(0, 200)) {
      const kind = kindOf(script, str(body));
      if (kind && /^[\w:.@/-]{1,80}$/.test(script)) command(kind, script === "test" && runner !== "bun" ? `${runner} test` : `${runner} run ${script}`, from, { runs: line(body, L.about) });
    }
  }
  for (const name of [".nvmrc", ".node-version"]) {
    const v = (await read(name, (text) => text.trim().replace(/^v(?=\d)/, ""))) ?? undefined;
    if (version(v)) tech("tool", "Node.js", v, at(name));
  }

  const mod = await read("go.mod", (text) => text.split("\n").map((l) => l.replace(/\/\/ indirect.*$/, "//indirect").trim()));
  if (mod) {
    const from = at("go.mod");
    if (!mod.some((l) => l.startsWith("module "))) files.problem(from, "syntax");
    said.built = true;
    said.name ??= line(mod.find((l) => l.startsWith("module "))?.slice(7).trim());
    tech("language", "Go", mod.find((l) => /^go \d/.test(l))?.slice(3), from);
    let inside = false;
    for (const l of mod) {
      if (l === "require (") inside = true;
      else if (l === ")") inside = false;
      else if ((inside || l.startsWith("require ")) && !l.endsWith("//indirect")) {
        const [n, v] = l.replace(/^require /, "").split(/\s+/);
        if (n && v) tech("library", packageName(n), v, from);
      }
    }
    for (const [kind, verb] of [["test", "test"], ["build", "build"], ["check", "vet"]] as const) command(kind, `go ${verb} ./...`, from, { usual: true });
  }

  const cargo = await read("Cargo.toml", (text) => rec(parseToml(text)));
  if (cargo) {
    const from = at("Cargo.toml");
    const own = rec(cargo.package);
    describe(own.name, own.description, from);
    if (str(own.name)) said.own.push(str(own.name)!);
    tech("language", "Rust", own["rust-version"] ?? rec(rec(cargo.workspace).package)["rust-version"], from);
    const each = (kind: TechKind, deps: unknown) => {
      for (const [n, v] of Object.entries(rec(deps))) if (rec(v).path === undefined && rec(v).workspace === undefined) tech(kind, packageName(n), str(v) ?? rec(v).version, from);
    };
    each("library", cargo.dependencies);
    each("library", rec(cargo.workspace).dependencies);
    each("tool", cargo["dev-dependencies"]);
    for (const verb of ["test", "build"] as const) command(verb, `cargo ${verb}`, from, { usual: true });
  }

  /** "requests[socks]>=2.0 ; python_version < '3.9'", or a name with an address, of which only the name counts. */
  const requirement = (text: string, kind: TechKind, from: string): void => {
    const m = /^([A-Za-z0-9][\w.-]{0,100})(?:\[[^\]]{0,100}\])?\s*(.{0,200})$/.exec(text.split(/[;#]/)[0]!.trim());
    if (m) tech(kind, packageName(m[1]!), m[2]!.replace(/^\((.*)\)$/, "$1").replace(/^==\s*/, ""), from);
  };
  const py = await read("pyproject.toml", (text) => rec(parseToml(text)));
  if (py) {
    const from = at("pyproject.toml");
    const own = rec(py.project);
    const poetry = rec(rec(py.tool).poetry);
    describe(own.name ?? poetry.name, own.description ?? poetry.description, from);
    tech("language", "Python", own["requires-python"] ?? rec(poetry.dependencies).python, from);
    for (const d of all(own.dependencies)) if (typeof d === "string") requirement(d, "library", from);
    for (const [n, v] of Object.entries(rec(poetry.dependencies))) if (n !== "python" && rec(v).path === undefined) tech("library", packageName(n), str(v) ?? rec(v).version, from);
    const groups = [...Object.values(rec(own["optional-dependencies"])), ...Object.values(rec(py["dependency-groups"]))];
    for (const d of groups.flatMap(all)) if (typeof d === "string") requirement(d, "tool", from);
    for (const g of [poetry, ...Object.values(rec(poetry.group)).map(rec)]) for (const [n, v] of Object.entries(rec(g === poetry ? poetry["dev-dependencies"] : g.dependencies))) tech("tool", packageName(n), str(v) ?? rec(v).version, from);
    for (const d of all(rec(py["build-system"]).requires)) if (typeof d === "string") requirement(d, "tool", from);
    if (rec(rec(py.tool).pytest).ini_options !== undefined) command("test", "pytest", from, { usual: true });
  }
  const requirements = await read("requirements.txt", (text) => text.split("\n"));
  if (requirements) {
    const from = at("requirements.txt");
    said.built = true;
    if (!py) tech("language", "Python", undefined, from);
    // A line that begins with "-" is an option: another file, or the address of an index.
    for (const l of requirements) if (/^[A-Za-z0-9]/.test(l.trim())) requirement(l, "library", from);
  }

  await readGradle(folder, { at, read, tech, command, said });

  for (const name of ["Dockerfile", "Containerfile"]) {
    const stages = new Set<string>();
    for (const l of (await read(name, (text) => text.split("\n"))) ?? []) {
      const m = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S{1,200})(?:\s+AS\s+(\S{1,100}))?\s*$/i.exec(l.slice(0, 500));
      if (!m) continue;
      const [image, tag] = m[1]!.split("@")[0]!.split(/:(?=[^/]*$)/);
      // A name with a variable in it is not known without running the build.
      if (!stages.has(m[1]!.toLowerCase()) && !m[1]!.includes("$") && image !== "scratch") tech("tool", packageName(image!), tag, at(name));
      if (m[2]) stages.add(m[2].toLowerCase());
    }
  }

  for (const l of (await read("Makefile", (text) => text.split("\n"))) ?? []) {
    const target = /^([A-Za-z0-9][\w.-]{0,60})\s*:(?!=)/.exec(l)?.[1];
    const kind = target && kindOf(target);
    if (kind) command(kind, `make ${target}`, at("Makefile"));
  }
  return said;
}

interface Tools {
  at(name: string): string;
  read<T>(name: string, parse: (text: string) => T): Promise<T | null>;
  tech(kind: TechKind, name: string | undefined, v: unknown, from: string): void;
  command(kind: CommandKind, text: string | undefined, from: string, more?: { usual?: boolean }): void;
  said: Said;
}

/** Gradle's files are programs: only what stands in them as words is read. */
async function readGradle(folder: Folder, { at, read, tech, command, said }: Tools): Promise<void> {
  for (const name of ["build.gradle.kts", "build.gradle"]) {
    const lines = await read(name, (text) => text.split("\n").map((l) => l.slice(0, 500).replace(/^\s*\/\/.*$/, "")));
    if (!lines) continue;
    const from = at(name);
    said.built = true;
    const sdk = new Map<string, string>();
    for (const l of lines) {
      const plugin = /\bid\s*\(?\s*["']([\w.-]{1,100})["']\s*\)?(?:\s*version\s*\(?\s*["']([^"']{1,40})["'])?/.exec(l);
      const kotlin = /\bkotlin\s*\(\s*["']([\w.-]{1,40})["']\s*\)(?:\s*version\s*["']([^"']{1,40})["'])?/.exec(l);
      if (plugin?.[1]!.startsWith("org.jetbrains.kotlin.") || kotlin) tech("language", "Kotlin", plugin?.[2] ?? kotlin?.[2], from);
      else if (plugin && plugin[1] !== "java") tech("tool", packageName(plugin[1]!), plugin[2], from);
      if (plugin?.[1] === "java" || /^\s*(?:java|`java-library`|`java`)\s*$/.test(l)) tech("language", "Java", undefined, from);
      if (/\balias\(\s*libs\.plugins\.kotlin/i.test(l)) tech("language", "Kotlin", undefined, from);
      const dep = /\b(?:implementation|api|compileOnly|runtimeOnly|kapt|ksp)\s*\(?\s*["']([\w.-]{1,80}:[\w.-]{1,80})(?::([^"':@]{1,40}))?["']/.exec(l);
      if (dep) tech("library", packageName(dep[1]!), dep[2], from);
      const level = /\b(compileSdk|minSdk)(?:Version)?\s*(?:=|\(|\s)\s*(\d{1,3})\b/.exec(l);
      if (level) sdk.set(level[1]!, level[2]!);
    }
    if (sdk.has("compileSdk")) tech("tool", "Android SDK", sdk.get("compileSdk"), from);
    if (sdk.has("minSdk")) tech("tool", "Android SDK (min)", sdk.get("minSdk"), from);
  }
  if (folder.files.has("gradlew")) {
    for (const verb of ["test", "build", "check"] as const) command(verb, `./gradlew ${verb}`, at("gradlew"), { usual: true });
  }
  const wrapper = await read("gradle-wrapper.properties", (text) => /^distributionUrl=.{0,300}gradle-(\d[\w.]{0,20}?)-(?:bin|all)\.zip/m.exec(text)?.[1]);
  if (wrapper) tech("tool", "Gradle", wrapper, at("gradle-wrapper.properties"));

  const catalog = await read("libs.versions.toml", (text) => rec(parseToml(text)));
  if (!catalog) return;
  const from = at("libs.versions.toml");
  const versions = rec(catalog.versions);
  const versionOf = (entry: Rec): unknown => {
    const v = entry.version;
    const named = typeof v === "string" ? v : typeof rec(v).ref === "string" && Object.hasOwn(versions, rec(v).ref as string) ? versions[rec(v).ref as string] : v;
    return typeof named === "string" ? named : (rec(named).strictly ?? rec(named).require ?? rec(named).prefer);
  };
  for (const [kind, entries] of [["tool", catalog.plugins], ["library", catalog.libraries]] as const) {
    for (const value of Object.values(rec(entries))) {
      const short = str(value)?.split(":");
      const entry = rec(value);
      const id = short ? short.slice(0, kind === "tool" ? 1 : 2).join(":") : (str(entry.id) ?? str(entry.module) ?? (str(entry.group) && `${str(entry.group)}:${str(entry.name)}`));
      const v = short ? short[kind === "tool" ? 1 : 2] : versionOf(entry);
      if (!id) continue;
      if (id.startsWith("org.jetbrains.kotlin.") && kind === "tool") tech("language", "Kotlin", v, from);
      else tech(kind, packageName(id), v, from);
    }
  }
}
