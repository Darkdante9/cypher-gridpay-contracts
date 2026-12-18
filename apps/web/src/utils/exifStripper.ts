// apps/web/src/utils/exifStripper.ts
//
// Client-side privacy utilities for the Dispute Resolution & Evidence Submission Portal.
//
// Responsibilities:
//   1. Strip EXIF / GPS / XMP metadata from uploaded evidence images by re-encoding
//      them through an offscreen canvas (JPEG / PNG / WebP).
//   2. Pass non-image files through untouched (they carry no image metadata).
//   3. Validate file type, per-file size, and bulk evidence count against the
//      contract bounds before any upload is initiated.
//
// All functions are pure / side-effect free except for the canvas re-encoding
// step, which requires a DOM environment (browser). The sanitized bytes returned
// by `stripImageMetadata` are ready to be fed into the SHA-256 / CIDv1 hasher.

/** Contract-aligned evidence constraints. Keep in sync with the Soroban contract. */
export const EVIDENCE_LIMITS = {
  /** Maximum size of a single evidence file, in bytes (10 MiB). */
  MAX_FILE_SIZE_BYTES: 10 * 1024 * 1024,
  /** Maximum number of evidence files per dispute / refund case. */
  MAX_BULK_EVIDENCE_COUNT: 10,
  /** MIME types accepted as evidence. */
  ALLOWED_MIME_TYPES: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'text/plain',
  ] as const,
  /** Image MIME types that will be re-encoded to strip metadata. */
  STRIPPABLE_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/webp'] as const,
} as const;

export type AllowedMimeType = (typeof EVIDENCE_LIMITS.ALLOWED_MIME_TYPES)[number];
export type StrippableImageType = (typeof EVIDENCE_LIMITS.STRIPPABLE_IMAGE_TYPES)[number];

/** Result of a validation check. */
export interface ValidationResult {
  valid: boolean;
  /** Human-readable reason when `valid === false`. */
  reason?: string;
}

/** Result of stripping metadata from a file. */
export interface SanitizedFile {
  /** Sanitized bytes, ready for hashing and upload. */
  bytes: Uint8Array;
  /** MIME type of the sanitized output. */
  mimeType: string;
  /** Original file name (preserved for display purposes). */
  fileName: string;
  /** Size of the sanitized output in bytes. */
  size: number;
  /** Whether the file was re-encoded (true) or passed through (false). */
  reencoded: boolean;
}

const IMAGE_EXTENSION_BY_MIME: Record<StrippableImageType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Quality used when re-encoding lossy formats (JPEG / WebP). */
const REENCODE_QUALITY = 0.92;

function isStrippableImage(mimeType: string): mimeType is StrippableImageType {
  return (EVIDENCE_LIMITS.STRIPPABLE_IMAGE_TYPES as readonly string[]).includes(mimeType);
}

function isAllowedMimeType(mimeType: string): mimeType is AllowedMimeType {
  return (EVIDENCE_LIMITS.ALLOWED_MIME_TYPES as readonly string[]).includes(mimeType);
}

/**
 * Validates a single evidence file against the contract bounds.
 *
 * Checks:
 *   - MIME type is in the allow-list.
 *   - File size is within `MAX_FILE_SIZE_BYTES`.
 *   - File is non-empty.
 */
export function validateEvidenceFile(file: File): ValidationResult {
  if (!file) {
    return { valid: false, reason: 'No file provided.' };
  }

  if (file.size === 0) {
    return { valid: false, reason: `File "${file.name}" is empty.` };
  }

  if (file.size > EVIDENCE_LIMITS.MAX_FILE_SIZE_BYTES) {
    const maxMb = (EVIDENCE_LIMITS.MAX_FILE_SIZE_BYTES / (1024 * 1024)).toFixed(0);
    return {
      valid: false,
      reason: `File "${file.name}" exceeds the maximum size of ${maxMb} MB.`,
    };
  }

  // Some browsers report an empty MIME type for unknown files; fall back to
  // the extension-based guess is intentionally NOT done here — we require an
  // explicit, allow-listed MIME type to avoid ambiguity.
  if (!file.type) {
    return {
      valid: false,
      reason: `File "${file.name}" has an unrecognized type. Allowed types: ${EVIDENCE_LIMITS.ALLOWED_MIME_TYPES.join(', ')}.`,
    };
  }

  if (!isAllowedMimeType(file.type)) {
    return {
      valid: false,
      reason: `File "${file.name}" has unsupported type "${file.type}". Allowed types: ${EVIDENCE_LIMITS.ALLOWED_MIME_TYPES.join(', ')}.`,
    };
  }

  return { valid: true };
}

