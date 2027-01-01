# Studio PRO — Procesamiento Local de PDF e Imágenes (v10.4)

[Read in English](README.en.md) · [![Pruebas](https://github.com/Alexis08041992/studio-pro/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/Alexis08041992/studio-pro/actions/workflows/tests.yml)

Suite documental **100 % en navegador** para preparar anexos fotográficos A4, unir/dividir/recortar PDF, comprimir por peso objetivo en MB, comparar versiones (visual y texto), ejecutar OCR local con WebAssembly, extraer tablas a Excel/Word y aplicar **testado irreversible** sin subir un solo byte a servidores externos.

- **Demo en producción:** [alexisojeda.com.ar/publico/apps/01-desarrollo/gestor-de-archivos-pro/](https://alexisojeda.com.ar/publico/apps/01-desarrollo/gestor-de-archivos-pro/index.html)
- **Caso documentado:** [alexisojeda.com.ar/portfolio/studio-pro](https://alexisojeda.com.ar/portfolio/studio-pro)

---

### Novedades de la versión 10.4

Al comparar PDF, Studio alinea páginas por texto y vista previa antes de comprobar los cambios. El selector indica ambos números cuando se desplazan. Si se repiten hojas o cambia el orden, revisá los pares y desactivá la alineación para comparar por posición.

La salida Word intenta reconstruir tablas simples y bloques a dos columnas a partir de texto seleccionable. Desactivá la detección para obtener texto por líneas. Revisá celdas combinadas, diseños complejos y escaneos. El OCR devuelve texto sin maquetación.

### Uso desde el celular

Elegí **Imagen** o **PDF** arriba. Al editar una foto, desplazá los ajustes debajo de la vista previa. El menú de tres puntos permite comparar, cambiar la foto o procesar un lote. En horizontal, los controles quedan al costado en pantallas bajas.

En **PDF**, abrí **Herramientas** para elegir una tarea. Tocá una página para ampliarla, girarla, moverla, duplicarla o borrarla. Usá las casillas para operar sobre varias páginas. **Opciones** reúne el nombre de salida, la compresión y los metadatos. Cambiar de módulo conserva los archivos durante la sesión.

## 1. Problema real y restricciones

En tareas documentales cotidianas de estudios profesionales, peritos y oficinas (expedientes, informes técnicos, legajos fotográficos), las herramientas gratuitas en la nube imponen tres frenos críticos:
1. **Privacidad:** subir documentación sensible o reservada a servidores de terceros es inaceptable.
2. **Límites operativos:** topes estrictos de peso por archivo (por ejemplo, portales que exigen `< 5 MB`), límites de tandas o marcas de agua.
3. **Falso testado (censura reversible):** dibujar un rectángulo negro sobre un PDF vectorial deja el texto subyacente intacto y copiable con `Ctrl+C`.

**Restricción de diseño:** la aplicación debía correr íntegramente dentro del equipo del usuario, funcionar incluso sin conexión a internet y bloquear por política del navegador cualquier intento de exfiltración de red.

---

## 2. Decisiones de arquitectura y alternativas descartadas

```
index.html (CSP estricta: connect-src 'self' blob:; form-action 'none')
 ├── css/ (tokens.css, base.css, editor.css, pdf.css)
 └── js/
      ├── core.js                → Utilidades base, descargas Blob y gestión de estado UI
      ├── editor*.js             → Lienzo de imagen, anotaciones, borrado y lotes de anexos A4
      ├── pdf-engine.js          → Carga diferida (lazy) de PDF.js con isEvalSupported: false
      ├── pdf*.js                → Mesa de páginas, combinación, rotación, sellos y testado
      ├── studio-tools.js        → Workers/jobs cancelables (AbortSignal) y helpers de render
      ├── studio-workflows.js    → Compresión por peso objetivo, extracción de tablas y PDF→DOCX
      ├── studio-review.js       → Recorte con vista previa en puntos y comparador visual/texto
      └── vendor/                → PDF.js + CMaps/WASM, PDF-LIB, Tesseract LSTM WASM, JSZip, DOCX
```

- **Por qué Vanilla JS modular + motores WASM autohospedados (y qué se descartó):**
  - *Descartado:* backend en Python/Node con subida temporal de archivos (agrega costo de cómputo en VPS, latencia de subida en PDFs de 80 MB y superficie de exposición de datos).
  - *Descartado:* cargar `PDF.js` o `Tesseract.js` desde CDNs públicos (rompe la ejecución offline e impide cerrar `connect-src 'self'`). Todos los binarios `.wasm`, CMaps y fuentes estándar viven en `js/vendor/`.
- **Compresión por peso objetivo con preservación prioritaria de texto:** `optimizePdf` (`js/studio-workflows.js`) intenta primero reempaquetar páginas vectoriales conservando el texto seleccionable; recién si el tamaño supera el límite pedido en MB recorre 5 perfiles progresivos de rasterización calibrada (`scale 1.6 / q 0.76` hasta `scale 0.53 / q 0.22`) informando explícitamente al usuario si el resultado conserva texto o quedó rasterizado.

---

## 3. Flujo con IA y auditoría humana

El desarrollo combinó diseño de flujos propios con asistencia de agentes de programación (**Codex** y **Antigravity**), aplicando controles humanos y correcciones sobre fallos concretos detectados en auditoría:

1. **Testado realmente irreversible vs. capa superficial:** un borrador inicial asistido proponía superponer rectángulos oscuros con `pdf-lib` sobre la página original, lo que dejaba la capa de texto seleccionable debajo. Se corrigió exigiendo rasterización de las páginas intervenidas y eliminación de metadatos previos para que el contenido testado deje de existir físicamente en el árbol del PDF.
2. **Condiciones de carrera y fugas de memoria en Canvas:** al cambiar de archivo o ajustar parámetros mientras corría una tarea pesada (OCR o reducción multi-página), los callbacks asíncronos podían pisar el resultado nuevo o agotar RAM con lienzos huérfanos. Se introdujeron contadores de revisión (`weightRevision`, `cropRevision`, `compareRevision`), cancelación real con `AbortController` (`runJob`) y limpieza explícita de dimensiones de `HTMLCanvasElement` (`clearCanvas`) en bloques `finally`.
3. **Endurecimiento de `PDF.js` y CSP:** se desactivó explícitamente `isEvalSupported: false` en `js/pdf-engine.js` y se fijó una política `Content-Security-Policy` en `index.html` con `default-src 'self'`, `object-src 'none'` y `form-action 'none'`.

---

## 4. Pruebas rápidas y verificación del PDF exportado

No requiere instalar dependencias pesadas para verificar la integridad del proyecto.

### Ejecutar la batería de verificación automática (Node.js 18+)

```bash
node --test tests/verify.test.mjs
# o bien:
npm test
```

La suite verifica automáticamente:
- Vigencia de las directivas de seguridad y aislamiento de red en `Content-Security-Policy` (`connect-src 'self' blob:`, `form-action 'none'`, `object-src 'none'`).
- Ausencia total de scripts o hojas de estilo cargadas desde CDNs externos.
- Configuración `isEvalSupported: false` en el motor PDF y sintaxis válida de todos los módulos propios (`vm.Script`).
- Presencia del worker de PDF.js, las bibliotecas principales y los directorios de CMaps, fuentes y WASM.

### Probar el testado de un PDF en Chromium

Con Python 3.12 en un entorno virtual, desde la raíz del proyecto, ejecutá lo siguiente. La primera instalación descarga Chromium y las dependencias de desarrollo.

```bash
python -m pip install -r tests/requirements.txt
python -m playwright install chromium
python tests/test_redaction.py
python tests/test_mobile.py
python tests/test_documents.py
```

La prueba genera dos páginas sintéticas, abre la aplicación en localhost, cubre una zona de la primera página y examina el PDF descargado con PyMuPDF. Comprueba el color de la máscara en la imagen incrustada, la ausencia de texto extraíble en esa página, el texto de control de la segunda, las dimensiones y la eliminación del autor original. Es una prueba de regresión para este caso concreto. Revisá siempre el archivo exportado antes de compartirlo.

### Levantar localmente en navegador

```bash
npx --yes serve .
```

Abrir la URL local indicada en consola (por ejemplo `http://localhost:3000`).

---

## Licencia

Distribuido bajo licencia [MIT](LICENSE) para el código propio de la aplicación. Las librerías de terceros en `js/vendor/` (`PDF.js`, `pdf-lib`, `Tesseract.js`, `Cropper.js`, `JSZip`, `docx`) conservan sus respectivas licencias libres originales (Apache-2.0 / MIT).
