"use client";
import {T} from "@/components/marketplace/language";

import { useEffect, useRef, useState } from "react";
import { maxListingImages, photoUploadsEnabled } from "./photo-draft";
import { ListingImage } from "./listing-image";

export function ListingCamera({
  count,
  busy,
  add,
}: {
  count: number;
  busy: boolean;
  add: (photos: File[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const native = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [capture, setCapture] = useState<Blob | null>(null);
  const [preview, setPreview] = useState("");
  function stop() {
    generation.current++;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }
  useEffect(() => {
    const close = () => {
      stop();
      dialog.current?.close();
    };
    window.addEventListener("pagehide", close);
    return () => {
      window.removeEventListener("pagehide", close);
      stop();
    };
  }, []);
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);
  if (!photoUploadsEnabled) return null;
  const disabled = busy || count >= maxListingImages;
  async function start() {
    stop();
    setCapture(null);
    setPreview("");
    setReady(false);
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      native.current?.click();
      return;
    }
    if (!dialog.current?.open) dialog.current?.showModal();
    const attempt = generation.current;
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } },
        audio: false,
      });
      if (attempt !== generation.current || !video.current) {
        camera.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = camera;
      video.current.srcObject = camera;
      await video.current.play();
      if (attempt === generation.current) setReady(true);
    } catch {
      if (attempt === generation.current) {
        stop();
        setError(
          "Camera unavailable. Allow camera access or choose a photo from your device.",
        );
      }
    }
  }
  function snap() {
    const v = video.current;
    if (!v?.videoWidth) return;
    const c = document.createElement("canvas");
    const scale = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight));
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, c.width, c.height);
    const attempt = generation.current;
    c.toBlob(
      (blob) => {
        if (attempt !== generation.current) return;
        if (!blob) {
          setError("Please try again.");
          return;
        }
        stop();
        setPreview(URL.createObjectURL(blob));
        setCapture(blob);
      },
      "image/jpeg",
      0.88,
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3 py-2">
      <button
        type="button"
        disabled={disabled}
        className="action-secondary inline-flex items-center gap-2 px-4 py-2 font-bold disabled:opacity-50"
        onClick={start}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden
        >
          <path d="M3 6h4l2-3h6l2 3h4v14H3z" />
          <circle cx="12" cy="13" r="4" />
        </svg>
        <T>Take photo</T>
      </button>
      <span className="text-xs text-[var(--muted)]">
        {maxListingImages - count} photo slots left
      </span>
      <input
        ref={native}
        hidden
        type="file"
        accept="image/*"
        capture="environment"
        disabled={disabled}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) void add(files);
        }}
      />
      <dialog
        ref={dialog}
        onClose={() => {
          stop();
          setCapture(null);
          setPreview("");
        }}
        aria-label="Listing camera"
        className="m-auto w-[min(94vw,42rem)] rounded-3xl bg-[var(--surface)] p-4 text-[var(--foreground)] backdrop:bg-black/70"
      >
        <div className="flex items-center justify-between pb-3">
          <strong>Listing photo {count + 1}</strong>
          <button
            type="button"
            className="action-secondary px-3 py-2"
            onClick={() => dialog.current?.close()}
          >
            <T>Cancel</T>
          </button>
        </div>
        <video
          hidden={!!capture || !!error}
          ref={video}
          muted
          playsInline
          className="max-h-[60dvh] w-full rounded-xl bg-black"
        />
        {preview && capture && (
          <ListingImage
            src={preview}
            alt="Captured photo preview"
            className="max-h-[60dvh] w-full rounded-xl object-contain"
          />
        )}
        {error && (
          <p role="alert" className="p-4">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-center gap-3">
          {error ? (
            <button
              type="button"
              className="action-primary px-5 py-3"
              onClick={() => {
                dialog.current?.close();
                native.current?.click();
              }}
            >
              Use device camera
            </button>
          ) : capture ? (
            <>
              <button
                type="button"
                onClick={start}
                className="action-secondary px-4 py-3"
              >
                <T>Retake</T>
              </button>
              <button
                type="button"
                className="action-primary px-5 py-3"
                disabled={disabled}
                onClick={() => {
                  dialog.current?.close();
                  void add([
                    new File([capture], "listing-" + Date.now() + ".jpg", {
                      type: "image/jpeg",
                    }),
                  ]);
                }}
              >
                <T>Use photo</T>
              </button>
            </>
          ) : (
            <button
              type="button"
              className="action-primary px-5 py-3"
              disabled={!ready}
              onClick={snap}
            >
              {ready ? "Capture" : "Starting camera…"}
            </button>
          )}
        </div>
      </dialog>
    </div>
  );
}
