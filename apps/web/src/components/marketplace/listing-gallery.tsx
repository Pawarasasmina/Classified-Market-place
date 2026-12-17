"use client";

import { useRef, useState } from "react";
import { ListingImage } from "./listing-image";

export function ListingGallery({
  gallery,
  title,
  coverAlt,
}: {
  gallery: string[];
  title: string;
  coverAlt: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const touchStart = useRef<number | null>(null);
  const [current, setCurrent] = useState(0);
  const [zoom, setZoom] = useState(false);
  const alt = (index: number) =>
    index === 0 ? coverAlt : title + " photo " + (index + 1);
  function show(index: number) {
    setCurrent((index + gallery.length) % gallery.length);
    setZoom(false);
  }
  return (
    <section className="listing-photos-grid" aria-label="All listing photos">
      {gallery.map((src, index) => (
        <figure
          key={src + index}
          className={
            index === 0
              ? "listing-photo listing-photo-featured"
              : "listing-photo"
          }
        >
          <button
            type="button"
            className="block h-full w-full cursor-zoom-in"
            aria-label={"Enlarge photo " + (index + 1)}
            onClick={() => {
              show(index);
              dialog.current?.showModal();
            }}
          >
            <ListingImage
              src={src}
              alt={alt(index)}
              loading={index ? "lazy" : "eager"}
            />
          </button>
          <figcaption className="pointer-events-none">
            {index + 1} / {gallery.length}
          </figcaption>
        </figure>
      ))}
      <dialog
        ref={dialog}
        aria-label={title + " photos"}
        className="m-auto h-[92dvh] w-[96vw] rounded-2xl bg-black text-white backdrop:bg-black/80"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") show(current - 1);
          if (event.key === "ArrowRight") show(current + 1);
        }}
      >
        <div className="flex h-full flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span aria-live="polite">
              {current + 1} / {gallery.length}
            </span>
            {gallery.length > 1 && (
              <>
                <button type="button" onClick={() => show(current - 1)}>
                  Previous
                </button>
                <button type="button" onClick={() => show(current + 1)}>
                  Next
                </button>
              </>
            )}
            <button type="button" onClick={() => setZoom(!zoom)}>
              {zoom ? "Fit" : "Zoom"}
            </button>
            <button type="button" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </div>
          <div
            key={current}
            className="min-h-0 flex-1 overflow-auto"
            onTouchStart={(event) => {
              touchStart.current =
                event.touches.length === 1 ? event.touches[0].clientX : null;
            }}
            onTouchEnd={(event) => {
              if (zoom || touchStart.current == null) return;
              const delta =
                event.changedTouches[0].clientX - touchStart.current;
              if (Math.abs(delta) > 55) show(current + (delta < 0 ? 1 : -1));
              touchStart.current = null;
            }}
          >
            <ListingImage
              src={gallery[current]}
              alt={alt(current)}
              className={
                zoom ? "w-[200%] max-w-none" : "h-full w-full object-contain"
              }
            />
          </div>
        </div>
      </dialog>
    </section>
  );
}
