"""Touch navigation, narrow layouts, retained state and real downloads."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

import pymupdf as pdf
from playwright.sync_api import sync_playwright

from test_redaction import ROOT, LocalAssets, fixture, wait_for_pages


def check_width(page):
    overflow = page.evaluate("""() => {
        const containers = document.querySelectorAll(
            'main, #content, .module.active, .panel-scroll, #mobileSheet, .ptab-pane.active'
        );
        return [...containers].filter(e => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
                              .map(e => e.id || e.className);
    }""")
    assert not overflow, overflow


def check_phone(browser, url, tmp):
    page = browser.new_page(viewport={"width": 320, "height": 640},
                            has_touch=True, is_mobile=True, accept_downloads=True)
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    page.locator('[data-studio-task="annex"]').tap()
    page.locator("#studioBatchFiles").wait_for()
    check_width(page)
    page.locator("#closeBatch").tap()
    source = fixture()
    with pdf.open(stream=source, filetype="pdf") as doc:
        picture = doc[0].get_pixmap().tobytes("png")
    page.locator("#imgInput").set_input_files(
        {"name": "test.png", "mimeType": "image/png", "buffer": picture}
    )
    page.wait_for_function("() => window.imgEditor?.cropper?.ready")
    page.locator("#imageMore").tap()
    page.locator("#sheetItems").get_by_text("Comparar", exact=True).tap()
    page.locator("#compareOverlay button").tap()
    for tab in ("adjust", "annotate", "erase", "crop", "export"):
        control = page.locator(f'#edTabs [data-tab="{tab}"]')
        control.tap()
        assert control.get_attribute("aria-pressed") == "true"
        check_width(page)
    with page.expect_download() as downloaded:
        page.locator("#btnSave").tap()
    image = tmp / downloaded.value.suggested_filename
    downloaded.value.save_as(image)
    pixels = pdf.Pixmap(str(image))
    assert (pixels.width, pixels.height) == (400, 400)
    page.locator('[data-module="pdf"]').tap()
    assert page.locator('[data-module="pdf"]').get_attribute("aria-pressed") == "true"
    assert page.locator("#pdfEmptyState").bounding_box()["y"] >= (
        page.locator("#pdfTools").bounding_box()["y"] + 44
    )
    page.locator("#pdfInput").set_input_files(
        {"name": "test.pdf", "mimeType": "application/pdf", "buffer": source}
    )
    wait_for_pages(page)
    page.locator(".page-tools").first.tap()
    page.locator("#sheetItems").get_by_text("Girar 90°").tap()
    page.locator(".pc-check").first.tap()
    page.locator("#selectionBar").wait_for()
    page.locator("#pdfOptions").tap()
    page.locator("#btnMeta").tap()
    page.locator("#pdfMetaTitle").fill("Mobile")
    check_width(page)
    page.locator("#pdfOptions").tap()
    tools = page.locator("#pdfTools")
    tools.tap()
    check_width(page)
    choices = page.locator("#sheetItems button")
    labels = choices.all_text_contents()
    assert len(labels) == page.locator("#pdfTabs .ptab").count() == 13
    page.keyboard.press("Escape")
    visited = set()
    for label in labels:
        tools.tap()
        page.locator("#sheetItems").get_by_text(label, exact=True).tap()
        visited.add(page.locator("#module-pdf").get_attribute("data-tool"))
        check_width(page)
    assert visited == set(page.locator("#pdfTabs .ptab").evaluate_all(
        "buttons => buttons.map(btn => btn.dataset.ptab)"
    ))
    page.locator("#mobilePages").tap()
    page.locator('[data-module="editor"]').tap()
    page.set_viewport_size({"width": 844, "height": 390})
    page.locator("#btnSave").wait_for()
    check_width(page)
    page.locator('[data-module="pdf"]').tap()
    assert page.locator(".pc-check").first.get_attribute("aria-pressed") == "true"
    with page.expect_download() as downloaded:
        page.locator("#btnSavePdf").tap()
    output = tmp / "mobile.pdf"
    downloaded.value.save_as(output)
    with pdf.open(output) as doc:
        assert len(doc) == 2 and doc[0].rotation == 90 and doc[1].rotation == 0
        assert doc.metadata["title"] == "Mobile"
    assert not errors, errors
    page.close()


def run():
    handler = partial(LocalAssets, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, TemporaryDirectory() as tmp:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                check_phone(browser, f"http://127.0.0.1:{server.server_port}/index.html", Path(tmp))
                browser.close()
        finally:
            server.shutdown()
    print("Mobile workflows and exported files OK")


if __name__ == "__main__":
    run()
