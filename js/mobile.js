'use strict';

// Keep document state and editing operations in the desktop controllers.
window.addEventListener('DOMContentLoaded', () => {
    const narrow = matchMedia('(max-width: 760px), (max-width: 1024px) and (pointer: coarse)');
    const byId = id => document.getElementById(id);
    const editor = byId('module-editor');
    const pdf = byId('module-pdf');
    const content = byId('content');
    const sheet = byId('mobileSheet');
    const tools = byId('pdfTools');
    const batch = byId('studioBatch');
    const options = byId('pdfOptions');
    const shortcuts = document.querySelector('.studio-shortcuts');
    const panel = editor.querySelector('.panel-scroll');
    const pdfLabels = {
        organize: 'Organizar', split: 'Dividir', crop: 'Recortar', compare: 'Comparar',
        word: 'Word y OCR', redact: 'Ocultar datos', target: 'Reducir peso', table: 'Excel',
        toimg: 'PDF a fotos', fromimg: 'Fotos a PDF', numbers: 'Numerar',
        watermark: 'Marca de agua', stamp: 'Sello'
    };

    function openMenu(title, groups) {
        const items = byId('sheetItems');
        items.replaceChildren();
        byId('sheetTitle').textContent = title;
        for (const [heading, choices] of groups) {
            if (heading) {
                const h = document.createElement('h3');
                h.textContent = heading;
                items.append(h);
            }
            const grid = document.createElement('div');
            for (const [label, icon, action, disabled, selected] of choices) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn ghost';
                button.disabled = !!disabled;
                if (selected) button.setAttribute('aria-current', 'true');
                const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                const use = document.createElementNS(svg.namespaceURI, 'use');
                svg.setAttribute('class', 'ico');
                svg.setAttribute('aria-hidden', 'true');
                use.setAttribute('href', '#i-' + icon);
                svg.append(use);
                button.append(svg, label);
                button.addEventListener('click', () => {
                    sheet.close();
                    action();
                });
                grid.append(button);
            }
            items.append(grid);
        }
        sheet.showModal();
        sheet.scrollTop = 0;
    }

    byId('closeSheet').onclick = () => sheet.close();
    sheet.addEventListener('click', e => {
        if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) sheet.close();
    });

    function changeModule() {
        if (narrow.matches) document.querySelector('#toast.success')?.classList.remove('show');
        const editing = editor.classList.contains('active');
        for (const b of document.querySelectorAll('.mobile-modes button')) {
            b.setAttribute('aria-pressed', String(b.dataset.module === (editing ? 'editor' : 'pdf')));
        }
        if (narrow.matches) {
            content.scrollTop = 0;
            setOptions(false);
        }
    }

    for (const b of document.querySelectorAll('.mobile-modes button')) {
        b.onclick = () => {
            if (b.dataset.module === 'editor') batch.open = false;
            document.querySelector('[data-target="module-' + b.dataset.module + '"]').click();
        };
    }
    document.querySelectorAll('.nav-item').forEach(item => item.addEventListener('click', changeModule));
    byId('mobileTheme').onclick = () => byId('themeToggle').click();

    // Preserve the existing batch editor and its selected files when switching views.
    const refreshImage = () => {
        if (editor.classList.contains('active') && window.imgEditor?.cropper) {
            requestAnimationFrame(() => imgEditor.cropper?.resize());
        }
    };
    batch.addEventListener('toggle', () => {
        if (!narrow.matches) return;
        content.scrollTop = 0;
        if (!batch.open) refreshImage();
    });
    byId('closeBatch').onclick = () => {
        batch.open = false;
        document.querySelector('[data-module="editor"]').focus();
    };
    shortcuts.addEventListener('click', () => {
        if (narrow.matches) content.scrollTop = 0;
    });

    byId('imageMore').onclick = () => {
        const control = (id, label, icon) => [label, icon, () => byId(id).click(), byId(id).disabled];
        openMenu('Acciones de imagen', [
            ['Vista', [control('btnFit', 'Ajustar a pantalla', 'fit'), control('btnReal', 'Tamaño real', 'real'),
                control('btnCompare', 'Comparar', 'eye')]],
            ['Archivo', [control('btnOpenImg', 'Otra imagen', 'upload'),
                ['Fotos por lote', 'file-img', () => shortcuts.querySelector('[data-studio-task="annex"]').click()],
                control('btnRemoveImg', 'Quitar imagen', 'trash')]]
        ]);
    };
    byId('btnCompare').addEventListener('click', () => {
        const overlay = byId('compareOverlay');
        if (!overlay) return;
        const close = document.createElement('button');
        close.className = 'btn ghost mobile-only';
        close.textContent = 'Cerrar comparación';
        close.onclick = () => {
            byId('btnCompare').click();
            byId('imageMore').focus();
        };
        overlay.append(close);
        if (narrow.matches) close.focus();
    });
    const tabs = editor.querySelectorAll('#edTabs .tab-btn');
    function syncTabs() {
        for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.classList.contains('active')));
    }
    tabs.forEach(tab => tab.addEventListener('click', () => {
        syncTabs();
        if (narrow.matches) panel.scrollTop = 0;
    }));
    syncTabs();

    function setOptions(open) {
        options.setAttribute('aria-expanded', String(open));
        pdf.classList.toggle('show-options', open);
    }
    options.onclick = () => {
        setOptions(!pdf.classList.contains('show-options'));
        content.scrollTop = 0;
    };
    byId('mobileFromImages').onclick = () => byId('btnLoadImgs').click();
    byId('mobilePages').onclick = () => pdfStudio.switchTab('organize');
    byId('mobileAddPdf').onclick = () => byId('btnLoadPdf').click();

    function syncPdf() {
        const tab = pdfStudio.activeTab;
        const independent = tab === 'compare' || tab === 'fromimg';
        const count = pdfStudio.pages.length;
        pdf.dataset.tool = tab;
        pdf.classList.toggle('has-pages', count > 0);
        tools.querySelector('span').textContent = tab === 'organize' ? 'Herramientas' : pdfLabels[tab];
        byId('mobileAddPdf').hidden = independent;
        byId('mobilePages').hidden = tab === 'organize' || (!count && !independent);
        byId('mobilePages').textContent = count ? count + (count === 1 ? ' página' : ' páginas') : 'Organizar';
        if (!count) setOptions(false);
    }
    document.addEventListener('studio:pdfchange', syncPdf);
    document.addEventListener('studio:pdftab', () => {
        syncPdf();
        setOptions(false);
        if (narrow.matches) content.scrollTop = 0;
    });
    syncPdf();

    tools.onclick = () => {
        const task = (id, icon, label = pdfLabels[id]) => [label, icon, () => {
            pdfStudio.switchTab(id);
            tools.focus({ preventScroll: true });
        }, false, id === pdfStudio.activeTab];
        openMenu('Herramientas PDF', [
            ['Páginas', [task('organize', 'grid'), task('split', 'scissors', 'Dividir o extraer'),
                task('crop', 'crop'), task('compare', 'files', 'Comparar PDF')]],
            ['Procesar', [task('target', 'zap'), task('redact', 'eye', 'Ocultar datos'),
                task('word', 'type'), task('table', 'grid', 'Tablas a Excel'),
                task('fromimg', 'file-img'), task('toimg', 'image')]],
            ['Añadir', [task('numbers', 'hash'), task('watermark', 'droplet'), task('stamp', 'pen')]]
        ]);
    };

    byId('pdfGrid').addEventListener('click', event => {
        const trigger = event.target.closest('.page-tools');
        if (!trigger || !narrow.matches) return;
        const card = trigger.closest('.page-card');
        const index = Array.from(card.parentElement.children).indexOf(card);
        const entry = (key, label, icon, disabled) => [label, icon, () => {
            card.querySelector('[data-act="' + key + '"]').click();
            const next = Array.from(byId('pdfGrid').children).find(el => el.dataset.id === card.dataset.id);
            if (next && key !== 'preview' && key !== 'del') next.querySelector('.page-tools').focus();
        }, disabled];
        openMenu('Página ' + (index + 1), [['', [
            entry('preview', 'Ampliar', 'zoom-in'), entry('rotate', 'Girar 90°', 'rot-cw'),
            entry('left', 'Mover antes', 'chev-l', index === 0),
            entry('right', 'Mover después', 'chev-r', index === pdfStudio.pages.length - 1),
            entry('dup', 'Duplicar', 'copy'), entry('del', 'Eliminar', 'trash')
        ]]]);
    });

    function adapt() {
        if (sheet.open) sheet.close();
        setOptions(false);
        document.body.classList.remove('menu-open');
        if (narrow.matches) content.scrollTop = 0;
        refreshImage();
    }
    narrow.addEventListener('change', adapt);
});
