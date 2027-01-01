/* =====================================================
   STUDIO PRO — core.js
   Shell de la aplicación: navegación, tema, toasts,
   modal (confirm/prompt), loading, stats y utilidades.
   ===================================================== */
'use strict';

const App = {
    filesProcessed: 0,
    actionsCount: 0,

    /* ---------------- INIT ---------------- */
    init() {
        this.theme.init();
        this.nav.init();
        this.bindGlobal();
        if (window.imgEditor) imgEditor.init();
        if (window.pdfStudio) pdfStudio.init();
        console.log('%cStudio PRO v10.3 listo', 'color:#6366f1;font-weight:bold');
    },

    bindGlobal() {
        // Atajos globales
        document.addEventListener('keydown', (e) => {
            if (document.querySelector("dialog[open]")) return;
            const inField = e.target.isContentEditable ||
                ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
            if (inField) return;

            if (e.ctrlKey && e.key.toLowerCase() === 'z' && !e.shiftKey) {
                if (this.activeModule() === 'module-editor') { e.preventDefault(); imgEditor.undo(); }
            }
            if ((e.ctrlKey && e.key.toLowerCase() === 'y') || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'z')) {
                if (this.activeModule() === 'module-editor') { e.preventDefault(); imgEditor.redo(); }
            }
            if (e.ctrlKey && e.key.toLowerCase() === 's') {
                e.preventDefault();
                if (this.activeModule() === 'module-editor') imgEditor.save();
                else if (this.activeModule() === 'module-pdf') pdfStudio.save();
            }
            if (e.key === 'Escape') Modal.close?.();
        });
    },

    activeModule() {
        return document.querySelector('.module.active')?.id || '';
    },

    /* ---------------- NAVEGACIÓN ---------------- */
    nav: {
        meta: {
            'module-editor': ['Studio PRO', 'Recorta, ajusta, anota y exporta con precisión'],
            'module-pdf': ['PDF Studio', 'Organiza, divide, convierte, numera y filigra']
        },

        init() {
            document.querySelectorAll('.nav-item').forEach(item => {
                item.addEventListener('click', () => {
                    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
                    item.classList.add('active');
                    document.querySelectorAll('.module').forEach(m => m.classList.remove('active'));
                    document.getElementById(item.dataset.target)?.classList.add('active');

                    const [title, sub] = this.meta[item.dataset.target] || ['Studio PRO', ''];
                    document.getElementById('moduleTitle').textContent = title;
                    document.getElementById('moduleSubtitle').textContent = sub;

                    // Redimensionar cropper al mostrarse
                    if (item.dataset.target === 'module-editor' && window.imgEditor && imgEditor.cropper) {
                        setTimeout(() => imgEditor.cropper?.resize(), 60);
                    }
                    document.body.classList.remove('menu-open');
                });
            });

            document.getElementById('mobileMenuBtn')?.addEventListener('click', () => {
                document.body.classList.toggle('menu-open');
            });
            document.getElementById('sideOverlay')?.addEventListener('click', () => {
                document.body.classList.remove('menu-open');
            });
        }
    },

    /* ---------------- TEMA ---------------- */
    theme: {
        init() {
            const saved = localStorage.getItem('studio-theme');
            if (saved === 'light') document.body.classList.add('light-mode');
            document.getElementById('themeToggle')?.addEventListener('click', () => this.toggle());
        },
        toggle() {
            const light = document.body.classList.toggle('light-mode');
            localStorage.setItem('studio-theme', light ? 'light' : 'dark');
            if (window.imgEditor && imgEditor.cropper) setTimeout(() => imgEditor.cropper?.resize(), 350);
        }
    },

    /* ---------------- STATS ---------------- */
    stats: {
        addFiles(n = 1) {
            App.filesProcessed += n;
            const el = document.getElementById('kpiFiles');
            if (el) el.textContent = App.filesProcessed;
        },
        addActions(n = 1) {
            App.actionsCount += n;
            const el = document.getElementById('kpiActions');
            if (el) el.textContent = App.actionsCount;
        }
    },

    /* ---------------- TOAST ---------------- */
    toast(title, msg = '', type = 'info') {
        const t = document.getElementById('toast');
        const icons = { success: '#i-ok', error: '#i-alert', warning: '#i-alert', info: '#i-info' };
        document.getElementById('toastTitle').textContent = title;
        document.getElementById('toastMsg').textContent = msg;
        const icoEl = document.querySelector('#toastIcon use');
        if (icoEl) icoEl.setAttribute('href', icons[type] || icons.info);
        t.className = 'toast show ' + type;
        clearTimeout(this._toastTimer);
        const quick = type === 'success' && matchMedia('(max-width: 760px), (pointer: coarse)').matches;
        this._toastTimer = setTimeout(() => t.classList.remove('show'), quick ? 1800 : 3400);
    },

    /* ---------------- MODAL (confirm/prompt async) ---------------- */
    modal: null,

    /* ---------------- LOADING ---------------- */
    loading(show, text = 'Procesando…') {
        const el = document.getElementById('loadingOverlay');
        document.getElementById('loadingText').textContent = text;
        el.classList.toggle('hidden', !show);
    },

    /* ---------------- UTILIDADES ---------------- */
    fmtSize(bytes) {
        if (!bytes || bytes <= 0) return '0 B';
        const k = 1024, sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
        return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
    },

    baseName(name) {
        return name.replace(/\.[^.]+$/, '');
    },

    extFromMime(mime) {
        const map = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/x-icon': 'ico' };
        return map[mime] || (mime.split('/')[1] || 'bin');
    },

    downloadBlob(blob, filename) {
        const a = document.createElement('a');
        const url = URL.createObjectURL(blob);
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    },

    /** Genera un dataURL o blob a partir de canvas respetando fondo y esquinas */
    applyFinish(canvas, { bg = null, radius = 0 } = {}) {
        if (!bg && !radius) return canvas;
        const out = document.createElement('canvas');
        out.width = canvas.width;
        out.height = canvas.height;
        const ctx = out.getContext('2d');

        if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, out.width, out.height); }

        if (radius > 0) {
            const r = Math.min(radius, out.width / 2, out.height / 2);
            ctx.beginPath();
            ctx.moveTo(r, 0);
            ctx.arcTo(out.width, 0, out.width, out.height, r);
            ctx.arcTo(out.width, out.height, 0, out.height, r);
            ctx.arcTo(0, out.height, 0, 0, r);
            ctx.arcTo(0, 0, out.width, 0, r);
            ctx.closePath();
            ctx.clip();
        }
        ctx.drawImage(canvas, 0, 0);
        return out;
    },

    /** Codificador ICO multi-talla (a partir de un canvas fuente) */
    async encodeIco(sourceCanvas, sizes) {
        const pngs = [];
        for (const size of sizes) {
            const c = document.createElement('canvas');
            c.width = size; c.height = size;
            const ctx = c.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            // Encajar manteniendo proporción (letterbox transparente)
            const scale = Math.min(size / sourceCanvas.width, size / sourceCanvas.height);
            const w = Math.max(1, Math.round(sourceCanvas.width * scale));
            const h = Math.max(1, Math.round(sourceCanvas.height * scale));
            ctx.drawImage(sourceCanvas, (size - w) / 2, (size - h) / 2, w, h);
            const blob = await new Promise(res => c.toBlob(res, 'image/png'));
            const buf = new Uint8Array(await blob.arrayBuffer());
            pngs.push({ size, data: buf });
        }
        const headerSize = 6, entrySize = 16, n = pngs.length;
        let offset = headerSize + entrySize * n;
        let total = offset;
        pngs.forEach(p => total += p.data.length);

        const buffer = new ArrayBuffer(total);
        const view = new DataView(buffer);
        view.setUint16(0, 0, true);
        view.setUint16(2, 1, true);
        view.setUint16(4, n, true);

        pngs.forEach((p, i) => {
            const e = headerSize + i * entrySize;
            const s = p.size >= 256 ? 0 : p.size;
            view.setUint8(e, s); view.setUint8(e + 1, s);
            view.setUint8(e + 2, 0); view.setUint8(e + 3, 0);
            view.setUint16(e + 4, 1, true);
            view.setUint16(e + 6, 32, true);
            view.setUint32(e + 8, p.data.length, true);
            view.setUint32(e + 12, offset, true);
            offset += p.data.length;
        });

        const bytes = new Uint8Array(buffer);
        let pos = headerSize + entrySize * n;
        pngs.forEach(p => { bytes.set(p.data, pos); pos += p.data.length; });
        return new Blob([buffer], { type: 'image/x-icon' });
    }
};

