/* =====================================================
   STUDIO PRO — editor.erase.js
   Borrado de fondo: varita mágica (flood-fill con
   tolerancia), pincel de borrado manual y recorte de
   transparencia sobrante.
   ===================================================== */
'use strict';

const Eraser = {
    active: false,
    mode: 'wand',          // wand | brush
    tolerance: 30,
    brushSize: 30,

    painting: false,
    points: [],
    layer: null,
    canvas: null,
    ctx: null,

    /* ============ INIT ============ */
    init() {
        const self = this;

        document.querySelectorAll('#eraseMode button').forEach(b => {
            b.addEventListener('click', () => {
                document.querySelectorAll('#eraseMode button').forEach(x => x.classList.remove('active'));
                b.classList.add('active');
                self.mode = b.dataset.mode;
                self.refreshUI();
                if (self.active) self.applyCursor();
            });
        });

        document.getElementById('rngWandTol').addEventListener('input', e => {
            self.tolerance = parseInt(e.target.value);
            document.getElementById('valWandTol').textContent = e.target.value;
        });
        document.getElementById('rngBrushSize').addEventListener('input', e => {
            self.brushSize = parseInt(e.target.value);
            document.getElementById('valBrushSize').textContent = e.target.value;
        });

        document.getElementById('btnTrimTransparent').addEventListener('click', () => self.trimTransparent());

        // Activar/desactivar al entrar en la pestaña
        document.querySelectorAll('#edTabs .tab-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                if (btn.dataset.tab === 'erase') setTimeout(() => self.enable(), 80);
                else if (self.active) self.disable();
            });
        });

        this.refreshUI();
    },

    refreshUI() {
        document.getElementById('wandOpts').classList.toggle('hidden', this.mode !== 'wand');
        document.getElementById('brushOpts').classList.toggle('hidden', this.mode !== 'brush');
    },

    /* ============ ACTIVACIÓN ============ */
    enable() {
        if (!imgEditor.cropper) return;
        if (window.Annotate) Annotate.flattenAll();
        this.active = true;
        imgEditor.setDragMode('none');
        document.getElementById('dragModeMove').classList.remove('active');
        document.getElementById('dragModeCrop').classList.remove('active');
        this.ensureLayer();
        this.applyCursor();
        this.sync();
    },

    disable() {
        this.active = false;
        this.painting = false;
        this.clearCursor();
        if (this.layer) this.layer.style.display = 'none';
        if (!window.Annotate || !Annotate.active) imgEditor.setDragMode('crop');
    },

    onCropperReady() {
        if (this.active) {
            imgEditor.cropper.setDragMode('none');
            this.ensureLayer();
            setTimeout(() => this.sync(), 30);
        } else if (!window.Annotate || !Annotate.active) {
            imgEditor.setDragMode('crop');
        }
    },

    applyCursor() {
        const ws = document.getElementById('editorWorkspace');
        ws.classList.toggle('eraser-wand', this.mode === 'wand');
        ws.classList.toggle('eraser-brush', this.mode === 'brush');
    },

    clearCursor() {
        const ws = document.getElementById('editorWorkspace');
        ws.classList.remove('eraser-wand', 'eraser-brush');
    },

    /* ============ CAPA ============ */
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

    sync() {
        if (!this.active || !imgEditor.cropper || !this.layer) return;
        const cd = imgEditor.cropper.getCanvasData();
        if (!cd.width) return;
        const contEl = document.querySelector('#editorWorkspace .cropper-container');
        if (!contEl) return;
        const wsRect = document.getElementById('editorWorkspace').getBoundingClientRect();
        const cr = contEl.getBoundingClientRect();

        Object.assign(this.layer.style, {
            left: (cr.left - wsRect.left + cd.left) + 'px',
            top: (cr.top - wsRect.top + cd.top) + 'px',
            width: cd.width + 'px',
            height: cd.height + 'px'
        });
        if (this.canvas.width !== Math.round(cd.width) || this.canvas.height !== Math.round(cd.height)) {
            this.canvas.width = Math.round(cd.width);
            this.canvas.height = Math.round(cd.height);
        }
    },

    natPerPx() {
        const cd = imgEditor.cropper.getCanvasData();
        return cd.naturalWidth / cd.width;
    },

    /* ============ EVENTOS ============ */
    bindPointer() {
        const self = this;
        const cv = this.canvas;
        cv.style.touchAction = 'none';

        cv.addEventListener('pointerdown', e => {
            if (!self.active) return;
            e.preventDefault();
            const r = cv.getBoundingClientRect();
            const x = e.clientX - r.left, y = e.clientY - r.top;

            if (self.mode === 'wand') {
                self.wandErase(x, y);
            } else {
                try { cv.setPointerCapture(e.pointerId); } catch (err) { }
                self.painting = true;
                self.points = [[x, y]];
                self.drawBrushPreview();
            }
        });

        cv.addEventListener('pointermove', e => {
            if (!self.painting) return;
            const r = cv.getBoundingClientRect();
            self.points.push([e.clientX - r.left, e.clientY - r.top]);
            self.drawBrushPreview();
        });

        const finish = () => {
            if (!self.painting) return;
            self.painting = false;
            self.commitBrush();
        };
        cv.addEventListener('pointerup', finish);
        cv.addEventListener('pointercancel', finish);
    },

    /* ============ VARITA (flood fill) ============ */
    async wandErase(px, py) {
        if (!imgEditor.cropper) return;
        App.loading(true, 'Eliminando fondo…');
        try {
            const cd = imgEditor.cropper.getCanvasData();
            const k = this.natPerPx();
            const nat = imgEditor.getFullCanvas();
            if (!nat) return;
            const ctx = nat.getContext('2d');
            const w = nat.width, h = nat.height;
            const imgData = ctx.getImageData(0, 0, w, h);
            const data = imgData.data;

            const startX = Math.max(0, Math.min(w - 1, Math.round(px * k)));
            const startY = Math.max(0, Math.min(h - 1, Math.round(py * k)));
            void cd;

            const tol = this.tolerance;
            const idx = (y, x) => (y * w + x) * 4;
            const ti = idx(startY, startX);
            const tr = data[ti], tg = data[ti + 1], tb = data[ti + 2];

            const match = i =>
                Math.abs(data[i] - tr) <= tol &&
                Math.abs(data[i + 1] - tg) <= tol &&
                Math.abs(data[i + 2] - tb) <= tol &&
                data[i + 3] > 8;

            const visited = new Uint8Array(w * h);
            const stack = [startY * w + startX];
            visited[startY * w + startX] = 1;

            while (stack.length) {
                const p = stack.pop();
                const cx = p % w, cy = (p - cx) / w;
                const i4 = idx(cy, cx);
                data[i4 + 3] = 0; // transparentar
                // vecinos 4-dir
                if (cx > 0 && !visited[p - 1] && match(idx(cy, cx - 1))) { visited[p - 1] = 1; stack.push(p - 1); }
                if (cx < w - 1 && !visited[p + 1] && match(idx(cy, cx + 1))) { visited[p + 1] = 1; stack.push(p + 1); }
                if (cy > 0 && !visited[p - w] && match(idx(cy - 1, cx))) { visited[p - w] = 1; stack.push(p - w); }
                if (cy < h - 1 && !visited[p + w] && match(idx(cy + 1, cx))) { visited[p + w] = 1; stack.push(p + w); }
            }

            ctx.putImageData(imgData, 0, 0);
            await imgEditor.commitCanvas(nat, 'borrar fondo', true);
            App.toast('Varita mágica', 'Zona eliminada · exporta en PNG para conservar transparencia', 'success');
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo aplicar la varita', 'error');
        } finally {
            App.loading(false);
        }
    },

    /* ============ PINCEL ============ */
    drawBrushPreview() {
        const ctx = this.ctx;
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        if (this.points.length < 2) {
            const [x, y] = this.points[0] || [0, 0];
            ctx.beginPath();
            ctx.arc(x, y, this.brushSize / 2, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(244, 63, 94, 0.35)';
            ctx.fill();
            return;
        }
        ctx.globalCompositeOperation = 'destination-out';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = this.brushSize;
        ctx.strokeStyle = '#000';
        ctx.beginPath();
        ctx.moveTo(this.points[0][0], this.points[0][1]);
        for (const [x, y] of this.points) ctx.lineTo(x, y);
        ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
    },

    async commitBrush() {
        if (!this.points.length) return;
        const cd = imgEditor.cropper.getCanvasData();
        const k = this.natPerPx();
        const nat = imgEditor.getFullCanvas();
        if (!nat) return;
        const ctx = nat.getContext('2d');
        ctx.globalCompositeOperation = 'destination-out';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(2, this.brushSize * k);
        ctx.strokeStyle = '#000';
        ctx.beginPath();
        const [sx, sy] = [this.points[0][0] * k, this.points[0][1] * k];
        ctx.moveTo(sx, sy);
        for (const [x, y] of this.points) ctx.lineTo(x * k, y * k);
        ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';

        await imgEditor.commitCanvas(nat, 'pincel borrado', true);
        App.toast('Borrado manual', 'Zona eliminada con pincel', 'success');
    },

    /* ============ RECORTE DE TRANSPARENCIA ============ */
    async trimTransparent() {
        if (!imgEditor.cropper) return;
        const src = imgEditor.getFullCanvas();
        if (!src) return;
        App.loading(true, 'Recortando…');
        try {
            const ctx = src.getContext('2d');
            const { width: w, height: h } = src;
            const data = ctx.getImageData(0, 0, w, h).data;
            let minX = w, minY = h, maxX = -1, maxY = -1;
            for (let y = 0; y < h; y++) {
                for (let x = 0; x < w; x++) {
                    if (data[(y * w + x) * 4 + 3] > 10) {
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }
            if (maxX < 0) { App.toast('Nada que recortar', 'La imagen está completamente transparente', 'warning'); return; }
            const pad = 1;
            minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
            maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
            const cw = maxX - minX + 1, ch = maxY - minY + 1;
            if (cw === w && ch === h) { App.toast('Sin bordes sobrantes', 'Ya está ajustada', 'info'); return; }
            const out = document.createElement('canvas');
            out.width = cw; out.height = ch;
            out.getContext('2d').drawImage(src, minX, minY, cw, ch, 0, 0, cw, ch);
            await imgEditor.commitCanvas(out, 'recorte transparencia', true);
            App.toast('Transparencia recortada', `Nuevo tamaño: ${cw} × ${ch} px`, 'success');
        } finally {
            App.loading(false);
        }
    }
};

window.Eraser = Eraser;
