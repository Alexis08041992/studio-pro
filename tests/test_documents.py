"""Check downloaded OOXML and page alignment using synthetic documents."""
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import pymupdf as pdf
from playwright.sync_api import expect, sync_playwright

from test_redaction import LocalAssets, ROOT


def sample():
    with pdf.open() as doc:
        page = doc.new_page()
        for x, label in [(45, "Izquierda"), (310, "Derecha")]:
            for line in range(1, 4):
                page.insert_text((x, 60 + 25 * line), f"{label} {line} prueba de edición móvil")
        page = doc.new_page()
        for i, row in enumerate([("Producto", "Cantidad"), ("Manzanas", "14"), ("Peras", "27")]):
            for j, text in enumerate(row):
                x, y = 60 + j * 200, 100 + i * 30
                page.draw_rect((x, y, x + 200, y + 30))
                page.insert_text((x + 10, y + 18), text)
        page = doc.new_page()
        page.insert_text((55, 115), "Rotación de página 90 grados")
        page.set_rotation(90)
        return doc.tobytes()


def version(pages, scanned=False):
    with pdf.open() as doc:
        for label in pages:
            page = doc.new_page(width=360, height=480)
            if scanned:
                with pdf.open() as image:
                    sheet = image.new_page(width=360, height=480)
                    sheet.insert_text((60, 160), label, fontsize=70)
                    page.insert_image(page.rect, stream=sheet.get_pixmap().tobytes("png"))
            else:
                page.insert_text((60, 100), "Documento " + label, fontsize=20)
        return doc.tobytes()


def upload(page, selector, data):
    page.locator(selector).set_input_files(
        {"name": "fixture.pdf", "mimeType": "application/pdf", "buffer": data}
    )


def check_documents(browser, url, tmp):
    page = browser.new_page(viewport={"width": 360, "height": 740},
                            is_mobile=True, has_touch=True, accept_downloads=True)
    page.set_default_timeout(15000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(url)
    page.locator('[data-studio-task="word"]').first.tap()
    upload(page, "#pdfInput", sample())
    expect(page.locator("#pdfPageCount")).to_have_text("3", timeout=15000)
    page.evaluate("""() => {
        document.querySelector('#studioWord').click();
        document.querySelector('#studioDocCancel').click();
    }""")
    expect(page.locator("#studioDocStatus")).to_have_text("Operación cancelada.")
    for structured in [True, False]:
        page.locator("#studioWordLayout").set_checked(structured)
        with page.expect_download() as dl:
            page.locator("#studioWord").tap()
        output = tmp / ("structured.docx" if structured else "plain.docx")
        dl.value.save_as(output)
        with ZipFile(output) as z:
            tree = ET.fromstring(z.read("word/document.xml"))
        text = [node.text for node in tree.findall(".//{*}t")]
        assert "Izquierda 1 prueba de edición móvil" in text and "Rotación de página 90 grados" in text
        assert len(tree.findall(".//{*}sectPr")) == 3
        tables = tree.findall(".//{*}tbl")
        assert len(tables) == int(structured)
        ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        assert any(col.get(ns + "num") == "2" for col in tree.findall(".//{*}cols")) == structured
        if structured:
            assert [cell.text for cell in tables[0].findall(".//{*}t")] == [
                "Producto", "Cantidad", "Manzanas", "14", "Peras", "27"]
            assert any(br.get(ns + "type") == "column" for br in tree.findall(".//{*}br"))
    page.locator("#pdfTools").tap()
    page.locator("#sheetItems").get_by_text("Comparar PDF", exact=True).tap()

    def compare(before, after, scanned=False, auto=True):
        page.locator("#studioAlignPages").set_checked(auto)
        for field, labels in [("Before", before), ("After", after)]:
            upload(page, "#studioCompare" + field, version(labels, scanned))
        page.locator("#studioCompareStart").tap()
        page.locator("#studioCompareResult").wait_for()
        page.locator("#studioComparePage:enabled").wait_for()
        return page.locator("#studioCompareStatus").inner_text()

    for scanned in [False, True]:
        status = compare("ABC", "AXBC", scanned)
        assert status.startswith("0 modificadas · 1 agregada · 0 quitadas · 3 sin cambios"), status
        expect(page.locator("#studioCompareLeftMissing")).to_be_visible()
        expect(page.locator("#studioCompareRight")).to_be_visible()
        page.locator("#studioCompareChanges").uncheck()
        page.locator("#studioComparePage").select_option("3")
        expect(page.locator("#studioCompareDetail")).to_contain_text("Anterior 2 → nueva 3")
        if not scanned:
            for side in ["Before", "After"]:
                expect(page.locator("#studioCompareText" + side)).to_have_text("Documento B")
        status = compare("AXBC", "ABC", scanned)
        assert status.startswith("0 modificadas · 0 agregadas · 1 quitada · 3 sin cambios"), status
        expect(page.locator("#studioCompareRightMissing")).to_be_visible()
    assert compare("ABC", "AXBC", auto=False).startswith("2 modificadas · 1 agregada")
    assert compare("ABCD", "AXBC").startswith("0 modificadas · 1 agregada · 1 quitada · 3 sin cambios")
    assert compare("ABCD", "ABXD").startswith("1 modificada · 0 agregadas · 0 quitadas")
    expect(page.locator("#studioCompareDiff")).to_be_visible()
    assert "3 sin cambios" in compare("ABA", "ABA")
    expect(page.locator("#studioCompareChanges")).to_be_disabled()
    assert not errors, errors
    page.close()


def run():
    handler = partial(LocalAssets, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, TemporaryDirectory() as tmp:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                check_documents(browser, f"http://127.0.0.1:{server.server_port}/index.html", Path(tmp))
                browser.close()
        finally:
            server.shutdown()
    print("DOCX structure and comparison OK")


if __name__ == "__main__":
    run()