/* =====================================================
   MODAL — confirm/prompt no bloqueante con promesas
   ===================================================== */
App.modal = Modal;

function Modal() {}

Modal.open = function ({ title, message, input = null, okText = 'Aceptar', cancelText = 'Cancelar', danger = false }) {
    return new Promise(resolve => {
        const backdrop = document.getElementById('modalBackdrop');
        const previouslyFocused = document.activeElement;
        document.getElementById('modalTitle').textContent = title;
        document.getElementById('modalMsg').textContent = message;
        const wrap = document.getElementById('modalInputWrap');
        const inputEl = document.getElementById('modalInput');
        const ok = document.getElementById('modalOk');
        const cancel = document.getElementById('modalCancel');

        wrap.classList.toggle('hidden', input == null);
        if (input != null) { inputEl.value = input; setTimeout(() => inputEl.focus(), 60); }
        ok.textContent = okText;
        cancel.textContent = cancelText;
        ok.className = 'btn ' + (danger ? 'success' : 'primary');

        backdrop.classList.remove('hidden');
        const done = (val) => {
            backdrop.classList.add('hidden');
            ok.onclick = cancel.onclick = backdrop.onclick = backdrop.onkeydown = null;
            Modal.close = null;
            previouslyFocused?.focus();
            resolve(val);
        };
        Modal.close = () => done(null);
        backdrop.onkeydown = event => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                done(null);
            }
            if (event.key === 'Tab') {
                const first = input == null ? cancel : inputEl;
                const last = ok;
                if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus();
                }
            }
        };
        if (input == null) cancel.focus();
        ok.onclick = () => done(input != null ? inputEl.value : true);
        cancel.onclick = () => done(null);
        backdrop.onclick = (e) => { if (e.target === backdrop) done(null); };
        inputEl.onkeydown = (e) => { if (e.key === 'Enter') done(inputEl.value); };
    });
};

Modal.confirm = function (title, message, okText = 'Aceptar') {
    return Modal.open({ title, message, okText }).then(v => v === true);
};

Modal.prompt = function (title, message, value = '') {
    return Modal.open({ title, message, input: value, okText: 'Guardar' });
};

window.addEventListener('DOMContentLoaded', () => App.init());