/**
 * Validates a batch of evidence files against the contract bounds.
 *
 * Checks each file individually and enforces the bulk evidence count limit.
 */
export function validateEvidenceBatch(files: File[]): ValidationResult {
  if (!files || files.length === 0) {
    return { valid: false, reason: 'No evidence files selected.' };
  }

  if (files.length > EVIDENCE_LIMITS.MAX_BULK_EVIDENCE_COUNT) {
    return {
      valid: false,
      reason: `Too many evidence files (${files.length}). Maximum is ${EVIDENCE_LIMITS.MAX_BULK_EVIDENCE_COUNT}.`,
    };
  }

  for (const file of files) {
    const result = validateEvidenceFile(file);
    if (!result.valid) {
      return result;
    }
  }

  return { valid: true };
}

/**
 * Returns the remaining evidence slots given the number of files already
 * attached to a case. Useful for disabling the uploader in the UI.
 */
export function remainingEvidenceSlots(currentCount: number): number {
  const remaining = EVIDENCE_LIMITS.MAX_BULK_EVIDENCE_COUNT - currentCount;
  return remaining > 0 ? remaining : 0;
}

/**
 * Reads a Blob/File into a Uint8Array.
 */
async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  const arrayBuffer = await blob.arrayBuffer();
  return new Uint8Array(arrayBuffer);
}

function validateExifDirectory(tiff: Uint8Array): void {
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const order = view.getUint16(0);
  const little = order === 0x4949;
  if ((!little && order !== 0x4d4d) || view.getUint16(2, little) !== 42) {
    throw new Error('Malformed EXIF header.');
  }
  const directories = [view.getUint32(4, little)];
  const visited = new Set<number>();
  while (directories.length) {
    const offset = directories.pop()!;
    if (offset < 8 || visited.has(offset)) throw new Error('Malformed EXIF directory.');
    visited.add(offset);
    const count = view.getUint16(offset, little);
    const end = offset + 2 + 12 * count;
    const next = view.getUint32(end, little);
    if (next) directories.push(next);
    for (let entry = offset + 2; entry < end; entry += 12) {
      const tag = view.getUint16(entry, little);
      const type = view.getUint16(entry + 2, little);
      const size = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8][type];
      const length = view.getUint32(entry + 4, little) * size;
      const value = view.getUint32(entry + 8, little);
      if (!size || (length > 4 && value + length > tiff.length)) throw new Error('Malformed EXIF value.');
      if ([0x8769, 0x8825, 0xa005].includes(tag)) directories.push(value);
    }
  }
}

function validateSignature(bytes: Uint8Array, mime: string): void {
  const startsWith = (...prefix: number[]) => prefix.every((byte, i) => bytes[i] === byte);
  const ascii = (start: number, length: number) =>
    String.fromCharCode(...bytes.subarray(start, start + length));
  const jpeg = startsWith(0xff, 0xd8);
  const png = startsWith(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10);
  const webp = ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP';
  const pdf = ascii(0, 5) === '%PDF-';
  const detected = jpeg ? 'image/jpeg' : png ? 'image/png' : webp ? 'image/webp' : pdf ? 'application/pdf' : 'text/plain';
  if (mime !== detected) throw new Error('Evidence content does not match its declared type.');
  if (mime === 'text/plain') {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (bytes.includes(0)) throw new Error('Binary content in text evidence.');
  }
  if (!jpeg) return;
  // Validate marker boundaries before handing metadata-bearing headers to the decoder.
  let offset = 2;
  while (offset < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda) return; // Remaining entropy-coded data is validated by the image decoder.
    const length = bytes[offset] * 256 + bytes[offset + 1];
    if (!Number.isFinite(length) || length < 2 || offset + length > bytes.length) break;
    if (marker === 0xe1 && ascii(offset + 2, 4) === 'Exif') {
      if (length < 16 || bytes[offset + 6] !== 0 || bytes[offset + 7] !== 0) {
        throw new Error('Malformed EXIF marker.');
      }
      validateExifDirectory(bytes.subarray(offset + 8, offset + length));
    }
    offset += length;
  }
  throw new Error('Malformed JPEG marker or truncated image.');
}

