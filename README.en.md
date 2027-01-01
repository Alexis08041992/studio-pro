# Studio PRO · Browser-based PDF and image tools · v10.4

[Leer en español](README.md) · [![Tests](https://github.com/Alexis08041992/studio-pro/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/Alexis08041992/studio-pro/actions/workflows/tests.yml)

[Try Studio PRO](https://alexisojeda.com.ar/publico/apps/01-desarrollo/gestor-de-archivos-pro/index.html) · [Case study in Spanish](https://alexisojeda.com.ar/portfolio/studio-pro)

### New in 10.4

PDF comparison aligns pages by text and thumbnail before checking for changes. The selector displays both page numbers when they differ. Check repeated or reordered pages and switch off alignment for positional comparison.

Word export recognizes simple tables and two-column blocks in selectable text. Turn detection off to export plain lines. Check merged cells, complex layouts and scans. OCR produces text without layout.

### On a phone

Choose **Imagen** or **PDF** at the top. Scroll through image settings below the preview. The three-dot menu includes comparison, file replacement and batch processing. Short landscape screens place settings next to the photo.

In **PDF**, choose a task from **Herramientas**. Tap a page for preview, rotation, reordering, duplication or removal. Use the checkboxes for multiple pages. **Opciones** contains the output name, compression and metadata. Switching modules keeps files in the current session.

## 1. The problem

Office work often involves preparing A4 photo sheets, merging PDFs, removing sensitive details and meeting attachment size limits. Studio PRO lets you do this on your own device. It can also compare two versions of a document, run OCR, crop pages and export to Word or Excel. Processing large files is limited by the browser's available memory.

## 2. Design decisions

The static app uses modular JavaScript, Canvas, PDF.js for rendering, pdf-lib for writing and self-hosted WebAssembly assets for OCR. The browser loads scripts and resources from the app's origin. File processing runs locally.

- PDF tools share a page workspace so users can reorder, rotate and select pages before exporting.
- The compression tool tries to preserve document quality while working toward a target size. A target is a constraint to review after export.
- For redaction, Studio renders the page, paints the mask onto its pixels and embeds the result in a new document. Marked pages lose their selectable text. On unmarked pages the exporter attempts to restore selectable text.

## 3. AI assistance and review

An early AI-assisted proposal drew rectangles over editable PDF text. A reviewer could still select the covered words. The export path now rebuilds marked pages from pixels. I also added cancellation, revision checks and explicit canvas cleanup to prevent an older task from replacing a newer result. PDF.js runs with dynamic code evaluation disabled.

## 4. Verification

The Node checks cover the content security policy, script sources, PDF engine setup and module syntax. For a browser-level test, use a Python 3.12 virtual environment and run the following from the repository root.

```sh
python -m pip install -r tests/requirements.txt
python -m playwright install chromium
python tests/test_redaction.py
python tests/test_mobile.py
python tests/test_documents.py
```

The test creates a synthetic PDF, exports it through Chromium and inspects the download with PyMuPDF. It checks the embedded pixels under the mask, text extraction on both pages, page dimensions and author metadata. This fixture covers one workflow. Inspect the exported document before sharing it.

### Run locally

From the project root with Node.js 22, run `npm test`. The Node checks use built-in modules. To serve the app, run `npm start` and open the local URL printed by the server. The first launch of the development server may download the `serve` package.

## License

[MIT](LICENSE) for the application code. Third-party libraries retain their own licenses.
