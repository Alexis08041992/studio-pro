/* Herramientas locales de documentos e imágenes. No envían entradas al servidor. */
(() => {
    const byId = id => document.getElementById(id);
    const scripts = new Map();

    function loadScript(relative) {
        const url = new URL(relative, document.baseURI).href;
        if (!scripts.has(url)) {
            scripts.set(url, new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = url;
                script.onload = resolve;
                script.onerror = () => reject(new Error('No se pudo cargar un componente local.'));
                document.head.append(script);
            }).catch(error => {
                scripts.delete(url);
                throw error;
            }));
        }
        return scripts.get(url);
    }

    function canvasBlob(canvas, type, quality) {
        return new Promise((resolve, reject) => canvas.toBlob(blob => {
            if (!blob || blob.type !== type) reject(new Error('Este navegador no admite el formato elegido.'));
            else resolve(blob);
        }, type, quality));
    }

    function clearCanvas(canvas) {
        canvas.width = canvas.height = 0;
    }

    function numberField(id, min, max, fallback) {
        const input = byId(id);
        const value = Number(input.value);
        return input.value !== '' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
    }

    function weightGoal(size, maximum) {
        return maximum ? `${size <= maximum ? 'Dentro del objetivo' : 'Por encima del objetivo'} de ${App.fmtSize(maximum)}.` : '';
    }

    function button(label, className, action) {
        const control = document.createElement('button');
        control.type = 'button';
        control.className = className;
        control.textContent = label;
        control.addEventListener('click', action);
        return control;
    }

    async function showPdfResult(id, bytes, count, filename) {
        const result = byId(id);
        const canvas = document.createElement('canvas');
        canvas.className = 'studio-page-canvas';
        canvas.setAttribute('aria-label', 'Vista previa del PDF preparado');
        const controls = document.createElement('div');
        controls.className = 'studio-actions';
        const label = document.createElement('p');
        label.className = 'hint';
        label.setAttribute('role', 'status');
        let active = 1;
        let rendering = false;

        async function show(index) {
            if (rendering) return;
            rendering = before.disabled = after.disabled = true;
            let pdf;
            try {
                pdf = await StudioPdf.open(bytes);
                const page = await pdf.getPage(index);
                const physical = page.getViewport({ scale: 1 });
                const viewport = page.getViewport({ scale: Math.min(1, 520 / physical.width, 720 / physical.height) });
                canvas.width = Math.ceil(viewport.width);
                canvas.height = Math.ceil(viewport.height);
                await StudioPdf.render(page, viewport, canvas);
                active = index;
                label.textContent = `Página ${active} de ${count}`;
            } catch {
                label.textContent = 'No se pudo abrir esta página de la vista previa.';
            } finally {
                if (pdf) await pdf.destroy();
                rendering = false;
                before.disabled = active <= 1;
                after.disabled = active >= count;
            }
        }

        const before = button('Página anterior', 'btn ghost', () => show(active - 1));
        const after = button('Página siguiente', 'btn ghost', () => show(active + 1));
        before.hidden = after.hidden = count < 2;
        const download = button('Descargar PDF', 'btn success', () => {
            App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), filename);
        });
        controls.append(before, after, download);
        result.replaceChildren(canvas, label, controls);
        result.hidden = false;
        await show(1);
    }

    async function withPage(item, callback) {
        const document = await StudioPdf.open(item.bytes);
        try {
            const page = await document.getPage(1);
            const rotation = (page.rotate + item.rotation + 360) % 360;
            return await callback(page, rotation);
        } finally {
            await document.destroy();
        }
    }

    async function renderPage(page, rotation, scale = 2) {
        const physical = page.getViewport({ scale: 1, rotation });
        const safeScale = Math.min(scale, 5500 / Math.max(physical.width, physical.height),
            Math.sqrt(12000000 / (physical.width * physical.height)));
        const view = page.getViewport({ scale: safeScale, rotation });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(view.width);
        canvas.height = Math.ceil(view.height);
        await StudioPdf.render(page, view, canvas);
        return { canvas, physical };
    }

    function runJob(buttonIds, cancelId, statusId, task) {
        const buttons = buttonIds.map(byId);
        const cancel = byId(cancelId);
        const status = byId(statusId);
        let job;
        cancel.addEventListener('click', () => {
            job?.abort();
            cancel.disabled = true;
            status.textContent = 'Cancelando al finalizar la página o imagen en curso…';
        });
        return async action => {
            if (job) return;
            job = new AbortController();
            buttons.forEach(button => { button.disabled = true; });
            cancel.hidden = false;
            cancel.disabled = false;
            status.textContent = 'Preparando…';
            try {
                status.textContent = await task(action, job.signal, value => {
                    if (!job.signal.aborted) status.textContent = value;
                });
                App.stats.addActions();
            } catch (error) {
                status.textContent = job.signal.aborted ? 'Operación cancelada.' : error.message;
            } finally {
                job = null;
                buttons.forEach(button => { button.disabled = false; });
                cancel.hidden = true;
            }
        };
    }

    function selectedPages() {
        const selected = pdfStudio.pages.filter(item => item.selected);
        const pages = selected.length ? selected : pdfStudio.pages;
        if (!pages.length) throw new Error('Cargá un PDF antes de continuar.');
        return [...pages];
    }

    function pageLines(content) {
        const lines = [];
        let line = '';
        let previousY;
        for (const item of content.items) {
            if (!('str' in item)) continue;
            const y = item.transform[5];
            if (previousY !== undefined && Math.abs(previousY - y) > 2 && line.trim()) {
                lines.push(line.trim());
                line = '';
            }
            line += (line ? ' ' : '') + item.str;
            if (item.hasEOL && line.trim()) {
                lines.push(line.trim());
                line = '';
            }
            previousY = y;
        }
        if (line.trim()) lines.push(line.trim());
        return lines;
    }

    // Group text by baseline and split only at gaps wider than normal word spacing.
    // Leave rotated runs and uncertain layouts in their original reading order.
    function wordLayout(content) {
        const items = content.items.filter(item => item.str?.trim());
        if (!items.length || items.some(item => Math.abs(item.transform[1]) > 0.1 ||
            item.transform[0] <= 0 || item.dir === 'rtl')) return null;
        const rows = [];
        for (const item of items.sort((a, b) => b.transform[5] - a.transform[5])) {
            const y = item.transform[5];
            if (!rows.length || Math.abs(rows.at(-1).y - y) > 3) rows.push({ y, items: [] });
            rows.at(-1).items.push(item);
        }
        const bands = [];
        for (const row of rows) {
            const cells = [];
            for (const item of row.items.sort((a, b) => a.transform[4] - b.transform[4])) {
                const x = item.transform[4];
                const prev = cells.at(-1);
                const gap = prev ? x - prev.end : Infinity;
                if (gap > Math.max(12, item.height * 1.35)) {
                    cells.push({ x, end: x + item.width, text: item.str.trim() });
                } else {
                    prev.text += (gap > 1 || /^\s/.test(item.str) ? ' ' : '') + item.str.trim();
                    prev.end = Math.max(prev.end, x + item.width);
                }
            }
            const band = bands.at(-1);
            const first = band?.[0];
            if (first && first.length === cells.length && cells.every((cell, col) =>
                Math.abs(first[col].x - cell.x) < 12 || Math.abs(first[col].end - cell.end) < 9)) {
                band.push(cells);
            } else {
                bands.push([cells]);
            }
        }
        const blocks = [];
        for (const band of bands) {
            const columns = band[0].length;
            const values = band.map(row => row.map(cell => cell.text));
            if (band.length < 2 || columns < 2 || columns > 12) {
                blocks.push({ kind: 'lines', values: values.map(row => row.join('    ')) });
                continue;
            }
            // Two wide blocks of prose read down each column. Short labels, numbers
            // and grids with more fields are kept together as editable table rows.
            const prose = columns === 2 && band[0][1].x - band[0][0].x >= 140 &&
                values.every(row => row.every(text => !/^[$€£+−-]?\s*\d[\d.,%\s]*$/.test(text))) &&
                values.flat().filter(text => text.length >= 18 || text.split(/\s+/).length >= 4).length >= band.length;
            blocks.push({ kind: prose ? 'columns' : 'table', values });
        }
        return blocks.some(block => block.kind !== 'lines') ? blocks : null;
    }

    function wordSections(pages, stats) {
        const sections = [];
        const paragraph = text => new docx.Paragraph({ text, spacing: { after: 40 } });
        for (const [index, { lines, layout }] of pages.entries()) {
            const plain = lines.length ? lines : [`[Página ${index + 1} sin texto reconocido]`];
            let section;
            for (const { kind, values } of layout || [{ kind: 'lines', values: plain }]) {
                const columns = kind === 'columns';
                if (!section || columns || section.properties.column) {
                    section = {
                        properties: {
                            type: section ? docx.SectionType.CONTINUOUS : docx.SectionType.NEXT_PAGE,
                            ...(columns ? { column: { count: 2, space: 480, equalWidth: true } } : {}),
                        },
                        children: [],
                    };
                    sections.push(section);
                }
                const children = section.children;
                if (columns) {
                    stats.columns++;
                    for (const [left] of values) children.push(paragraph(left));
                    for (const [row, [, right]] of values.entries()) {
                        children.push(row ? paragraph(right) : new docx.Paragraph({
                            children: [new docx.ColumnBreak(), new docx.TextRun(right)],
                            spacing: { after: 40 },
                        }));
                    }
                } else if (kind === 'table') {
                    stats.tables++;
                    if (children.at(-1) instanceof docx.Table) children.push(paragraph(''));
                    children.push(new docx.Table({
                        width: { size: 100, type: docx.WidthType.PERCENTAGE },
                        rows: values.map(row => new docx.TableRow({
                            children: row.map(text => new docx.TableCell({ children: [paragraph(text)] })),
                        })),
                    }));
                } else {
                    for (const text of values) children.push(paragraph(text));
                }
            }
        }
        return sections;
    }

    async function copyPage(output, item) {
        const source = await PDFLib.PDFDocument.load(item.bytes);
        const [page] = await output.copyPages(source, [0]);
        page.setRotation(PDFLib.degrees((page.getRotation().angle + item.rotation) % 360));
        output.addPage(page);
    }

    function scanSettings() {
        return {
            angle: numberField('studioOcrAngle', -15, 15, 0),
            contrast: numberField('studioOcrContrast', 50, 200, 100),
            edges: ['Left', 'Top', 'Right', 'Bottom'].map(edge => numberField('studioOcr' + edge, 0, 40, 0) / 100),
        };
    }

    function normalizeScan({ canvas, physical }, settings) {
        const { angle, contrast, edges: [left, top, right, bottom] } = settings;
        if (angle === 0 && contrast === 100 && !(left || top || right || bottom)) return { canvas, physical };
        const adjusted = document.createElement('canvas');
        const width = canvas.width, height = canvas.height;
        const x = Math.floor(left * width), y = Math.floor(top * height);
        adjusted.width = Math.max(1, width - x - Math.floor(right * width));
        adjusted.height = Math.max(1, height - y - Math.floor(bottom * height));
        const ctx = adjusted.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, adjusted.width, adjusted.height);
        ctx.translate(width / 2 - x, height / 2 - y);
        ctx.rotate(angle * Math.PI / 180);
        ctx.filter = `contrast(${contrast}%)`;
        ctx.drawImage(canvas, -width / 2, -height / 2);
        clearCanvas(canvas);
        return {
            canvas: adjusted,
            physical: { width: physical.width * adjusted.width / width, height: physical.height * adjusted.height / height },
        };
    }

    byId('studioOcrPreview').addEventListener('click', async event => {
        const control = event.currentTarget;
        const status = byId('studioOcrPreviewStatus');
        const preview = byId('studioOcrCanvas');
        const item = pdfStudio.pages[Number(byId('studioOcrPreviewPage').value) - 1];
        preview.hidden = true;
        if (!item) {
            status.textContent = 'Elegí una página cargada en PDF Studio.';
            return;
        }
        control.disabled = true;
        status.textContent = 'Preparando la vista…';
        try {
            await withPage(item, async (page, rotation) => {
                const { canvas } = normalizeScan(await renderPage(page, rotation, 1), scanSettings());
                preview.width = canvas.width;
                preview.height = canvas.height;
                preview.getContext('2d').drawImage(canvas, 0, 0);
                clearCanvas(canvas);
            });
            preview.hidden = false;
            status.textContent = 'Ajuste aplicado a la vista previa.';
        } catch (error) {
            status.textContent = error.message;
        } finally { control.disabled = false; }
    });
    document.addEventListener('studio:pdfchange', () => {
        const preview = byId('studioOcrCanvas');
        preview.hidden = true;
        clearCanvas(preview);
    });

    async function processDocument(action, signal, progress) {
        const items = selectedPages();
        const recognize = action === 'searchable' || byId('studioUseOcr').checked;
        const language = byId('studioOcrLang').value;
        const settings = scanSettings();
        const output = action === 'searchable' ? await PDFLib.PDFDocument.create() : null;
        const textPages = [];
        const detectLayout = !output && byId('studioWordLayout').checked;
        const skipped = [];
        const review = [];
        let worker;
        let recognized = 0;
        async function getWorker() {
            if (worker) return worker;
            await loadScript('js/vendor/ocr/tesseract.min.js');
            const base = new URL('js/vendor/ocr/', document.baseURI);
            worker = await Tesseract.createWorker(language, 1, {
                workerPath: new URL('worker.min.js', base).href,
                corePath: new URL('core/tesseract-core-lstm.wasm.js', base).href,
                langPath: new URL('lang', base).href,
                workerBlobURL: false,
                cacheMethod: 'none',
            });
            return worker;
        }

        try {
            for (const [index, item] of items.entries()) {
                signal.throwIfAborted();
                progress(`Procesando página ${index + 1} de ${items.length}…`);
                await withPage(item, async (page, rotation) => {
                    const content = await page.getTextContent();
                    let lines = pageLines(content);
                    const layout = detectLayout ? wordLayout(content) : null;
                    if (lines.length || !recognize) {
                        if (!lines.length) skipped.push(index + 1);
                        if (output) await copyPage(output, item);
                    } else {
                        progress(`Reconociendo página ${index + 1} de ${items.length}…`);
                        const engine = await getWorker();
                        const { canvas, physical } = normalizeScan(await renderPage(page, rotation, 2.5), settings);
                        try {
                            const { data } = await engine.recognize(canvas, {}, { text: true, pdf: Boolean(output) });
                            lines = data.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
                            if (lines.length) recognized++;
                            else skipped.push(index + 1);
                            if (lines.length && data.confidence < 70) review.push(index + 1);
                            if (output && data.pdf) {
                                const recognizedDoc = await PDFLib.PDFDocument.load(data.pdf);
                                const [converted] = await output.copyPages(recognizedDoc, [0]);
                                const previous = converted.getSize();
                                converted.scale(physical.width / previous.width, physical.height / previous.height);
                                output.addPage(converted);
                            } else if (output) {
                                await copyPage(output, item);
                            }
                        } finally {
                            clearCanvas(canvas);
                        }
                    }
                    if (!output) textPages.push({ lines, layout });
                });
            }

            signal.throwIfAborted();
            const omitted = skipped.length ? ` Sin texto reconocido: páginas ${skipped.join(', ')} de la selección.` : '';
            const weak = review.length ? ` Revisá el OCR de las páginas ${review.join(', ')} de la selección.` : '';
            if (output) {
                pdfStudio.applyMetadata(output);
                const bytes = await output.save();
                signal.throwIfAborted();
                App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), pdfStudio.outputName('-buscable'));
                return `PDF descargado. Páginas con OCR: ${recognized}.${omitted}${weak}`;
            }
            if (!textPages.some(page => page.lines.length)) throw new Error(`No se encontró texto editable.${omitted}`);
            await loadScript('js/vendor/docx/docx.js');
            signal.throwIfAborted();
            const stats = { columns: 0, tables: 0 };
            const sections = wordSections(textPages, stats);
            const file = await docx.Packer.toBlob(new docx.Document({ sections }));
            signal.throwIfAborted();
            App.downloadBlob(file, pdfStudio.outputName('-editable').replace(/\.pdf$/, '.docx'));
            const summary = detectLayout ? ` Tablas: ${stats.tables}. Bloques a dos columnas: ${stats.columns}.` : '';
            return `Word descargado.${summary} Páginas con OCR: ${recognized}.${omitted}${weak}`;
        } finally {
            if (worker) await worker.terminate();
        }
    }

    const runDocument = runJob(['studioWord', 'studioSearchable'], 'studioDocCancel', 'studioDocStatus', processDocument);
    byId('studioWord').addEventListener('click', () => runDocument('word'));
    byId('studioSearchable').addEventListener('click', () => runDocument('searchable'));

    const batch = [];
    const presetKey = 'studio-annex-template';
    let preparedZip;
    let zipPreviewUrl;
    let batchRevision = 0;
    const annexResult = byId('studioAnnexResult');

    function resetBatchResults() {
        batchRevision++;
        preparedZip = null;
        byId('studioBatchZipDownload').hidden = true;
        byId('studioBatchZipResult').hidden = true;
        byId('studioBatchZipImage').removeAttribute('src');
        if (zipPreviewUrl) URL.revokeObjectURL(zipPreviewUrl);
        zipPreviewUrl = null;
        annexResult.replaceChildren();
        annexResult.hidden = true;
    }

    const presetFields = ['studioBatchSize', 'studioBatchQuality', 'studioBatchLayout'];
    try {
        const preset = JSON.parse(localStorage.getItem(presetKey) || '{}');
        for (const id of presetFields) {
            if (typeof preset[id] === 'string') byId(id).value = preset[id];
        }
    } catch { /* La sesión también funciona con el almacenamiento deshabilitado. */ }
    byId('studioBatchPreset').addEventListener('click', () => {
        const status = byId('studioBatchStatus');
        try {
            localStorage.setItem(presetKey, JSON.stringify(Object.fromEntries(presetFields.map(id => [id, byId(id).value]))));
            status.textContent = 'Plantilla guardada. Incluye tamaño, calidad y distribución de fotos.';
        } catch {
            status.textContent = 'Esta sesión no permite guardar plantillas.';
        }
    });
    for (const id of [...presetFields, 'studioBatchCaption', 'studioBatchTarget', 'studioBatchFormat']) {
        byId(id).addEventListener('input', resetBatchResults);
    }

    function renderBatch() {
        const list = byId('studioBatchList');
        list.replaceChildren();
        for (const [index, item] of batch.entries()) {
            const row = document.createElement('li');
            const info = document.createElement('span');
            const result = item.outputSize === undefined ? '' : ` → ${App.fmtSize(item.outputSize)}`;
            info.textContent = `${item.file.name} · ${App.fmtSize(item.file.size)}${result} · ${item.rotation}°`;
            row.append(info);
            function addButton(label, handler, disabled = false) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn ghost';
                button.textContent = label;
                button.setAttribute('aria-label', `${label} · ${item.file.name}`);
                button.disabled = disabled;
                button.addEventListener('click', () => { handler(); resetBatchResults(); renderBatch(); });
                row.append(button);
            }
            addButton('Subir', () => { [batch[index - 1], batch[index]] = [item, batch[index - 1]]; }, index === 0);
            addButton('Bajar', () => { [batch[index], batch[index + 1]] = [batch[index + 1], item]; }, index === batch.length - 1);
            addButton('Girar', () => { item.rotation = (item.rotation + 90) % 360; });
            addButton('Quitar', () => batch.splice(index, 1));
            const label = document.createElement('label');
            label.className = 'studio-batch-caption';
            label.textContent = 'Epígrafe de la foto ';
            const caption = document.createElement('input');
            caption.className = 'input';
            caption.maxLength = 120;
            caption.value = item.caption || '';
            caption.setAttribute('aria-label', `Epígrafe · ${item.file.name}`);
            caption.addEventListener('input', () => {
                item.caption = caption.value;
                resetBatchResults();
            });
            label.append(caption);
            row.append(label);
            list.append(row);
        }
    }

    const batchFiles = byId('studioBatchFiles');
    batchFiles.addEventListener('change', () => {
        const files = [...batchFiles.files];
        if (files.length > 50 || files.reduce((total, file) => total + file.size, 0) > 100 * 1024 * 1024) {
            byId('studioBatchStatus').textContent = 'Elegí hasta 50 imágenes y 100 MB por lote.';
            batchFiles.value = '';
            return;
        }
        batch.splice(0, batch.length, ...files.map(file => ({ file, rotation: 0 })));
        resetBatchResults();
        byId('studioBatchStatus').textContent = '';
        renderBatch();
    });

    async function prepareImage(item, limit, format, quality) {
        const image = await createImageBitmap(item.file);
        const canvas = document.createElement('canvas');
        try {
            const scale = Math.min(1, limit / Math.max(image.width, image.height));
            const width = Math.max(1, Math.round(image.width * scale));
            const height = Math.max(1, Math.round(image.height * scale));
            const portrait = item.rotation % 180 !== 0;
            canvas.width = portrait ? height : width;
            canvas.height = portrait ? width : height;
            const context = canvas.getContext('2d');
            if (format === 'jpeg') {
                context.fillStyle = '#fff';
                context.fillRect(0, 0, canvas.width, canvas.height);
            }
            context.translate(canvas.width / 2, canvas.height / 2);
            context.rotate(item.rotation * Math.PI / 180);
            context.drawImage(image, -width / 2, -height / 2, width, height);
            return await canvasBlob(canvas, `image/${format}`, quality);
        } finally {
            image.close();
            clearCanvas(canvas);
        }
    }

    function winAnsi(text, font) {
        return [...text].map(char => {
            try { font.encodeText(char); return char; } catch { return '?'; }
        }).join('');
    }

    async function appendRaster(output, canvas, physical, type, quality) {
        const pixels = await canvasBlob(canvas, type, quality);
        const bytes = await pixels.arrayBuffer();
        const picture = type === 'image/png' ? await output.embedPng(bytes) : await output.embedJpg(bytes);
        const page = output.addPage([physical.width, physical.height]);
        page.drawImage(picture, { x: 0, y: 0, width: physical.width, height: physical.height });
        return page;
    }

    function markRectangles(canvas, masks) {
        const context = canvas.getContext('2d');
        context.fillStyle = '#000';
        for (const [x, y, w, h] of masks) {
            const left = Math.floor(x * canvas.width);
            const top = Math.floor(y * canvas.height);
            context.fillRect(left, top, Math.ceil((x + w) * canvas.width) - left, Math.ceil((y + h) * canvas.height) - top);
        }
    }

    async function encodeBatch(items, format, limit, quality, signal, progress) {
        const skipped = [];
        const encoded = [];
        for (const [index, item] of items.entries()) {
            signal.throwIfAborted();
            progress(index + 1, items.length);
            try {
                const blob = await prepareImage(item, limit, format, quality);
                signal.throwIfAborted();
                encoded.push({ item, blob, index });
            } catch {
                signal.throwIfAborted();
                skipped.push(item.file.name);
            }
        }
        if (!encoded.length) throw new Error('No se pudo abrir ninguna imagen. Probá con JPG, PNG o WebP.');
        return { encoded, skipped };
    }

    async function createZip(entries, format) {
        const zip = new JSZip();
        for (const { item, blob, index } of entries) {
            const ext = format === 'jpeg' ? 'jpg' : format;
            const base = App.baseName(item.file.name).replace(/[^\p{L}\p{N}._ -]/gu, '_');
            zip.file(`${String(index + 1).padStart(2, '0')}-${base}.${ext}`, blob);
        }
        return zip.generateAsync({ type: 'blob' });
    }

    async function createAnnex(entries, perPage, footer, signal) {
        const output = await PDFLib.PDFDocument.create();
        const font = await output.embedFont(PDFLib.StandardFonts.Helvetica);
        const width = 595.28, height = 841.89, margin = 32, gap = 16;
        const columns = perPage === 4 ? 2 : 1;
        const rows = perPage / columns;
        const cellWidth = (width - 2 * margin - (columns - 1) * gap) / columns;
        const cellHeight = (height - 2 * margin - (rows - 1) * gap - 24) / rows;
        for (const [position, { item, blob, index }] of entries.entries()) {
            signal.throwIfAborted();
            const cell = position % perPage;
            const page = cell === 0 ? output.addPage([width, height]) : output.getPages().at(-1);
            const x = margin + (cell % columns) * (cellWidth + gap);
            const y = height - margin - cellHeight - Math.floor(cell / columns) * (cellHeight + gap);
            const picture = await output.embedJpg(await blob.arrayBuffer());
            const scaled = picture.scaleToFit(cellWidth, cellHeight - 51);
            page.drawImage(picture, {
                x: x + (cellWidth - scaled.width) / 2,
                y: y + 51 + (cellHeight - 51 - scaled.height) / 2,
                width: scaled.width, height: scaled.height,
            });
            const text = `Foto ${index + 1}${item.caption?.trim() ? ' · ' + item.caption.trim() : ''}`;
            page.drawText(winAnsi(text, font), { x, y: y + 35, size: 10, lineHeight: 12, font, maxWidth: cellWidth });
            if (cell === 0) {
                const number = output.getPageCount();
                if (footer) page.drawText(winAnsi(footer, font), { x: margin, y: margin - 3, size: 9, font, maxWidth: width - 2 * margin - 45 });
                page.drawText(String(number), { x: width - margin - 12, y: margin - 3, size: 9, font });
            }
        }
        return { bytes: await output.save(), count: output.getPageCount() };
    }

    async function processBatch(action, signal, progress) {
        if (!batch.length) throw new Error('Elegí al menos una imagen.');
        resetBatchResults();
        const revision = batchRevision;
        const items = batch.map(item => ({ ...item, origin: item }));
        const limit = numberField('studioBatchSize', 1, 4096, 1600);
        const quality = numberField('studioBatchQuality', 10, 100, 82) / 100;
        const perPage = Number(byId('studioBatchLayout').value) || 1;
        const footer = byId('studioBatchCaption').value.trim();
        const format = action === 'pdf' ? 'jpeg' : byId('studioBatchFormat').value;
        const maximum = action === 'zip' ? numberField('studioBatchTarget', 0.01, 100, 0) * 1024 ** 2 : 0;
        const factors = maximum ? [1, 0.78, 0.56, 0.4, 0.25] : [1];
        let best;

        for (const factor of factors) {
            const run = await encodeBatch(items, format, Math.max(1, Math.floor(limit * factor)),
                Math.max(0.12, quality * factor), signal, (index, total) => progress(`Preparando imagen ${index} de ${total} · escala ${Math.round(factor * 100)}%…`));
            const file = action === 'zip' ? await createZip(run.encoded, format) : await createAnnex(run.encoded, perPage, footer, signal);
            signal.throwIfAborted();
            const size = action === 'zip' ? file.size : file.bytes.length;
            if (!best || size < best.size) best = { ...run, size, file };
            if (!maximum || size <= maximum) break;
        }
        if (revision !== batchRevision) throw new Error('La lista o sus ajustes cambiaron. Volvé a preparar la salida.');
        for (const { item, blob } of best.encoded) item.origin.outputSize = blob.size;
        renderBatch();
        if (action === 'zip') {
            preparedZip = best.file;
            zipPreviewUrl = URL.createObjectURL(best.encoded[0].blob);
            byId('studioBatchZipImage').src = zipPreviewUrl;
            byId('studioBatchZipResult').hidden = false;
            byId('studioBatchZipDownload').hidden = false;
        } else {
            await showPdfResult('studioAnnexResult', best.file.bytes, best.file.count, 'anexo-fotografico.pdf');
        }
        const omitted = best.skipped.length ? ` Omitidas: ${best.skipped.join(', ')}.` : '';
        return `${best.encoded.length} de ${items.length} imágenes · ${App.fmtSize(best.size)}. ${weightGoal(best.size, maximum)}${omitted}`.trim();
    }

    const runBatch = runJob(['studioBatchZip', 'studioBatchPdf'], 'studioBatchCancel', 'studioBatchStatus', processBatch);
    byId('studioBatchZip').addEventListener('click', () => runBatch('zip'));
    byId('studioBatchPdf').addEventListener('click', () => runBatch('pdf'));
    byId('studioBatchZipDownload').addEventListener('click', () => {
        if (preparedZip) App.downloadBlob(preparedZip, 'imagenes-procesadas.zip');
    });

    const preview = byId('studioRedactCanvas');
    const redactStatus = byId('studioRedactStatus');
    const marks = new Map();
    let rendered;
    let point;
    let viewRevision = 0;
    let redactionRevision = 0;
    function currentMasks() {
        return marks.get(rendered?.item.id)?.areas || [];
    }

    function syncRedactionTools() {
        byId('studioRedactSave').disabled = marks.size === 0;
        byId('studioRedactUndo').disabled = currentMasks().length === 0;
        const pages = byId('studioRedactPages');
        pages.replaceChildren();
        pages.hidden = marks.size === 0;
        for (const [index, item] of pdfStudio.pages.entries()) {
            const mark = marks.get(item.id);
            if (!mark) continue;
            const entry = button(`Página ${index + 1} · ${mark.areas.length} zonas`, 'btn ghost', () => {
                byId('studioRedactPage').value = index + 1;
                byId('studioRedactLoad').click();
            });
            if (mark.thumbnail) {
                const image = document.createElement('img');
                image.alt = '';
                image.src = mark.thumbnail;
                image.loading = 'lazy';
                entry.prepend(image);
            }
            pages.append(entry);
        }
    }

    function drawPreview() {
        if (rendered) {
            preview.getContext('2d').drawImage(rendered.canvas, 0, 0, preview.width, preview.height);
            markRectangles(preview, currentMasks());
            const mark = marks.get(rendered.item.id);
            if (mark) {
                const small = document.createElement('canvas');
                const scale = 130 / Math.max(preview.width, preview.height);
                small.width = Math.max(1, Math.round(preview.width * scale));
                small.height = Math.max(1, Math.round(preview.height * scale));
                small.getContext('2d').drawImage(preview, 0, 0, small.width, small.height);
                mark.thumbnail = small.toDataURL('image/jpeg', 0.75);
                clearCanvas(small);
            }
        }
        syncRedactionTools();
    }

    function clearRedact() {
        viewRevision++;
        if (rendered) clearCanvas(rendered.canvas);
        rendered = null;
        point = null;
        clearCanvas(preview);
        byId('studioRedactPreview').hidden = true;
        syncRedactionTools();
    }

    function addMask(x, y, width, height) {
        if (!rendered) return;
        if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || x >= 1 || y >= 1 || width <= 0 || height <= 0) {
            redactStatus.textContent = 'Ingresá una posición dentro de la página y un ancho y alto mayores que cero.';
            return;
        }
        const { item } = rendered;
        const mark = marks.get(item.id) || { rotation: item.rotation, areas: [] };
        mark.areas.push([x, y, Math.min(width, 1 - x), Math.min(height, 1 - y)]);
        marks.set(item.id, mark);
        redactionRevision++;
        drawPreview();
        redactStatus.textContent = `${marks.size} páginas con zonas marcadas.`;
    }

    byId('studioRedactPage').addEventListener('input', clearRedact);
    document.addEventListener('studio:pdfchange', () => {
        redactionRevision++;
        const pages = new Map(pdfStudio.pages.map(item => [item.id, item.rotation]));
        let removed = false;
        for (const [id, mark] of marks) {
            if (pages.get(id) === mark.rotation) continue;
            marks.delete(id);
            removed = true;
        }
        if (removed) redactStatus.textContent = 'Se quitaron las marcas de páginas eliminadas o giradas. Revisá las zonas restantes.';
        clearRedact();
    });
    byId('studioRedactLoad').addEventListener('click', async event => {
        clearRedact();
        const revision = viewRevision;
        const number = Number(byId('studioRedactPage').value);
        const item = pdfStudio.pages[number - 1];
        if (!Number.isInteger(number) || !item) {
            redactStatus.textContent = 'Elegí una página de la mesa de PDF.';
            return;
        }
        const button = event.currentTarget;
        button.disabled = true;
        try {
            const view = await withPage(item, (page, rotation) => renderPage(page, rotation, 1.5));
            if (revision !== viewRevision) {
                clearCanvas(view.canvas);
                return;
            }
            rendered = { ...view, item };
            preview.width = rendered.canvas.width;
            preview.height = rendered.canvas.height;
            byId('studioRedactPreview').hidden = false;
            redactStatus.textContent = `Mostrando página ${number}. ${currentMasks().length} zonas en esta página.`;
            drawPreview();
        } catch (error) {
            redactStatus.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });

    function coordinates(event) {
        const rect = preview.getBoundingClientRect();
        const clamp = value => Math.max(0, Math.min(1, value));
        return [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)];
    }
    preview.addEventListener('pointerdown', event => {
        if (!rendered || event.button !== 0) return;
        preview.setPointerCapture(event.pointerId);
        point = coordinates(event);
    });
    preview.addEventListener('pointerup', event => {
        if (!point) return;
        const [x, y] = coordinates(event);
        addMask(Math.min(x, point[0]), Math.min(y, point[1]), Math.abs(x - point[0]), Math.abs(y - point[1]));
        point = null;
    });
    preview.addEventListener('pointercancel', () => { point = null; });
    byId('studioMaskAdd').addEventListener('click', () => {
        const percent = id => Number(byId(id).value) / 100;
        addMask(percent('studioMaskX'), percent('studioMaskY'), percent('studioMaskW'), percent('studioMaskH'));
    });
    byId('studioRedactUndo').addEventListener('click', () => {
        const areas = currentMasks();
        areas.pop();
        if (!areas.length && rendered) marks.delete(rendered.item.id);
        redactionRevision++;
        drawPreview();
        redactStatus.textContent = `${marks.size} páginas con zonas marcadas.`;
    });

    async function addSelectableText(source, target, viewport, font) {
        for (const word of (await source.getTextContent()).items) {
            if (!word.str?.trim()) continue;
            const [a, b, c, d, x, y] = word.transform;
            const [left, top] = viewport.convertToViewportPoint(x, y);
            const [right, bottom] = viewport.convertToViewportPoint(x + a, y + b);
            if (left < 0 || left > viewport.width || top < 0 || top > viewport.height) continue;
            const size = Math.hypot(c, d) * (viewport.userUnit || 1);
            if (!size) continue;
            target.drawText(winAnsi(word.str, font), {
                x: left, y: viewport.height - top, size, font, opacity: 0,
                rotate: PDFLib.radians(Math.atan2(top - bottom, right - left)),
            });
        }
    }

    async function exportRedaction(_action, signal, progress) {
        if (!marks.size) throw new Error('Marcá por lo menos una zona.');
        const revision = redactionRevision;
        const items = pdfStudio.pages.map(item => ({ ...item, areas: (marks.get(item.id)?.areas || []).slice() }));
        const output = await PDFLib.PDFDocument.create();
        const font = await output.embedFont(PDFLib.StandardFonts.Helvetica);
        output.setTitle('Documento testado');
        output.setProducer('Studio PRO');
        const totalMarked = items.filter(item => item.areas.length).length;
        for (const [index, item] of items.entries()) {
            signal.throwIfAborted();
            progress(`Preparando página ${index + 1} de ${items.length}…`);
            await withPage(item, async (page, rotation) => {
                const { canvas, physical } = await renderPage(page, rotation, 2);
                try {
                    markRectangles(canvas, item.areas);
                    const copy = await appendRaster(output, canvas, physical, item.areas.length ? 'image/png' : 'image/jpeg', 0.92);
                    if (!item.areas.length) await addSelectableText(page, copy, physical, font);
                } finally { clearCanvas(canvas); }
            });
        }
        const bytes = await output.save();
        signal.throwIfAborted();
        if (revision !== redactionRevision) throw new Error('La mesa o las marcas cambiaron. Revisalas y volvé a exportar.');
        App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), pdfStudio.outputName('-testado'));
        return `PDF descargado. ${totalMarked} de ${items.length} páginas testadas.`;
    }

    const runRedaction = runJob(['studioRedactSave'], 'studioRedactCancel', 'studioRedactStatus', exportRedaction);
    byId('studioRedactSave').addEventListener('click', async () => {
        try {
            await runRedaction();
        } finally { syncRedactionTools(); }
    });

    window.StudioTools = { byId, clearCanvas, numberField, weightGoal, button, showPdfResult, withPage,
        renderPage, runJob, copyPage, appendRaster };
})();
