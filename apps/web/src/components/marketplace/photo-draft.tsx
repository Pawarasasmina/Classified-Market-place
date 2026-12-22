"use client";

import { useEffect, useRef, useState } from "react";
import { uploadListingPhotoAction } from "@/app/(main)/actions";
import { ListingImage } from "./listing-image";

export const photoUploadsEnabled = process.env.NEXT_PUBLIC_MEDIA_UPLOADS_ENABLED !== "false";
export const maxListingImages = 10;
export type DraftPhoto = {
  id: string;
  name: string;
  src?: string;
  assetId?: string;
  file?: File;
  sizeLabel?: string;
};

type PhotoDraft = { images: DraftPhoto[]; clientDraftKey: string };

let database: Promise<IDBDatabase> | undefined;
function openDrafts() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("marketplace-listing-drafts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  }));
}

async function snapshot<T>(key: string, value?: T | null) {
  const db = await openDrafts();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(
      "drafts",
      value === undefined ? "readonly" : "readwrite",
    );
    const store = tx.objectStore("drafts");
    const request =
      value === undefined
        ? store.get(key)
        : value === null
          ? store.delete(key)
          : store.put(value, key);
    tx.oncomplete = () =>
      resolve(value === undefined ? (request.result as T) : undefined);
    tx.onabort = () => reject(tx.error);
  });
}

export function photoValue(image: DraftPhoto) {
  return image.assetId ? "asset:" + image.assetId : (image.src ?? "");
}

export function PhotoPreview({
  image,
  className,
}: {
  image: DraftPhoto;
  className: string;
}) {
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (!image.file) return;
    const url = URL.createObjectURL(image.file);
    const probe = new Image();
    probe.onload = () => setPreview(url);
    probe.src = url;
    return () => {
      probe.onload = null;
      URL.revokeObjectURL(url);
    };
  }, [image.file]);
  return (
    <ListingImage
      draggable={false}
      className={className}
      src={image.src || preview}
      alt={image.name}
    />
  );
}

export function usePhotoDraft<T extends PhotoDraft>(
  owner: string,
  scope: string,
  initial: () => T,
  redirectTo?: string,
) {
  const key = owner + ":" + scope;
  const [draft, setDraft] = useState(initial);
  const [ready, setReady] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const [failure, setFailure] = useState<{ id: string; message: string }>();
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const running = useRef(false);
  const pending = draft.images.find((image) => image.file);
  const blocked = !ready || Boolean(pending) || Boolean(redirectTo);

  useEffect(() => {
    let active = true;
    void snapshot<T>(key)
      .then((saved) => {
        if (active && saved) setDraft(saved);
      })
      .catch(() => setStorageWarning(true))
      .finally(() => {
        if (active) setReady(true);
      });
    const resume = () => setFailure(undefined);
    window.addEventListener("online", resume);
    return () => {
      active = false;
      window.removeEventListener("online", resume);
    };
  }, [key]);

  useEffect(() => {
    if (!ready) return;
    if (redirectTo) {
      void snapshot(key, null)
        .catch(() => undefined)
        .finally(() => window.location.replace(redirectTo));
      return;
    }
    // Commit pending File objects before sending bytes. A retry after an
    // interrupted response uses the same owner, draft key and original bytes.
    let active = true;
    void snapshot(key, draft)
      .catch(() => setStorageWarning(true))
      .then(async () => {
        if (
          !active ||
          running.current ||
          !photoUploadsEnabled ||
          !pending?.file ||
          failure?.id === pending.id
        )
          return;
        running.current = true;
        try {
          const result = await uploadListingPhotoAction(
            pending.file,
            draft.clientDraftKey,
            owner,
          );
          if (!result.id)
            throw new Error(result.error || "Upload interrupted.");
          setDraft((current) => ({
            ...current,
            images: current.images.some(
              (photo) =>
                photo.assetId === result.id || photo.src === result.url,
            )
              ? current.images.filter((photo) => photo.id !== pending.id)
              : current.images.map((photo) =>
                  photo.id === pending.id
                    ? {
                        ...photo,
                        file: undefined,
                        src: result.url,
                        assetId: result.id,
                      }
                    : photo,
                ),
          }));
          setFailure(undefined);
        } catch (error) {
          setFailure({
            id: pending.id,
            message:
              error instanceof Error ? error.message : "Upload interrupted.",
          });
        } finally {
          running.current = false;
          setRevision((value) => value + 1);
        }
      });
    return () => {
      active = false;
    };
  }, [draft, failure, key, owner, pending, ready, redirectTo, revision]);

  function addImages(files: File[]) {
    if (!photoUploadsEnabled) return;
    const valid = files.filter(
      (file) =>
        ["image/jpeg", "image/png", "image/webp"].includes(file.type) &&
        file.size > 0 &&
        file.size <= 5 * 1024 * 1024,
    );
    const accepted = valid.slice(
      0,
      Math.max(0, maxListingImages - draft.images.length),
    );
    setNotice(
      accepted.length === files.length
        ? ""
        : "Choose up to 10 JPG, PNG or WEBP files, each 5 MiB or smaller.",
    );
    const photos = accepted.map((file) => ({
      file,
      id: crypto.getRandomValues(new Uint32Array(4)).join("-"),
      name: file.name,
      sizeLabel: (file.size / 1048576).toFixed(2) + " MiB",
    }));
    setDraft((current) => ({
      ...current,
      images: [...current.images, ...photos].slice(0, maxListingImages),
    }));
  }

  async function startNew() {
    await snapshot(key, null).catch(() => undefined);
    window.location.replace("/sell");
  }

  const status = (
    <div aria-live="polite" className="grid gap-2 text-sm">
      {storageWarning && (
        <p>
          Browser storage unavailable. Keep this page open until your draft is
          saved.
        </p>
      )}
      {notice && <p>{notice}</p>}
      {pending && !photoUploadsEnabled && <p role="alert">Remove pending photos from this draft to continue while uploads are paused.</p>}
      {pending && photoUploadsEnabled &&
        (failure?.id === pending.id ? (
          <p role="alert">
            {pending.name} — {failure.message}{" "}
            <button
              type="button"
              className="font-bold underline"
              onClick={() => setFailure(undefined)}
            >
              Retry upload
            </button>
          </p>
        ) : (
          <p>
            Uploading {pending.name} ·{" "}
            {draft.images.filter((image) => image.file).length} remaining
          </p>
        ))}
    </div>
  );
  return { draft, setDraft, ready, blocked, addImages, status, startNew };
}
