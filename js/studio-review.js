'use strict';

(() => {
    const { byId, clearCanvas, numberField, withPage, renderPage, runJob, copyPage } = StudioTools;
    const cropPage = byId('studioCropPage');
    const cropCanvas = byId('studioCropCanvas');
    const cropStatus = byId('studioCropStatus');
    const edgeInputs = ['Left', 'Top', 'Right', 'Bottom'].map(edge => byId('studioCrop' + edge));
    let cropExample;
    let cropRevision = 0;

    function cropMargins() {
        const margins = edgeInputs.map(input => numberField(input.id, 0, 99, 0) / 100);
        const [left, top, right, bottom] = margins;
        if (left + right >= 1 || top + bottom >= 1) throw new Error('Los márgenes opuestos deben sumar menos de 100%.');
        return margins;
    }

    function resetCropPreview() {
        cropRevision++;
        if (cropExample) clearCanvas(cropExample.canvas);
        cropExample = null;
        cropCanvas.hidden = true;
        clearCanvas(cropCanvas);
        cropStatus.textContent = '';
    }

    function drawCropPreview() {
        if (!cropExample) return;
        const [left, top, right, bottom] = cropMargins();
        const { canvas, physical } = cropExample;
        const { width, height } = canvas;
        cropCanvas.width = width;
        cropCanvas.height = height;
        const context = cropCanvas.getContext('2d');
        context.drawImage(canvas, 0, 0);
        context.fillStyle = 'rgba(6, 14, 28, 0.64)';
        context.fillRect(0, 0, width, top * height);
        context.fillRect(0, (1 - bottom) * height, width, bottom * height);
        const visibleHeight = (1 - top - bottom) * height;
        context.fillRect(0, top * height, left * width, visibleHeight);
        context.fillRect((1 - right) * width, top * height, right * width, visibleHeight);
        cropCanvas.hidden = false;
        const points = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
        cropStatus.textContent = `Área visible: ${points.format(physical.width * (1 - left - right))} × ${points.format(physical.height * (1 - top - bottom))} pt.`;
    }

    document.addEventListener('studio:pdfchange', resetCropPreview);
    cropPage.addEventListener('input', resetCropPreview);
    for (const input of edgeInputs) {
        input.addEventListener('input', () => {
            try { drawCropPreview(); }
            catch (error) { cropCanvas.hidden = true; cropStatus.textContent = error.message; }
        });
    }

    byId('studioCropPreview').addEventListener('click', async event => {
        const button = event.currentTarget;
        resetCropPreview();
        const revision = cropRevision;
        const item = pdfStudio.pages[Number(cropPage.value) - 1];
        if (!item) {
            cropStatus.textContent = 'Cargá un PDF y elegí una página de la mesa.';
            return;
        }
        button.disabled = true;
        cropStatus.textContent = 'Abriendo la página…';
        try {
            const preview = await withPage(item, (page, rotation) => renderPage(page, rotation, 1.2));
            if (revision !== cropRevision) {
                clearCanvas(preview.canvas);
                return;
            }
            cropExample = preview;
            drawCropPreview();
        } catch (error) {
            if (revision === cropRevision) cropStatus.textContent = error.message;
        } finally { button.disabled = false; }
    });

    async function cropDocument(_action, signal, progress) {
        const items = pdfStudio.pages.map(item => ({ ...item }));
        if (!items.length) throw new Error('Cargá un PDF antes de recortar.');
        const scope = byId('studioCropScope').value;
        const example = Number(cropPage.value) - 1;
        const [left, top, right, bottom] = cropMargins();
        if (!left && !top && !right && !bottom) throw new Error('Indicá un margen para recortar.');
        const selected = items.map((item, index) => scope === 'all' || (scope === 'selection' ? item.selected : index === example));
        const count = selected.filter(Boolean).length;
        if (!count) throw new Error(scope === 'selection' ? 'Seleccioná páginas en Organizar.' : 'Elegí una página de la mesa.');

        const source = items[0].source;
        const complete = source?.pageCount === items.length &&
            items.every((item, index) => item.source === source && item.pageIndex === index + 1);
        const output = complete
            ? await PDFLib.PDFDocument.load(source.buffer)
            : await PDFLib.PDFDocument.create();
        const originals = complete ? output.getPages() : [];
        const filename = pdfStudio.outputName('-recortado');
        pdfStudio.applyMetadata(output);
        for (const [index, item] of items.entries()) {
            signal.throwIfAborted();
            progress(`Preparando página ${index + 1} de ${items.length}…`);
            if (!complete) await copyPage(output, item);
            const target = complete ? originals[index] : output.getPage(index);
            if (complete && item.rotation) {
                target.setRotation(PDFLib.degrees((target.getRotation().angle + item.rotation + 360) % 360));
            }
            if (!selected[index]) continue;
            await withPage(item, (page, rotation) => {
                const view = page.getViewport({ scale: 1, rotation });
                const [x1, y1] = view.convertToPdfPoint(view.width * left, view.height * top);
                const [x2, y2] = view.convertToPdfPoint(view.width * (1 - right), view.height * (1 - bottom));
                target.setCropBox(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
            });
        }
        const bytes = await output.save({ updateFieldAppearances: false });
        signal.throwIfAborted();
        App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), filename);
        return `PDF descargado. ${count} de ${items.length} páginas recortadas.`;
    }

    const runCrop = runJob(['studioCropSave'], 'studioCropCancel', 'studioCropStatus', cropDocument);
    byId('studioCropSave').addEventListener('click', () => runCrop());

    const comparisonFields = ['studioCompareBefore', 'studioCompareAfter', 'studioAlignPages'].map(byId);
    const review = byId('studioCompareResult');
    const pageSelect = byId('studioComparePage');
    const onlyChanges = byId('studioCompareChanges');
    const detail = byId('studioCompareDetail');
    const views = ['studioCompareLeft', 'studioCompareRight', 'studioCompareDiff'].map(byId);
    const missing = ['studioCompareLeftMissing', 'studioCompareRightMissing'].map(byId);
    const textViews = ['studioCompareTextBefore', 'studioCompareTextAfter'].map(byId);
    const labels = {
        same: 'Sin cambios detectados',
        added: 'Agregada en la versión nueva',
        removed: 'Quitada de la versión nueva',
        visual: 'Cambio visual',
        text: 'Cambio de texto',
        both: 'Cambios de texto e imagen',
    };
    let result;
    let compareRevision = 0;

    function resetComparison() {
        compareRevision++;
        result = null;
        review.hidden = true;
        pageSelect.replaceChildren();
        views.forEach(clearCanvas);
        textViews.forEach(element => { element.textContent = ''; });
        byId('studioCompareText').open = false;
        byId('studioCompareStatus').textContent = '';
    }
    for (const field of comparisonFields) field.addEventListener('change', resetComparison);

    async function withDocuments(buffers, task) {
        const first = await StudioPdf.open(buffers[0]);
        let second;
        try {
            second = await StudioPdf.open(buffers[1]);
            return await task([first, second]);
        } finally {
            await Promise.all([first.destroy(), second?.destroy()]);
        }
    }

    // Use small previews only for alignment. Always check the resulting pairs at review resolution.
    async function describePage(doc, number) {
        const page = await doc.getPage(number);
        const canvas = document.createElement('canvas');
        try {
            const view = page.getViewport({ scale: 1 });
            const scale = 96 / Math.max(view.width, view.height);
            const preview = page.getViewport({ scale });
            canvas.width = Math.ceil(preview.width);
            canvas.height = Math.ceil(preview.height);
            await StudioPdf.render(page, preview, canvas);
            const text = (await page.getTextContent()).items.map(item => item.str || '').join(' ')
                .normalize('NFC').replace(/\s+/g, ' ').trim();
            return { text, image: canvas.toDataURL('image/png') };
        } finally {
            clearCanvas(canvas);
            page.cleanup();
        }
    }

    // Sequence alignment preserves order. An edit costs less than removing and adding
    // a page, but a run of exact matches outweighs a single skipped page.
    function alignPages(before, after) {
        const gap = 7;
        const rows = before.length + 1;
        const cols = after.length + 1;
        const cost = Array.from({ length: rows }, () => new Uint16Array(cols));
        const step = Array.from({ length: rows }, () => new Uint8Array(cols));
        for (let i = 1; i < rows; i++) { cost[i][0] = i * gap; step[i][0] = 1; }
        for (let j = 1; j < cols; j++) { cost[0][j] = j * gap; step[0][j] = 2; }
        for (let i = 1; i < rows; i++) {
            for (let j = 1; j < cols; j++) {
                const a = before[i - 1], b = after[j - 1];
                const sameImage = a.image === b.image;
                const sameText = a.text === b.text;
                const edit = sameImage && sameText ? 0 : sameImage || (sameText && a.text) ? 4 : 10;
                const pair = cost[i - 1][j - 1] + edit;
                const remove = cost[i - 1][j] + gap;
                const insert = cost[i][j - 1] + gap;
                const best = Math.min(pair, remove, insert);
                cost[i][j] = best;
                step[i][j] = best === pair ? 0 : best === remove ? 1 : 2;
            }
        }
        const pairs = [];
        let i = before.length, j = after.length;
        while (i || j) {
            const direction = step[i][j];
            pairs.push([direction === 2 ? null : i--, direction === 1 ? null : j--]);
        }
        return pairs.reverse();
    }

    function pageLabel([before, after]) {
        if (before === after) return `Página ${before}`;
        if (!before) return `Nueva ${after}`;
        if (!after) return `Anterior ${before}`;
        return `Anterior ${before} → nueva ${after}`;
    }

    async function comparePage(documents, pair, display) {
        const pages = await Promise.all(documents.map((doc, side) => pair[side] ? doc.getPage(pair[side]) : null));
        const dimensions = pages.map(page => page?.getViewport({ scale: 1 }));
        const width = Math.max(...dimensions.map(view => view?.width || 0));
        const height = Math.max(...dimensions.map(view => view?.height || 0));
        const scale = Math.min(1.75, 850 / Math.max(width, height));
        const canvases = pages.map(() => document.createElement('canvas'));
        const texts = [];
        let rectChanged = false;
        let pixelsChanged = 0;
        try {
            if (pages.every(Boolean)) {
                rectChanged = Math.abs(dimensions[0].width - dimensions[1].width) > 0.05 ||
                    Math.abs(dimensions[0].height - dimensions[1].height) > 0.05;
            }
            for (const [side, page] of pages.entries()) {
                if (!page) { texts.push(''); continue; }
                const canvas = canvases[side];
                canvas.width = Math.ceil(width * scale);
                canvas.height = Math.ceil(height * scale);
                const context = canvas.getContext('2d', { willReadFrequently: true });
                context.fillStyle = '#fff';
                context.fillRect(0, 0, canvas.width, canvas.height);
                await StudioPdf.render(page, page.getViewport({ scale }), canvas);
                const text = (await page.getTextContent()).items.map(item => item.str || '').join(' ');
                texts.push(text.normalize('NFC').replace(/\s+/g, ' ').trim());
            }

            if (pages.every(Boolean)) {
                const [before, after] = canvases.map(canvas =>
                    canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height));
                const changeMap = display ? display[2].getContext('2d') : null;
                const marked = changeMap?.createImageData(after.width, after.height);
                for (let channel = 0; channel < after.data.length; channel += 4) {
                    const changed = Math.abs(before.data[channel] - after.data[channel]) > 18 ||
                        Math.abs(before.data[channel + 1] - after.data[channel + 1]) > 18 ||
                        Math.abs(before.data[channel + 2] - after.data[channel + 2]) > 18;
                    if (changed) pixelsChanged++;
                    if (!marked) continue;
                    const gray = Math.round(205 + after.data[channel] * 50 / 255);
                    marked.data[channel] = changed ? 216 : gray;
                    marked.data[channel + 1] = changed ? 76 : gray;
                    marked.data[channel + 2] = changed ? 17 : gray;
                    marked.data[channel + 3] = 255;
                }
                if (marked) {
                    display[2].width = after.width;
                    display[2].height = after.height;
                    changeMap.putImageData(marked, 0, 0);
                }
            }
            if (display) {
                for (const [side, page] of pages.entries()) {
                    if (!page) continue;
                    const canvas = canvases[side];
                    display[side].width = canvas.width;
                    display[side].height = canvas.height;
                    display[side].getContext('2d').drawImage(canvas, 0, 0);
                }
            }
            const visual = rectChanged || pixelsChanged > 0;
            const text = texts[0] !== texts[1];
            const type = !pages[0] ? 'added' : !pages[1] ? 'removed' : visual && text ? 'both'
                : visual ? 'visual' : text ? 'text' : 'same';
            return { type, texts, pixelsChanged, rectChanged };
        } finally {
            canvases.forEach(clearCanvas);
            pages.forEach(page => page?.cleanup());
        }
    }

    async function showComparisonPage() {
        const state = result;
        const index = Number(pageSelect.value);
        if (!state || !index) return;
        pageSelect.disabled = onlyChanges.disabled = true;
        const pair = state.pages[index - 1].pair;
        detail.textContent = `Abriendo · ${pageLabel(pair)}…`;
        views.forEach(view => { view.hidden = true; clearCanvas(view); });
        missing.forEach(element => { element.hidden = true; });
        byId('studioCompareHeatmap').hidden = true;
        byId('studioCompareText').hidden = true;
        const previews = views.map(() => document.createElement('canvas'));
        try {
            const page = await withDocuments(state.buffers, docs => comparePage(docs, pair, previews));
            if (state !== result) return;
            const available = [page.type !== 'added', page.type !== 'removed', page.pixelsChanged > 0];
            for (const [side, canvas] of previews.entries()) {
                if (!available[side]) continue;
                views[side].width = canvas.width;
                views[side].height = canvas.height;
                views[side].getContext('2d').drawImage(canvas, 0, 0);
                views[side].hidden = false;
            }
            missing.forEach((element, side) => { element.hidden = available[side]; });
            byId('studioCompareHeatmap').hidden = !available[2];
            byId('studioCompareText').hidden = !page.texts.some(Boolean);
            page.texts.forEach((text, side) => {
                textViews[side].textContent = text.length > 16000
                    ? text.slice(0, 16000) + '…'
                    : text || 'La página no tiene texto seleccionable.';
            });
            detail.textContent = `${pageLabel(pair)}. ${labels[page.type]}.${page.rectChanged ? ' Cambió el tamaño de página.' : ''}`;
        } catch (error) {
            if (state === result) detail.textContent = error.message;
        } finally {
            previews.forEach(clearCanvas);
            if (state === result) {
                pageSelect.disabled = false;
                onlyChanges.disabled = !state.pages.some(page => page.type !== 'same');
            }
        }
    }

    function populatePages() {
        const selected = pageSelect.value;
        const pages = result.pages.filter(page => !onlyChanges.checked || page.type !== 'same');
        pageSelect.replaceChildren(...pages.map(page => new Option(`${pageLabel(page.pair)} · ${labels[page.type]}`, page.index)));
        if (pages.some(page => String(page.index) === selected)) pageSelect.value = selected;
        return showComparisonPage();
    }
    onlyChanges.addEventListener('change', () => { if (result) void populatePages(); });
    pageSelect.addEventListener('change', showComparisonPage);

    async function compareDocuments(_action, signal, progress) {
        resetComparison();
        const revision = compareRevision;
        const automatic = byId('studioAlignPages').checked;
        const files = comparisonFields.slice(0, 2).map(input => input.files[0]);
        if (files.some(file => !file)) throw new Error('Elegí ambos PDF para comparar.');
        if (files.reduce((size, file) => size + file.size, 0) > 100 * 1024 * 1024) {
            throw new Error('Los dos PDF deben pesar hasta 100 MB en total.');
        }
        const buffers = await Promise.all(files.map(file => file.arrayBuffer()));
        const pages = await withDocuments(buffers, async docs => {
            const total = Math.max(...docs.map(doc => doc.pageCount));
            if (total < 1 || total > 200) throw new Error('La comparación admite de 1 a 200 páginas por PDF.');
            const check = () => {
                signal.throwIfAborted();
                if (revision !== compareRevision) throw new Error('Cambiaste los archivos o el modo. Volvé a comparar.');
            };
            let pairs;
            if (automatic && total > 1) {
                const profiles = [[], []];
                for (const [side, doc] of docs.entries()) {
                    for (let n = 1; n <= doc.pageCount; n++) {
                        check();
                        progress(`Alineando PDF ${side + 1} de 2 · página ${n} de ${doc.pageCount}…`);
                        profiles[side].push(await describePage(doc, n));
                    }
                }
                pairs = alignPages(...profiles);
            } else {
                pairs = Array.from({ length: total }, (_, i) => docs.map(doc => i < doc.pageCount ? i + 1 : null));
            }
            const reviews = [];
            for (const [offset, pair] of pairs.entries()) {
                check();
                progress(`Comparando ${offset + 1} de ${pairs.length}…`);
                const { type } = await comparePage(docs, pair);
                reviews.push({ index: offset + 1, pair, type });
            }
            return reviews;
        });
        signal.throwIfAborted();
        if (revision !== compareRevision) throw new Error('Cambiaste los archivos. Volvé a comparar.');
        const same = pages.filter(page => page.type === 'same').length;
        const added = pages.filter(page => page.type === 'added').length;
        const removed = pages.filter(page => page.type === 'removed').length;
        onlyChanges.checked = pages.length > same;
        result = { buffers, pages };
        review.hidden = false;
        void populatePages();
        const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
        return [count(pages.length - same - added - removed, 'modificada'), count(added, 'agregada'),
            count(removed, 'quitada'), `${same} sin cambios detectados.`].join(' · ');
    }

    const runCompare = runJob(['studioCompareStart'], 'studioCompareCancel', 'studioCompareStatus', compareDocuments);
    byId('studioCompareStart').addEventListener('click', () => runCompare());
})();
