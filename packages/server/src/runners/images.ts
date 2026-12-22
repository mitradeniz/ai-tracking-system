import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { HttpError } from "../manager.ts";

/** Larger ones are made smaller in the app before they are sent. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Images nobody sent, or whose message left the log, go after this long. */
const KEEP_UNUSED_MS = 24 * 3_600_000;
const NAME = /^img-[a-z0-9]+-[a-f0-9]{8}\.(png|jpg|gif|webp)$/;
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** What the bytes are, by how they begin: never by what the sender calls them. */
export function imageKind(b: Buffer): "png" | "jpg" | "gif" | "webp" | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (/^GIF8[79]a$/.test(b.subarray(0, 6).toString("latin1"))) return "gif";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}

/** Images the person attaches to their messages to the manager: files on this computer, one folder per project. */
export class MessageImages {
  constructor(private readonly root: string) {}

  dir(key: string): string {
    return path.join(this.root, key);
  }

  async add(key: string, bytes: Buffer, inUse: Set<string>): Promise<string> {
    if (bytes.length > MAX_IMAGE_BYTES) throw new HttpError(413, "The image is larger than 10 MB.");
    const kind = imageKind(bytes);
    if (!kind) throw new HttpError(415, "Attach a PNG, JPEG, GIF or WebP image.");
    mkdirSync(this.dir(key), { recursive: true, mode: 0o700 });
    this.sweep(key, inUse);
    const id = `img-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}.${kind}`;
    await writeFile(path.join(this.dir(key), id), bytes, { mode: 0o600 });
    return id;
  }

  /** Where an image is, by its id; null when there is none by that name. */
  file(key: string, id: string): { path: string; type: string } | null {
    const m = NAME.exec(id);
    if (!m) return null;
    const file = path.join(this.dir(key), id);
    return existsSync(file) ? { path: file, type: TYPES[m[1]!]! } : null;
  }

  private sweep(key: string, inUse: Set<string>): void {
    try {
      for (const name of readdirSync(this.dir(key))) {
        const file = path.join(this.dir(key), name);
        if (NAME.test(name) && !inUse.has(name) && Date.now() - statSync(file).mtimeMs > KEEP_UNUSED_MS) unlinkSync(file);
      }
    } catch {
      // Tried again with the next image.
    }
  }
}
