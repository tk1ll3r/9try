import { isSafeAvatarSrc } from "./avatar";

/**
 * A small copy of a profile picture for a notification's icon: a square of 64 pixels (smaller if need be) as JPEG,
 * at most 3000 characters, which a push (4 KB at most) can carry with the words. Null when the picture cannot be
 * read or made that small; the notification then shows the app's icon.
 */
export async function avatarThumb(picture: string): Promise<string | null> {
  if (!isSafeAvatarSrc(picture)) return null;
  try {
    const image = new Image();
    image.src = picture;
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (!side) return null;
    for (const [size, quality] of [[64, 0.72], [64, 0.55], [48, 0.6], [40, 0.5]] as const) {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.fillStyle = "#fff";
      context.fillRect(0, 0, size, size);
      // The middle square, as the round pictures of the app show it.
      context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      const made = canvas.toDataURL("image/jpeg", quality);
      if (made.startsWith("data:image/jpeg;base64,") && made.length <= 3000) return made;
    }
  } catch { /* A picture the browser cannot draw: no small copy. */ }
  return null;
}
