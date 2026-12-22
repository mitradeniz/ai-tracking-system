import { api } from "./api.ts";

/** Images in one message to the manager, as the server takes them. */
export const MAX_IMAGES = 6;
/** The longest side a screenshot keeps: enough to read its text, and quick to send. */
const MAX_SIDE = 2000;
const MAX_PLAIN_BYTES = 4 * 1024 * 1024;
const TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error("Could not read the image."));
    r.readAsDataURL(blob);
  });
}

/** An image ready to send: as it is, or made smaller when it is very large. */
export async function prepareImage(file: Blob): Promise<{ blob: Blob; url: string }> {
  if (!TYPES.has(file.type)) throw new Error("Attach a PNG, JPEG, GIF or WebP image.");
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("Attach a PNG, JPEG, GIF or WebP image.");
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= MAX_PLAIN_BYTES) {
    bitmap.close();
    return { blob: file, url: await dataUrl(file) };
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const as = (type: string, quality?: number) => new Promise<Blob | null>((r) => canvas.toBlob(r, type, quality));
  let blob = file.type === "image/jpeg" ? await as("image/jpeg", 0.9) : await as("image/png");
  if (!blob || blob.size > MAX_PLAIN_BYTES) blob = await as("image/jpeg", 0.88);
  if (!blob) throw new Error("Could not read the image.");
  return { blob, url: await dataUrl(blob) };
}

const cache = new Map<string, Promise<string>>();

/** An image of a message as a data: address (the page may load nothing else). */
export function readImage(key: string, id: string): Promise<string> {
  const place = `${key}/${id}`;
  let p = cache.get(place);
  if (!p) {
    p = api.managerImage(key, id).then(dataUrl);
    p.catch(() => cache.delete(place));
    cache.set(place, p);
    if (cache.size > 60) cache.delete(cache.keys().next().value!);
  }
  return p;
}
