"""Exercise the real Studio PRO export using a synthetic two-page document."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep

import pymupdf as pdf
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class LocalAssets(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
    }


def fixture():
    with pdf.open() as doc:
        for label in ("PRIVATE-SAMPLE", "PUBLIC-CONTROL"):
            page = doc.new_page(width=400, height=400)
            page.insert_text((40, 85), label, fontsize=16)
            page.draw_rect((270, 270, 330, 330), color=None, fill=(1, 0, 0))
        doc.set_metadata({"author": "SYNTHETIC-AUTHOR"})
        return doc.tobytes()


def check_export(path):
    with pdf.open(path) as doc:
        assert len(doc) == 2
        assert "SYNTHETIC-AUTHOR" not in str(doc.metadata)
        assert not doc.get_xml_metadata()
        assert not doc[0].get_text().strip()
        assert "PUBLIC-CONTROL" in doc[1].get_text()
        for page in doc:
            assert page.rect == pdf.Rect(0, 0, 400, 400)
            pixels = page.get_pixmap()
            assert pixels.pixel(300, 300)[0] > 230 and pixels.pixel(300, 300)[1] < 25
        # Check both the final view and the embedded image behind the mask.
        image, = doc[0].get_images()
        embedded = pdf.Pixmap(doc, image[0])
        for bitmap in (embedded, doc[0].get_pixmap()):
            for x, y in [(35, 65), (75, 80), (185, 90)]:
                assert max(bitmap.pixel(x * bitmap.width // 400, y * bitmap.height // 400)) < 10
            assert min(bitmap.pixel(bitmap.width // 2, bitmap.height // 2)) > 245


def wait_for_pages(page):
    deadline = monotonic() + 15
    while monotonic() < deadline:
        if page.evaluate("() => window.pdfStudio?.pages.length === 2"):
            return
        sleep(0.1)
    raise AssertionError("Synthetic PDF did not load")


def run():
    handler = partial(LocalAssets, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, TemporaryDirectory() as tmp:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                page = browser.new_page()
                page.set_default_timeout(15000)
                page.goto(f"http://127.0.0.1:{server.server_port}/index.html")
                page.locator('[data-studio-task="redact"]').first.click()
                page.locator("#pdfInput").set_input_files(
                    {"name": "fixture.pdf", "mimeType": "application/pdf", "buffer": fixture()}
                )
                wait_for_pages(page)
                page.locator("#studioRedactLoad").click()
                page.locator("#studioRedactLoad:enabled").wait_for()
                page.locator("#studioRedactPreview").wait_for()
                for field, value in zip("XYWH", [5, 12, 50, 16]):
                    page.locator("#studioMask" + field).fill(str(value))
                page.locator("#studioMaskAdd").click()
                assert page.locator("#studioRedactSave").is_enabled()
                with page.expect_download() as downloaded:
                    page.locator("#studioRedactSave").click()
                output = Path(tmp) / "export.pdf"
                downloaded.value.save_as(output)
                check_export(output)
                browser.close()
        finally:
            server.shutdown()
    print("OK: PDF export, redaction, control page, geometry and metadata")


if __name__ == "__main__":
    run()
