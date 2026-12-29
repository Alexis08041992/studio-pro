/* =====================================================
   STUDIO PRO — editor.annotate.js
   Herramientas de anotación: pincel, resaltador y texto
   arrastrable. Los trazos se integran a resolución nativa
   al soltar; los textos permanecen vivos y se aplanan al
   cambiar de pestaña / aplicar recorte / exportar.
   ===================================================== */
'use strict';

const Annotate = {
    active: false,
    mode: 'pen',            // pen | highlighter | text
    color: '#ef4444',
    penSize: 6,
    textSize: 48,
    font: 'Inter, sans-serif',

    drawing: false,
    points: [],
    start: null,            // punto inicial de las formas (flecha/rect/elipse)
    texts: [],              // {id, text, x, y, size, color, font}  (coordenadas naturales)
    selectedText: null,

    layer: null,            // wrapper absoluto sobre el lienzo
    canvas: null,           // canvas de previsualización
    ctx: null,
    _origApplyCrop: null,
    _origSave: null,
    _pendingCropData: null, // crop box pendiente a restaurar tras un commit

    /* ============ INIT ============ */
    init() {
        const self = this;

        // Modos
        document.querySelectorAll('#annoMode button').forEach(b => {
            b.addEventListener('click', () => {
                document.querySelectorAll('#annoMode button').forEach(x => x.classList.remove('active'));
                b.classList.add('active');
                self.mode = b.dataset.mode;
                self.refreshUI();
                self.enable(self.mode === 'text');
            });
        });

        // Colores
        document.querySelectorAll('#annoColors .swatch[data-color]').forEach(s => {
            s.addEventListener('click', () => {
                document.querySelectorAll('#annoColors .swatch').forEach(x => x.classList.remove('active'));
                s.classList.add('active');
                self.color = s.dataset.color;
            });
        });
        document.getElementById('annoCustomColor').addEventListener('input', e => {
            document.querySelectorAll('#annoColors .swatch').forEach(x => x.classList.remove('active'));
            e.target.closest('.swatch').classList.add('active');
            self.color = e.target.value;
        });

        // Tamaños
        document.getElementById('rngPenSize').addEventListener('input', e => {
            self.penSize = parseInt(e.target.value);
            document.getElementById('valPenSize').textContent = e.target.value;
        });
        document.getElementById('rngTextSize').addEventListener('input', e => {
            self.textSize = parseInt(e.target.value);
            document.getElementById('valTextSize').textContent = e.target.value;
            if (self.selectedText && imgEditor.cropper) {
                self.selectedText.size = Math.round(self.textSize * self.natPerPx());
                self.renderTexts();
            }
        });
        document.getElementById('selTextFont').addEventListener('change', e => {
            self.font = e.target.value;
            if (self.selectedText) { self.selectedText.font = self.font; self.renderTexts(); }
        });

        document.getElementById('btnAddText').addEventListener('click', () => self.addText());

        document.getElementById('btnClearAnno').addEventListener('click', () => self.removeLast());

        // Hooks: aplanar antes de acciones destructivas
        this._origApplyCrop = imgEditor.applyCrop.bind(imgEditor);
        imgEditor.applyCrop = async function () {
            await self.flattenAll();
            self._origApplyCrop();
        };

        this._origSave = imgEditor.save.bind(imgEditor);
        imgEditor.save = async function () {
            await self.flattenAll();
            return self._origSave();
        };

        // Al cambiar de pestaña del editor, aplanar textos vivos
        document.querySelectorAll('#edTabs .tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const tab = btn.dataset.tab;
                if (tab !== 'annotate') {
                    self.flattenAll();
                    self.disable();
                } else {
                    setTimeout(() => self.enable(self.mode === 'text'), 80);
                }
            });
        });

        window.addEventListener('resize', () => self.sync());
    },

    refreshUI() {
        document.getElementById('penSizeRow').classList.toggle('hidden', this.mode === 'text');
        document.getElementById('textSizeRow').classList.toggle('hidden', this.mode !== 'text');
        document.getElementById('textFormatRow').classList.toggle('hidden', this.mode !== 'text');
    },

    /* ============ ACTIVACIÓN ============ */
    enable(disableCrop = false) {
        if (!imgEditor.cropper) return;
        this.active = true;
        void disableCrop;
        imgEditor.setDragMode('none');
        document.getElementById('dragModeMove').classList.remove('active');
        document.getElementById('dragModeCrop').classList.remove('active');
        document.getElementById('editorWorkspace').classList.add('painting');
        this.ensureLayer();
        this.sync();
        this.renderTexts();
    },

    disable() {
        this.active = false;
        this.drawing = false;
        document.getElementById('editorWorkspace').classList.remove('painting');
        if (this.layer) this.layer.style.display = 'none';
    },

    /** Llamado cuando el cropper se reinicia (commit) */
    onCropperReady() {
        // Restaurar crop box pendiente que el commit pudo haber reiniciado
        if (this._pendingCropData) {
            const d = this._pendingCropData;
            this._pendingCropData = null;
            if (d && !d.rotate) {
                try { imgEditor.cropper.crop(); imgEditor.cropper.setData(d); } catch (e) { }
            }
        }
        if (this.active) {
            imgEditor.cropper.setDragMode('none');
            this.ensureLayer();
            setTimeout(() => { this.sync(); this.renderTexts(); }, 30);
        } else if (!window.Eraser || !Eraser.active) {
            imgEditor.setDragMode('crop');
        }
    },

    /** Lienzo natural con la imagen base completa (sin importar crop box pendiente) */
    naturalBase() {
        if (!imgEditor.cropper) return null;
        const id = imgEditor.cropper.getImageData();
        if (!id.naturalWidth) return null;
        const c = document.createElement('canvas');
        c.width = id.naturalWidth;
        c.height = id.naturalHeight;
        c.getContext('2d').drawImage(imgEditor.img, 0, 0, c.width, c.height);
        return c;
    },

    /** Recuerda el crop box pendiente para restaurarlo después del commit */
    _capturePendingCrop() {
        const cb = imgEditor.cropper.getCropBoxData();
        this._pendingCropData = cb.width ? imgEditor.cropper.getData() : null;
    },

    /* ============ CAPA SOBRE EL LIENZO ============ */
    ensureLayer() {
        const ws = document.getElementById('editorWorkspace');
        if (!this.layer) {
            this.layer = document.createElement('div');
            this.layer.className = 'anno-layer';
            this.canvas = document.createElement('canvas');
            this.canvas.style.pointerEvents = 'auto';
            this.layer.appendChild(this.canvas);
            this.ctx = this.canvas.getContext('2d');
            ws.appendChild(this.layer);
            this.bindPointer();
        }
        this.layer.style.display = '';
    },

    /** Reposiciona la capa sobre el lienzo actual del cropper */
    sync() {
        if (!this.active || !imgEditor.cropper || !this.layer) return;
        const cd = imgEditor.cropper.getCanvasData();
        if (!cd.width) return;

        // El contenedor del cropper es hijo del workspace: obtener su offset real
        const contEl = document.querySelector('#editorWorkspace .cropper-container');
        if (!contEl) return;
        const wsRect = document.getElementById('editorWorkspace').getBoundingClientRect();
        const cr = contEl.getBoundingClientRect();

        const left = cr.left - wsRect.left + cd.left;
        const top = cr.top - wsRect.top + cd.top;

        Object.assign(this.layer.style, {
            left: left + 'px',
            top: top + 'px',
            width: cd.width + 'px',
            height: cd.height + 'px'
        });
        if (this.canvas.width !== Math.round(cd.width) || this.canvas.height !== Math.round(cd.height)) {
            this.canvas.width = Math.round(cd.width);
            this.canvas.height = Math.round(cd.height);
        }
        this.renderTexts();
    },

    natPerPx() {
        const cd = imgEditor.cropper.getCanvasData();
        return cd.naturalWidth / cd.width;
    },

    /** Convierte coords del lienzo visible → coords naturales */
    toNatural(x, y) {
        const k = this.natPerPx();
        return [x * k, y * k];
    },

    /* ============ DIBUJO ============ */
    isShape() {
        return this.mode === 'arrow' || this.mode === 'rect' || this.mode === 'ellipse';
    },

    bindPointer() {
        const self = this;
        const cv = this.canvas;

        cv.style.touchAction = 'none';

        cv.addEventListener('pointerdown', e => {
            if (!self.active || self.mode === 'text') {
                // en modo texto, clic fuera deselecciona
                if (self.mode === 'text') self.selectText(null);
                return;
            }
            e.preventDefault();
            try { cv.setPointerCapture(e.pointerId); } catch (err) { }
            const r = cv.getBoundingClientRect();
            self.drawing = true;
            const p = [e.clientX - r.left, e.clientY - r.top];
            if (self.isShape()) self.start = p;
            self.points = [p];
            self.drawStrokePreview();
        });

        cv.addEventListener('pointermove', e => {
            if (!self.drawing) return;
            const r = cv.getBoundingClientRect();
            self.points.push([e.clientX - r.left, e.clientY - r.top]);
            self.drawStrokePreview();
        });

        const finish = async e => {
            if (!self.drawing) return;
            self.drawing = false;
            await self.commitStroke();
        };
        cv.addEventListener('pointerup', finish);
        cv.addEventListener('pointercancel', finish);
    },

    strokeStyleFor(ctx, scale) {
        const isHi = this.mode === 'highlighter';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = this.color;
        ctx.globalAlpha = isHi ? 0.38 : 1;
        ctx.lineWidth = Math.max(1, (isHi ? this.penSize * 2.4 : this.penSize) * scale);
    },

    drawStrokePreview() {
        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        if (this.isShape()) {
            if (!this.start || this.points.length < 2) return;
            this.strokeStyleFor(ctx, 1);
            this.drawShape(ctx, this.start, this.points[this.points.length - 1], 1);
            return;
        }
        if (this.points.length < 2) return;
        this.strokeStyleFor(ctx, 1);
        ctx.beginPath();
        ctx.moveTo(this.points[0][0], this.points[0][1]);
        for (const [x, y] of this.points) ctx.lineTo(x, y);
        ctx.stroke();
    },

    /** Dibuja una forma (flecha / rectángulo / elipse) de p0 a p1; k = escala de grosor */
    drawShape(ctx, p0, p1, k) {
        const [x0, y0] = p0, [x1, y1] = p1;
        if (this.mode === 'rect') {
            ctx.beginPath();
            ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
            ctx.stroke();
        } else if (this.mode === 'ellipse') {
            ctx.beginPath();
            ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
            ctx.stroke();
        } else if (this.mode === 'arrow') {
            const dx = x1 - x0, dy = y1 - y0;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len, uy = dy / len;
            const head = Math.max(10, this.penSize * 3.4) * k;
            // línea principal (acortada para no atravesar la punta)
            ctx.beginPath();
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1 - ux * head * 0.7, y1 - uy * head * 0.7);
            ctx.stroke();
            // punta en V
            const a = Math.atan2(dy, dx);
            const spread = 0.46; // ≈ 26°
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1 - head * Math.cos(a - spread), y1 - head * Math.sin(a - spread));
            ctx.moveTo(x1, y1);
            ctx.lineTo(x1 - head * Math.cos(a + spread), y1 - head * Math.sin(a + spread));
            ctx.stroke();
        }
    },

    async commitStroke() {
        if (this.points.length < 2) {
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            this.start = null;
            return;
        }
        // Lienzo a resolución natural
        const cd = imgEditor.cropper.getCanvasData();
        const k = this.natPerPx();
        const nat = document.createElement('canvas');
        nat.width = cd.naturalWidth;
        nat.height = cd.naturalHeight;
        const ctx = nat.getContext('2d');
        // FIX: la imagen base va PRIMERO — el trazo se integra SOBRE ella,
        // nunca la reemplaza (antes quedaba solo el dibujo sobre transparencia)
        const base = this.naturalBase();
        if (base) ctx.drawImage(base, 0, 0);
        this.strokeStyleFor(ctx, k);
        if (this.isShape()) {
            const [sx, sy] = this.toNatural(this.start[0], this.start[1]);
            const last = this.points[this.points.length - 1];
            const [ex, ey] = this.toNatural(last[0], last[1]);
            this.drawShape(ctx, [sx, sy], [ex, ey], k);
        } else {
            ctx.beginPath();
            const [sx, sy] = this.toNatural(this.points[0][0], this.points[0][1]);
            ctx.moveTo(sx, sy);
            for (const [x, y] of this.points) {
                const [nx, ny] = this.toNatural(x, y);
                ctx.lineTo(nx, ny);
            }
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
        this.start = null;

        this._capturePendingCrop();
        await imgEditor.commitCanvas(nat, 'anotación', true);
        // Limpiar la previsualización: el trazo ya vive en la imagen base
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        App.toast('Anotación integrada', 'Usa Deshacer para revertirla', 'info');
    },

    /* ============ TEXTO ============ */
    addText() {
        if (!imgEditor.cropper) return;
        const cd = imgEditor.cropper.getCanvasData();
        const id = 't' + Date.now();
        this.enable(true);
        const item = {
            id,
            text: 'Tu texto',
            x: cd.naturalWidth / 2,
            y: cd.naturalHeight / 2,
            size: Math.max(12, Math.round(this.textSize * this.natPerPx())),
            color: this.color,
            font: this.font
        };
        this.texts.push(item);
        this.selectText(item);
        this.sync();
        App.toast('Texto añadido', 'Arrástralo sobre la imagen · doble clic para borrar', 'info');
    },

    selectText(item) {
        this.selectedText = item;
        this.renderTexts();
    },

    renderTexts() {
        if (!this.layer) return;
        // Eliminar DOM de textos previos
        this.layer.querySelectorAll('.anno-text').forEach(el => el.remove());
        const cd = imgEditor.cropper.getCanvasData();
        if (!cd.width) return;
        const k = cd.width / cd.naturalWidth;

        this.texts.forEach(t => {
            const el = document.createElement('div');
            el.className = 'anno-text' + (this.selectedText === t ? ' selected' : '');
            el.textContent = t.text;
            el.style.left = (t.x * k) + 'px';
            el.style.top = (t.y * k) + 'px';
            el.style.font = `700 ${Math.max(8, t.size * k)}px ${t.font}`;
            el.style.color = t.color;
            el.dataset.id = t.id;
            this.layer.appendChild(el);

            // Drag
            el.addEventListener('pointerdown', ev => {
                if (this.mode !== 'text') return;
                ev.preventDefault();
                ev.stopPropagation();
                this.selectText(t);
                el.setPointerCapture(ev.pointerId);
                const startX = ev.clientX, startY = ev.clientY;
                const origX = t.x, origY = t.y;
                const move = e2 => {
                    t.x = origX + (e2.clientX - startX) / k;
                    t.y = origY + (e2.clientY - startY) / k;
                    this.renderTexts();
                };
                const up = () => {
                    window.removeEventListener('pointermove', move);
                    window.removeEventListener('pointerup', up);
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
            });

            el.addEventListener('dblclick', () => {
                if (this.mode !== 'text') return;
                this.texts = this.texts.filter(x => x !== t);
                if (this.selectedText === t) this.selectedText = null;
                this.renderTexts();
                App.toast('Texto eliminado', '', 'info');
            });
        });
    },

    /** Dibuja los textos vivos sobre un canvas natural */
    drawTextsOn(ctx) {
        this.texts.forEach(t => {
            ctx.font = `700 ${t.size}px ${t.font}`;
            ctx.fillStyle = t.color;
            ctx.textBaseline = 'top';
            ctx.shadowColor = 'rgba(0,0,0,0.35)';
            ctx.shadowBlur = t.size * 0.06;
            ctx.fillText(t.text, t.x, t.y);
            ctx.shadowBlur = 0;
        });
    },

    /** Integra trazos pendientes + textos en el lienzo base */
    async flattenAll() {
        if (!imgEditor.cropper) return;
        if (!this.texts.length) return;
        const cd = imgEditor.cropper.getCanvasData();
        const nat = document.createElement('canvas');
        nat.width = cd.naturalWidth;
        nat.height = cd.naturalHeight;
        const ctx = nat.getContext('2d');
        // La imagen base completa (sin recorte) con los filtros visuales ya aplicados al exportar,
        // por lo que aquí se dibuja limpia. FIX: usar la base natural completa para que
        // los textos caigan en su coordenada exacta aunque haya un crop box pendiente.
        const base = this.naturalBase();
        if (base) ctx.drawImage(base, 0, 0);
        this.drawTextsOn(ctx);
        this._capturePendingCrop();
        await imgEditor.commitCanvas(nat, 'textos', true);
        this.texts = [];
        this.selectedText = null;
    },

    removeLast() {
        if (this.texts.length) {
            this.texts.pop();
            this.renderTexts();
            App.toast('Último texto eliminado', '', 'info');
            return;
        }
        if (imgEditor.hIndex > 0) {
            imgEditor.undo();
            App.toast('Última anotación eliminada', '', 'info');
        } else {
            App.toast('Nada que eliminar', 'No hay anotaciones recientes', 'warning');
        }
    },

    clearDom() {
        if (this.layer) this.layer.remove();
        this.layer = null;
        this.canvas = null;
        this.ctx = null;
        this.texts = [];
        this.active = false;
    }
};

window.Annotate = Annotate;
