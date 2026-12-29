'use strict';

(() => {
    const { byId, clearCanvas, numberField, weightGoal, showPdfResult, withPage, renderPage,
        runJob, copyPage, appendRaster } = StudioTools;

    document.querySelectorAll('[data-studio-task]').forEach(control => {
        control.addEventListener('click', () => {
            const task = control.dataset.studioTask;
            if (task === 'annex') {
                document.querySelector('[data-target="module-editor"]').click();
                const batch = byId('studioBatch');
                batch.open = true;
                batch.querySelector('summary').focus();
                batch.scrollIntoView({ block: 'start' });
                return;
            }
            document.querySelector('[data-target="module-pdf"]').click();
            pdfStudio.switchTab(task);
            const pane = byId('ptab-' + task);
            pane.querySelector('h3').tabIndex = -1;
            pane.querySelector('h3').focus();
        });
    });

    const weightResult = byId('studioPdfOptimizeResult');
    let weightRevision = 0;
    function clearWeight() {
        weightRevision++;
        weightResult.hidden = true;
        weightResult.replaceChildren();
    }
    document.addEventListener('studio:pdfchange', clearWeight);
    byId('studioPdfTarget').addEventListener('input', clearWeight);

    async function optimizePdf(_action, signal, progress) {
        if (!pdfStudio.pages.length) throw new Error('Cargá un PDF antes de continuar.');
        clearWeight();
        const revision = weightRevision;
        const items = pdfStudio.pages.map(item => ({ ...item }));
        const maximum = numberField('studioPdfTarget', 0.01, 100, 5) * 1024 ** 2;
        const vector = await PDFLib.PDFDocument.create();
        for (const [index, item] of items.entries()) {
            signal.throwIfAborted();
            progress(`Preparando página ${index + 1} de ${items.length} con texto…`);
            await copyPage(vector, item);
        }
        pdfStudio.applyMetadata(vector);
        const baseline = await vector.save();
        let best = baseline;
        let rasterized = false;
        const source = items[0].source;
        const hasMetadata = byId('pdfMetaTitle').value.trim() || byId('pdfMetaAuthor').value.trim();
        if (source?.pageCount === items.length && !hasMetadata &&
            items.every((item, index) => item.source === source && item.pageIndex === index + 1 && item.rotation === 0) &&
            source.size < baseline.length) {
            best = new Uint8Array(source.buffer);
        }

        const profiles = [
            { scale: 1.6, quality: 0.76 },
            { scale: 1.25, quality: 0.62 },
            { scale: 0.95, quality: 0.48 },
            { scale: 0.72, quality: 0.32 },
            { scale: 0.53, quality: 0.22 },
        ];
        if (best.length > maximum) {
            for (const [attempt, { scale, quality }] of profiles.entries()) {
                const output = await PDFLib.PDFDocument.create();
                for (const [index, item] of items.entries()) {
                    signal.throwIfAborted();
                    progress(`Reducción ${attempt + 1} de ${profiles.length} · página ${index + 1} de ${items.length}…`);
                    if (!item.source) {
                        await copyPage(output, item);
                        continue;
                    }
                    await withPage(item, async (page, rotation) => {
                        const { canvas, physical } = await renderPage(page, rotation, scale);
                        try {
                            await appendRaster(output, canvas, physical, 'image/jpeg', quality);
                        } finally { clearCanvas(canvas); }
                    });
                }
                pdfStudio.applyMetadata(output);
                const bytes = await output.save();
                if (bytes.length < best.length) {
                    best = bytes;
                    rasterized = true;
                }
                if (best.length <= maximum) break;
            }
        }
        signal.throwIfAborted();
        if (revision !== weightRevision) throw new Error('La mesa o el peso objetivo cambió. Volvé a preparar el PDF.');
        const resultLabel = rasterized ? 'Copia como imágenes, sin texto seleccionable.' : 'Copia que conserva el texto seleccionable.';
        await showPdfResult('studioPdfOptimizeResult', best, items.length, pdfStudio.outputName(rasterized ? '-reducido' : '-texto'));
        return `${App.fmtSize(best.length)} · ${weightGoal(best.length, maximum)} ${resultLabel}`;
    }

    const runOptimize = runJob(['studioPdfOptimize'], 'studioPdfOptimizeCancel', 'studioPdfOptimizeStatus', optimizePdf);
    byId('studioPdfOptimize').addEventListener('click', () => runOptimize());

    const tableCanvas = byId('studioTableCanvas');
    const tableStatus = byId('studioTableStatus');
    const tableGrid = byId('studioTableGrid');
    const tableFields = ['X', 'Y', 'W', 'H'].map(axis => byId('studioTable' + axis));
    let tablePage;
    let tableOrigin;
    let tableRevision = 0;

    function resetTable() {
        tableRevision++;
        if (tablePage) clearCanvas(tablePage.canvas);
        tablePage = tableOrigin = null;
        byId('studioTableArea').hidden = byId('studioTableResult').hidden = true;
        clearCanvas(tableCanvas);
        tableGrid.replaceChildren();
        tableStatus.textContent = '';
    }
    document.addEventListener('studio:pdfchange', resetTable);
    byId('studioTablePage').addEventListener('input', resetTable);

    function readArea() {
        const [x, y, width, height] = tableFields.map(input =>
            numberField(input.id, Number(input.min), Number(input.max), Number(input.defaultValue)) / 100);
        return [x, y, Math.min(width, 1 - x), Math.min(height, 1 - y)];
    }

    function drawSelection() {
        if (!tablePage) return;
        const ctx = tableCanvas.getContext('2d');
        const { width, height } = tableCanvas;
        ctx.drawImage(tablePage.canvas, 0, 0, width, height);
        const [x, y, w, h] = readArea();
        ctx.strokeStyle = '#175aa6';
        ctx.lineWidth = 3;
        ctx.strokeRect(x * width + 1, y * height + 1, w * width - 2, h * height - 2);
    }
    for (const input of tableFields) input.addEventListener('input', drawSelection);

    byId('studioTableOpen').addEventListener('click', async event => {
        const button = event.currentTarget;
        resetTable();
        const revision = tableRevision;
        const number = Number(byId('studioTablePage').value);
        const item = pdfStudio.pages[number - 1];
        if (!item) {
            tableStatus.textContent = 'Elegí una página cargada en PDF Studio.';
            return;
        }
        button.disabled = true;
        tableStatus.textContent = 'Leyendo la página…';
        try {
            const page = await withPage(item, async (source, rotation) => {
                const text = await source.getTextContent();
                if (!text.items.some(item => item.str?.trim())) {
                    throw new Error('Esta página no tiene texto seleccionable. Generá un PDF buscable con OCR y volvé a cargarlo.');
                }
                const result = await renderPage(source, rotation, 1.25);
                const tokens = text.items.filter(item => item.str?.trim()).map(item => {
                    const [x, y] = result.physical.convertToViewportPoint(item.transform[4], item.transform[5]);
                    return { x, y, text: item.str.trim(), width: Math.abs(item.width) * (result.physical.userUnit || 1) };
                });
                return { ...result, tokens };
            });
            if (revision !== tableRevision) {
                clearCanvas(page.canvas);
                return;
            }
            tablePage = page;
            tableCanvas.width = page.canvas.width;
            tableCanvas.height = page.canvas.height;
            byId('studioTableArea').hidden = false;
            drawSelection();
            tableStatus.textContent = `Página ${number}. Ajustá el rectángulo y extraé las filas.`;
        } catch (error) {
            if (revision === tableRevision) tableStatus.textContent = error.message;
        } finally { button.disabled = false; }
    });

    function position(event) {
        const rect = tableCanvas.getBoundingClientRect();
        const constrain = value => Math.max(0, Math.min(1, value));
        return [constrain((event.clientX - rect.left) / rect.width), constrain((event.clientY - rect.top) / rect.height)];
    }
    tableCanvas.addEventListener('pointerdown', event => {
        if (!tablePage || event.button !== 0) return;
        tableCanvas.setPointerCapture(event.pointerId);
        tableOrigin = position(event);
    });
    tableCanvas.addEventListener('pointerup', event => {
        if (!tableOrigin) return;
        const [x, y] = position(event);
        const [left, top] = tableOrigin;
        tableOrigin = null;
        const rect = [Math.min(x, left), Math.min(y, top), Math.abs(x - left), Math.abs(y - top)];
        if (rect[2] < 0.01 || rect[3] < 0.01) return;
        rect.forEach((value, index) => { tableFields[index].value = Math.round(value * 100); });
        drawSelection();
    });
    tableCanvas.addEventListener('pointercancel', () => { tableOrigin = null; });

    function textRows(tokens) {
        const rows = [];
        for (const token of tokens.sort((first, second) => first.y - second.y || first.x - second.x)) {
            const last = rows.at(-1);
            if (last && Math.abs(token.y - last.y) <= 3) last.tokens.push(token);
            else rows.push({ y: token.y, tokens: [token] });
        }
        return rows.map(row => row.tokens.sort((first, second) => first.x - second.x));
    }

    function inferCuts(rows) {
        const starts = [];
        for (const row of rows) {
            let right = -Infinity;
            for (const token of row) {
                if (token.x - right > 10) starts.push(token.x);
                right = Math.max(right, token.x + token.width);
            }
        }
        const anchors = [];
        for (const start of starts.sort((a, b) => a - b)) {
            const last = anchors.at(-1);
            if (last && start - last.x < 9) last.count++;
            else anchors.push({ x: start, count: 1 });
        }
        const leading = anchors.filter(anchor => anchor.count >= Math.max(1, Math.ceil(rows.length * 0.35)));
        return leading.slice(1, 30).map(anchor => anchor.x - 3);
    }

    function tableRows() {
        const { tokens, physical } = tablePage;
        const [x, y, width, height] = readArea();
        const left = x * physical.width, top = y * physical.height;
        const right = (x + width) * physical.width, bottom = (y + height) * physical.height;
        const rows = textRows(tokens.filter(token => token.x >= left - 0.5 && token.x < right && token.y >= top && token.y < bottom));
        if (!rows.length) throw new Error('La selección no incluye texto. Ampliá el rectángulo de la tabla.');
        if (rows.length > 200) throw new Error('La selección supera las 200 filas. Exportá la tabla en partes.');
        const raw = byId('studioTableCuts').value.trim();
        const manual = raw ? raw.split(/[\s,]+/).map(Number) : [];
        if (manual.some(value => !Number.isFinite(value) || value <= 0 || value >= 100) || manual.length > 29) {
            throw new Error('Ingresá hasta 29 cortes mayores que 0 y menores que 100, separados por comas.');
        }
        const cuts = manual.length
            ? [...new Set(manual)].sort((a, b) => a - b).map(value => left + (right - left) * value / 100)
            : inferCuts(rows);
        return rows.map(row => {
            const cells = Array.from({ length: cuts.length + 1 }, () => '');
            for (const token of row) {
                const cut = cuts.findIndex(x => token.x < x);
                const index = cut < 0 ? cuts.length : cut;
                cells[index] += (cells[index] ? ' ' : '') + token.text;
            }
            return cells;
        });
    }

    function alphabetColumn(index) {
        let column = '';
        for (let position = index + 1; position > 0; position = Math.floor((position - 1) / 26)) {
            column = String.fromCharCode(65 + (position - 1) % 26) + column;
        }
        return column;
    }

    function fillTable(rows) {
        tableGrid.replaceChildren();
        const header = tableGrid.createTHead().insertRow();
        header.append(document.createElement('th'));
        rows[0].forEach((_, index) => {
            const cell = document.createElement('th');
            cell.scope = 'col';
            cell.textContent = alphabetColumn(index);
            header.append(cell);
        });
        const body = tableGrid.createTBody();
        for (const [index, row] of rows.entries()) {
            const record = body.insertRow();
            const label = document.createElement('th');
            label.scope = 'row';
            label.textContent = index + 1;
            record.append(label);
            for (const [column, value] of row.entries()) {
                const input = document.createElement('input');
                input.className = 'input';
                input.value = value;
                input.setAttribute('aria-label', `Celda ${alphabetColumn(column)}${index + 1}`);
                record.insertCell().append(input);
            }
        }
    }

    byId('studioTableExtract').addEventListener('click', () => {
        if (!tablePage) return;
        byId('studioTableResult').hidden = true;
        try {
            const rows = tableRows();
            fillTable(rows);
            byId('studioTableResult').hidden = false;
            tableStatus.textContent = `${rows.length} filas · ${rows[0].length} columnas. Revisá y corregí las celdas antes de descargar.`;
        } catch (error) { tableStatus.textContent = error.message; }
    });

    function xmlText(value) {
        const safe = Array.from(value, character => {
            const code = character.codePointAt(0);
            return code < 32 && ![9, 10, 13].includes(code) || (code >= 0xd800 && code <= 0xdfff) ||
                code === 0xfffe || code === 0xffff ? '\uFFFD' : character;
        }).join('');
        return safe.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    async function makeWorkbook(rows) {
        const zip = new JSZip();
        const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
        const relNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
        const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
        zip.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
            <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
            <Default Extension="xml" ContentType="application/xml"/>
            <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
            <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
        </Types>`);
        zip.file('_rels/.rels', `<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${relNs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
        zip.file('xl/workbook.xml', `<workbook xmlns="${sheetNs}" xmlns:r="${relNs}"><sheets><sheet name="Tabla" sheetId="1" r:id="rId1"/></sheets></workbook>`);
        zip.file('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${relNs}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`);
        const data = rows.map((row, index) => {
            const cells = row.map((value, column) => `<c r="${alphabetColumn(column)}${index + 1}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`).join('');
            return `<row r="${index + 1}">${cells}</row>`;
        }).join('');
        zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${sheetNs}"><sheetData>${data}</sheetData></worksheet>`);
        return zip.generateAsync({ type: 'blob', compression: 'DEFLATE',
            mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }

    byId('studioTableSave').addEventListener('click', async event => {
        const control = event.currentTarget;
        const rows = [...tableGrid.tBodies[0].rows].map(row => [...row.querySelectorAll('input')].map(input => input.value));
        if (!rows.length) return;
        control.disabled = true;
        try {
            App.downloadBlob(await makeWorkbook(rows), pdfStudio.outputName('-tabla').replace(/\.pdf$/, '.xlsx'));
            tableStatus.textContent = 'Excel descargado.';
            App.stats.addActions();
        } catch (error) {
            tableStatus.textContent = error.message;
        } finally { control.disabled = false; }
    });
})();
