import { t } from "./i18n";

type Limits = { maxSide: number; maxBytes: number };
type PreparedImage = { blob: Blob; width: number; height: number };
type PendingEncode = { resolve(value: PreparedImage): void; reject(cause: Error): void };

let encoder: Worker | null = null;
let workerUnavailable = false;
let sequence = 0;
const pending = new Map<number, PendingEncode>();

function getEncoder(): Worker | null {
  if (workerUnavailable || typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return null;
  if (encoder) return encoder;
  try {
    const worker = new Worker(new URL("./image.worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ id: number; blob?: Blob; width?: number; height?: number; error?: string }>) => {
      const task = pending.get(event.data.id);
      if (!task) return;
      pending.delete(event.data.id);
      if (event.data.blob && event.data.width && event.data.height) task.resolve({ blob: event.data.blob, width: event.data.width, height: event.data.height });
      else task.reject(new Error(event.data.error || t("Không đọc được ảnh này. Hãy chọn ảnh khác.")));
    };
    worker.onerror = () => {
      workerUnavailable = true;
      worker.terminate();
      if (encoder === worker) encoder = null;
      for (const task of pending.values()) task.reject(new Error(t("Không đọc được ảnh này. Hãy chọn ảnh khác.")));
      pending.clear();
    };
    encoder = worker;
    return worker;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

/** Sends the file (decoded in the worker) or an already decoded picture to the worker. */
async function encodeInWorker(source: { file: Blob } | { bitmap: ImageBitmap }, limits: Limits): Promise<PreparedImage> {
  const worker = getEncoder();
  if (!worker) throw new Error("Image worker unavailable");
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      if ("file" in source) worker.postMessage({ id, file: source.file, maxSide: limits.maxSide, maxBytes: limits.maxBytes });
      else worker.postMessage({ id, bitmap: source.bitmap, maxSide: limits.maxSide, maxBytes: limits.maxBytes }, [source.bitmap]);
    } catch (cause) {
      pending.delete(id);
      reject(cause instanceof Error ? cause : new Error("Image worker unavailable"));
    }
  });
}

/** Starts the worker ahead of the first photo, so its script is loaded before the camera comes back. */
export function warmImageEncoder(): void { getEncoder(); }

async function encodeMain(source: CanvasImageSource, width: number, height: number, limits: Limits): Promise<PreparedImage> {
  const initialScale = Math.min(1, limits.maxSide / Math.max(width, height));
  let targetWidth = Math.max(1, Math.round(width * initialScale));
  let targetHeight = Math.max(1, Math.round(height * initialScale));
  const canvas = document.createElement("canvas");
  try {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(t("Không đọc được ảnh này. Hãy chọn ảnh khác."));
    context.fillStyle = "#fff";
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.drawImage(source, 0, 0, targetWidth, targetHeight);

    let format = "image/webp";
    const qualities = [0.85, 0.72, 0.6, 0.45, 0.3];

    async function tryEncode(type: string, quality: number): Promise<Blob | null> {
      try {
        const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, type, quality));
        if (blob && blob.type === type) return blob;
        return null;
      } catch {
        return null;
      }
    }

    let lastBlob: Blob | null = null;
    while (true) {
      for (const quality of qualities) {
        let blob = await tryEncode(format, quality);
        if (!blob && format === "image/webp") {
          format = "image/jpeg";
          blob = await tryEncode(format, quality);
        }
        if (blob) {
          lastBlob = blob;
          if (blob.size <= limits.maxBytes) return { blob, width: targetWidth, height: targetHeight };
        }
      }

      if (Math.max(targetWidth, targetHeight) > 320) {
        const factor = lastBlob ? Math.min(0.8, Math.max(0.4, Math.sqrt(limits.maxBytes / lastBlob.size) * 0.92)) : 0.75;
        targetWidth = Math.max(1, Math.round(targetWidth * factor));
        targetHeight = Math.max(1, Math.round(targetHeight * factor));
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        context.fillStyle = "#fff";
        context.fillRect(0, 0, targetWidth, targetHeight);
        context.drawImage(source, 0, 0, targetWidth, targetHeight);
      } else {
        break;
      }
    }
    throw new Error(t("Ảnh này quá nặng. Hãy chọn ảnh khác."));
  } finally {
    try { canvas.width = 0; canvas.height = 0; } catch {}
  }
}

/** A picture redrawn as a small WebP with metadata stripped, using a worker when the browser supports it. Falls back to JPEG on browsers without WebP encode. */
export async function toJpeg(file: Blob, limits: Limits): Promise<PreparedImage> {
  // First choice: the worker decodes and encodes, and the page's thread does nothing.
  if (getEncoder()) {
    try { return await encodeInWorker({ file }, limits); }
    catch { /* A worker without createImageBitmap for files: decode here and hand it the picture. */ }
  }
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      try { return await encodeInWorker({ bitmap }, limits); }
      catch { try { bitmap.close(); } catch { /* It may already have moved to the worker. */ } /* Continue with the broadly supported canvas path. */ }
    } catch { /* Older browsers use the image element path below. */ }
  }
  const address = URL.createObjectURL(file);
  try {
    const picture = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(t("Không đọc được ảnh này. Hãy chọn ảnh khác.")));
      image.src = address;
    });
    return await encodeMain(picture, picture.naturalWidth, picture.naturalHeight, limits);
  } finally { URL.revokeObjectURL(address); }
}

