/* =====================================================
   STUDIO PRO — pdf.annotate.js
   Estampado vectorial sobre el PDF final:
   · Numeración de páginas (posición, formato, color)
   · Marca de agua de texto (centro, mosaico, opacidad,
     rotación) — respeta la rotación de cada página.
   ===================================================== */
'use strict';

const PDFAnnotate = {

    init() {
        /* ---------- NÚMEROS ---------- */
        document.querySelectorAll('#numPos button').forEach(b => {
            b.addEventListener('click', () => {
                document.querySelectorAll('#numPos button').forEach(x => x.classList.remove('active'));
                b.classList.add('active');
            });
        });
        document.getElementById('numMargin').addEventListener('input', e => {
            document.getElementById('numMarginVal').textContent = e.target.value + ' pt';
        });
        document.getElementById('btnApplyNumbers').addEventListener('click', () => this.applyNumbers());

        /* ---------- MARCA DE AGUA ---------- */
        document.getElementById('wmOpacity').addEventListener('input', e => {
            document.getElementById('wmOpacityVal').textContent = e.target.value + '%';
        });
        document.getElementById('wmAngle').addEventListener('input', e => {
            document.getElementById('wmAngleVal').textContent = e.target.value + '°';
        });
        document.getElementById('btnApplyWatermark').addEventListener('click', () => this.applyWatermark());

        /* ---------- SELLO DE IMAGEN ---------- */
        const drop = document.getElementById('stampDrop');
        const input = document.getElementById('stampInput');
        drop.addEventListener('click', () => input.click());
        drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('dragover'); });
        drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
        drop.addEventListener('drop', e => {
            e.preventDefault();
            drop.classList.remove('dragover');
            const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
            if (f) this.setStamp(f);
        });
        input.addEventListener('change', e => {
            if (e.target.files[0]) this.setStamp(e.target.files[0]);
            input.value = '';
        });

        document.querySelectorAll('#stampPos button').forEach(b => {
            b.addEventListener('click', () => {
                document.querySelectorAll('#stampPos button').forEach(x => x.classList.remove('active'));
                b.classList.add('active');
            });
        });
        document.getElementById('stampOpacity').addEventListener('input', e => {
            document.getElementById('stampOpacityVal').textContent = e.target.value + '%';
        });
        document.getElementById('stampAngle').addEventListener('input', e => {
            document.getElementById('stampAngleVal').textContent = e.target.value + '°';
        });
        document.getElementById('stampMargin').addEventListener('input', e => {
            document.getElementById('stampMarginVal').textContent = e.target.value + ' pt';
        });
        const scope = document.getElementById('stampScope');
        scope.addEventListener('change', () => {
            document.getElementById('stampRange').disabled = scope.value !== 'range';
        });
        document.getElementById('btnApplyStamp').addEventListener('click', () => this.applyStamp());
    },

    hexToRgb(hex) {
        const m = hex.replace('#', '');
        const r = parseInt(m.substring(0, 2), 16) / 255;
        const g = parseInt(m.substring(2, 4), 16) / 255;
        const b = parseInt(m.substring(4, 6), 16) / 255;
        return PDFLib.rgb(r, g, b);
    },

    /**
     * Coloca texto en la página en coordenadas VISUALES (respetando /Rotate).
     * vx, vy = esquina superior-izquierda del texto en el espacio visual.
     * baseRot = rotación que hace el texto horizontal en pantalla (0/90/180/270).
     */
    drawVisualText(page, text, font, size, color, vx, vy, extraAngle = 0, opacity = 1) {
        const { width: pw, height: ph } = page.getSize();
        const r = ((page.getRotation().angle % 360) + 360) % 360;
        const tw = font.widthOfTextAtSize(text, size);
        let x, y;

        if (r === 0) {
            x = vx; y = ph - vy - size;
        } else if (r === 90) {
            x = vy + size; y = vx;
        } else if (r === 180) {
            x = pw - vx - tw; y = vy + size;
        } else {
            x = pw - vy - size; y = ph - vx - tw;
        }
        page.drawText(text, {
            x, y, size, font, color,
            rotate: PDFLib.degrees(r + extraAngle),
            opacity
        });
        return tw;
    },

    async buildStampedDoc() {
        const doc = await PDFLib.PDFDocument.create();
        for (const p of pdfStudio.pages) {
            const src = await PDFLib.PDFDocument.load(p.bytes, { ignoreEncryption: true });
            const [pg] = await doc.copyPages(src, [0]);
            pg.setRotation(PDFLib.degrees((pg.getRotation().angle + p.rotation) % 360));
            doc.addPage(pg);
        }
        return doc;
    },

    /* ================= SELLO DE IMAGEN ================= */
    stamp: null,   // {bytes: Uint8Array, type: 'png'|'jpg', name}

    setStamp(file) {
        const reader = new FileReader();
        reader.onload = () => {
            this.stamp = {
                bytes: new Uint8Array(reader.result),
                type: file.type === 'image/jpeg' ? 'jpg' : 'png',
                name: file.name
            };
            document.getElementById('stampDropTxt').textContent = `✓ ${file.name} (${App.fmtSize(file.size)}) — clic para cambiar`;
            document.getElementById('stampDrop').style.borderColor = 'var(--accent)';
            document.getElementById('stampDrop').style.color = 'var(--accent)';
            App.toast('Sello cargado', file.name, 'success');
        };
        reader.readAsArrayBuffer(file);
    },

    /** Dibuja una imagen en coordenadas VISUALES (respeta /Rotate), igual que drawVisualText */
    drawVisualImage(page, img, iw, ih, vx, vy, extraAngle = 0, opacity = 1) {
        const { width: pw, height: ph } = page.getSize();
        const r = ((page.getRotation().angle % 360) + 360) % 360;
        let x, y;
        if (r === 0) { x = vx; y = ph - vy - ih; }
        else if (r === 90) { x = vy + ih; y = vx; }
        else if (r === 180) { x = pw - vx - iw; y = vy + ih; }
        else { x = pw - vy - ih; y = ph - vx - iw; }
        page.drawImage(img, {
            x, y, width: iw, height: ih,
            rotate: PDFLib.degrees(r + extraAngle),
            opacity
        });
    },

    async applyStamp() {
        if (!pdfStudio.pages.length) return App.toast('Sin páginas', 'Carga un PDF primero', 'warning');
        if (!this.stamp) return App.toast('Falta la imagen', 'Elige el PNG/JPG del sello o firma', 'warning');

        const pct = Math.max(1, Math.min(100, parseFloat(document.getElementById('stampSize').value) || 25)) / 100;
        const opacity = Math.max(0.05, parseInt(document.getElementById('stampOpacity').value) / 100);
        const angle = parseInt(document.getElementById('stampAngle').value) || 0;
        const posKey = document.querySelector('#stampPos button.active').dataset.pos;
        const margin = parseInt(document.getElementById('stampMargin').value) || 0;
        const scope = document.getElementById('stampScope').value;

        let allowed = null;
        if (scope === 'odd') allowed = i => i % 2 === 0;
        else if (scope === 'even') allowed = i => i % 2 === 1;
        else if (scope === 'range') {
            const idxs = pdfStudio.parseRange(document.getElementById('stampRange').value);
            if (!idxs.length) return App.toast('Rango inválido', 'Escribe por ejemplo: 1-3, 5', 'warning');
            const set = new Set(idxs);
            allowed = i => set.has(i);
        }

        App.loading(true, 'Aplicando sello…');
        try {
            const doc = await this.buildStampedDoc();
            const img = this.stamp.type === 'jpg'
                ? await doc.embedJpg(this.stamp.bytes)
                : await doc.embedPng(this.stamp.bytes);
            const aspect = img.height / img.width;

            doc.getPages().forEach((page, i) => {
                if (allowed && !allowed(i)) return;
                const { width: pw, height: ph } = page.getSize();
                const r = ((page.getRotation().angle % 360) + 360) % 360;
                const swap = r === 90 || r === 270;
                const W = swap ? ph : pw;
                const H = swap ? pw : ph;

                const iw = Math.max(20, W * pct);
                const ih = iw * aspect;

                let vx, vy;
                switch (posKey) {
                    case 'tl': vx = margin; vy = margin; break;
                    case 'tc': vx = (W - iw) / 2; vy = margin; break;
                    case 'tr': vx = W - iw - margin; vy = margin; break;
                    case 'ml': vx = margin; vy = (H - ih) / 2; break;
                    case 'mc': vx = (W - iw) / 2; vy = (H - ih) / 2; break;
                    case 'mr': vx = W - iw - margin; vy = (H - ih) / 2; break;
                    case 'bl': vx = margin; vy = H - ih - margin; break;
                    case 'bc': vx = (W - iw) / 2; vy = H - ih - margin; break;
                    default:   vx = W - iw - margin; vy = H - ih - margin;
                }
                try {
                    this.drawVisualImage(page, img, iw, ih, vx, vy, -angle, opacity);
                } catch (e) { /* fuera de página */ }
            });

            pdfStudio.applyMetadata(doc);
            const bytes = await doc.save();
            App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), pdfStudio.outputName('-sello'));
            App.stats.addActions();
            App.toast('Sello aplicado', `${this.stamp.name} · ${pdfStudio.pages.length} página(s)`, 'success');
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo aplicar el sello (¿el JPG/PNG está dañado?)', 'error');
        } finally {
            App.loading(false);
        }
    },

    /* ================= NÚMEROS ================= */
    numberLabel(n, total, fmt) {
        switch (fmt) {
            case 'dash': return `- ${n} -`;
            case 'slash': return `${n} / ${total}`;
            case 'pagina': return `Página ${n} de ${total}`;
            default: return String(n);
        }
    },

    async applyNumbers() {
        if (!pdfStudio.pages.length) return App.toast('Sin páginas', 'Carga un PDF primero', 'warning');

        const posKey = document.querySelector('#numPos button.active').dataset.pos;
        const start = parseInt(document.getElementById('numStart').value) || 1;
        const size = Math.max(6, parseInt(document.getElementById('numFontSize').value) || 12);
        const fmt = document.getElementById('numFormat').value;
        const color = this.hexToRgb(document.getElementById('numColor').value);
        const margin = parseInt(document.getElementById('numMargin').value) || 24;
        const total = start + pdfStudio.pages.length - 1;

        App.loading(true, 'Aplicando numeración…');
        try {
            const doc = await this.buildStampedDoc();
            const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);

            doc.getPages().forEach((page, i) => {
                const { width: pw, height: ph } = page.getSize();
                const r = ((page.getRotation().angle % 360) + 360) % 360;
                const swap = r === 90 || r === 270;
                const W = swap ? ph : pw;
                const H = swap ? pw : ph;

                const label = this.numberLabel(start + i, total, fmt);
                const tw = font.widthOfTextAtSize(label, size);

                let vx, vy;
                switch (posKey) {
                    case 'tl': vx = margin; vy = margin; break;
                    case 'tc': vx = (W - tw) / 2; vy = margin; break;
                    case 'tr': vx = W - tw - margin; vy = margin; break;
                    case 'bl': vx = margin; vy = H - margin - size; break;
                    case 'bc': vx = (W - tw) / 2; vy = H - margin - size; break;
                    case 'br': vx = W - tw - margin; vy = H - margin - size; break;
                }
                this.drawVisualText(page, label, font, size, color, vx, vy);
            });

            pdfStudio.applyMetadata(doc);
            const bytes = await doc.save();
            App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), pdfStudio.outputName('-numerado'));
            App.stats.addActions();
            App.toast('Numeración aplicada', `${pdfStudio.pages.length} páginas numeradas`, 'success');
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo aplicar la numeración', 'error');
        } finally {
            App.loading(false);
        }
    },

    /* ================= MARCA DE AGUA ================= */
    async applyWatermark() {
        if (!pdfStudio.pages.length) return App.toast('Sin páginas', 'Carga un PDF primero', 'warning');

        const text = document.getElementById('wmText').value.trim();
        if (!text) return App.toast('Falta el texto', 'Escribe el texto de la marca de agua', 'warning');

        const size = Math.max(8, parseInt(document.getElementById('wmFontSize').value) || 48);
        const color = this.hexToRgb(document.getElementById('wmColor').value);
        const opacity = parseInt(document.getElementById('wmOpacity').value) / 100;
        const angle = parseInt(document.getElementById('wmAngle').value) || 0;
        const pos = document.getElementById('wmPos').value;

        App.loading(true, 'Aplicando marca de agua…');
        try {
            const doc = await this.buildStampedDoc();
            const font = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);

            doc.getPages().forEach(page => {
                const { width: pw, height: ph } = page.getSize();
                const r = ((page.getRotation().angle % 360) + 360) % 360;
                const swap = r === 90 || r === 270;
                const W = swap ? ph : pw;
                const H = swap ? pw : ph;
                const tw = font.widthOfTextAtSize(text, size);

                const targets = [];
                if (pos === 'tile') {
                    const stepX = tw * 1.35 + 40;
                    const stepY = size * 3.4;
                    for (let vy = size; vy < H; vy += stepY) {
                        for (let vx = -tw / 3; vx < W; vx += stepX) {
                            targets.push([vx, vy]);
                        }
                    }
                } else if (pos === 'top') {
                    targets.push([(W - tw) / 2, size + 20]);
                } else if (pos === 'bottom') {
                    targets.push([(W - tw) / 2, H - size - 20]);
                } else {
                    targets.push([(W - tw) / 2, (H - size) / 2]);
                }

                targets.forEach(([vx, vy]) => {
                    try {
                        this.drawVisualText(page, text, font, size, color, vx, vy, -angle, opacity);
                    } catch (e) { /* fuera de página */ }
                });
            });

            pdfStudio.applyMetadata(doc);
            const bytes = await doc.save();
            App.downloadBlob(new Blob([bytes], { type: 'application/pdf' }), pdfStudio.outputName('-marca'));
            App.stats.addActions();
            App.toast('Marca de agua aplicada', `«${text}» en ${pdfStudio.pages.length} páginas`, 'success');
        } catch (err) {
            console.error(err);
            App.toast('Error', 'No se pudo aplicar la marca de agua', 'error');
        } finally {
            App.loading(false);
        }
    }
};

window.PDFAnnotate = PDFAnnotate;
