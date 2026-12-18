import { File } from 'node:buffer'
import { afterEach, expect, it, vi } from 'vitest'
import { stripImageMetadata, stripImageMetadataBatch } from '../utils/exifStripper'

const file = (bytes: number[], type: string) =>
  new File([Uint8Array.from(bytes)], 'evidence', { type }) as unknown as globalThis.File
// Little-endian TIFF with a GPS IFD pointer and GPSLatitudeRef = N.
const gps = [69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0,
  1, 0, 0x25, 0x88, 4, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0,
  1, 0, 1, 0, 2, 0, 2, 0, 0, 0, 78, 0, 0, 0, 0, 0, 0, 0]
const jpeg = [255, 216, 255, 225, 0, gps.length + 2, ...gps, 255, 218]
const png = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, gps.length, 101, 88, 73, 102, ...gps]

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it.each([['image/jpeg', jpeg], ['image/png', png]] as const)(
  'returns only the pixel encoder output for %s', async (type, source) => {
    const bitmap = { width: 1, height: 1, close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
    const pixels = Uint8Array.of(1, 2, 3)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback =>
      callback({ arrayBuffer: async () => pixels.buffer } as Blob))
    const result = await stripImageMetadata(file(source, type))
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0)
    expect(result.bytes).toEqual(pixels)
    expect(bitmap.close).toHaveBeenCalled()
  },
)
it('rejects a disguised JPEG and a truncated APP1 segment', async () => {
  const corrupted = [...jpeg]
  corrupted[12] = 0 // Invalid TIFF byte order inside a correctly sized APP1 marker.
  await expect(stripImageMetadata(file(corrupted, 'image/jpeg'))).rejects.toThrow(/Malformed EXIF/)
  await expect(stripImageMetadata(file(jpeg, 'text/plain'))).rejects.toThrow(/declared type/)
  await expect(stripImageMetadata(file([255, 216, 255, 225, 255, 255, ...gps], 'image/jpeg')))
    .rejects.toThrow(/Malformed JPEG/)
})
it('rejects oversized files and batches before decoding', async () => {
  const oversized = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large', { type: 'image/png' })
  await expect(stripImageMetadata(oversized as unknown as globalThis.File)).rejects.toThrow(/maximum size/)
  await expect(stripImageMetadataBatch(Array(11).fill(file(jpeg, 'image/jpeg')))).rejects.toThrow()
})
