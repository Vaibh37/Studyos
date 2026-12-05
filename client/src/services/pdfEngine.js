// Separate lazy chunk: no PDF parser or worker in the normal Notes route.
// The official compatibility build includes required browser polyfills in both
// realms (e.g. Map.getOrInsertComputed on Chromium 143). Keep it lazy.
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import worker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
pdfjs.GlobalWorkerOptions.workerSrc=worker;
const assetRoot="/document-engine/"+pdfjs.version+"/";
export const TextLayer=pdfjs.TextLayer;
export const annotationMode=pdfjs.AnnotationMode.DISABLE;
export function openPdf(data) {
  return pdfjs.getDocument({
    data,cMapUrl:assetRoot+"cmaps/",cMapPacked:true,standardFontDataUrl:assetRoot+"standard_fonts/",
    wasmUrl:assetRoot+"wasm/",iccUrl:assetRoot+"iccs/",
    enableXfa:false, maxImageSize:24_000_000, canvasMaxAreaInBytes:48_000_000,
    useSystemFonts:true, stopAtErrors:false,
  });
}
