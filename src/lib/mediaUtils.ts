/**
 * Real client-side media compression and checksum utilities.
 * Small compressed WebP/JPEG images (<= ~240 KB) persist cleanly in Firestore.
 * Large video/audio/PDF files require external object storage (R2 / B2).
 */
export async function computeSha256(input: string | ArrayBuffer): Promise<string> {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension = 960,
  maxBytes = 240_000
): Promise<{ dataUrl: string; checksum: string; approxBytes: number }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a JPEG, PNG, or WebP image file.');
  }

  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas compression unavailable in this browser.');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  let quality = 0.78;
  let dataUrl = canvas.toDataURL('image/webp', quality);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }

  while (dataUrl.length * 0.75 > maxBytes && quality > 0.32) {
    quality -= 0.12;
    dataUrl = dataUrl.startsWith('data:image/webp')
      ? canvas.toDataURL('image/webp', quality)
      : canvas.toDataURL('image/jpeg', quality);
  }

  if (dataUrl.length * 0.75 > 350_000) {
    throw new Error('This image is still too large after compression. Please select a smaller image.');
  }

  const checksum = await computeSha256(dataUrl);
  return {
    dataUrl,
    checksum,
    approxBytes: Math.round(dataUrl.length * 0.75),
  };
}

export function formatRelativeTime(value: unknown): string {
  if (!value) return 'Just now';
  let date: Date;
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    date = (value as { toDate: () => Date }).toDate();
  } else if (typeof value === 'string' || typeof value === 'number') {
    date = new Date(value);
  } else {
    return 'Just now';
  }
  if (Number.isNaN(date.getTime())) return String(value);

  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return date.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatTimestampIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}
