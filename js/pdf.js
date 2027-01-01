/* =====================================================
   STUDIO PRO — pdf.js
   PDF Studio núcleo: carga de PDFs página a página,
   organización (arrastrar, rotar, duplicar, borrar,
   seleccionar), página en blanco y guardado
   (original vectorial / comprimido).
   Herramientas extra en pdf.convert.js y pdf.annotate.js
   ===================================================== */
'use strict';

const pdfStudio = {
    pages: [],          // {id, bytes, rotation, thumb, pageIndex, fileName, fileSize, selected, source}
    saveMode: 'original',
    activeTab: 'organize',
    _pageSeq: 1,
    _thumbQueue: new Map(),
    _drawingThumbs: false,
    _loading: false,

    /* ================= INIT ================= */
    init() {
        const input = document.getElementById('pdfInput');
        document.getElementById('btnLoadPdf').addEventListener('click', () => input.click());
        input.addEventListener('change', () => {
            const files = [...input.files];
            input.value = '';
            void this.load(files);
        });

        document.getElementById('btnLoadImgs').addEventListener('click', () => {
            this.switchTab('fromimg');
            document.getElementById('fromImgInput').click();
        });

        // Modo de guardado
        document.querySelectorAll('#saveModeSeg button').forEach(b => {
            b.addEventListener('click', () => {
                document.querySelectorAll('#saveModeSeg button').forEach(x => x.classList.remove('active'));
                b.classList.add('active');
                this.saveMode = b.dataset.mode;
                document.getElementById('compressOpts').classList.toggle('hidden', this.saveMode !== 'compress');
            });
        });

        document.getElementById('compressQuality').addEventListener('input', e => {
            document.getElementById('qualityLabel').textContent = e.target.value + '%';
        });
        document.getElementById('compressScale').addEventListener('input', e => {
            document.getElementById('scaleLabel').textContent = parseFloat(e.target.value) + '×';
        });

        document.getElementById('btnSelAll').addEventListener('click', () => this.selectAll());
        document.getElementById('btnClearPdf').addEventListener('click', () => this.clearAll());
        document.getElementById('btnSavePdf').addEventListener('click', () => this.save());

        // Metadatos (título / autor)
        document.getElementById('btnMeta').addEventListener('click', () =>
            document.getElementById('metaOpts').classList.toggle('hidden'));

        // Pestañas
        document.querySelectorAll('#pdfTabs .ptab').forEach(b => {
            b.addEventListener('click', () => this.switchTab(b.dataset.ptab));
        });

        // Barra de selección
        document.getElementById('btnRotSel').addEventListener('click', () => this.rotateSelected());
        document.getElementById('btnDupSel').addEventListener('click', () => this.duplicateSelected());
        document.getElementById('btnExtractSel').addEventListener('click', () => this.extractSelected());
        document.getElementById('btnDelSel').addEventListener('click', () => this.deleteSelected());

        // Drop zone
        const drop = document.getElementById('pdfDropZone');
        drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('dragover'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
        drop.addEventListener('drop', e => {
            e.preventDefault();
            drop.classList.remove('dragover');
            const pdfs = [...e.dataTransfer.files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
            if (pdfs.length) this.load(pdfs);
        });

        if (window.PDFConvert) PDFConvert.init();
        if (window.PDFAnnotate) PDFAnnotate.init();

        this.updateToolbar();
    },

    switchTab(tab) {
        this.activeTab = tab;
        document.querySelectorAll('#pdfTabs .ptab').forEach(b => {
            const selected = b.dataset.ptab === tab;
            b.classList.toggle('active', selected);
            b.setAttribute('aria-pressed', String(selected));
        });
        document.querySelectorAll('.ptab-pane').forEach(p => p.classList.toggle('active', p.id === 'ptab-' + tab));
        document.dispatchEvent(new Event('studio:pdftab'));
    },

    /* ================= CARGA ================= */
    async load(files) {
        if (!files || !files.length || this._loading) return;
        this._loading = true;
        App.loading(true, 'Leyendo PDF…');
        const pending = [];
        let totalBytes = [...new Set(this.pages.map(page => page.source))].reduce((sum, source) => sum + (source?.size || 0), 0);
        try {
            for (const file of files) {
                if (!(file.type === 'application/pdf' || /\.pdf$/i.test(file.name))) continue;
                totalBytes += file.size;
                if (totalBytes > 100 * 1024 * 1024) throw new Error('La mesa admite hasta 100 MB de archivos de origen.');
                const buffer = await file.arrayBuffer();

                const libDoc = await PDFLib.PDFDocument.load(buffer);
                const count = libDoc.getPageCount();
                if (this.pages.length + pending.length + count > 200) throw new Error('La mesa admite hasta 200 páginas.');

                const source = { buffer, fileName: file.name, size: file.size, pageCount: count };
                for (let i = 0; i < count; i++) {
                    const tmp = await PDFLib.PDFDocument.create();
                    const [copied] = await tmp.copyPages(libDoc, [i]);
                    tmp.addPage(copied);
                    pending.push({
                        id: 'p' + (this._pageSeq++),
                        bytes: await tmp.save(),
                        rotation: 0,
                        pageIndex: i + 1,
                        fileName: file.name,
                        fileSize: file.size,
                        selected: false,
                        source
                    });
                }
            }
            this.pages.push(...pending);
            App.stats.addFiles(new Set(pending.map(page => page.source)).size);
            this.render();
            App.toast('PDF cargado', `${this.pages.length} páginas en total`, 'success');
        } catch (err) {
            console.error(err);
            App.toast('No se añadió el lote', err.message || 'No se pudo leer el PDF.', 'error');
        } finally {
            this._loading = false;
            App.loading(false);
        }
    },

    /* ================= RENDER ================= */
    async drawThumbnails() {
        if (this._drawingThumbs) return;
        this._drawingThumbs = true;
        try {
            for (const [item, image] of this._thumbQueue) {
                this._thumbQueue.delete(item);
                if (!image.isConnected) continue;
                if (!item.thumb) {
                    try {
                        const pdf = await StudioPdf.open(item.bytes);
                        try {
                            const page = await pdf.getPage(1);
                            const base = page.getViewport({ scale: 1 });
                            const viewport = page.getViewport({ scale: Math.min(0.5, 320 / Math.max(base.width, base.height)) });
                            const canvas = document.createElement('canvas');
                            canvas.width = Math.ceil(viewport.width);
                            canvas.height = Math.ceil(viewport.height);
                            await StudioPdf.render(page, viewport, canvas);
                            item.thumb = canvas.toDataURL('image/jpeg', 0.75);
                        } finally { await pdf.destroy(); }
                    } catch (error) {
                        console.warn('No se pudo generar una miniatura PDF.', error);
                        image.alt += ' · Sin miniatura';
                        continue;
                    }
                }
                image.src = item.thumb;
            }
        } finally { this._drawingThumbs = false; }
    },

    render() {
        const grid = document.getElementById('pdfGrid');
        document.dispatchEvent(new Event('studio:pdfchange'));
        this._thumbObserver?.disconnect();
        this._thumbQueue.clear();
        grid.innerHTML = '';
        const counter = document.getElementById('pdfPageCount');
        counter.textContent = this.pages.length;
        counter.nextElementSibling.textContent = this.pages.length === 1 ? 'página' : 'páginas';
        document.getElementById('pdfTotalSize').textContent = this.pages.length
            ? App.fmtSize([...new Set(this.pages.map(p => p.source).filter(Boolean))].reduce((a, s) => a + s.size, 0))
            : '0 MB';

        document.getElementById('pdfEmptyState').style.display = this.pages.length ? 'none' : 'flex';
        this.updateToolbar();
        this.updateSelectionBar();

        if (!this.pages.length) return;

        const frag = document.createDocumentFragment();
        const thumbnailPages = new Map();
        const observer = new IntersectionObserver(entries => {
            for (const { isIntersecting, target } of entries) {
                if (!isIntersecting || !target.isConnected) continue;
                observer.unobserve(target);
                this._thumbQueue.set(thumbnailPages.get(target), target);
            }
            void this.drawThumbnails();
        }, { rootMargin: '140px' });
        this._thumbObserver = observer;
        this.pages.forEach((p, i) => {
            const card = document.createElement('div');
            card.className = 'page-card' + (p.selected ? ' selected' : '') + (p.rotation ? ' rotated' : '');
            card.draggable = true;
            card.dataset.id = p.id;

            card.innerHTML = `
                <div class="pc-surface">
                    <img alt="Página ${i + 1}" style="transform:rotate(${p.rotation}deg)">
                    <span class="pc-index">${i + 1}</span>
                    <button class="mobile-only page-tools" aria-label="Acciones de página ${i + 1}" aria-haspopup="dialog"><span>•••</span></button>
                    <span class="pc-rot"><svg class="ico xs"><use href="#i-rot-cw"/></svg>${p.rotation}°</span>
                    <button class="pc-check" title="Seleccionar"><svg class="ico xs"><use href="#i-check"/></svg></button>
                    <div class="pc-file"><svg class="ico xs" style="vertical-align:-2px"><use href="#i-pdf"/></svg><span></span></div>
                    <div class="pc-actions">
                        <span class="pc-meta"></span>
                        <div class="row">
                            <button class="pc-btn" data-act="left" title="Mover a la izquierda"><svg class="ico"><use href="#i-chev-l"/></svg></button>
                            <button class="pc-btn" data-act="right" title="Mover a la derecha"><svg class="ico"><use href="#i-chev-r"/></svg></button>
                        </div>
                        <div class="row">
                            <button class="pc-btn" data-act="preview" title="Ampliar página"><svg class="ico"><use href="#i-eye"/></svg></button>
                            <button class="pc-btn blue" data-act="rotate" title="Rotar 90°"><svg class="ico"><use href="#i-rot-cw"/></svg></button>
                            <button class="pc-btn" data-act="dup" title="Duplicar"><svg class="ico"><use href="#i-copy"/></svg></button>
                            <button class="pc-btn red" data-act="del" title="Eliminar"><svg class="ico"><use href="#i-trash"/></svg></button>
                        </div>
                    </div>
                </div>`;

            card.querySelector('.pc-file span').textContent = ` ${p.fileName} · pág. ${p.pageIndex}`;
            card.querySelector('.pc-meta').textContent = p.fileName;
            const check = card.querySelector('.pc-check');
            check.setAttribute('aria-label', `Seleccionar página ${i + 1}`);
            check.setAttribute('aria-pressed', String(p.selected));

            const image = card.querySelector('.pc-surface img');
            if (p.thumb) image.src = p.thumb;
            else thumbnailPages.set(image, p);
            image.addEventListener('dblclick', e => {
                e.stopPropagation();
                this.previewPage(i);
            });

            // Selección
            card.querySelector('.pc-check').addEventListener('click', e => {
                e.stopPropagation();
                this.toggleSelect(p.id);
                grid.querySelector(`[data-id="${p.id}"] .pc-check`)?.focus({ preventScroll: true });
            });

            // Acciones
            card.querySelectorAll('[data-act]').forEach(btn => {
                btn.addEventListener('click', e => {
                    e.stopPropagation();
                    const act = btn.dataset.act;
                    if (act === 'left' || act === 'right') {
                        this.move(i, act === 'left' ? -1 : 1);
                        grid.querySelector(`[data-id="${p.id}"] [data-act="${act}"]`)?.focus();
                    }
                    if (act === 'preview') this.previewPage(i);
                    if (act === 'rotate') { p.rotation = (p.rotation + 90) % 360; this.render(); App.stats.addActions(); }
                    if (act === 'dup') this.duplicate(i);
                    if (act === 'del') this.removeAt(i);
                });
            });

            // Drag & drop
            card.addEventListener('dragstart', e => {
                e.dataTransfer.setData('text/plain', String(i));
                e.dataTransfer.effectAllowed = 'move';
                card.classList.add('dragging');
            });
            card.addEventListener('dragend', () => {
                card.classList.remove('dragging');
                grid.querySelectorAll('.page-card').forEach(c => c.classList.remove('drop-before', 'drop-after'));
            });
            card.addEventListener('dragover', e => {
                e.preventDefault();
                grid.querySelectorAll('.page-card').forEach(c => c.classList.remove('drop-before', 'drop-after'));
                const rect = card.getBoundingClientRect();
                const before = (e.clientX - rect.left) < rect.width / 2;
                card.classList.add(before ? 'drop-before' : 'drop-after');
            });
            card.addEventListener('dragleave', () => card.classList.remove('drop-before', 'drop-after'));
            card.addEventListener('drop', e => {
                e.preventDefault();
                const from = parseInt(e.dataTransfer.getData('text/plain'));
                const rect = card.getBoundingClientRect();
                const before = (e.clientX - rect.left) < rect.width / 2;
                this.reorder(from, i, before);
            });

            frag.appendChild(card);
        });
        grid.appendChild(frag);
        for (const image of thumbnailPages.keys()) observer.observe(image);
    },

    updateToolbar() {
        document.getElementById('btnSavePdf').disabled = !this.pages.length;
        document.getElementById('btnSelAll').disabled = !this.pages.length;
        document.getElementById('btnClearPdf').disabled = !this.pages.length;
    },

    updateSelectionBar() {
        const n = this.pages.filter(p => p.selected).length;
        const bar = document.getElementById('selectionBar');
        bar.classList.toggle('hidden', n === 0);
        const selectedCount = document.getElementById('selCount');
        selectedCount.textContent = n;
        document.getElementById('selLabel').textContent = n === 1 ? 'página seleccionada' : 'páginas seleccionadas';
    },

    /* ================= SELECCIÓN ================= */
    toggleSelect(id) {
        const p = this.pages.find(x => x.id === id);
        if (p) p.selected = !p.selected;
        this.render();
    },

    selectAll() {
        const all = this.pages.length && this.pages.every(p => p.selected);
        this.pages.forEach(p => p.selected = !all);
        this.render();
    },

    selectWhere(fn) {
        this.pages.forEach((p, i) => p.selected = fn(i + 1, p));
        this.render();
    },

    selectedPages() {
        return this.pages.filter(p => p.selected);
    },

    async rotateSelected() {
        const sel = this.selectedPages();
        if (!sel.length) return;
        sel.forEach(p => p.rotation = (p.rotation + 90) % 360);
        this.render();
        App.stats.addActions();
    },

    async duplicateSelected() {
        const sel = this.selectedPages();
        if (!sel.length) return;
        const result = [];
        for (const p of this.pages) {
            result.push(p);
            if (p.selected) result.push(await this.clonePage(p));
        }
        this.pages = result;
        this.render();
        App.stats.addActions();
        App.toast('Páginas duplicadas', `${sel.length} página(s)`, 'success');
    },

    async deleteSelected() {
        const n = this.selectedPages().length;
        if (!n) return;
        const ok = await Modal.confirm('Eliminar páginas', `¿Eliminar ${n} página(s) seleccionada(s)?`, 'Eliminar');
        if (!ok) return;
        this.pages = this.pages.filter(p => !p.selected);
        this.render();
        App.stats.addActions();
    },

    async extractSelected() {
        const sel = this.selectedPages();
        if (!sel.length) return;
        await this.exportPages(sel, App.baseName(document.getElementById('pdfName').value || 'seleccion') + '-extraido.pdf');
        App.toast('Páginas extraídas', `${sel.length} página(s) exportadas`, 'success');
    },

    /* ================= OPERACIONES ================= */
    async clonePage(p) {
        const doc = await PDFLib.PDFDocument.create();
        const [copied] = await doc.copyPages(await PDFLib.PDFDocument.load(p.bytes), [0]);
        doc.addPage(copied);
        return {
            ...p,
            id: 'p' + (this._pageSeq++),
            bytes: await doc.save(),
            selected: false
        };
    },

    reorder(from, to, before) {
        if (!Number.isInteger(from) || from < 0 || from >= this.pages.length || from === to) return;
        const [item] = this.pages.splice(from, 1);
        let target = to;
        if (from < to) target--;
        this.pages.splice(before ? target : target + 1, 0, item);
        this.render();
        App.stats.addActions();
    },

    move(i, dir) {
        const n = i + dir;
        if (n < 0 || n >= this.pages.length) return;
        [this.pages[i], this.pages[n]] = [this.pages[n], this.pages[i]];
        this.render();
    },

    async duplicate(i) {
        const clone = await this.clonePage(this.pages[i]);
        this.pages.splice(i + 1, 0, clone);
        this.render();
        App.stats.addActions();
    },

    async removeAt(i) {
        const ok = await Modal.confirm('Eliminar página', '¿Eliminar esta página del documento?', 'Eliminar');
        if (!ok) return;
        this.pages.splice(i, 1);
        this.render();
    },

    async insertBlank(afterIndex = this.pages.length - 1) {
        let size = [595.28, 841.89]; // A4 por defecto
        if (this.pages[afterIndex]) {
            const doc = await PDFLib.PDFDocument.load(this.pages[afterIndex].bytes);
            const s = doc.getPage(0).getSize();
            size = [s.width, s.height];
        }
        const doc = await PDFLib.PDFDocument.create();
        doc.addPage(size);
        const blank = {
            id: 'p' + (this._pageSeq++),
            bytes: await doc.save(),
            rotation: 0,
            thumb: this.blankThumb(size),
            pageIndex: 0,
            fileName: '(página en blanco)',
            fileSize: 0,
            selected: false,
            source: null
        };
        this.pages.splice(afterIndex + 1, 0, blank);
        this.render();
        App.stats.addActions();
        App.toast('Página en blanco añadida', '', 'success');
    },

    blankThumb(size) {
        const c = document.createElement('canvas');
        const scale = 300 / Math.max(size[0], size[1]);
        c.width = Math.round(size[0] * scale);
        c.height = Math.round(size[1] * scale);
        return c.toDataURL();
    },

    async clearAll() {
        if (!this.pages.length) return;
        const ok = await Modal.confirm('Vaciar todo', `¿Eliminar las ${this.pages.length} páginas cargadas?`, 'Vaciar');
        if (!ok) return;
        this.pages = [];
        this.render();
    },

    /* ================= RANGOS ================= */
    parseRange(str) {
        const res = [];
        if (!str || !str.trim()) return res;
        const max = this.pages.length;
        for (const token of str.split(',')) {
            const t = token.trim();
            if (!t) continue;
            const m = t.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
            if (!m) continue;
            const a = parseInt(m[1]);
            const b = m[2] ? parseInt(m[2]) : a;
            const lo = Math.max(1, Math.min(a, b));
            const hi = Math.min(max, Math.max(a, b));
            for (let i = lo; i <= hi; i++) if (!res.includes(i - 1)) res.push(i - 1);
        }
        return res.sort((x, y) => x - y);
    },

    /* ================= METADATOS ================= */
    applyMetadata(doc) {
        try {
            const t = document.getElementById('pdfMetaTitle').value.trim();
            const a = document.getElementById('pdfMetaAuthor').value.trim();
            if (t) doc.setTitle(t);
            if (a) doc.setAuthor(a);
            doc.setProducer('Studio PRO');
            doc.setCreator('Studio PRO');
        } catch (e) { /* campos no disponibles en este contexto */ }
    },

    /* ================= GUARDADO ================= */
    outputName(suffix = '') {
        const raw = document.getElementById('pdfName').value.trim() || 'documento';
        return App.baseName(raw) + suffix + '.pdf';
    },

    async save() {
        if (!this.pages.length) return;
        if (this.saveMode === 'compress') await this.saveCompressed();
        else await this.saveOriginal();
    },

    async saveOriginal() {
        App.loading(true, 'Generando PDF…');
        try {
            const doc = await PDFLib.PDFDocument.create();
            for (const p of this.pages) {
                const src = await PDFLib.PDFDocument.load(p.bytes, { ignoreEncryption: true });
                const [pg] = await doc.copyPages(src, [0]);
                pg.setRotation(PDFLib.degrees((pg.getRotation().angle + p.rotation) % 360));
                doc.addPage(pg);
            }
            this.applyMetadata(doc);
            const bytes = await doc.save();
            App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), this.outputName());
            App.stats.addActions();
            App.toast('PDF guardado', `${this.pages.length} páginas · calidad original`, 'success');
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo generar el PDF', 'error');
        } finally {
            App.loading(false);
        }
    },

    async saveCompressed() {
        App.loading(true, 'Preparando versión como imágenes…');
        try {
            const quality = Number(document.getElementById('compressQuality').value) / 100;
            const scale = Number(document.getElementById('compressScale').value) * 1.333;
            const raster = await PDFLib.PDFDocument.create();
            const vector = await PDFLib.PDFDocument.create();
            for (const p of this.pages) {
                const original = await PDFLib.PDFDocument.load(p.bytes);
                const [copy] = await vector.copyPages(original, [0]);
                copy.setRotation(PDFLib.degrees((copy.getRotation().angle + p.rotation) % 360));
                vector.addPage(copy);
                if (!p.source) {
                    const [blank] = await raster.copyPages(vector, [vector.getPageCount() - 1]);
                    raster.addPage(blank);
                    continue;
                }
                const proxy = await StudioPdf.open(p.bytes);
                try {
                    const page = await proxy.getPage(1);
                    const rotation = (page.rotate + p.rotation + 360) % 360;
                    const physical = page.getViewport({ scale: 1, rotation });
                    const renderScale = Math.min(scale, Math.sqrt(12000000 / (physical.width * physical.height)));
                    const view = page.getViewport({ scale: renderScale, rotation });
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.ceil(view.width);
                    canvas.height = Math.ceil(view.height);
                    await StudioPdf.render(page, view, canvas);
                    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
                    if (!jpeg) throw new Error('No se pudo dibujar la página.');
                    const image = await raster.embedJpg(await jpeg.arrayBuffer());
                    const output = raster.addPage([physical.width, physical.height]);
                    output.drawImage(image, { x: 0, y: 0, width: physical.width, height: physical.height });
                    canvas.width = canvas.height = 0;
                } finally {
                    await proxy.destroy();
                }
            }
            this.applyMetadata(raster);
            this.applyMetadata(vector);
            const bytes = await raster.save();
            const baseline = await vector.save();
            App.loading(false);
            const percentage = Math.round(Math.abs(bytes.length - baseline.length) / baseline.length * 100);
            const change = bytes.length < baseline.length ? `${percentage}% menos`
                : bytes.length > baseline.length ? `${percentage}% más` : 'mismo peso';
            const accept = await Modal.confirm('Revisar peso de salida',
                `${App.fmtSize(baseline.length)} conservando texto → ${App.fmtSize(bytes.length)} como imágenes (${change}). El texto dejará de ser seleccionable.`,
                'Descargar como imágenes');
            if (!accept) return;
            App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), this.outputName('-raster'));
            App.stats.addActions();
            App.toast('PDF descargado', `Salida raster: ${App.fmtSize(bytes.length)}`, 'success');
        } catch (err) {
            App.toast('No se pudo preparar el PDF', err.message, 'error');
        } finally {
            App.loading(false);
        }
    },

    /** Exporta una lista de páginas (del estado actual) como PDF nuevo */
    async exportPages(list, filename) {
        App.loading(true, 'Generando PDF…');
        try {
            const doc = await PDFLib.PDFDocument.create();
            for (const p of list) {
                const src = await PDFLib.PDFDocument.load(p.bytes, { ignoreEncryption: true });
                const [pg] = await doc.copyPages(src, [0]);
                pg.setRotation(PDFLib.degrees((pg.getRotation().angle + p.rotation) % 360));
                doc.addPage(pg);
            }
            this.applyMetadata(doc);
            const bytes = await doc.save();
            App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), filename);
            App.stats.addActions();
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo generar el PDF', 'error');
        } finally {
            App.loading(false);
        }
    },

    /* ================= VISTA PREVIA AMPLIADA ================= */
    async previewPage(i) {
        const p = this.pages[i];
        if (!p) return;
        App.loading(true, 'Generando vista previa…');
        try {
            let src;
            if (p.source) {
                const proxy = await StudioPdf.open(p.bytes);
                try {
                    const page = await proxy.getPage(1);
                    const rot = (page.rotate + p.rotation) % 360;
                    const vp1 = page.getViewport({ scale: 1, rotation: rot });
                    const maxW = Math.min(window.innerWidth * 0.82, 950);
                    const maxH = window.innerHeight * 0.74;
                    const scale = Math.min(maxW / vp1.width, maxH / vp1.height);
                    const vp = page.getViewport({ scale, rotation: rot });
                    const c = document.createElement('canvas');
                    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
                    await StudioPdf.render(page, vp, c);
                    src = c.toDataURL('image/jpeg', 0.9);
                } finally { await proxy.destroy(); }
            } else {
                src = p.thumb; // página en blanco
            }
            this.showLightbox(src, i);
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo generar la vista previa', 'error');
        } finally {
            App.loading(false);
        }
    },

    showLightbox(src, i) {
        let lb = document.getElementById('pdfLightbox');
        if (!lb) {
            lb = document.createElement('div');
            lb.id = 'pdfLightbox';
            lb.innerHTML = `
                <button class="lb-close" title="Cerrar (Esc)"><svg class="ico"><use href="#i-x"/></svg></button>
                <button class="lb-nav lb-prev" title="Anterior (←)"><svg class="ico"><use href="#i-chev-l"/></svg></button>
                <div class="lb-body">
                    <img alt="Vista previa de la página" draggable="false">
                    <p class="lb-caption mono"></p>
                </div>
                <button class="lb-nav lb-next" title="Siguiente (→)"><svg class="ico"><use href="#i-chev-r"/></svg></button>`;
            document.body.appendChild(lb);
            lb.querySelector('.lb-close').addEventListener('click', () => this.hideLightbox());
            lb.querySelector('.lb-prev').addEventListener('click', () => this.lbGo(-1));
            lb.querySelector('.lb-next').addEventListener('click', () => this.lbGo(1));
            lb.addEventListener('click', e => { if (e.target === lb) this.hideLightbox(); });
            this._lbEsc = e => {
                if (!document.getElementById('pdfLightbox')) return;
                if (e.key === 'Escape') this.hideLightbox();
                if (e.key === 'ArrowLeft') this.lbGo(-1);
                if (e.key === 'ArrowRight') this.lbGo(1);
            };
            window.addEventListener('keydown', this._lbEsc);
        }
        this._lbIndex = i;
        lb.querySelector('img').src = src;
        lb.querySelector('.lb-caption').textContent = `Página ${i + 1} de ${this.pages.length} · ${this.pages[i].fileName}`;
        lb.classList.add('open');
    },

    lbGo(dir) {
        const n = this.pages.length;
        if (!n) return;
        this.previewPage((this._lbIndex + dir + n) % n);
    },

    hideLightbox() {
        const lb = document.getElementById('pdfLightbox');
        if (!lb) return;
        window.removeEventListener('keydown', this._lbEsc);
        lb.remove();
    }
};

window.pdfStudio = pdfStudio;
