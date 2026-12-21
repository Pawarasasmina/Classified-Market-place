export function getSellerAttachment(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const file = value as Record<string, unknown>;
  const name = typeof file.name === "string" && file.name.trim() ? file.name.replace(/[\\/\u0000]/g, "_") : "Uploaded document";
  return { name, dataUrl: typeof file.dataUrl === "string" ? file.dataUrl : null };
}

export function decodeSellerAttachment(dataUrl: string) {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl);
  if (!match) throw new Error("This attachment has no readable file content. Ask the seller to upload it again.");
  if (match[2].length > 8 * 1024 * 1024) throw new Error("This attachment is too large for the document viewer.");
  let binary: string;
  try { binary = atob(match[2]); } catch { throw new Error("The attachment is damaged. Ask the seller to upload it again."); }
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const declaredType = match[1].toLowerCase();
  const isPdf = declaredType === "application/pdf" && binary.startsWith("%PDF-");
  const isImage = ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(declaredType);
  return { bytes, mimeType: isPdf || isImage ? declaredType : "application/octet-stream", preview: isPdf ? "pdf" : isImage ? "image" : null };
}