/**
 * Re-encodes an image through an offscreen canvas, which discards all EXIF,
 * GPS, XMP, IPTC, and other embedded metadata. The resulting bytes contain
 * only pixel data and the minimal container headers required by the format.
 *
 * @param file   The source image file.
 * @param mime   The target MIME type (must be a strippable image type).
 * @returns      Sanitized image bytes.
 */
async function reencodeImage(file: File, mime: StrippableImageType): Promise<Uint8Array> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    throw new Error(
      'Image metadata stripping requires a browser environment with createImageBitmap support.',
    );
  }

  // Decode the image. `createImageBitmap` does not retain metadata in the
  // resulting bitmap, so re-encoding from it produces clean output.
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas context for metadata stripping.');
    }

    // Draw the bitmap onto a fresh canvas. No metadata is carried over.
    ctx.drawImage(bitmap, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) => {
      // PNG is lossless; JPEG/WebP use a high quality to minimize artifacts.
      const quality = mime === 'image/png' ? undefined : REENCODE_QUALITY;
      canvas.toBlob(resolve, mime, quality);
    });

    if (!blob) {
      throw new Error('Canvas re-encoding failed to produce output.');
    }

    return await readBlobBytes(blob);
  } finally {
    // Release the decoded bitmap eagerly.
    if (typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

/**
 * Strips EXIF / GPS metadata from an evidence file and returns sanitized bytes
 * ready for hashing and upload.
 *
 * - JPEG / PNG / WebP images are re-encoded through a canvas, removing all
 *   embedded metadata (EXIF, GPS, XMP, IPTC, comments).
 * - All other allow-listed files (PDF, plain text) are passed through
 *   unchanged, since they do not carry image metadata.
 *
 * Throws if the file fails validation or if re-encoding fails.
 */
export async function stripImageMetadata(file: File): Promise<SanitizedFile> {
  const validation = validateEvidenceFile(file);
  if (!validation.valid) {
    throw new Error(validation.reason ?? 'Invalid evidence file.');
  }

  const original = await readBlobBytes(file);
  validateSignature(original, file.type);
  if (isStrippableImage(file.type)) {
    const bytes = await reencodeImage(file, file.type);
    return {
      bytes,
      mimeType: file.type,
      fileName: file.name,
      size: bytes.byteLength,
      reencoded: true,
    };
  }

  // Non-image files: pass through untouched.
  const bytes = original;
  return {
    bytes,
    mimeType: file.type,
    fileName: file.name,
    size: bytes.byteLength,
    reencoded: false,
  };
}

/**
 * Convenience helper: strips metadata from a batch of files, preserving order.
 * Rejects (throws) if any file is invalid or fails to process.
 */
export async function stripImageMetadataBatch(files: File[]): Promise<SanitizedFile[]> {
  const batchValidation = validateEvidenceBatch(files);
  if (!batchValidation.valid) {
    throw new Error(batchValidation.reason ?? 'Invalid evidence batch.');
  }

  const results: SanitizedFile[] = [];
  for (const file of files) {
    results.push(await stripImageMetadata(file));
  }
  return results;
}

/**
 * Returns the canonical file extension for a strippable image MIME type.
 * Useful when constructing content-addressed storage keys.
 */
export function extensionForMime(mimeType: string): string | undefined {
  if (isStrippableImage(mimeType)) {
    return IMAGE_EXTENSION_BY_MIME[mimeType];
  }
  return undefined;
}