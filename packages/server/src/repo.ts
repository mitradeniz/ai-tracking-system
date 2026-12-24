import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Git folders and worktrees, read from files; git is not started. What these files say may be the word of a chat that
 * can write in its own folder only, or of a project somebody else made. So a folder counts as belonging to another one
 * only when both say so: a worktree names its repository, and the repository names the worktree.
 */

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};

const textOf = (file: string): string | undefined => {
  try {
    return statSync(file).isFile() ? readFileSync(file, "utf8").slice(0, 64_000).trim() : undefined;
  } catch {
    return undefined;
  }
};

const real = (p: string): string | undefined => {
  try {
    return realpathSync(p);
  } catch {
    return undefined;
  }
};

/** The nearest folder above (or this one) that has a .git; null when there is none. */
export function gitRoot(dir: string): string | null {
  let cur = path.resolve(dir);
  for (;;) {
    if (existsSync(path.join(cur, ".git"))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/** What the ".git" of a worktree or a submodule names; undefined when it is a folder or not there. */
function namedBy(dir: string): string | undefined {
  const named = /^gitdir:\s*(.+)$/m.exec(textOf(path.join(dir, ".git")) ?? "")?.[1];
  return named && real(path.resolve(dir, named.trim()));
}

/**
 * The repository's shared git folder when `dir` is a worktree or a submodule (its `.git` is a file that points
 * elsewhere), and that folder names this one back; null for an ordinary checkout, whose .git is inside it.
 */
export function gitCommonDir(dir: string): string | null {
  const own = namedBy(dir);
  if (!own) return null;
  const at = real(path.join(dir, ".git"));
  // A worktree: "<common>/worktrees/<name>", whose file "gitdir" is the way back.
  const common = path.dirname(path.dirname(own));
  if (path.basename(path.dirname(own)) === "worktrees") {
    const back = textOf(path.join(own, "gitdir"));
    if (back && at && real(path.resolve(own, back)) === at && isDir(common)) return common;
  }
  // A submodule: its git folder says where the files are.
  const files = /^\s*worktree\s*=\s*"?([^"\n]+?)"?\s*$/m.exec(textOf(path.join(own, "config")) ?? "")?.[1];
  return files && real(path.resolve(own, files)) === real(dir) && isDir(own) ? own : null;
}

/** The checkouts of the repository `dir` is in, the first one and all worktrees that name it as theirs. */
export function gitWorktrees(dir: string): string[] {
  const root = gitRoot(dir);
  if (!root) return [];
  const inside = path.join(root, ".git");
  const common = gitCommonDir(root) ?? (isDir(inside) ? real(inside) : undefined);
  if (!common) return [root];
  const out = new Set<string>([root]);
  if (path.basename(common) === ".git") out.add(path.dirname(common));
  let names: string[] = [];
  try {
    names = readdirSync(path.join(common, "worktrees")).slice(0, 500);
  } catch {
    // It has none.
  }
  for (const name of names) {
    const entry = path.join(common, "worktrees", name);
    const back = textOf(path.join(entry, "gitdir"));
    const tree = back && path.dirname(path.resolve(entry, back));
    if (tree && gitCommonDir(tree) === common) out.add(real(tree) === real(root) ? root : tree);
  }
  return [...out];
}
