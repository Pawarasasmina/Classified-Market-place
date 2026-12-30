"use client";
import {T} from "@/components/marketplace/language";


import { useEffect, useRef, useState } from "react";
import { ListingImage } from "./listing-image";
import type { DraftPhoto } from "./photo-draft";

export function SpinFields({
  enabled,
  count,
}: {
  enabled?: boolean;
  count: number;
}) {
  return (
    <>
      <input type="hidden" name="attributeType:__spin" value="toggle" />
      <input
        type="hidden"
        name="attribute:__spin"
        value={enabled && count >= 8 ? "true" : "false"}
      />
    </>
  );
}

export function SpinSetup({
  images,
  enabled,
  onChange,
}: {
  images: DraftPhoto[];
  enabled?: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const urls = images.flatMap((i) => (i.src ? [i.src] : []));
  const available = urls.length >= 8 && urls.length === images.length;
  return (
    <div className="my-3 grid gap-2 rounded-2xl border border-[var(--line)] bg-[var(--surface-strong)] p-4 text-sm">
      <label className="flex items-center gap-2 font-bold">
        <input
          type="checkbox"
          checked={available && !!enabled}
          disabled={!available}
          onChange={(e) => onChange(e.target.checked)}
        />
        Use gallery for a 360° product spin
      </label>
      <p>
        Take 8–10 photos at even intervals around the item. Keep it centered and
        order the photos clockwise. The first photo is the starting angle.
      </p>
      {available && enabled ? (
        <ProductSpin images={urls} title="Seller preview" />
      ) : (
        <span className="text-xs text-[var(--muted)]">
          {available
            ? "Ready for preview"
            : urls.length + " uploaded · at least 8 required"}
        </span>
      )}
    </div>
  );
}

export function ProductSpin({
  images,
  title,
}: {
  images: string[];
  title: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ x: number; start: number } | null>(null);
  const [index, setIndex] = useState(0);
  const [play, setPlay] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const count = images.length;
  useEffect(() => {
    if (!play || !open) return;
    const id = setInterval(() => setIndex((n) => (n + 1) % count), 420);
    return () => clearInterval(id);
  }, [count, play, open]);
  function go(n: number) {
    setPlay(false);
    setIndex(((n % count) + count) % count);
  }
  if (count < 8 || count > 10) return null;
  const frame = index % count;
  const control =
    "rounded-xl bg-white/10 px-4 py-3 text-sm font-bold hover:bg-white/20 focus-visible:outline";
  return (
    <div className="flex flex-wrap items-center gap-3 py-2">
      <button
        type="button"
        className="action-primary px-4 py-3 text-sm font-bold"
        onClick={() => {
          go(0);
          setZoom(1);
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        ↻ View 360° spin
      </button>
      <span className="text-sm text-[var(--muted)]">
        {count} angles · drag to rotate
      </span>
      <dialog
        ref={dialog}
        aria-label={"360° spin of " + title}
        className={
          "m-auto bg-slate-950 p-4 text-white backdrop:bg-black/80 " +
          (full
            ? "h-dvh w-screen max-h-none max-w-none"
            : "max-h-[96dvh] w-[min(96vw,62rem)] rounded-3xl")
        }
        onClose={() => {
          setFull(false);
          setOpen(false);
          setPlay(false);
          drag.current = null;
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            go(frame + (e.key === "ArrowLeft" ? -1 : 1));
          }
        }}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <strong className="truncate">{title}</strong>
          <button
            type="button"
            className={control}
            onClick={() => dialog.current?.close()}
          >
            <T>Close</T>
          </button>
        </div>
        {open && (
          <div
            className={
              "relative min-h-48 cursor-grab touch-pan-y overflow-hidden rounded-2xl bg-black active:cursor-grabbing " +
              (full ? "h-[calc(100dvh-17rem)]" : "h-[min(54dvh,60vw)]")
            }
            onPointerDown={(e) => {
              setPlay(false);
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, start: frame };
            }}
            onLostPointerCapture={() => (drag.current = null)}
            onPointerMove={(e) => {
              if (drag.current)
                go(
                  drag.current.start +
                    Math.round(
                      ((drag.current.x - e.clientX) * count) /
                        e.currentTarget.clientWidth,
                    ),
                );
            }}
          >
            {images.map((url, i) => (
              <ListingImage
                key={url + i}
                src={url}
                draggable={false}
                alt={i === frame ? "Angle " + (i + 1) : ""}
                className="pointer-events-none absolute inset-0 size-full select-none object-contain"
                style={{
                  opacity: i === frame ? 1 : 0,
                  transform: "scale(" + zoom + ")",
                }}
              />
            ))}
          </div>
        )}
        <div className="my-3 flex items-center justify-between gap-3">
          <button
            type="button"
            aria-label="Previous angle"
            className={control}
            onClick={() => go(frame - 1)}
          >
            ←
          </button>
          <div className="flex flex-wrap justify-center gap-1">
            {images.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={"Angle " + (i + 1)}
                aria-pressed={i === frame}
                onClick={() => go(i)}
                className="grid h-8 w-5 place-items-center"
              >
                <span
                  className={
                    "size-2 rounded-full " +
                    (i === frame ? "bg-white" : "bg-white/30")
                  }
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="Next angle"
            className={control}
            onClick={() => go(frame + 1)}
          >
            →
          </button>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            className={control}
            onClick={() => setPlay(!play)}
          >
            {play ? "Pause" : "Auto rotate"}
          </button>
          <button
            type="button"
            className={control}
            onClick={() => setZoom(zoom === 1 ? 1.5 : zoom === 1.5 ? 2 : 1)}
          >
            Zoom {zoom}×
          </button>
          <button
            type="button"
            className={control}
            onClick={() => {
              go(0);
              setZoom(1);
            }}
          >
            <T>Reset</T>
          </button>
          <button
            type="button"
            className={control}
            onClick={() => setFull(!full)}
          >
            {full ? "Exit fullscreen" : "Fullscreen"}
          </button>
        </div>
      </dialog>
    </div>
  );
}
