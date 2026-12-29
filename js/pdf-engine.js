/* Carga el motor solo para operaciones PDF y reutiliza su configuración. */
window.StudioPdf = {
    module: null,
    async open(bytes) {
        const base = new URL('js/vendor/pdfjs/', document.baseURI);
        this.module ??= import(new URL('pdf.min.mjs', base).href).catch(error => {
            this.module = null;
            throw error;
        });
        const pdf = await this.module;
        pdf.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', base).href;
        const task = pdf.getDocument({
            data: bytes instanceof Uint8Array ? bytes.slice() : new Uint8Array(bytes.slice(0)),
            isEvalSupported: false,
            cMapUrl: new URL('cmaps/', base).href,
            cMapPacked: true,
            standardFontDataUrl: new URL('standard_fonts/', base).href,
            wasmUrl: new URL('wasm/', base).href,
            iccUrl: new URL('iccs/', base).href,
        });
        try {
            const document = await task.promise;
            return {
                pageCount: document.numPages,
                getPage: number => document.getPage(number),
                destroy: () => task.destroy(),
            };
        } catch (error) {
            await task.destroy();
            throw error;
        }
    },
    async render(page, viewport, canvas) {
        await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    },
};
