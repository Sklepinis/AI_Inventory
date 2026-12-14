/// <reference types="vite/client" />
/**
 * Barcode decoding: the browser's own BarcodeDetector where it exists (Android/ChromeOS/macOS - fast, uses the
 * system's ML), otherwise ZXing-C++ compiled to WebAssembly (reads 1D codes such as UPC/EAN far better than the
 * old JavaScript port). The WebAssembly file is served by the app itself, so scanning also works offline.
 */
import { BarcodeDetector as WasmDetector, prepareZXingModule } from "barcode-detector/ponyfill";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

prepareZXingModule({
  overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasmUrl : prefix + path) },
});

export const FORMATS = [
  "ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "code_93", "itf", "codabar",
  "qr_code", "data_matrix", "pdf417", "aztec",
] as const;
/** 2D codes carry a checksum strong enough to accept at once; 1D codes are confirmed by a second read. */
export const TWO_D = new Set(["qr_code", "data_matrix", "pdf417", "aztec"]);

export interface Found { rawValue: string; format: string; cornerPoints: { x: number; y: number }[] }
export interface Detector { detect(source: ImageBitmapSource): Promise<Found[]> }

let cached: Promise<Detector> | null = null;

export function getDetector(): Promise<Detector> {
  cached ??= (async () => {
    const Native = (window as unknown as { BarcodeDetector?: { new (o: object): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
    if (Native) {
      try {
        const supported = await Native.getSupportedFormats();
        if (supported.includes("ean_13") && supported.includes("upc_a")) {
          return new Native({ formats: FORMATS.filter((f) => supported.includes(f)) });
        }
      } catch { /* fall back to WebAssembly */ }
    }
    return new WasmDetector({ formats: [...FORMATS] }) as unknown as Detector;
  })();
  return cached;
}

/** Reads every code in a still photo (taken with the phone's own camera app: sharp, autofocused). */
export async function decodeFile(file: File): Promise<Found[]> {
  const bitmap = await createImageBitmap(file);
  try {
    const found = await (await getDetector()).detect(bitmap);
    if (found.length || Math.max(bitmap.width, bitmap.height) <= 1600) return found;
    // a very large photo: also try a downscaled copy (thin bars can be easier at a moderate size)
    const s = 1600 / Math.max(bitmap.width, bitmap.height);
    const small = await createImageBitmap(bitmap, { resizeWidth: Math.round(bitmap.width * s), resizeHeight: Math.round(bitmap.height * s) });
    return (await getDetector()).detect(small);
  } finally {
    bitmap.close();
  }
}
