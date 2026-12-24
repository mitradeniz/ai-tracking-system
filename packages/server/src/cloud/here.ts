/**
 * What the person set for this computer among their others, in a file of its own ("computer.json"): it stays when the
 * hub is set up again. Only somebody at this computer changes it; no command does.
 */

import { readFile } from "node:fs/promises";
import { ACCESS_LEVELS, type AccessLevel } from "@aitrack/core";

export interface Here {
  /** The most a chat here may be allowed for another computer to start it, and for a phone to set it to. */
  access: AccessLevel;
  /** This is the main computer: tasks that need the person's sign-ins go to its chats, and to no others. */
  main: boolean;
}

export const DEFAULT_HERE: Here = { access: "full", main: false };

/** As the file says now. One that cannot be read lets others do as little as there is: a limit is never lost with it. */
export async function readHere(file: string): Promise<Here> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? DEFAULT_HERE : { access: "readonly", main: false };
  }
  try {
    const h = JSON.parse(text) as Partial<Here> | null;
    if (h && (h.access === undefined || ACCESS_LEVELS.includes(h.access)) && ["undefined", "boolean"].includes(typeof h.main)) return { access: h.access ?? "full", main: h.main === true };
  } catch {
    // Not JSON.
  }
  return { access: "readonly", main: false };
}
