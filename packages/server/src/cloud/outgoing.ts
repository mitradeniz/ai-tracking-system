/** Nothing goes to the hub about a project that is not open here (any more). */
export class ClosedProject extends Error {
  constructor(project: string) {
    super(`the project ${project} is not open here any more`);
  }
}

/**
 * What this computer writes at the hub about each project. A round of sending takes its list of projects at the start and
 * may be at one of them when the person closes it and removes it from the hub. The hub makes a project for whoever names
 * it, so a request that comes after the removal would bring it back: none begins once the project is closed, and the
 * removal waits until those that began before are over.
 */
export class Outgoing {
  private readonly under = new Map<string, Set<Promise<unknown>>>();

  constructor(private readonly open: (project: string) => boolean) {}

  async send<T>(project: string, work: () => Promise<T>): Promise<T> {
    if (!this.open(project)) throw new ClosedProject(project);
    const sent = work();
    const all = this.under.get(project) ?? new Set();
    this.under.set(project, all.add(sent));
    try {
      return await sent;
    } finally {
      all.delete(sent);
      if (!all.size && this.under.get(project) === all) this.under.delete(project);
    }
  }

  /** Done when nothing about the project is on its way. Each request has a time of its own after which it is given up. */
  async over(project: string): Promise<void> {
    for (let all = this.under.get(project); all?.size; all = this.under.get(project)) await Promise.allSettled(all);
  }
}

/** The project a request writes something about; undefined for one that only reads or lets go, and for the removal itself. */
export function writesTo(method: string, path: string): string | undefined {
  if (method === "GET" || method === "DELETE" || (method === "POST" && path === "v1/projects/remove")) return undefined;
  return /^v1\/projects\/([^/?]+)/.exec(path)?.[1];
}
