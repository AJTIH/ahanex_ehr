// Prints a PDF straight from the page, with no new tab and no browser PDF viewer (the app's headers do not allow one in a frame): each page is
// drawn to an image with pdf.js and the images are printed from a hidden frame at the paper size of the PDF's first page (A5 for the receipt).
const SCALE = 2; // 2x the PDF's 72-dpi size: sharp enough on a printer, small enough in memory
const MM_PER_POINT = 25.4 / 72;

export async function printPdfBlob(blob) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false, enableXfa: false });
  const images = [];
  let size = null;
  try {
    const pdf = await task.promise;
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const base = page.getViewport({ scale: 1 });
      size ??= { width: base.width * MM_PER_POINT, height: base.height * MM_PER_POINT };
      const viewport = page.getViewport({ scale: SCALE });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport }).promise;
      images.push(canvas.toDataURL("image/png"));
    }
  } finally {
    task.destroy();
  }
  if (!size) return;

  const width = size.width.toFixed(1);
  const height = size.height.toFixed(1);
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  frame.srcdoc =
    `<!doctype html><html><head><style>@page{size:${width}mm ${height}mm;margin:0}html,body{margin:0;padding:0}` +
    `img{display:block;width:${width}mm;height:${height}mm;page-break-after:always;break-after:page}img:last-child{page-break-after:auto;break-after:auto}</style></head><body>` +
    images.map((src) => `<img src="${src}" alt="">`).join("") +
    "</body></html>";
  await new Promise((resolve) => {
    frame.onload = resolve;
    document.body.appendChild(frame);
  });
  const view = frame.contentWindow;
  await Promise.all(Array.from(view.document.images, (image) => image.decode().catch(() => {})));
  const cleanup = () => frame.remove();
  view.addEventListener("afterprint", cleanup, { once: true });
  setTimeout(cleanup, 120_000); // a browser that never reports the end of printing
  view.focus();
  view.print();
}
