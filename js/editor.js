/* =====================================================
   STUDIO PRO — editor.js
   Editor Pro: carga, recorte (Cropper.js), filtros con
   presets, rotación, historia (undo/redo) y exportación
   PNG / JPG / WEBP / ICO con acabados.
   Las herramientas de anotación y borrado se añaden en
   editor.annotate.js y editor.erase.js (mixin).
   ===================================================== */
'use strict';

const imgEditor = {
    cropper: null,
    img: null,               // <img> del workspace
    baseBlob: null,          // imagen actual (blob) = estado del lienzo
    originalBlob: null,      // imagen original para "comparar"
    currentFile: null,
    filters: { brightness: 100, contrast: 100, saturate: 100, blur: 0, hue: 0, gray: 0, sepia: 0, invert: 0, sharp: 0, vignette: 0 },
    history: [],
    hIndex: -1,
    maxHistory: 14,
    cropCircle: false,
    aspectLinked: true,
    annotations: [],         // dibujos/textos pendientes (gestionado por annotate)
    compareOn: false,

    DEFAULT_FILTERS() { return { brightness: 100, contrast: 100, saturate: 100, blur: 0, hue: 0, gray: 0, sepia: 0, invert: 0, sharp: 0, vignette: 0 }; },

    /* ================= INIT ================= */
    init() {
        this.img = document.getElementById('editorImage');
        const dropZone = document.getElementById('editorDropZone');
        const input = document.getElementById('imgInput');

        document.getElementById('btnOpenEmpty').addEventListener('click', e => { e.stopPropagation(); input.click(); });
        document.getElementById('btnOpenImg').addEventListener('click', () => input.click());
        input.addEventListener('change', e => { if (e.target.files[0]) this.loadFile(e.target.files[0]); input.value = ''; });

        dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
        dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
        dropZone.addEventListener('drop', e => {
            e.preventDefault();
            dropZone.classList.remove('dragover');
            const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
            if (f) this.loadFile(f);
        });
        document.getElementById('editorEmptyState').addEventListener('click', () => input.click());

        document.getElementById('btnRemoveImg').addEventListener('click', () => this.removeImage());

        // ---- Toolbar: zoom ----
        document.getElementById('zoomIn').addEventListener('click', () => this.cropper?.zoom(0.1));
        document.getElementById('zoomOut').addEventListener('click', () => this.cropper?.zoom(-0.1));
        document.getElementById('btnFit').addEventListener('click', () => this.fitScreen());
        document.getElementById('btnReal').addEventListener('click', () => this.zoomReal());
        document.getElementById('dragModeMove').addEventListener('click', () => this.setDragMode('move'));
        document.getElementById('dragModeCrop').addEventListener('click', () => this.setDragMode('crop'));

        // ---- Historia / comparar ----
        document.getElementById('btnUndo').addEventListener('click', () => this.undo());
        document.getElementById('btnRedo').addEventListener('click', () => this.redo());
        this.bindCompare();

        // ---- Rueda = zoom ----
        document.getElementById('editorWorkspace').addEventListener('wheel', e => {
            if (!this.cropper) return;
            e.preventDefault();
            this.cropper.zoom(e.deltaY > 0 ? -0.1 : 0.1);
        }, { passive: false });

        // ---- Pegar imagen desde el portapapeles (Ctrl+V) ----
        window.addEventListener('paste', e => this.onPaste(e));

        // ---- Reposicionar la viñeta al redimensionar ----
        window.addEventListener('resize', () => this.syncVignette());

        // ---- Tabs ----
        document.querySelectorAll('#edTabs .tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#edTabs .tab-btn').forEach(b => b.classList.remove('active'));
                document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
                btn.classList.add('active');
                document.getElementById('pane-' + btn.dataset.tab).classList.add('active');
                if (btn.dataset.tab === 'crop' && this.cropper) this.setDragMode('crop');
            });
        });

        this.initCrop();
        this.initAdjust();
        this.initExport();
        if (window.Annotate) Annotate.init();
        if (window.Eraser) Eraser.init();
    },

    /* ================= CARGA ================= */
    async loadFile(file) {
        App.loading(true, 'Abriendo imagen…');
        try {
            const blob = await this.normalizeImage(file);
            this.currentFile = file;
            this.originalBlob = blob;
            this.baseBlob = blob;
            this.history = [];
            this.hIndex = -1;
            this.filters = this.DEFAULT_FILTERS();
            this.syncFilterUI();
            this.showWorkspace();
            this.initCropper();
            this.pushHistory('original');
            App.stats.addFiles();
            App.toast('Imagen cargada', file.name, 'success');
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo abrir la imagen', 'error');
        } finally {
            App.loading(false);
        }
    },

    /** Normaliza EXIF y convierte a PNG decodificable por Cropper */
    async normalizeImage(file) {
        try {
            const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
            const c = document.createElement('canvas');
            c.width = bmp.width; c.height = bmp.height;
            c.getContext('2d').drawImage(bmp, 0, 0);
            bmp.close?.();
            return await new Promise(res => c.toBlob(res, 'image/png'));
        } catch (e) {
            return file; // fallback: usar el archivo tal cual
        }
    },

    /** Pega una imagen desde el portapapeles (Ctrl+V) */
    onPaste(e) {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        const items = e.clipboardData?.items;
        if (!items) return;
        for (const it of items) {
            if (it.type && it.type.startsWith('image/')) {
                const file = it.getAsFile();
                if (!file) continue;
                e.preventDefault();
                if (App.activeModule() !== 'module-editor') {
                    document.querySelector('.nav-item[data-target="module-editor"]')?.click();
                }
                const name = file.name && file.name !== 'image.png' ? file.name : 'portapapeles.png';
                this.loadFile(new File([file], name, { type: file.type }));
                App.toast('Imagen pegada', 'Recibida desde el portapapeles', 'success');
                return;
            }
        }
    },

    showWorkspace() {
        document.getElementById('editorEmptyState').classList.add('hidden');
        document.getElementById('editorWorkspace').classList.remove('hidden');
        document.getElementById('edToolbar').classList.remove('hidden');
        document.getElementById('infoBar').classList.remove('hidden');
        document.getElementById('editorDropZone').classList.add('has-img');
    },

    initCropper() {
        if (this.cropper) this.cropper.destroy();
        this.img.src = this.baseBlob ? URL.createObjectURL(this.baseBlob) : '';
        if (this._cropperUrl) URL.revokeObjectURL(this._cropperUrl);
        this._cropperUrl = this.img.src;

        this.cropCircle = false;
        this.cropper = new Cropper(this.img, {
            viewMode: 1,
            autoCrop: false,
            dragMode: 'move',
            background: false,
            guides: true,
            center: false,
            toggleDragModeOnDblclick: false,
            ready: () => {
                this.applyFilterCSS();
                this.updateInfo();
                this.updateZoomPct();
                if (window.Annotate) Annotate.onCropperReady();
                if (window.Eraser) Eraser.onCropperReady();
            },
            cropmove: () => { this.updateZoomPct(); this.syncVignette(); if (window.Annotate) Annotate.sync(); },
            zoom: () => { this.updateZoomPct(); this.syncVignette(); if (window.Annotate) Annotate.sync(); },
            cropend: () => this.updateCropPreview()
        });
    },

    removeImage() {
        if (!this.baseBlob && !this.cropper) return;
        this.cropper?.destroy();
        this.cropper = null;
        if (this._cropperUrl) { URL.revokeObjectURL(this._cropperUrl); this._cropperUrl = null; }
        this.history.forEach(h => URL.revokeObjectURL(h.url));
        this.history = [];
        this.hIndex = -1;
        this.baseBlob = null;
        this.originalBlob = null;
        this.currentFile = null;
        this.img.src = '';
        this.filters = this.DEFAULT_FILTERS();
        document.getElementById('editorEmptyState').classList.remove('hidden');
        document.getElementById('editorWorkspace').classList.add('hidden');
        document.getElementById('edToolbar').classList.add('hidden');
        document.getElementById('infoBar').classList.add('hidden');
        document.getElementById('editorDropZone').classList.remove('has-img');
        document.getElementById('cropPreviewWrap').classList.add('hidden');
        if (this.vigOverlay) { this.vigOverlay.remove(); this.vigOverlay = null; }
        if (window.Annotate) Annotate.clearDom();
        App.toast('Imagen quitada', 'Carga una nueva para seguir editando', 'info');
    },

    /* ================= INFO / ZOOM ================= */
    updateInfo() {
        if (!this.cropper || !this.currentFile) return;
        const d = this.cropper.getImageData();
        const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
        set('infoFileName', this.currentFile.name);
        set('infoDimensions', `${d.naturalWidth} × ${d.naturalHeight} px`);
        set('infoFileSize', App.fmtSize(this.baseBlob?.size));
        set('infoFormat', 'PNG interno');
        const g = (a, b) => b ? g(b, a % b) : a;
        const div = g(d.naturalWidth, d.naturalHeight) || 1;
        set('infoAspect', `${Math.round(d.naturalWidth / div)}:${Math.round(d.naturalHeight / div)}`);
    },

    updateZoomPct() {
        if (!this.cropper) return;
        const cd = this.cropper.getCanvasData();
        const id = this.cropper.getImageData();
        if (!cd.width || !id.naturalWidth) return;
        const pct = Math.round(cd.width / id.naturalWidth * 100);
        document.getElementById('zoomPct').textContent = pct + '%';
    },

    fitScreen() {
        if (!this.cropper) return;
        const wrap = document.getElementById('editorWorkspace');
        const id = this.cropper.getImageData();
        const pad = 90;
        const ratio = Math.min((wrap.clientWidth - pad) / id.naturalWidth, (wrap.clientHeight - pad) / id.naturalHeight, 1);
        this.cropper.zoomTo(ratio);
    },

    zoomReal() {
        this.cropper?.zoomTo(1);
    },

    /* ================= DRAG MODE ================= */
    setDragMode(mode) {
        if (!this.cropper) return;
        this.cropper.setDragMode(mode);
        document.getElementById('dragModeMove').classList.toggle('active', mode === 'move');
        document.getElementById('dragModeCrop').classList.toggle('active', mode === 'crop');
    },

    /**
     * Canvas de la imagen completa actual. Si hay caja de recorte usa
     * getCroppedCanvas(); si no, renderiza la imagen entera (natural).
     */
    getFullCanvas() {
        if (!this.cropper) return null;
        if (this.cropper.getCropBoxData().width) {
            const c = this.cropper.getCroppedCanvas();
            if (c) return c;
        }
        const id = this.cropper.getImageData();
        if (!id.naturalWidth) return null;
        const c = document.createElement('canvas');
        c.width = id.naturalWidth;
        c.height = id.naturalHeight;
        c.getContext('2d').drawImage(this.img, 0, 0, c.width, c.height);
        return c;
    },

    /* ================= HISTORIA ================= */
    pushHistory(label) {
        if (this.hIndex < this.history.length - 1) {
            this.history.slice(this.hIndex + 1).forEach(h => URL.revokeObjectURL(h.url));
            this.history = this.history.slice(0, this.hIndex + 1);
        }
        this.history.push({
            url: URL.createObjectURL(this.baseBlob),
            filters: { ...this.filters },
            label
        });
        if (this.history.length > this.maxHistory) {
            URL.revokeObjectURL(this.history[0].url);
            this.history.shift();
        } else {
            this.hIndex++;
        }
        this.hIndex = this.history.length - 1;
        this.updateHistoryButtons();
    },

    undo() {
        if (this.hIndex > 0) { this.hIndex--; this.restoreHistory(); }
    },

    redo() {
        if (this.hIndex < this.history.length - 1) { this.hIndex++; this.restoreHistory(); }
    },

    async restoreHistory() {
        const h = this.history[this.hIndex];
        if (!h) return;
        this.baseBlob = await (await fetch(h.url)).blob();
        this.filters = { ...h.filters };
        this.syncFilterUI();
        this.initCropper();
        this.updateHistoryButtons();
    },

    updateHistoryButtons() {
        document.getElementById('btnUndo').disabled = this.hIndex <= 0;
        document.getElementById('btnRedo').disabled = this.hIndex >= this.history.length - 1;
    },

    /** Confirma cambios de píxel: reemplaza el lienzo base */
    async commitCanvas(canvas, label, silent = false) {
        const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
        this.baseBlob = blob;
        this.pushHistory(label);
        this.initCropper();
        App.stats.addActions();
        if (!silent) App.toast('Listo', 'Cambios aplicados al lienzo', 'success');
    },

    /* ================= COMPARAR ORIGINAL (slider) ================= */
    bindCompare() {
        const btn = document.getElementById('btnCompare');
        btn.addEventListener('click', () => this.showCompare(!this._cmpOpen));
        window.addEventListener('keydown', e => {
            if (e.key === 'Escape' && this._cmpOpen) this.showCompare(false);
        });
    },

    showCompare(on) {
        if (!this.originalBlob) return;
        this._cmpOpen = on;
        document.getElementById('btnCompare').classList.toggle('active', on);
        let overlay = document.getElementById('compareOverlay');
        if (on) {
            if (!overlay) {
                overlay = document.createElement('div');
                overlay.id = 'compareOverlay';
                overlay.innerHTML = `
                    <div class="cmp-wrap">
                        <img class="cmp-edited" alt="Editada" draggable="false">
                        <img class="cmp-original" alt="Original" draggable="false">
                        <div class="cmp-divider"><div class="cmp-handle"><svg class="ico xs"><use href="#i-chev-l"/></svg><svg class="ico xs"><use href="#i-chev-r"/></svg></div></div>
                        <span class="cmp-label cmp-label-l">Original</span>
                        <span class="cmp-label cmp-label-r">Editada</span>
                    </div>
                    <p class="cmp-hint">Arrastra el divisor para comparar · Esc para cerrar</p>`;
                document.getElementById('editorWorkspace').appendChild(overlay);
                overlay.querySelector('.cmp-edited').src = this.getFullCanvas()?.toDataURL('image/png') || '';
                overlay.querySelector('.cmp-original').src = URL.createObjectURL(this.originalBlob);
                this._bindCompareDrag(overlay);
            }
            overlay.classList.remove('hidden');
            this.setComparePct(overlay, 50);
            const cc = document.querySelector('#editorWorkspace .cropper-container');
            if (cc) cc.style.visibility = 'hidden';
        } else if (overlay) {
            const im = overlay.querySelector('.cmp-original');
            if (im?.src) URL.revokeObjectURL(im.src);
            overlay.remove();
            const c = document.querySelector('#editorWorkspace .cropper-container');
            if (c) c.style.visibility = '';
        }
    },

    setComparePct(overlay, pct) {
        pct = Math.max(0, Math.min(100, pct));
        overlay.dataset.pct = pct;
        overlay.querySelector('.cmp-original').style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
        overlay.querySelector('.cmp-divider').style.left = pct + '%';
    },

    _bindCompareDrag(overlay) {
        const wrap = overlay.querySelector('.cmp-wrap');
        const move = e => {
            const r = wrap.getBoundingClientRect();
            if (r.width) this.setComparePct(overlay, (e.clientX - r.left) / r.width * 100);
        };
        wrap.addEventListener('pointerdown', e => {
            try { wrap.setPointerCapture(e.pointerId); } catch (err) { }
            move(e);
            const mv = ev => move(ev);
            const up = () => {
                wrap.removeEventListener('pointermove', mv);
                wrap.removeEventListener('pointerup', up);
                wrap.removeEventListener('pointercancel', up);
            };
            wrap.addEventListener('pointermove', mv);
            wrap.addEventListener('pointerup', up);
            wrap.addEventListener('pointercancel', up);
        });
    },

    /* ================= RECORTAR ================= */
    initCrop() {
        // Proporciones
        document.querySelectorAll('#ratioGrid button').forEach(b => {
            b.addEventListener('click', () => this.setRatio(b.dataset.ratio, b));
        });
        document.querySelectorAll('#socialGrid button').forEach(b => {
            b.addEventListener('click', () => {
                this.setRatio(b.dataset.ratio, b);
                App.toast(b.dataset.social, 'Proporción ' + b.textContent.trim() + ' lista', 'info');
            });
        });

        document.getElementById('rotL90').addEventListener('click', () => this.rotate90(-90));
        document.getElementById('rotR90').addEventListener('click', () => this.rotate90(90));
        document.getElementById('flipH').addEventListener('click', () => this.flip('x'));
        document.getElementById('flipV').addEventListener('click', () => this.flip('y'));
        document.getElementById('btnCircleCrop').addEventListener('click', () => this.toggleCircleCrop());

        const fine = document.getElementById('rngFineRot');
        fine.addEventListener('input', e => {
            document.getElementById('valFineRot').textContent = e.target.value + '°';
            this.cropper?.rotateTo(parseFloat(e.target.value));
        });
        fine.addEventListener('change', () => this.updateCropPreview());

        document.getElementById('btnApplyCrop').addEventListener('click', () => this.applyCrop());
        document.getElementById('btnClearCrop').addEventListener('click', () => this.clearCrop());
    },

    setRatio(val, btn) {
        if (!this.cropper) return;
        const r = parseFloat(val);
        this.cropper.setAspectRatio(isNaN(r) ? NaN : r);
        this.setDragMode('crop');
        document.querySelectorAll('#ratioGrid button, #socialGrid button').forEach(b => b.classList.remove('active'));
        btn?.classList.add('active');
        // Forzar un crop box si no existe
        if (!this.cropper.getCropBoxData().width) this.cropper.crop();
        this.updateCropPreview();
    },

    async rotate90(deg) {
        if (!this.cropper) return;
        const src = this.getFullCanvas();
        if (!src) return;
        const c = document.createElement('canvas');
        if (Math.abs(deg) === 90) { c.width = src.height; c.height = src.width; }
        else { c.width = src.width; c.height = src.height; }
        const ctx = c.getContext('2d');
        ctx.translate(c.width / 2, c.height / 2);
        ctx.rotate(deg * Math.PI / 180);
        ctx.drawImage(src, -src.width / 2, -src.height / 2);
        await this.commitCanvas(c, 'rotate');
        App.stats.addActions();
    },

    async flip(axis) {
        if (!this.cropper) return;
        const src = this.getFullCanvas();
        if (!src) return;
        const c = document.createElement('canvas');
        c.width = src.width; c.height = src.height;
        const ctx = c.getContext('2d');
        ctx.translate(axis === 'x' ? c.width : 0, axis === 'y' ? c.height : 0);
        ctx.scale(axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1);
        ctx.drawImage(src, 0, 0);
        await this.commitCanvas(c, 'flip');
        App.stats.addActions();
    },

    toggleCircleCrop() {
        if (!this.cropper) return;
        this.cropCircle = !this.cropCircle;
        const btn = document.getElementById('btnCircleCrop');
        btn.classList.toggle('active', this.cropCircle);
        document.querySelector('.cropper-container')?.classList.toggle('circle-crop-active', this.cropCircle);
        if (this.cropCircle) {
            this.cropper.setAspectRatio(1);
            if (!this.cropper.getCropBoxData().width) this.cropper.crop();
            App.toast('Recorte circular', 'Ajusta el área y pulsa Aplicar recorte', 'info');
        }
        this.updateCropPreview();
    },

    applyCrop() {
        if (!this.cropper) return;
        let canvas = this.cropper.getCroppedCanvas();
        if (!canvas) return App.toast('Sin recorte', 'Dibuja un área sobre la imagen primero', 'warning');

        if (this.cropCircle) {
            const size = Math.min(canvas.width, canvas.height);
            const c = document.createElement('canvas');
            c.width = size; c.height = size;
            const ctx = c.getContext('2d');
            ctx.beginPath();
            ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
            ctx.closePath();
            ctx.clip();
            ctx.drawImage(canvas, (size - canvas.width) / 2, (size - canvas.height) / 2);
            canvas = c;
        }
        this.commitCanvas(canvas, 'crop');
        document.getElementById('cropPreviewWrap').classList.add('hidden');
        document.getElementById('rngFineRot').value = 0;
        document.getElementById('valFineRot').textContent = '0°';
    },

    clearCrop() {
        this.cropper?.clear();
        document.getElementById('cropPreviewWrap').classList.add('hidden');
    },

    updateCropPreview() {
        if (!this.cropper) return;
        const box = this.cropper.getCropBoxData();
        const wrap = document.getElementById('cropPreviewWrap');
        if (!box.width) { wrap.classList.add('hidden'); return; }
        const canvas = this.cropper.getCroppedCanvas({ maxWidth: 340, maxHeight: 220, fillColor: 'transparent' });
        if (!canvas) return;
        const img = document.getElementById('cropPreview');
        img.src = canvas.toDataURL();
        img.style.borderRadius = this.cropCircle ? '50%' : '0';
        document.getElementById('cropPreviewSize').textContent = `${Math.round(box.width)} × ${Math.round(box.height)} px`;
        wrap.classList.remove('hidden');
    },

    /* ================= AJUSTES / FILTROS ================= */
    initAdjust() {
        const sliders = [
            ['rngBrightness', 'valBrightness', 'brightness', '%'],
            ['rngContrast', 'valContrast', 'contrast', '%'],
            ['rngSaturate', 'valSaturate', 'saturate', '%'],
            ['rngBlur', 'valBlur', 'blur', ''],
            ['rngHue', 'valHue', 'hue', '°'],
            ['rngGray', 'valGray', 'gray', '%'],
            ['rngSepia', 'valSepia', 'sepia', '%'],
            ['rngInvert', 'valInvert', 'invert', '%'],
            ['rngSharp', 'valSharp', 'sharp', ''],
            ['rngVignette', 'valVignette', 'vignette', '%']
        ];
        sliders.forEach(([sid, vid, key, unit]) => {
            const s = document.getElementById(sid);
            s.addEventListener('input', e => {
                this.filters[key] = parseFloat(e.target.value);
                const v = document.getElementById(vid);
                if (v) v.textContent = e.target.value + unit;
                this.applyFilterCSS();
                this.markPreset(null);
            });
        });

        document.querySelectorAll('.mini-reset').forEach(btn => {
            btn.addEventListener('click', () => {
                const defaults = { brightness: [100, '%'], contrast: [100, '%'], saturate: [100, '%'], blur: [0, ''], hue: [0, '°'], gray: [0, '%'], sepia: [0, '%'], invert: [0, '%'], sharp: [0, ''], vignette: [0, '%'] };
                const sliderIds = { brightness: 'rngBrightness', contrast: 'rngContrast', saturate: 'rngSaturate', blur: 'rngBlur', hue: 'rngHue', gray: 'rngGray', sepia: 'rngSepia', invert: 'rngInvert', sharp: 'rngSharp', vignette: 'rngVignette' };
                const valueIds = { brightness: 'valBrightness', contrast: 'valContrast', saturate: 'valSaturate', blur: 'valBlur', hue: 'valHue', gray: 'valGray', sepia: 'valSepia', invert: 'valInvert', sharp: 'valSharp', vignette: 'valVignette' };
                const key = btn.dataset.reset;
                const [val, unit] = defaults[key];
                this.filters[key] = val;
                const sEl = document.getElementById(sliderIds[key]);
                if (sEl) sEl.value = val;
                const vEl = document.getElementById(valueIds[key]);
                if (vEl) vEl.textContent = val + unit;
                this.applyFilterCSS();
            });
        });

        document.getElementById('btnResetAdjust').addEventListener('click', () => {
            this.filters = this.DEFAULT_FILTERS();
            this.syncFilterUI();
            App.toast('Ajustes restablecidos', '', 'info');
        });

        document.getElementById('btnAutoEnhance').addEventListener('click', () => this.autoEnhance());

        // Presets
        const PRESETS = {
            vivid:  { brightness: 108, contrast: 118, saturate: 135, blur: 0, hue: 0, gray: 0, sepia: 0, invert: 0, sharp: 0, vignette: 0 },
            warm:   { brightness: 104, contrast: 104, saturate: 118, blur: 0, hue: -12, gray: 0, sepia: 22, invert: 0, sharp: 0, vignette: 0 },
            cool:   { brightness: 102, contrast: 106, saturate: 108, blur: 0, hue: 14, gray: 0, sepia: 0, invert: 0, sharp: 0, vignette: 0 },
            vintage:{ brightness: 106, contrast: 92, saturate: 82, blur: 0, hue: 0, gray: 0, sepia: 45, invert: 0, sharp: 0, vignette: 30 },
            mono:   { brightness: 104, contrast: 118, saturate: 100, blur: 0, hue: 0, gray: 100, sepia: 0, invert: 0, sharp: 0, vignette: 0 },
            fade:   { brightness: 110, contrast: 82, saturate: 88, blur: 0, hue: 0, gray: 12, sepia: 10, invert: 0, sharp: 0, vignette: 0 },
            drama:  { brightness: 94, contrast: 142, saturate: 108, blur: 0, hue: 0, gray: 18, sepia: 0, invert: 0, sharp: 15, vignette: 45 },
            invert: { brightness: 100, contrast: 100, saturate: 100, blur: 0, hue: 0, gray: 0, sepia: 0, invert: 100, sharp: 0, vignette: 0 }
        };
        document.querySelectorAll('#presetGrid button').forEach(b => {
            b.addEventListener('click', () => {
                this.filters = { ...PRESETS[b.dataset.preset] };
                this.syncFilterUI();
                this.markPreset(b);
            });
        });
    },

    markPreset(btn) {
        document.querySelectorAll('#presetGrid button').forEach(b => b.classList.toggle('active', b === btn));
    },

    syncFilterUI() {
        const map = [
            ['rngBrightness', 'valBrightness', 'brightness', '%'],
            ['rngContrast', 'valContrast', 'contrast', '%'],
            ['rngSaturate', 'valSaturate', 'saturate', '%'],
            ['rngBlur', 'valBlur', 'blur', ''],
            ['rngHue', 'valHue', 'hue', '°'],
            ['rngGray', 'valGray', 'gray', '%'],
            ['rngSepia', 'valSepia', 'sepia', '%'],
            ['rngInvert', 'valInvert', 'invert', '%'],
            ['rngSharp', 'valSharp', 'sharp', ''],
            ['rngVignette', 'valVignette', 'vignette', '%']
        ];
        map.forEach(([sid, vid, key, unit]) => {
            const s = document.getElementById(sid);
            if (s) s.value = this.filters[key];
            const v = document.getElementById(vid);
            if (v) v.textContent = this.filters[key] + unit;
        });
        this.markPreset(null);
        this.applyFilterCSS();
    },

    filterString(f = this.filters) {
        let s = `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturate}%)`;
        if (f.blur > 0) s += ` blur(${f.blur}px)`;
        if (f.hue !== 0) s += ` hue-rotate(${f.hue}deg)`;
        if (f.gray > 0) s += ` grayscale(${f.gray}%)`;
        if (f.sepia > 0) s += ` sepia(${f.sepia}%)`;
        if (f.invert > 0) s += ` invert(${f.invert}%)`;
        if (f.sharp > 0) s += ' url(#fx-sharp)';
        return s;
    },

    /** Actualiza el kernel de convolución del filtro de nitidez (0..100 → unsharp suave) */
    syncSharpKernel() {
        const el = document.getElementById('fxSharpKernel');
        if (!el) return;
        const k = Math.max(0, Math.min(1.2, (this.filters.sharp || 0) / 100));
        el.setAttribute('kernelMatrix', `0 ${-k} 0 ${-k} ${1 + 4 * k} ${-k} 0 ${-k} 0`);
    },

    applyFilterCSS() {
        this.syncSharpKernel();
        const c = document.querySelector('.cropper-container');
        if (c) c.style.filter = this.filterString();
        this.syncVignette();
    },

    /** Overlay de previsualización de la viñeta, alineado al lienzo visible */
    syncVignette() {
        const amt = (this.filters.vignette || 0) / 100 * 0.8;
        if (!this.cropper || amt <= 0) {
            if (this.vigOverlay) this.vigOverlay.style.display = 'none';
            return;
        }
        const cd = this.cropper.getCanvasData();
        if (!cd.width) return;
        const contEl = document.querySelector('#editorWorkspace .cropper-container');
        if (!contEl) return;
        if (!this.vigOverlay) {
            this.vigOverlay = document.createElement('div');
            this.vigOverlay.className = 'vig-overlay';
            document.getElementById('editorWorkspace').appendChild(this.vigOverlay);
        }
        const wsRect = document.getElementById('editorWorkspace').getBoundingClientRect();
        const cr = contEl.getBoundingClientRect();
        Object.assign(this.vigOverlay.style, {
            display: 'block',
            left: (cr.left - wsRect.left + cd.left) + 'px',
            top: (cr.top - wsRect.top + cd.top) + 'px',
            width: cd.width + 'px',
            height: cd.height + 'px',
            background: `radial-gradient(ellipse at center, rgba(0,0,0,0) 35%, rgba(0,0,0,${amt}) 100%)`
        });
    },

    /** Análisis simple de luminancia para auto-mejora */
    async autoEnhance() {
        if (!this.cropper) return;
        const src = this.getFullCanvas();
        if (!src) return;
        const small = document.createElement('canvas');
        small.width = 90; small.height = Math.max(1, Math.round(90 * src.height / src.width));
        const ctx = small.getContext('2d');
        ctx.drawImage(src, 0, 0, small.width, small.height);
        const data = ctx.getImageData(0, 0, small.width, small.height).data;
        let sum = 0, sumSq = 0, n = 0;
        for (let i = 0; i < data.length; i += 4) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            sum += lum; sumSq += lum * lum; n++;
        }
        const mean = sum / n;
        const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
        const bright = Math.max(88, Math.min(122, Math.round(118 / Math.max(mean, 40) * 100)));
        const contr = Math.max(100, Math.min(135, Math.round(52 / Math.max(std, 22) * 100)));
        this.filters = { brightness: bright, contrast: contr, saturate: 118, blur: 0, hue: 0, gray: 0, sepia: 0, invert: 0, sharp: 0, vignette: 0 };
        this.syncFilterUI();
        App.toast('Auto-mejora aplicada', 'Brillo y contraste optimizados', 'success');
        App.stats.addActions();
    },

    /* ================= EXPORTAR ================= */
    initExport() {
        document.querySelectorAll('#unitSeg button').forEach(b => {
            b.addEventListener('click', () => {
                document.querySelectorAll('#unitSeg button').forEach(x => x.classList.remove('active'));
                b.classList.add('active');
                document.getElementById('resizePx').classList.toggle('hidden', b.dataset.unit !== 'px');
                document.getElementById('resizeCm').classList.toggle('hidden', b.dataset.unit !== 'cm');
            });
        });

        document.getElementById('linkAspect').addEventListener('click', () => {
            this.aspectLinked = !this.aspectLinked;
            document.getElementById('linkAspect').classList.toggle('active', this.aspectLinked);
            document.getElementById('linkAspect').innerHTML =
                `<svg class="ico"><use href="#i-${this.aspectLinked ? 'link' : 'unlink'}"/></svg>`;
        });

        ['imgWidth', 'imgHeight'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => this.syncAspect(id));
        });

        document.querySelectorAll('#sizePresets button').forEach(b => {
            b.addEventListener('click', () => {
                const ratio = this.baseAspect() || 1;
                const w = parseInt(b.dataset.w);
                document.getElementById('imgWidth').value = w;
                document.getElementById('imgHeight').value = Math.round(w / ratio);
                this.estimateSize();
            });
        });

        const fmt = document.getElementById('exportFormat');
        fmt.addEventListener('change', () => {
            const v = fmt.value;
            document.getElementById('exportQualityWrap').classList.toggle('hidden', v === 'image/png' || v === 'image/x-icon');
            document.getElementById('icoSizesWrap').classList.toggle('hidden', v !== 'image/x-icon');
            this.estimateSize();
        });
        document.getElementById('exportQuality').addEventListener('input', e => {
            document.getElementById('exportQualityVal').textContent = e.target.value + '%';
            this.estimateSize();
        });

        document.querySelectorAll('#icoSizes button').forEach(b => {
            b.addEventListener('click', () => b.classList.toggle('active'));
        });

        ['rngBorder', 'rngRadius'].forEach(id => {
            const el = document.getElementById(id);
            el.addEventListener('input', () => {
                if (id === 'rngBorder') document.getElementById('valBorder').textContent = el.value + ' px';
                else document.getElementById('valRadius').textContent = el.value + ' px';
                this.estimateSize();
            });
        });

        document.getElementById('exportBgOn').addEventListener('change', e => {
            document.getElementById('exportBg').disabled = !e.target.checked;
            this.estimateSize();
        });

        ['imgWidth', 'imgHeight', 'imgWidthCm', 'imgHeightCm', 'imgDpi'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => this.estimateSize());
            document.getElementById(id).addEventListener('change', () => this.estimateSize());
        });

        document.getElementById('btnSave').addEventListener('click', () => this.save());
        this.estimateSize = this.debounce(this.estimateSize, 350);
    },

    baseAspect() {
        if (!this.cropper) return null;
        const box = this.cropper.getCropBoxData();
        const id = this.cropper.getImageData();
        const w = box.width || id.naturalWidth;
        const h = box.height || id.naturalHeight;
        return w / h;
    },

    syncAspect(changedId) {
        if (!this.aspectLinked) return;
        const ratio = this.baseAspect();
        if (!ratio) return;
        const wEl = document.getElementById('imgWidth');
        const hEl = document.getElementById('imgHeight');
        if (changedId === 'imgWidth' && wEl.value) hEl.value = Math.round(wEl.value / ratio);
        if (changedId === 'imgHeight' && hEl.value) wEl.value = Math.round(hEl.value * ratio);
    },

    /** Canvas final con todos los ajustes de exportación aplicados */
    buildExportCanvas() {
        if (!this.cropper) return null;
        let canvas = this.getFullCanvas();
        if (!canvas) return null;

        // Redimensión
        const unit = document.querySelector('#unitSeg button.active').dataset.unit;
        let targetW = canvas.width, targetH = canvas.height;
        if (unit === 'px') {
            const w = parseInt(document.getElementById('imgWidth').value);
            const h = parseInt(document.getElementById('imgHeight').value);
            if (w || h) {
                const ratio = canvas.width / canvas.height;
                if (w && h) { targetW = w; targetH = h; }
                else if (w) { targetW = w; targetH = Math.round(w / ratio); }
                else { targetH = h; targetW = Math.round(h * ratio); }
            }
        } else {
            const cmW = parseFloat(document.getElementById('imgWidthCm').value);
            const cmH = parseFloat(document.getElementById('imgHeightCm').value);
            const dpi = parseInt(document.getElementById('imgDpi').value);
            if (cmW) targetW = Math.round(cmW / 2.54 * dpi);
            if (cmH) targetH = Math.round(cmH / 2.54 * dpi);
        }
        targetW = Math.max(1, Math.min(targetW, 12000));
        targetH = Math.max(1, Math.min(targetH, 12000));

        const out = document.createElement('canvas');
        out.width = targetW; out.height = targetH;
        const ctx = out.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.filter = this.filterString();
        ctx.drawImage(canvas, 0, 0, targetW, targetH);
        ctx.filter = 'none';

        // Viñeta (idéntica a la previsualización: degradado radial alfa)
        const vAmt = (this.filters.vignette || 0) / 100 * 0.8;
        if (vAmt > 0) {
            ctx.save();
            ctx.translate(targetW / 2, targetH / 2);
            ctx.scale(targetW / 2, targetH / 2);
            const g = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.SQRT2);
            g.addColorStop(0, 'rgba(0,0,0,0)');
            g.addColorStop(0.35, 'rgba(0,0,0,0)');
            g.addColorStop(1, `rgba(0,0,0,${vAmt})`);
            ctx.fillStyle = g;
            ctx.fillRect(-1, -1, 2, 2);
            ctx.restore();
        }

        // Acabados: fondo, borde, esquinas
        const bgOn = document.getElementById('exportBgOn').checked;
        const bg = bgOn ? document.getElementById('exportBg').value : null;
        const border = parseInt(document.getElementById('rngBorder').value);
        const borderColor = document.getElementById('borderColor').value;
        const radius = parseInt(document.getElementById('rngRadius').value);

        let finished = App.applyFinish(out, { bg, radius });

        if (border > 0) {
            const bctx = finished.getContext('2d');
            bctx.strokeStyle = borderColor;
            bctx.lineWidth = border;
            bctx.strokeRect(border / 2, border / 2, finished.width - border, finished.height - border);
        }
        return finished;
    },

    async estimateSize() {
        const el = document.getElementById('exportEstimate');
        if (!this.cropper) { el.textContent = 'Carga una imagen para exportar'; return; }
        const canvas = this.buildExportCanvas();
        if (!canvas) return;
        const fmt = document.getElementById('exportFormat').value;
        if (fmt === 'image/x-icon') {
            const sizes = [...document.querySelectorAll('#icoSizes button.active')].map(b => parseInt(b.dataset.size));
            el.textContent = `ICO con ${sizes.length} talla(s): ${sizes.join(', ')} px`;
            return;
        }
        const q = parseInt(document.getElementById('exportQuality').value) / 100;
        const blob = await new Promise(res => canvas.toBlob(res, fmt, fmt === 'image/png' ? undefined : q));
        const dims = `${canvas.width} × ${canvas.height} px`;
        el.textContent = blob ? `Salida estimada: ${dims} · ${App.fmtSize(blob.size)}` : dims;
    },

    async save() {
        if (!this.cropper) return;
        const canvas = this.buildExportCanvas();
        if (!canvas) return App.toast('Nada que exportar', 'Carga una imagen primero', 'warning');

        const fmt = document.getElementById('exportFormat').value;
        const nameInput = document.getElementById('exportName').value.trim();
        const name = (nameInput || 'imagen-editada') + '.' + App.extFromMime(fmt);

        App.loading(true, 'Exportando…');
        try {
            if (fmt === 'image/x-icon') {
                const sizes = [...document.querySelectorAll('#icoSizes button.active')].map(b => parseInt(b.dataset.size));
                if (!sizes.length) throw new Error('Selecciona al menos una talla');
                const blob = await App.encodeIco(canvas, sizes);
                App.downloadBlob(blob, name);
            } else {
                const q = parseInt(document.getElementById('exportQuality').value) / 100;
                const blob = await new Promise(res => canvas.toBlob(res, fmt, fmt === 'image/png' ? undefined : q));
                App.downloadBlob(blob, name);
            }
            App.stats.addActions();
            App.toast('Imagen exportada', name, 'success');
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo exportar la imagen', 'error');
        } finally {
            App.loading(false);
        }
    },

    debounce(fn, ms) {
        let t;
        return function (...args) { clearTimeout(t); t = setTimeout(() => fn.apply(this, args), ms); };
    }
};

window.imgEditor = imgEditor;
