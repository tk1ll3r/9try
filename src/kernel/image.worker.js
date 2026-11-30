self.onmessage = async event => {
  const { id, file, maxSide, maxBytes } = event.data;
  let bitmap = event.data.bitmap;
  let canvas = null;
  try {
    // The file itself is decoded here, off the page's thread, so the screen stays smooth while a large
    // camera picture is read. The orientation the camera wrote is applied while decoding.
    if (!bitmap && file) bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    if (!bitmap) throw new Error("Could not prepare this photo. Choose another one.");
    const initialScale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    let width = Math.max(1, Math.round(bitmap.width * initialScale));
    let height = Math.max(1, Math.round(bitmap.height * initialScale));
    canvas = new OffscreenCanvas(width, height);
    let context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare this photo. Choose another one.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);

    // Free the large camera bitmap immediately, not waiting for encode passes.
    try { bitmap.close(); } catch {}
    bitmap = null;

    let format = "image/webp";
    const qualities = [0.82, 0.65, 0.48];

    async function tryEncode(type, quality) {
      try {
        const blob = await canvas.convertToBlob({ type, quality });
        if (blob && blob.type === type) return blob;
        return null;
      } catch {
        return null;
      }
    }

    let lastBlob = null;
    while (true) {
      for (const quality of qualities) {
        let blob = await tryEncode(format, quality);
        if (!blob && format === "image/webp") {
          format = "image/jpeg";
          blob = await tryEncode(format, quality);
        }
        if (blob) {
          lastBlob = blob;
          if (blob.size <= maxBytes) {
            self.postMessage({ id, blob, width, height });
            return;
          }
        }
      }

      if (Math.max(width, height) > 320) {
        const factor = lastBlob ? Math.min(0.8, Math.max(0.4, Math.sqrt(maxBytes / lastBlob.size) * 0.92)) : 0.75;
        const prevCanvas = canvas;
        width = Math.max(1, Math.round(width * factor));
        height = Math.max(1, Math.round(height * factor));
        canvas = new OffscreenCanvas(width, height);
        context = canvas.getContext("2d");
        if (!context) throw new Error("Could not prepare this photo. Choose another one.");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, width, height);
        context.drawImage(prevCanvas, 0, 0, width, height);
        try { prevCanvas.width = 0; prevCanvas.height = 0; } catch {}
      } else {
        break;
      }
    }
    throw new Error("This photo is too large. Choose another one.");
  } catch (cause) {
    self.postMessage({ id, error: cause instanceof Error ? cause.message : "Could not prepare this photo." });
  } finally {
    try { bitmap?.close(); } catch {}
    try {
      if (canvas) { canvas.width = 0; canvas.height = 0; }
    } catch {}
  }
};
