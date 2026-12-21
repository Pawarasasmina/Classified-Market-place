"use client";

import { useEffect, useState } from "react";
import { decodeSellerAttachment, getSellerAttachment } from "@/lib/seller-attachments";

function SellerAttachment({ value }: { value: unknown }) {
  const file = getSellerAttachment(value);
  const [preview, setPreview] = useState<{ url: string; kind: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  if (!file) return <p className="text-sm text-[var(--muted)]">Attachment metadata is unavailable. Ask the seller to upload the file again.</p>;

  function prepare() {
    if (preview) return preview;
    if (!file?.dataUrl) throw new Error("File content is unavailable. Ask the seller to upload it again.");
    const decoded = decodeSellerAttachment(file.dataUrl);
    const result = { url: URL.createObjectURL(new Blob([decoded.bytes], { type: decoded.mimeType })), kind: decoded.preview };
    setPreview(result);
    return result;
  }

  function open(download: boolean) {
    try {
      setError(null);
      const attachment = prepare();
      if (download) {
        const link = document.createElement("a");
        link.href = attachment.url;
        link.download = file!.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "This attachment could not be opened."); }
  }

  return <div className="mt-2 grid gap-2 rounded-md border border-[var(--line)] bg-[var(--surface-strong)] p-3">
    <p className="break-all text-sm font-semibold">{file.name}</p>
    <div className="flex flex-wrap gap-2">
      {file.dataUrl ? <>
        <button type="button" className="action-secondary px-3 py-2 text-sm" onClick={() => open(false)}>Preview attachment</button>
        <button type="button" className="action-secondary px-3 py-2 text-sm" onClick={() => open(true)}>Download attachment</button>
      </> : <p className="text-sm text-[var(--muted)]">File content is unavailable. Ask the seller to upload it again.</p>}
      {preview ? <button type="button" className="action-secondary px-3 py-2 text-sm" onClick={() => setPreview(null)}>Close preview</button> : null}
    </div>
    {error ? <p role="alert" className="text-sm text-[var(--brand-strong)]">{error}</p> : null}
    {preview?.kind === "pdf" ? <div>
      <iframe title={`Preview of ${file.name}`} src={preview.url} className="h-[36rem] w-full rounded-md border border-[var(--line)] bg-white" />
      <p className="mt-2 text-xs text-[var(--muted)]">If the PDF does not display in your browser, use Download attachment.</p>
    </div> : preview?.kind === "image" ? (
      // Uploaded private documents use temporary browser URLs, not the public image optimizer.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={preview.url} alt={`Uploaded document: ${file.name}`} className="max-h-[36rem] max-w-full rounded-md object-contain" />
    ) : preview ? <p className="text-sm text-[var(--muted)]">Inline preview is available for PDFs and JPEG, PNG, GIF or WebP images. Download this file to inspect it.</p> : null}
  </div>;
}

export function SellerAttachments({ files }: { files: unknown[] }) {
  return <div className="grid gap-2">{files.map((file, index) => <SellerAttachment key={index} value={file} />)}</div>;
}
