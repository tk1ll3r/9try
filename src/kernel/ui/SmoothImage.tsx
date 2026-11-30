import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";

interface SmoothImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src?: string | null;
  /** Class for the outer wrapper when `fill` is false; when `fill` is true, renders directly inside an existing relative frame. */
  skeletonClassName?: string;
}

/**
 * Keeps the shimmer skeleton underneath until the R2 image actually decodes, then cross-fades it in
 * with a GPU-composited opacity transition so photos never flash blank or pop in abruptly.
 * Cached images (`img.complete && img.naturalWidth > 0`) appear on the first frame with zero flash.
 */
export function SmoothImage({
  src,
  alt = "",
  className = "",
  skeletonClassName = "",
  loading = "lazy",
  decoding = "async",
  onLoad,
  onError,
  ...props
}: SmoothImageProps) {
  const ref = useRef<HTMLImageElement>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const ready = !!src && loadedSrc === src;
  const failed = !!src && failedSrc === src;

  useEffect(() => {
    if (!src) return;
    const img = ref.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoadedSrc(src);
    }
  }, [src]);

  return (
    <>
      {(!src || (!ready && !failed)) && (
        <span aria-hidden="true" className={`skeleton pointer-events-none absolute inset-0 !rounded-none ${skeletonClassName}`} />
      )}
      {src && !failed && (
        <img
          ref={ref}
          src={src}
          alt={alt}
          loading={loading}
          decoding={decoding}
          data-loaded={ready ? "true" : undefined}
          onLoad={event => {
            setLoadedSrc(src);
            onLoad?.(event);
          }}
          onError={event => {
            setFailedSrc(src);
            onError?.(event);
          }}
          className={`img-reveal ${className}`}
          {...props}
        />
      )}
    </>
  );
}
