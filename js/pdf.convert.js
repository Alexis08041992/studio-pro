/* =====================================================
   STUDIO PRO — pdf.convert.js
   Herramientas de conversión:
   · Dividir / Extraer (rangos, bloques, ZIP)
   · PDF → Imágenes (JPG / PNG / WEBP + ZIP)
   · Imágenes → PDF (tamaño, orientación, margen, ZIP)
   ===================================================== */
'use strict';

const PDFConvert = {
    fromImages: [],   // {id, file, thumb}
    _imgSeq: 1,

    init() {
        /* ---------- DIVIDIR / EXTRAER ---------- */
        const rangeInput = document.getElementById('splitRange');
        rangeInput.addEventListener('input', () => this.updateSplitInfo());

        document.getElementById('btnSelOdd').addEventListener('click', () => {
            pdfStudio.selectWhere(n => n % 2 === 1);
            App.toast('Selección', 'Páginas impares seleccionadas', 'info');
        });
        document.getElementById('btnSelEven').addEventListener('click', () => {
            pdfStudio.selectWhere(n => n % 2 === 0);
            App.toast('Selección', 'Páginas pares seleccionadas', 'info');
        });

        document.getElementById('btnExtractPdf').addEventListener('click', () => this.extractRange(false));
        document.getElementById('btnExtractZip').addEventListener('click', () => this.extractRange(true));
        document.getElementById('btnSplitChunks').addEventListener('click', () => this.splitChunks());
        document.getElementById('btnSplitSingle').addEventListener('click', () => this.splitAll());

        /* ---------- PDF → IMÁGENES ---------- */
        document.getElementById('toImgFormat').addEventListener('change', () => {
            const fmt = document.getElementById('toImgFormat').value;
            document.getElementById('toImgQualityWrap').classList.toggle('hidden', fmt === 'image/png');
        });
        document.getElementById('toImgQuality').addEventListener('input', e => {
            document.getElementById('toImgQualityVal').textContent = e.target.value + '%';
        });
        document.getElementById('btnToImages').addEventListener('click', () => this.toImages());

        /* ---------- IMÁGENES → PDF ---------- */
        const imgInput = document.getElementById('fromImgInput');
        document.getElementById('fromDropZone').addEventListener('click', () => imgInput.click());
        imgInput.addEventListener('change', e => { this.addImageFiles(e.target.files); imgInput.value = ''; });

        const fdz = document.getElementById('fromDropZone');
        fdz.addEventListener('dragover', e => { e.preventDefault(); fdz.classList.add('dragover'); });
        fdz.addEventListener('dragleave', () => fdz.classList.remove('dragover'));
        fdz.addEventListener('drop', e => {
            e.preventDefault();
            fdz.classList.remove('dragover');
            this.addImageFiles(e.dataTransfer.files);
        });

        document.getElementById('fromClear').addEventListener('click', () => {
            this.fromImages = [];
            this.renderFromList();
        });

        document.getElementById('fromMargin').addEventListener('input', e => {
            document.getElementById('fromMarginVal').textContent = e.target.value + ' pt';
        });
        document.getElementById('fromQuality').addEventListener('input', e => {
            document.getElementById('fromQualityVal').textContent = e.target.value + '%';
        });

        document.querySelectorAll('#fromOutputSeg button').forEach(b => {
            b.addEventListener('click', () => {
                document.querySelectorAll('#fromOutputSeg button').forEach(x => x.classList.remove('active'));
                b.classList.add('active');
            });
        });

        document.getElementById('btnMakePdf').addEventListener('click', () => this.makePdf());
    },

    /* =====================================================
       DIVIDIR / EXTRAER
       ===================================================== */
    updateSplitInfo() {
        const idx = pdfStudio.parseRange(document.getElementById('splitRange').value);
        const info = document.getElementById('splitInfo');
        if (!pdfStudio.pages.length) info.textContent = 'Carga un PDF primero…';
        else if (!idx.length) info.textContent = 'Introduce un rango válido…';
        else info.textContent = `Se conservarán ${idx.length} de ${pdfStudio.pages.length} páginas.`;
    },

    async extractRange(asZip) {
        if (!pdfStudio.pages.length) return App.toast('Sin páginas', 'Carga un PDF primero', 'warning');
        const idx = pdfStudio.parseRange(document.getElementById('splitRange').value);
        if (!idx.length) return App.toast('Rango inválido', 'Escribe por ejemplo: 1-3, 5, 8-10', 'warning');
        const list = idx.map(i => pdfStudio.pages[i]);
        const name = pdfStudio.outputName('-extraido').replace(/\.pdf$/, '');

        if (!asZip) {
            await pdfStudio.exportPages(list, name + '.pdf');
            App.toast('Extracción lista', `${list.length} páginas en un PDF`, 'success');
        } else {
            const files = {};
            for (let i = 0; i < list.length; i++) {
                const bytes = await this.singlePageBytes(list[i]);
                files[`${name}_pag_${String(idx[i] + 1).padStart(2, '0')}.pdf`] = bytes;
            }
            await this.zipFiles(files, name + '.zip');
            App.toast('Extracción lista', `${list.length} PDFs en un ZIP`, 'success');
        }
        App.stats.addActions();
    },

    async splitChunks() {
        if (!pdfStudio.pages.length) return App.toast('Sin páginas', 'Carga un PDF primero', 'warning');
        const n = Math.max(1, parseInt(document.getElementById('splitEveryN').value) || 1);
        const name = pdfStudio.outputName('-dividido').replace(/\.pdf$/, '');
        const files = {};
        let part = 1;
        for (let i = 0; i < pdfStudio.pages.length; i += n) {
            const chunk = pdfStudio.pages.slice(i, i + n);
            const doc = await PDFLib.PDFDocument.create();
            for (const p of chunk) {
                const src = await PDFLib.PDFDocument.load(p.bytes, { ignoreEncryption: true });
                const [pg] = await doc.copyPages(src, [0]);
                pg.setRotation(PDFLib.degrees((pg.getRotation().angle + p.rotation) % 360));
                doc.addPage(pg);
            }
            files[`${name}_parte_${String(part++).padStart(2, '0')}.pdf`] = await doc.save();
        }
        await this.zipFiles(files, name + '.zip');
        App.stats.addActions();
        App.toast('División lista', `${part - 1} archivos generados`, 'success');
    },

    async splitAll() {
        if (!pdfStudio.pages.length) return App.toast('Sin páginas', 'Carga un PDF primero', 'warning');
        const name = pdfStudio.outputName().replace(/\.pdf$/, '');
        const files = {};
        for (let i = 0; i < pdfStudio.pages.length; i++) {
            files[`${name}_pag_${String(i + 1).padStart(3, '0')}.pdf`] = await this.singlePageBytes(pdfStudio.pages[i]);
        }
        await this.zipFiles(files, name + '-paginas.zip');
        App.stats.addActions();
        App.toast('División lista', `${pdfStudio.pages.length} PDFs individuales`, 'success');
    },

    async singlePageBytes(p) {
        const doc = await PDFLib.PDFDocument.create();
        const src = await PDFLib.PDFDocument.load(p.bytes, { ignoreEncryption: true });
        const [pg] = await doc.copyPages(src, [0]);
        pg.setRotation(PDFLib.degrees((pg.getRotation().angle + p.rotation) % 360));
        doc.addPage(pg);
        return await doc.save();
    },

    /* =====================================================
       PDF → IMÁGENES
       ===================================================== */
    async toImages() {
        if (!pdfStudio.pages.length) return App.toast('Sin páginas', 'Carga un PDF primero', 'warning');
        const fmt = document.getElementById('toImgFormat').value;
        const scale = parseFloat(document.getElementById('toImgDpi').value);
        const quality = parseInt(document.getElementById('toImgQuality').value) / 100;
        const ext = App.extFromMime(fmt);
        const name = pdfStudio.outputName().replace(/\.pdf$/, '');

        App.loading(true, 'Convirtiendo a imágenes…');
        const cache = new Map();
        try {
            // Cache de proxy pdf.js por origen
            const getProxy = async (source) => {
                if (!source) return null;
                if (!cache.has(source.buffer)) {
                    cache.set(source.buffer, await StudioPdf.open(source.buffer));
                }
                return cache.get(source.buffer);
            };

            const blobs = [];
            for (let i = 0; i < pdfStudio.pages.length; i++) {
                const p = pdfStudio.pages[i];
                App.loading(true, `Página ${i + 1} de ${pdfStudio.pages.length}…`);
                if (!p.source) {
                    // página en blanco
                    const c = document.createElement('canvas');
                    const doc = await PDFLib.PDFDocument.load(p.bytes);
                    const s = doc.getPage(0).getSize();
                    c.width = Math.round(s.width * scale); c.height = Math.round(s.height * scale);
                    const cx = c.getContext('2d');
                    cx.fillStyle = '#ffffff'; cx.fillRect(0, 0, c.width, c.height);
                    if (p.rotation) { /* rotar canvas */ }
                    blobs.push({ name: `${name}_pag_${String(i + 1).padStart(3, '0')}.${ext}`, blob: await this.canvasToBlob(c, fmt, quality) });
                    continue;
                }
                const proxy = await getProxy(p.source);
                const page = await proxy.getPage(p.pageIndex);
                const rotation = (page.rotate + p.rotation) % 360;
                const physical = page.getViewport({ scale: 1, rotation });
                const safeScale = Math.min(scale * 1.333, 5500 / Math.max(physical.width, physical.height), Math.sqrt(12000000 / (physical.width * physical.height)));
                const vp = page.getViewport({ scale: safeScale, rotation });
                const c = document.createElement('canvas');
                c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
                const ctx = c.getContext('2d');
                if (fmt === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height); }
                await StudioPdf.render(page, vp, c);
                blobs.push({ name: `${name}_pag_${String(i + 1).padStart(3, '0')}.${ext}`, blob: await this.canvasToBlob(c, fmt, quality) });
            }

            if (blobs.length === 1) {
                App.downloadBlob(blobs[0].blob, blobs[0].name);
            } else {
                const files = {};
                blobs.forEach(b => files[b.name] = b.blob);
                await this.zipFiles(files, name + '-imagenes.zip');
            }
            App.stats.addActions();
            App.toast('Conversión lista', `${blobs.length} imagen(es) generadas`, 'success');
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudieron convertir las páginas', 'error');
        } finally {
            await Promise.allSettled([...cache.values()].map(proxy => proxy.destroy()));
            App.loading(false);
        }
    },

    canvasToBlob(canvas, fmt, quality) {
        return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('toBlob failed')), fmt, fmt === 'image/png' ? undefined : quality));
    },

    /* =====================================================
       IMÁGENES → PDF
       ===================================================== */
    async addImageFiles(files) {
        const imgs = [...files].filter(f => f.type.startsWith('image/'));
        if (!imgs.length) return;
        App.loading(true, 'Procesando imágenes…');
        for (const file of imgs) {
            const thumb = await this.imageThumb(file);
            this.fromImages.push({ id: 'i' + (this._imgSeq++), file, thumb });
        }
        App.loading(false);
        this.renderFromList();
        App.toast('Imágenes añadidas', `${imgs.length} archivo(s)`, 'success');
        App.stats.addFiles(imgs.length);
    },

    async imageThumb(file) {
        return new Promise(res => {
            const img = new Image();
            img.onload = () => {
                const c = document.createElement('canvas');
                const s = Math.min(1, 88 / Math.max(img.width, img.height));
                c.width = Math.max(1, Math.round(img.width * s));
                c.height = Math.max(1, Math.round(img.height * s));
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(img.src);
                res(c.toDataURL());
            };
            img.src = URL.createObjectURL(file);
        });
    },

    renderFromList() {
        const list = document.getElementById('fromList');
        document.getElementById('fromCount').textContent = this.fromImages.length;
        list.innerHTML = '';
        if (!this.fromImages.length) {
            list.innerHTML = '<p class="hint center" style="padding:10px">Aún no hay imágenes. Añádelas para crear tu PDF.</p>';
            return;
        }
        this.fromImages.forEach((it, i) => {
            const el = document.createElement('div');
            el.className = 'from-img-item';
            el.draggable = true;
            el.dataset.idx = i;
            el.innerHTML = `
                <svg class="ico fi-grip"><use href="#i-grip"/></svg>
                <img src="${it.thumb}" alt="">
                <div class="fi-info">
                    <div class="fi-name"></div>
                    <div class="fi-sub">${App.fmtSize(it.file.size)}</div>
                </div>
                <button class="fi-x" title="Quitar"><svg class="ico xs"><use href="#i-x"/></svg></button>`;
            el.querySelector('.fi-x').addEventListener('click', () => {
                this.fromImages.splice(i, 1);
                this.renderFromList();
            });
            el.addEventListener('dragstart', e => {
                e.dataTransfer.setData('text/plain', String(i));
                e.dataTransfer.effectAllowed = 'move';
                el.classList.add('dragging');
            });
            el.addEventListener('dragend', () => {
                el.classList.remove('dragging');
                list.querySelectorAll('.from-img-item').forEach(x => x.classList.remove('drop-before', 'drop-after'));
            });
            el.addEventListener('dragover', e => {
                e.preventDefault();
                list.querySelectorAll('.from-img-item').forEach(x => x.classList.remove('drop-before', 'drop-after'));
                const rect = el.getBoundingClientRect();
                el.classList.add((e.clientY - rect.top) < rect.height / 2 ? 'drop-before' : 'drop-after');
            });
            el.addEventListener('drop', e => {
                e.preventDefault();
                const from = parseInt(e.dataTransfer.getData('text/plain'));
                const rect = el.getBoundingClientRect();
                const before = (e.clientY - rect.top) < rect.height / 2;
                if (from === i) return;
                const [item] = this.fromImages.splice(from, 1);
                let target = i;
                if (from < i) target--;
                this.fromImages.splice(before ? target : target + 1, 0, item);
                this.renderFromList();
            });
            el.querySelector('.fi-name').textContent = it.file.name;
            list.appendChild(el);
        });
    },

    async makePdf() {
        if (!this.fromImages.length) return App.toast('Sin imágenes', 'Añade imágenes primero', 'warning');
        const output = document.querySelector('#fromOutputSeg button.active').dataset.out;
        const name = pdfStudio.outputName().replace(/\.pdf$/, '');

        App.loading(true, 'Creando PDF…');
        try {
            if (output === 'single') {
                const bytes = await this.imagesToPdfBytes(this.fromImages.map(x => x.file));
                App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name + '.pdf');
                App.toast('PDF creado', `${this.fromImages.length} página(s)`, 'success');
            } else {
                const files = {};
                for (let i = 0; i < this.fromImages.length; i++) {
                    const f = this.fromImages[i].file;
                    const bytes = await this.imagesToPdfBytes([f]);
                    files[`${App.baseName(f.name) || 'imagen_' + (i + 1)}.pdf`] = bytes;
                }
                await this.zipFiles(files, name + '-pdfs.zip');
                App.toast('PDFs creados', `${this.fromImages.length} archivos en ZIP`, 'success');
            }
            App.stats.addActions();
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo crear el PDF', 'error');
        } finally {
            App.loading(false);
        }
    },

    async imagesToPdfBytes(files) {
        const pageSize = document.getElementById('fromPageSize').value;
        const orient = document.getElementById('fromOrient').value;
        const margin = parseInt(document.getElementById('fromMargin').value);
        const quality = parseInt(document.getElementById('fromQuality').value) / 100;

        const SIZES = { a4: [595.28, 841.89], letter: [612, 792] };
        const doc = await PDFLib.PDFDocument.create();

        for (const file of files) {
            const img = await this.loadImageElement(file);
            // JPEG bytes (fondo blanco para transparencias)
            const c = document.createElement('canvas');
            c.width = img.naturalWidth; c.height = img.naturalHeight;
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.drawImage(img, 0, 0);
            const jpgBytes = new Uint8Array(await (await this.canvasToBlob(c, 'image/jpeg', quality)).arrayBuffer());
            const embedded = await doc.embedJpg(jpgBytes);

            if (pageSize === 'auto') {
                const w = embedded.width + margin * 2;
                const h = embedded.height + margin * 2;
                const page = doc.addPage([w, h]);
                page.drawImage(embedded, { x: margin, y: margin, width: embedded.width, height: embedded.height });
            } else {
                let [pw, ph] = SIZES[pageSize];
                const isLandscape = orient === 'landscape' || (orient === 'auto' && embedded.width > embedded.height);
                if (isLandscape) [pw, ph] = [ph, pw];
                const page = doc.addPage([pw, ph]);
                const availW = pw - margin * 2, availH = ph - margin * 2;
                const fit = Math.min(availW / embedded.width, availH / embedded.height, 1);
                const w = embedded.width * fit, h = embedded.height * fit;
                page.drawImage(embedded, {
                    x: (pw - w) / 2,
                    y: (ph - h) / 2,
                    width: w,
                    height: h
                });
            }
            URL.revokeObjectURL(img.src);
        }
        return await doc.save();
    },

    loadImageElement(file) {
        return new Promise((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = () => rej(new Error('No se pudo cargar ' + file.name));
            img.src = URL.createObjectURL(file);
        });
    },

    /* =====================================================
       UTILIDADES
       ===================================================== */
    async zipFiles(filesMap, zipName) {
        const zip = new JSZip();
        for (const [fname, data] of Object.entries(filesMap)) {
            zip.file(fname, data);
        }
        const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
        App.downloadBlob(blob, zipName);
    }
};

window.PDFConvert = PDFConvert;
