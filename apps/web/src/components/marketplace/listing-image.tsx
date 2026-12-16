"use client";

import { useState, type ImgHTMLAttributes } from "react";

export function ListingImage({ src, alt, ...props }: ImgHTMLAttributes<HTMLImageElement>) {
  const [failedSrc, setFailedSrc] = useState<typeof src>();
  const unavailable = !src || failedSrc === src;

  return (
    <img
      {...props}
      src={unavailable ? "/listing-image-unavailable.svg" : src}
      alt={unavailable ? `${alt ?? "Listing"} — photo unavailable` : alt}
      onError={unavailable ? undefined : () => setFailedSrc(src)}
    />
  );
}
