/**
 * ============================================================
 *  FRONTEND PWA: AUTOCONTROL (Empresas Polar)
 *  Créditos: Christian Silva, Rober Aparicio,
 *            Evelia Colmenarez, Rafael Torres y Carlos Betancourd
 *  Versión: 1.3 (Diciembre 2026) — Selección múltiple dinámica en Empaque
 * ============================================================
 */

const CONFIG = {
  APP_VERSION: 'v1.3',
  SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbw6AuJCfQLZJ85Sl88c1AbTPTbELa1zxfXcqXRBXmIkW5gq5-2oTK6FZXabTwFVzV0/exec',
  MAX_IMAGE_SIDE: 1280,   // Resolución óptima para leer formatos y pesar poco
  JPEG_QUALITY: 0.72,     // Peso típico resultante: ~100–220 KB por foto
  SEND_TIMEOUT_MS: 45000,
  META_KEY: 'autocontrol_polar_meta_v1',
  DB_NAME: 'autocontrol_polar_db',
  DB_VERSION: 1
};

const TABS = [
  {
    key: 'fabrica',
    area: 'Fábrica',
    icon: '🏭',
    modulos: [
      { id: 'fab_degerminacion', nombre: 'Autocontrol de la calidad en Desgerminación' },
      { id: 'fab_laminacion', nombre: 'Autocontrol de la calidad en la Laminación' },
      { id: 'fab_molienda', nombre: 'Autocontrol de la calidad en la Molienda' }
    ]
  },
  {
    key: 'empaque',
    area: 'Empaque',
    icon: '📦',
    modulos: [
      {
        id: 'emp_maquina',
        nombre: 'Autocontrol por Máquina',
        validatorLabel: 'Máquina',
        validatorLabelPlural: 'las máquinas',
        validatorOptions: ['Rov1', 'Rov2', '6', '7', '8', '9', '10', '11']
      },
      {
        id: 'emp_enfardador',
        nombre: 'Autocontrol por Enfardador',
        validatorLabel: 'Enfardador',
        validatorLabelPlural: 'los enfardadores',
        validatorOptions: ['N1', 'N4', 'N5', 'N6']
      },
      {
        id: 'emp_paletizadora',
        nombre: 'Autocontrol por Paletizadora',
        validatorLabel: 'Paletizadora',
        validatorLabelPlural: 'las paletizadoras',
        validatorOptions: ['N1', 'N4', 'N5', 'N6']
      }
    ]
  },
  {
    key: 'recepcion',
    area: 'Recepción',
    icon: '🚚',
    modulos: [
      { id: 'rec_transferencia', nombre: 'Autocontrol de Calidad en Transferencia de Planta' },
      { id: 'rec_prelimpieza', nombre: 'Autocontrol en la Prelimpieza de las Materias Primas' },
      { id: 'rec_secado', nombre: 'Autocontrol de Secado en Materias Primas' },
      { id: 'rec_movimiento', nombre: 'Autocontrol de Movimiento de Materia Prima' }
    ]
  }
];

const MODULO_MAP = new Map();
TABS.forEach((tab) => {
  tab.modulos.forEach((m) => {
    MODULO_MAP.set(m.id, {
      ...m,
      tabKey: tab.key,
      area: tab.area,
      icon: tab.icon
    });
  });
});

let db = null;
let saveObsTimer = null;
let deferredInstallPrompt = null;

const state = {
  meta: {
    fecha: fechaLocalHoy(),
    turno: turnoSugerido(),
    supervisor: '',
    activeTab: 'fabrica'
  },
  borradores: {},
  cola: [],
  invalidEquipos: {},     // moduloId -> Set(equipo | '__LEGACY__')
  isSending: false,
  lastPdf: null,          // { blob, fileName, whatsappText, statusText, pages, sizeKB }
  lastPdfByModule: {}     // moduloId -> mismo objeto (sesión actual)
};

/* ================= INICIALIZACIÓN ================= */

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('versionBadge').textContent = CONFIG.APP_VERSION;
  registrarServiceWorker();
  configurarInstaladorPWA();
  solicitarPersistenciaAlmacenamiento();

  cargarMetaLocal();
  sincronizarControlesMeta();
  enlazarEventosGlobales();
  actualizarEstadoRed();

  try {
    db = await abrirBD();
    await cargarBorradoresYCola();
  } catch (err) {
    mostrarToast('⚠️ No se pudo abrir el almacenamiento local del navegador.', 'warn', 4500);
    inicializarBorradoresEnMemoria();
  }

  renderTodo();
});

function registrarServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function solicitarPersistenciaAlmacenamiento() {
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => {});
  }
}

/* ================= INSTALADOR PWA (Android / iOS) ================= */

function estaInstaladaComoApp() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function configurarInstaladorPWA() {
  const btn = document.getElementById('btnInstallApp');
  if (!btn) return;

  if (estaInstaladaComoApp()) {
    btn.classList.add('hidden');
    return;
  }

  btn.classList.remove('hidden');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    btn.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    btn.classList.add('hidden');
    mostrarToast('✅ AUTOCONTROL instalada en tu pantalla de inicio.', 'ok', 3500);
  });

  btn.addEventListener('click', async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const result = await deferredInstallPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
      if (result.outcome === 'accepted') {
        btn.classList.add('hidden');
      }
      deferredInstallPrompt = null;
      return;
    }
    abrirGuiaInstalacion();
  });
}

function abrirGuiaInstalacion() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const body = document.getElementById('installModalBody');

  if (isIOS) {
    body.innerHTML = `
      <ol class="install-steps">
        <li>Abre esta página en <strong>Safari</strong>.</li>
        <li>Toca el botón <strong>Compartir</strong> (cuadro con flecha hacia arriba).</li>
        <li>Elige <strong>Agregar a pantalla de inicio</strong> y pulsa <strong>Agregar</strong>.</li>
      </ol>
      <p class="modal-tip">Si el ícono sale genérico, asegúrate de haber subido <code>apple-touch-icon.png</code> a tu repositorio en GitHub.</p>
    `;
  } else {
    body.innerHTML = `
      <ol class="install-steps">
        <li>Abre esta página en <strong>Google Chrome</strong> (o Edge).</li>
        <li>Toca el menú <strong>⋮</strong> (arriba a la derecha).</li>
        <li>Selecciona <strong>Instalar aplicación</strong> o <strong>Agregar a pantalla principal</strong>.</li>
      </ol>
      <p class="modal-tip">Para que Chrome habilite el ícono oficial, confirma que subiste <code>icon-192.png</code>, <code>icon-512.png</code> e <code>icon-maskable-512.png</code> a la raíz de GitHub.</p>
    `;
  }

  document.getElementById('installModal').classList.remove('hidden');
}

function cerrarGuiaInstalacion() {
  document.getElementById('installModal').classList.add('hidden');
}

/* ================= UTILIDADES ================= */

function fechaLocalHoy() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function horaActualCorta() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function turnoSugerido() {
  const h = new Date().getHours();
  return h >= 6 && h < 18 ? '6-18' : '18-6';
}

function generarId(prefijo = 'ID') {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefijo}-${Date.now()}-${rand}`;
}

function generarIdEnvio() {
  const d = new Date();
  const sello =
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-` +
    `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
  const sufijo = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `AC-${sello}-${sufijo}`;
}

function limpiarParaArchivo(texto) {
  return String(texto || 'autocontrol')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function escapeHtml(txt) {
  return String(txt === undefined || txt === null ? '' : txt)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function moduloUsaValidador(moduloId) {
  const info = MODULO_MAP.get(moduloId);
  return Boolean(info && Array.isArray(info.validatorOptions) && info.validatorOptions.length > 0);
}

function ordenarEquipos(info, lista) {
  const validos = new Set(info.validatorOptions || []);
  const unicos = [...new Set((lista || []).filter((eq) => validos.has(eq)))];
  return unicos.sort(
    (a, b) => info.validatorOptions.indexOf(a) - info.validatorOptions.indexOf(b)
  );
}

function crearSlotVacio(equipo = '') {
  return {
    id: generarId('S'),
    equipo: String(equipo || ''),
    observacion: '',
    base64: '',
    mimeType: 'image/jpeg',
    pesoKB: 0,
    width: 0,
    height: 0
  };
}

function crearBorradorVacio(moduloId) {
  const info = MODULO_MAP.get(moduloId);
  const usaVal = moduloUsaValidador(moduloId);
  return {
    moduloId,
    area: info ? info.area : '',
    modulo: info ? info.nombre : moduloId,
    equiposSeleccionados: [],
    slots: usaVal ? [] : [crearSlotVacio('')],
    estado: 'vacio',
    ultimoEnvio: null,
    actualizadoEn: Date.now()
  };
}

function inicializarBorradoresEnMemoria() {
  MODULO_MAP.forEach((info, moduloId) => {
    if (!state.borradores[moduloId]) {
      state.borradores[moduloId] = crearBorradorVacio(moduloId);
    }
  });
}

function fotosListas(draft) {
  if (!draft || !Array.isArray(draft.slots)) return [];
  return draft.slots.filter((s) => Boolean(s.base64));
}

function slotsDeEquipo(draft, equipo) {
  if (!draft || !Array.isArray(draft.slots)) return [];
  return draft.slots.filter((s) => String(s.equipo || '').trim() === equipo);
}

function fotosDeEquipo(draft, equipo) {
  return slotsDeEquipo(draft, equipo).filter((s) => Boolean(s.base64));
}

function slotsHuerfanos(moduloId) {
  if (!moduloUsaValidador(moduloId)) return [];
  const draft = state.borradores[moduloId];
  if (!draft || !Array.isArray(draft.slots)) return [];
  return draft.slots.filter(
    (s) => !String(s.equipo || '').trim() && (Boolean(s.base64) || String(s.observacion || '').trim().length > 0)
  );
}

function tieneContenido(draft) {
  if (!draft) return false;
  if (Array.isArray(draft.equiposSeleccionados) && draft.equiposSeleccionados.length > 0) {
    return true;
  }
  if (!Array.isArray(draft.slots)) return false;
  return draft.slots.some(
    (s) => Boolean(s.base64) || String(s.observacion || '').trim().length > 0
  );
}

function equipoEsInvalido(moduloId, equipo) {
  return Boolean(state.invalidEquipos[moduloId] && state.invalidEquipos[moduloId].has(equipo));
}

function limpiarErrorEquipo(moduloId, equipo) {
  if (state.invalidEquipos[moduloId]) {
    state.invalidEquipos[moduloId].delete(equipo);
    if (state.invalidEquipos[moduloId].size === 0) {
      delete state.invalidEquipos[moduloId];
    }
  }
}

function scriptUrlConfigurada() {
  const url = String(CONFIG.SCRIPT_URL || '').trim();
  return url.startsWith('https://script.google.com/') && !url.includes('PEGA_AQUI_TU_URL_EXEC');
}

/* ================= ALMACENAMIENTO LOCAL (localStorage + IndexedDB) ================= */

function cargarMetaLocal() {
  try {
    const raw = localStorage.getItem(CONFIG.META_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved.fecha) state.meta.fecha = saved.fecha;
    if (saved.turno === '6-18' || saved.turno === '18-6' || saved.turno === '') {
      state.meta.turno = saved.turno;
    }
    if (typeof saved.supervisor === 'string') state.meta.supervisor = saved.supervisor;
    if (TABS.some((t) => t.key === saved.activeTab)) state.meta.activeTab = saved.activeTab;
  } catch (e) {}
}

function guardarMetaLocal() {
  try {
    localStorage.setItem(CONFIG.META_KEY, JSON.stringify(state.meta));
  } catch (e) {}
  indicadorGuardado('💾 Guardado', false);
}

function abrirBD() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(CONFIG.DB_NAME, CONFIG.DB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains('borradores')) {
        database.createObjectStore('borradores', { keyPath: 'moduloId' });
      }
      if (!database.objectStoreNames.contains('cola')) {
        database.createObjectStore('cola', { keyPath: 'idEnvio' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGetAll(storeName) {
  return new Promise((resolve, reject) => {
    if (!db) return resolve([]);
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(storeName, value) {
  return new Promise((resolve, reject) => {
    if (!db) return resolve();
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function idbDelete(storeName, key) {
  return new Promise((resolve, reject) => {
    if (!db) return resolve();
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function cargarBorradoresYCola() {
  const [borradoresArr, colaArr] = await Promise.all([
    idbGetAll('borradores'),
    idbGetAll('cola')
  ]);

  borradoresArr.forEach((b) => {
    if (!b || !MODULO_MAP.has(b.moduloId)) return;
    const info = MODULO_MAP.get(b.moduloId);
    b.area = info.area;
    b.modulo = info.nombre;

    const rawSlots = Array.isArray(b.slots) ? b.slots : [];

    if (moduloUsaValidador(b.moduloId)) {
      const validos = new Set(info.validatorOptions);
      const candidatos = Array.isArray(b.equiposSeleccionados) ? [...b.equiposSeleccionados] : [];

      const slotsNorm = rawSlots.map((s) => {
        const base = crearSlotVacio('');
        const eq = typeof s.equipo === 'string' && validos.has(s.equipo.trim())
          ? s.equipo.trim()
          : '';
        if (eq) candidatos.push(eq);
        return {
          ...base,
          ...s,
          id: s.id || base.id,
          equipo: eq
        };
      });

      const seleccionados = ordenarEquipos(info, candidatos);
      // Conservar slots de equipos elegidos y cualquier slot previo con foto/observación sin equipo
      const slotsFinal = slotsNorm.filter((s) => {
        if (s.equipo && seleccionados.includes(s.equipo)) return true;
        if (!s.equipo && (Boolean(s.base64) || String(s.observacion || '').trim().length > 0)) {
          return true;
        }
        return false;
      });

      // Garantizar al menos 1 espacio por cada equipo seleccionado
      seleccionados.forEach((eq) => {
        if (!slotsFinal.some((s) => s.equipo === eq)) {
          slotsFinal.push(crearSlotVacio(eq));
        }
      });

      b.equiposSeleccionados = seleccionados;
      b.slots = slotsFinal;
    } else {
      b.equiposSeleccionados = [];
      b.slots = rawSlots.length > 0
        ? rawSlots.map((s) => {
            const base = crearSlotVacio('');
            return { ...base, ...s, id: s.id || base.id, equipo: '' };
          })
        : [crearSlotVacio('')];
    }

    state.borradores[b.moduloId] = b;
  });

  inicializarBorradoresEnMemoria();
  state.cola = Array.isArray(colaArr)
    ? colaArr.sort((a, b) => (a.creadoEn || 0) - (b.creadoEn || 0))
    : [];
}

async function guardarBorrador(moduloId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  draft.actualizadoEn = Date.now();
  indicadorGuardado('Guardando...', true);
  try {
    await idbPut('borradores', draft);
    indicadorGuardado('💾 Guardado', false);
  } catch (err) {
    indicadorGuardado('⚠️ Sin espacio local', true);
    mostrarToast('⚠️ No se pudo guardar el borrador en el teléfono.', 'warn');
  }
}

/* ================= COMPRESIÓN DE IMÁGENES ================= */

function comprimirImagen(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Selecciona un archivo de imagen válido.'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        let { naturalWidth: w, naturalHeight: h } = img;
        if (!w || !h) {
          throw new Error('Dimensiones de imagen no válidas.');
        }

        const ladoMayor = Math.max(w, h);
        if (ladoMayor > CONFIG.MAX_IMAGE_SIDE) {
          const escala = CONFIG.MAX_IMAGE_SIDE / ladoMayor;
          w = Math.round(w * escala);
          h = Math.round(h * escala);
        }

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const dataUrl = canvas.toDataURL('image/jpeg', CONFIG.JPEG_QUALITY);
        const commaIdx = dataUrl.indexOf(',');
        const b64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
        const pesoKB = Math.max(1, Math.round((b64Len * 3) / 4 / 1024));

        URL.revokeObjectURL(objectUrl);
        resolve({
          base64: dataUrl,
          mimeType: 'image/jpeg',
          pesoKB,
          width: w,
          height: h
        });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo procesar la imagen seleccionada.'));
    };

    img.src = objectUrl;
  });
}

/* ================= GENERADOR PDF 1.4 PURO (OFFLINE, SIN DEPENDENCIAS) ================= */

function dataUrlToBytes(dataUrl) {
  const parts = String(dataUrl || '').split(',');
  const b64 = parts.length > 1 ? parts[1] : parts[0];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function readJpegSize(bytes) {
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xFF) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xFF) { i++; continue; }
    if (marker === 0xD8 || marker === 0xD9 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
      i += 2;
      continue;
    }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2) break;
    if (marker === 0xC0 || marker === 0xC1 || marker === 0xC2) {
      const h = (bytes[i + 5] << 8) | bytes[i + 6];
      const w = (bytes[i + 7] << 8) | bytes[i + 8];
      if (w > 0 && h > 0) return { width: w, height: h };
    }
    i += 2 + len;
  }
  return null;
}

function toWinAnsiEscaped(str) {
  const map = {
    0x2013: 0x96,
    0x2014: 0x97,
    0x2018: 0x91,
    0x2019: 0x92,
    0x201C: 0x93,
    0x201D: 0x94,
    0x2022: 0x95,
    0x2026: 0x85,
    0x00A0: 0x20
  };
  let out = '';
  const clean = String(str || '').replace(/[\r\n\t]+/g, ' ');
  for (let i = 0; i < clean.length; i++) {
    let code = clean.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF) { i++; continue; }
    if (map[code] !== undefined) code = map[code];
    if (code === 0x5C) {
      out += '\\\\';
    } else if (code === 0x28) {
      out += '\\(';
    } else if (code === 0x29) {
      out += '\\)';
    } else if (code >= 0x20 && code <= 0x7E) {
      out += String.fromCharCode(code);
    } else if (code >= 0x80 && code <= 0xFF) {
      out += '\\' + code.toString(8).padStart(3, '0');
    }
  }
  return out;
}

function wrapText(text, maxChars, maxLines) {
  const paragraphs = String(text || '').replace(/\r/g, '').split('\n');
  const lines = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      if (lines.length > 0 && lines.length < maxLines) lines.push('');
      continue;
    }
    let current = '';
    for (const w of words) {
      if (w.length > maxChars) {
        if (current) {
          lines.push(current);
          current = '';
        }
        let chunk = w;
        while (chunk.length > maxChars) {
          lines.push(chunk.slice(0, maxChars - 1) + '-');
          chunk = chunk.slice(maxChars - 1);
        }
        current = chunk;
        continue;
      }
      const candidate = current ? current + ' ' + w : w;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        lines.push(current);
        current = w;
      }
    }
    if (current) lines.push(current);
  }

  if (lines.length > maxLines) {
    const sliced = lines.slice(0, maxLines);
    const last = sliced[maxLines - 1];
    sliced[maxLines - 1] = last.length > maxChars - 3
      ? last.slice(0, maxChars - 3) + '...'
      : last + '...';
    return sliced;
  }
  return lines;
}

function asciiBytes(str) {
  const u8 = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    u8[i] = str.charCodeAt(i) & 0x7F;
  }
  return u8;
}

function pdfCirclePath(cx, cy, r) {
  const k = 0.5522847 * r;
  return [
    `${(cx + r).toFixed(2)} ${cy.toFixed(2)} m`,
    `${(cx + r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx + k).toFixed(2)} ${(cy + r).toFixed(2)} ${cx.toFixed(2)} ${(cy + r).toFixed(2)} c`,
    `${(cx - k).toFixed(2)} ${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx - r).toFixed(2)} ${cy.toFixed(2)} c`,
    `${(cx - r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx - k).toFixed(2)} ${(cy - r).toFixed(2)} ${cx.toFixed(2)} ${(cy - r).toFixed(2)} c`,
    `${(cx + k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx + r).toFixed(2)} ${cy.toFixed(2)} c`
  ].join('\n');
}

function generarPdfBlob(report) {
  const items = report.items || [];
  if (items.length === 0) {
    throw new Error('No hay fotos para generar el PDF.');
  }

  const totalPages = items.length;
  const pageIds = [];
  const objDefs = [];

  objDefs.push(null, null, null, null);
  let nextId = 5;

  const pdfText = (fontKey, size, x, y, text) =>
    `BT /${fontKey} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${toWinAnsiEscaped(text)}) Tj ET\n`;

  items.forEach((item, idx) => {
    const jpegBytes = dataUrlToBytes(item.base64);
    const dims = readJpegSize(jpegBytes) || {
      width: Number(item.width) || 1280,
      height: Number(item.height) || 960
    };

    const imgId = nextId++;
    const contentId = nextId++;
    const pageId = nextId++;
    pageIds.push(pageId);

    const hasEquipo = Boolean(String(item.equipo || '').trim());

    let c = '';

    // Cabecera corporativa Empresas Polar (#002D5A + franja cyan #38BDF8)
    c += '0.000 0.176 0.353 rg 0 718 612 74 re f\n';
    c += '0.220 0.741 0.973 rg 0 714 612 4 re f\n';

    // Logo vectorial AUTOCONTROL
    c += '1 1 1 rg 32 732 42 42 re f\n';
    c += '0.000 0.231 0.443 rg 40 744 26 16 re f\n';
    c += '0.000 0.231 0.443 rg 47 760 12 4 re f\n';
    c += '1 1 1 rg\n' + pdfCirclePath(53, 752, 5.2) + '\nf\n';
    c += '0.086 0.639 0.290 RG 1.8 w 1 J 1 j 49.8 752 m 52.0 749.8 l 56.2 754.2 l S\n';

    // Títulos de cabecera
    c += '1 1 1 rg\n';
    c += pdfText('F2', 20, 86, 755, 'AUTOCONTROL');
    c += '0.800 0.878 0.961 rg\n';
    c += pdfText('F1', 10, 86, 738, 'Empresas Polar · Registro fotográfico');

    // Datos de control derecha
    c += '1 1 1 rg\n';
    c += pdfText('F2', 7.8, 388, 759, 'ID: ' + (wrapText(report.idEnvio || 'BORRADOR', 34, 1)[0] || ''));
    c += '0.859 0.918 0.996 rg\n';
    c += pdfText('F1', 7.6, 388, 744, 'Estado: ' + (wrapText(report.estadoTexto || 'Registrado', 36, 1)[0] || ''));
    c += pdfText('F1', 7.4, 388, 731, 'Generado: ' + (report.fechaHoraGen || ''));

    // Tarjeta de metadatos
    c += '0.902 0.941 0.980 rg 0.773 0.851 0.925 RG 1 w 32 612 548 88 re B\n';
    c += '0.773 0.851 0.925 RG 0.8 w 44 656 m 568 656 l S\n';

    c += '0.000 0.231 0.443 rg\n';
    c += pdfText('F2', 7.5, 44, 684, 'FECHA');
    c += pdfText('F2', 7.5, 138, 684, 'TURNO');
    c += pdfText('F2', 7.5, 208, 684, 'SUPERVISOR');
    c += pdfText('F2', 7.5, 456, 684, 'ÁREA');
    c += pdfText('F2', 7.5, 44, 642, 'MÓDULO DE AUTOCONTROL');

    if (hasEquipo) {
      c += pdfText('F2', 7.5, 408, 642, 'EQUIPO / LÍNEA');
      c += pdfText('F2', 7.5, 506, 642, 'FOTO');
    } else {
      c += pdfText('F2', 7.5, 488, 642, 'FOTO');
    }

    c += '0.106 0.165 0.231 rg\n';
    c += pdfText('F1', 10.5, 44, 668, report.fecha || 'Sin fecha');
    c += pdfText('F1', 10.5, 138, 668, report.turno || 'Sin turno');
    const supLine = wrapText(report.supervisor || 'Sin especificar', 36, 1)[0] || '';
    c += pdfText('F1', 10.5, 208, 668, supLine);
    c += pdfText('F1', 10.5, 456, 668, item.area || '');

    const modLines = wrapText(item.modulo || '', hasEquipo ? 54 : 68, 2);
    if (modLines.length === 1) {
      c += pdfText('F2', 10.5, 44, 626, modLines[0]);
    } else {
      c += pdfText('F2', 9.2, 44, 630, modLines[0]);
      c += pdfText('F2', 9.2, 44, 619, modLines[1]);
    }

    if (hasEquipo) {
      c += '0.000 0.231 0.443 rg\n';
      c += pdfText('F2', 12, 408, 625, String(item.equipo).trim());
      c += '0.106 0.165 0.231 rg\n';
      c += pdfText('F2', 11, 506, 626, `${idx + 1} de ${totalPages}`);
    } else {
      c += pdfText('F2', 11, 488, 626, `${idx + 1} de ${totalPages}`);
    }

    // Marco y foto optimizada
    c += '1 1 1 rg 0.773 0.851 0.925 RG 1 w 32 154 548 446 re B\n';
    const maxW = 532;
    const maxH = 430;
    const scale = Math.min(maxW / dims.width, maxH / dims.height);
    const drawW = dims.width * scale;
    const drawH = dims.height * scale;
    const drawX = 32 + (548 - drawW) / 2;
    const drawY = 154 + (446 - drawH) / 2;
    c += `q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(2)} cm /Im${idx} Do Q\n`;

    // Cuadro de observación
    c += '0.980 0.988 1.000 rg 0.773 0.851 0.925 RG 1 w 32 52 548 90 re B\n';
    c += '0.000 0.231 0.443 rg\n';
    c += pdfText('F2', 8.5, 44, 126, 'OBSERVACIÓN:');

    const obsTexto = String(item.observacion || '').trim();
    if (obsTexto) {
      c += '0.106 0.165 0.231 rg\n';
      const obsLines = wrapText(obsTexto, 92, 5);
      obsLines.forEach((line, li) => {
        c += pdfText('F1', 9.5, 44, 110 - li * 12.5, line);
      });
    } else {
      c += '0.353 0.420 0.490 rg\n';
      c += pdfText('F1', 9.5, 44, 109, 'Sin observaciones registradas.');
    }

    // Pie de página con créditos
    c += '0.773 0.851 0.925 RG 0.8 w 32 42 m 580 42 l S\n';
    c += '0.353 0.420 0.490 rg\n';
    c += pdfText(
      'F1',
      6.9,
      32,
      28,
      'Créditos: Christian Silva, Rober Aparicio, Evelia Colmenarez, Rafael Torres y Carlos Betancourd'
    );
    c += '0.000 0.231 0.443 rg\n';
    c += pdfText('F2', 7.5, 518, 28, `Página ${idx + 1} / ${totalPages}`);

    const contentBytes = asciiBytes(c);

    objDefs[imgId - 1] = {
      parts: [
        asciiBytes(
          `<< /Type /XObject /Subtype /Image /Width ${dims.width} /Height ${dims.height} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
        ),
        jpegBytes,
        asciiBytes('\nendstream\n')
      ]
    };

    objDefs[contentId - 1] = {
      parts: [
        asciiBytes(`<< /Length ${contentBytes.length} >>\nstream\n`),
        contentBytes,
        asciiBytes('\nendstream\n')
      ]
    };

    objDefs[pageId - 1] = {
      parts: [
        asciiBytes(
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Im${idx} ${imgId} 0 R >> >> ` +
          `/Contents ${contentId} 0 R >>\n`
        )
      ]
    };
  });

  objDefs[0] = { parts: [asciiBytes('<< /Type /Catalog /Pages 2 0 R >>\n')] };
  objDefs[1] = {
    parts: [asciiBytes(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\n`)]
  };
  objDefs[2] = {
    parts: [asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n')]
  };
  objDefs[3] = {
    parts: [asciiBytes('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\n')]
  };

  const chunks = [];
  let bytePos = 0;
  const push = (u8) => {
    chunks.push(u8);
    bytePos += u8.length;
  };

  push(asciiBytes('%PDF-1.4\n'));
  push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));

  const offsets = new Array(objDefs.length + 1).fill(0);
  for (let i = 0; i < objDefs.length; i++) {
    const id = i + 1;
    offsets[id] = bytePos;
    push(asciiBytes(`${id} 0 obj\n`));
    objDefs[i].parts.forEach((p) => push(p));
    push(asciiBytes('endobj\n'));
  }

  const xrefPos = bytePos;
  push(asciiBytes(`xref\n0 ${objDefs.length + 1}\n`));
  push(asciiBytes('0000000000 65535 f \n'));
  for (let id = 1; id <= objDefs.length; id++) {
    push(asciiBytes(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`));
  }
  push(asciiBytes(`trailer\n<< /Size ${objDefs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`));

  return new Blob(chunks, { type: 'application/pdf' });
}

function construirTextoWhatsApp(report) {
  const lineas = [
    '*AUTOCONTROL · Empresas Polar*',
    `📅 Fecha: ${report.fecha || 'N/A'}`,
    `🕒 Turno: ${report.turno || 'N/A'}`,
    `👤 Supervisor: ${report.supervisor || 'N/A'}`
  ];

  if (report.idEnvio) {
    lineas.push(`🆔 Registro: ${report.idEnvio}`);
  }
  lineas.push(`📌 Estado: ${report.estadoTexto}`);
  lineas.push(`📸 Fotos incluidas: ${report.items.length}`);

  const modulosUnicos = [
    ...new Set(
      report.items.map((x) =>
        x.equipo ? `${x.area} — ${x.modulo} (${x.equipo})` : `${x.area} — ${x.modulo}`
      )
    )
  ];
  lineas.push('');
  lineas.push('*Módulos incluidos:*');
  modulosUnicos.forEach((m) => lineas.push(`• ${m}`));

  const obsItems = report.items.filter((x) => String(x.observacion || '').trim());
  if (obsItems.length > 0) {
    lineas.push('');
    lineas.push('*Observaciones:*');
    obsItems.forEach((x, idx) => {
      const tag = x.equipo ? `[${x.equipo}] ` : '';
      lineas.push(`• (${idx + 1}) ${tag}${String(x.observacion).trim()}`);
    });
  }

  return lineas.join('\n');
}

function prepararYMostrarPdf(report, moduloIdOpcional = null) {
  try {
    const fechaHoraGen = `${fechaLocalHoy()} ${horaActualCorta()}`;
    const enriched = { ...report, fechaHoraGen };
    const blob = generarPdfBlob(enriched);
    const sizeKB = Math.max(1, Math.round(blob.size / 1024));
    const fileName = `${limpiarParaArchivo(enriched.nombreBase)}.pdf`;
    const whatsappText = construirTextoWhatsApp(enriched);

    const pdfObj = {
      blob,
      fileName,
      whatsappText,
      statusText: enriched.estadoTexto,
      pages: enriched.items.length,
      sizeKB
    };

    state.lastPdf = pdfObj;
    if (moduloIdOpcional) {
      state.lastPdfByModule[moduloIdOpcional] = pdfObj;
    }

    document.getElementById('btnLastPdf').classList.remove('hidden');
    abrirModalPdf(pdfObj);
  } catch (err) {
    mostrarToast(`❌ No se pudo generar el PDF: ${err.message || err}`, 'err', 4500);
  }
}

function abrirModalPdf(pdfObj) {
  if (!pdfObj) return;
  state.lastPdf = pdfObj;
  document.getElementById('pdfModalStatus').textContent = pdfObj.statusText;
  document.getElementById('pdfFileName').textContent = pdfObj.fileName;
  document.getElementById('pdfFileMeta').textContent =
    `${pdfObj.pages} página(s) · ~${pdfObj.sizeKB} KB`;

  let canShareFile = false;
  try {
    const testFile = new File([pdfObj.blob], pdfObj.fileName, { type: 'application/pdf' });
    canShareFile = Boolean(navigator.canShare && navigator.canShare({ files: [testFile] }));
  } catch (e) {}

  const tip = document.getElementById('pdfShareTip');
  tip.innerHTML = canShareFile
    ? 'Al pulsar <strong>Compartir PDF por WhatsApp</strong> se abrirá el menú de tu teléfono con el archivo PDF adjunto. Elige WhatsApp y tu grupo o contacto.'
    : 'Tu navegador no permite adjuntar el PDF directamente desde la web. Pulsa <strong>Descargar PDF</strong> y luego compártelo desde WhatsApp como documento.';

  document.getElementById('pdfModal').classList.remove('hidden');
}

function cerrarModalPdf() {
  document.getElementById('pdfModal').classList.add('hidden');
}

function descargarPdfObj(pdfObj) {
  if (!pdfObj) return;
  const url = URL.createObjectURL(pdfObj.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = pdfObj.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  mostrarToast(`⬇️ Descargando ${pdfObj.fileName}`, 'ok', 2500);
}

async function compartirPdfWhatsApp(pdfObj) {
  if (!pdfObj) return;
  try {
    const pdfFile = new File([pdfObj.blob], pdfObj.fileName, { type: 'application/pdf' });
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
      await navigator.share({
        title: pdfObj.fileName,
        text: pdfObj.whatsappText,
        files: [pdfFile]
      });
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  }

  descargarPdfObj(pdfObj);
  mostrarToast('Adjunta el PDF descargado en tu chat de WhatsApp.', 'info', 4000);
}

function abrirWhatsAppSoloTexto(pdfObj) {
  if (!pdfObj) return;
  const url = `https://wa.me/?text=${encodeURIComponent(pdfObj.whatsappText)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

/* ================= EVENTOS GLOBALES ================= */

function sincronizarControlesMeta() {
  document.getElementById('inputFecha').value = state.meta.fecha;
  document.getElementById('inputTurno').value = state.meta.turno;
  document.getElementById('inputSupervisor').value = state.meta.supervisor;
}

function enlazarEventosGlobales() {
  document.getElementById('inputFecha').addEventListener('change', (e) => {
    state.meta.fecha = e.target.value;
    guardarMetaLocal();
  });

  document.getElementById('inputTurno').addEventListener('change', (e) => {
    state.meta.turno = e.target.value;
    guardarMetaLocal();
  });

  document.getElementById('inputSupervisor').addEventListener('input', (e) => {
    state.meta.supervisor = e.target.value;
    guardarMetaLocal();
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tabKey = btn.dataset.tab;
      if (!tabKey || tabKey === state.meta.activeTab) return;
      state.meta.activeTab = tabKey;
      guardarMetaLocal();
      renderPestanas();
      renderModulos();
    });
  });

  const container = document.getElementById('modulesContainer');

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;

    const action = btn.dataset.action;
    const moduloId = btn.dataset.modulo;
    const slotId = btn.dataset.slot;

    if (action === 'toggle-equipo') {
      toggleEquipoModulo(moduloId, btn.dataset.value || '');
    } else if (action === 'take-photo') {
      const input = buscarFileInput(container, 'cam', moduloId, slotId);
      if (input) input.click();
    } else if (action === 'attach-photo') {
      const input = buscarFileInput(container, 'file', moduloId, slotId);
      if (input) input.click();
    } else if (action === 'clear-photo') {
      quitarFotoSlot(moduloId, slotId);
    } else if (action === 'remove-slot') {
      eliminarSlot(moduloId, slotId);
    } else if (action === 'add-slot') {
      agregarSlot(moduloId, '');
    } else if (action === 'add-slot-equipo') {
      agregarSlot(moduloId, btn.dataset.equipo || '');
    } else if (action === 'send-module') {
      enviarModulo(moduloId);
    } else if (action === 'draft-pdf') {
      generarPdfBorradorModulo(moduloId);
    } else if (action === 'open-last-pdf') {
      abrirModalPdf(state.lastPdfByModule[moduloId]);
    } else if (action === 'clear-module') {
      limpiarBorradorModulo(moduloId);
    } else if (action === 'zoom-photo') {
      abrirLightbox(moduloId, slotId);
    }
  });

  container.addEventListener('change', async (e) => {
    const target = e.target;

    // Reasignación de foto heredada de versión anterior (si existía)
    if (target.matches('select[data-action="assign-legacy-equipo"]')) {
      const moduloId = target.dataset.modulo;
      const slotId = target.dataset.slot;
      const equipo = target.value;
      if (equipo) await asignarEquipoASlotHuerfano(moduloId, slotId, equipo);
      return;
    }

    if (!target.matches('input[type="file"][data-modulo][data-slot]')) return;

    const file = target.files && target.files[0];
    const moduloId = target.dataset.modulo;
    const slotId = target.dataset.slot;
    target.value = '';

    if (!file) return;
    await cargarFotoEnSlot(moduloId, slotId, file);
  });

  container.addEventListener('input', (e) => {
    const textarea = e.target;
    if (!textarea.matches('textarea[data-modulo][data-slot]')) return;

    const moduloId = textarea.dataset.modulo;
    const slotId = textarea.dataset.slot;
    const draft = state.borradores[moduloId];
    if (!draft) return;
    const slot = draft.slots.find((s) => s.id === slotId);
    if (!slot) return;

    slot.observacion = textarea.value;
    if (tieneContenido(draft) && draft.estado !== 'borrador') {
      draft.estado = 'borrador';
    }
    indicadorGuardado('Guardando...', true);
    clearTimeout(saveObsTimer);
    saveObsTimer = setTimeout(() => {
      guardarBorrador(moduloId);
    }, 180);
  });

  document.getElementById('btnSendAll').addEventListener('click', enviarTodosLosListos);
  document.getElementById('btnRetryQueue').addEventListener('click', procesarColaPendiente);
  document.getElementById('btnLastPdf').addEventListener('click', () => {
    if (state.lastPdf) abrirModalPdf(state.lastPdf);
  });

  document.getElementById('pdfModalClose').addEventListener('click', cerrarModalPdf);
  document.getElementById('pdfModal').addEventListener('click', (e) => {
    if (e.target.id === 'pdfModal') cerrarModalPdf();
  });
  document.getElementById('btnSharePdfWa').addEventListener('click', () => compartirPdfWhatsApp(state.lastPdf));
  document.getElementById('btnDownloadPdf').addEventListener('click', () => descargarPdfObj(state.lastPdf));
  document.getElementById('btnShareTextWa').addEventListener('click', () => abrirWhatsAppSoloTexto(state.lastPdf));

  document.getElementById('installModalClose').addEventListener('click', cerrarGuiaInstalacion);
  document.getElementById('installModal').addEventListener('click', (e) => {
    if (e.target.id === 'installModal') cerrarGuiaInstalacion();
  });

  document.getElementById('lightboxClose').addEventListener('click', cerrarLightbox);
  document.getElementById('lightbox').addEventListener('click', (e) => {
    if (e.target.id === 'lightbox') cerrarLightbox();
  });

  const flushOnExit = () => {
    guardarMetaLocal();
    Object.keys(state.borradores).forEach((moduloId) => {
      if (tieneContenido(state.borradores[moduloId])) {
        idbPut('borradores', state.borradores[moduloId]).catch(() => {});
      }
    });
  };
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushOnExit();
  });
  window.addEventListener('pagehide', flushOnExit);

  window.addEventListener('online', () => {
    actualizarEstadoRed();
    if (state.cola.length > 0 && scriptUrlConfigurada()) {
      mostrarToast('🟢 Conexión recuperada. Enviando cola pendiente...', 'ok');
      procesarColaPendiente();
    }
  });
  window.addEventListener('offline', actualizarEstadoRed);
}

function buscarFileInput(container, kind, moduloId, slotId) {
  const inputs = container.querySelectorAll('input[type="file"]');
  for (const inp of inputs) {
    if (
      inp.dataset.input === kind &&
      inp.dataset.modulo === moduloId &&
      inp.dataset.slot === slotId
    ) {
      return inp;
    }
  }
  return null;
}

/* ================= ACCIONES SOBRE EQUIPOS Y SLOTS ================= */

async function toggleEquipoModulo(moduloId, valor) {
  const info = MODULO_MAP.get(moduloId);
  const draft = state.borradores[moduloId];
  if (!info || !draft || !valor || !info.validatorOptions.includes(valor)) return;

  if (!Array.isArray(draft.equiposSeleccionados)) {
    draft.equiposSeleccionados = [];
  }

  const yaActivo = draft.equiposSeleccionados.includes(valor);

  if (yaActivo) {
    const slotsEq = slotsDeEquipo(draft, valor);
    const tieneDatos = slotsEq.some(
      (s) => Boolean(s.base64) || String(s.observacion || '').trim().length > 0
    );

    if (tieneDatos) {
      const ok = confirm(
        `¿Desmarcar ${info.validatorLabel} ${valor}? Se borrarán sus fotos y observaciones guardadas.`
      );
      if (!ok) return;
    }

    draft.equiposSeleccionados = draft.equiposSeleccionados.filter((e) => e !== valor);
    draft.slots = draft.slots.filter((s) => String(s.equipo || '').trim() !== valor);
    limpiarErrorEquipo(moduloId, valor);
  } else {
    draft.equiposSeleccionados = ordenarEquipos(info, [...draft.equiposSeleccionados, valor]);
    if (!draft.slots.some((s) => String(s.equipo || '').trim() === valor)) {
      draft.slots.push(crearSlotVacio(valor));
    }
    limpiarErrorEquipo(moduloId, valor);
  }

  draft.estado = tieneContenido(draft) ? 'borrador' : (draft.ultimoEnvio ? 'enviado' : 'vacio');
  await guardarBorrador(moduloId);
  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
}

async function asignarEquipoASlotHuerfano(moduloId, slotId, equipo) {
  const info = MODULO_MAP.get(moduloId);
  const draft = state.borradores[moduloId];
  if (!info || !draft || !info.validatorOptions.includes(equipo)) return;
  const slot = draft.slots.find((s) => s.id === slotId);
  if (!slot) return;

  slot.equipo = equipo;
  if (!Array.isArray(draft.equiposSeleccionados)) draft.equiposSeleccionados = [];
  draft.equiposSeleccionados = ordenarEquipos(info, [...draft.equiposSeleccionados, equipo]);
  limpiarErrorEquipo(moduloId, equipo);
  if (slotsHuerfanos(moduloId).length === 0) {
    limpiarErrorEquipo(moduloId, '__LEGACY__');
  }

  await guardarBorrador(moduloId);
  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
  mostrarToast(`✅ Foto asignada a ${info.validatorLabel} ${equipo}.`, 'ok');
}

async function cargarFotoEnSlot(moduloId, slotId, file) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  const slot = draft.slots.find((s) => s.id === slotId);
  if (!slot) return;

  mostrarToast('Optimizando imagen...', 'info', 1600);
  try {
    const imgData = await comprimirImagen(file);
    slot.base64 = imgData.base64;
    slot.mimeType = imgData.mimeType;
    slot.pesoKB = imgData.pesoKB;
    slot.width = imgData.width;
    slot.height = imgData.height;
    draft.estado = 'borrador';

    if (slot.equipo) {
      limpiarErrorEquipo(moduloId, slot.equipo);
    }

    await guardarBorrador(moduloId);
    reemplazarTarjetaModulo(moduloId);
    actualizarContadoresYResumen();

    const etiqueta = slot.equipo ? ` de ${slot.equipo}` : '';
    mostrarToast(`✅ Foto${etiqueta} guardada (${imgData.width}×${imgData.height} · ~${imgData.pesoKB} KB)`, 'ok');
  } catch (err) {
    mostrarToast(`❌ ${err.message || 'Error al cargar la imagen.'}`, 'err', 4000);
  }
}

async function quitarFotoSlot(moduloId, slotId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  const slot = draft.slots.find((s) => s.id === slotId);
  if (!slot) return;

  slot.base64 = '';
  slot.pesoKB = 0;
  slot.width = 0;
  slot.height = 0;
  draft.estado = tieneContenido(draft) ? 'borrador' : (draft.ultimoEnvio ? 'enviado' : 'vacio');

  await guardarBorrador(moduloId);
  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
}

async function agregarSlot(moduloId, equipo = '') {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  draft.slots.push(crearSlotVacio(equipo));
  await guardarBorrador(moduloId);
  reemplazarTarjetaModulo(moduloId);
}

async function eliminarSlot(moduloId, slotId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  const slot = draft.slots.find((s) => s.id === slotId);
  if (!slot) return;

  if (moduloUsaValidador(moduloId)) {
    const eq = String(slot.equipo || '').trim();
    if (eq && slotsDeEquipo(draft, eq).length <= 1) return;
  } else if (draft.slots.length <= 1) {
    return;
  }

  draft.slots = draft.slots.filter((s) => s.id !== slotId);
  if (slotsHuerfanos(moduloId).length === 0) {
    limpiarErrorEquipo(moduloId, '__LEGACY__');
  }
  draft.estado = tieneContenido(draft) ? 'borrador' : (draft.ultimoEnvio ? 'enviado' : 'vacio');
  await guardarBorrador(moduloId);
  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
}

async function limpiarBorradorModulo(moduloId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  if (!confirm(`¿Seguro que quieres borrar la selección, fotos y observaciones guardadas de "${draft.modulo}"?`)) {
    return;
  }
  draft.equiposSeleccionados = [];
  draft.slots = moduloUsaValidador(moduloId) ? [] : [crearSlotVacio('')];
  delete state.invalidEquipos[moduloId];
  draft.estado = draft.ultimoEnvio ? 'enviado' : 'vacio';
  await guardarBorrador(moduloId);
  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
  mostrarToast('Borrador limpiado.', 'info');
}

function validarEquiposParaEnvio(moduloId, cambiarPestanaSiFalta = false) {
  const info = MODULO_MAP.get(moduloId);
  if (!info || !moduloUsaValidador(moduloId)) return true;

  const draft = state.borradores[moduloId];
  if (!draft) return true;

  const huerfanos = slotsHuerfanos(moduloId).filter((s) => Boolean(s.base64));
  const sinFoto = (draft.equiposSeleccionados || []).filter(
    (eq) => fotosDeEquipo(draft, eq).length === 0
  );

  if (huerfanos.length === 0 && sinFoto.length === 0) {
    delete state.invalidEquipos[moduloId];
    return true;
  }

  const errSet = new Set();
  if (huerfanos.length > 0) errSet.add('__LEGACY__');
  sinFoto.forEach((eq) => errSet.add(eq));
  state.invalidEquipos[moduloId] = errSet;

  if (cambiarPestanaSiFalta && state.meta.activeTab !== info.tabKey) {
    state.meta.activeTab = info.tabKey;
    guardarMetaLocal();
    renderPestanas();
    renderModulos();
  } else {
    reemplazarTarjetaModulo(moduloId);
  }

  if (sinFoto.length > 0) {
    const primero = sinFoto[0];
    mostrarToast(
      `⚠️ Falta foto en ${info.validatorLabel} ${primero}. Tómala, adjúntala o desmárcalo.`,
      'err',
      4500
    );
    requestAnimationFrame(() => {
      const grupos = document.querySelectorAll('.equipo-group');
      for (const g of grupos) {
        if (g.dataset.modulo === moduloId && g.dataset.equipo === primero) {
          g.scrollIntoView({ behavior: 'smooth', block: 'center' });
          break;
        }
      }
    });
  } else {
    mostrarToast(
      `⚠️ Asigna ${info.validatorLabel.toLowerCase()} a la(s) foto(s) pendiente(s) antes de enviar.`,
      'err',
      4500
    );
  }

  return false;
}

function generarPdfBorradorModulo(moduloId) {
  const draft = state.borradores[moduloId];
  const fotos = fotosListas(draft);
  if (fotos.length === 0) {
    mostrarToast('⚠️ Agrega al menos 1 foto para generar el PDF.', 'warn');
    return;
  }
  if (!validarEquiposParaEnvio(moduloId, false)) return;

  const info = MODULO_MAP.get(moduloId);
  const itemsOrdenados = moduloUsaValidador(moduloId)
    ? [...fotos].sort(
        (a, b) => info.validatorOptions.indexOf(a.equipo) - info.validatorOptions.indexOf(b.equipo)
      )
    : fotos;

  const fecha = String(state.meta.fecha || fechaLocalHoy()).trim();
  const turno = String(state.meta.turno || 'Sin turno').trim();
  const supervisor = String(state.meta.supervisor || 'Sin especificar').trim();
  const equiposUnicos = [...new Set(itemsOrdenados.map((f) => String(f.equipo || '').trim()).filter(Boolean))];
  const sufijoEq = equiposUnicos.length > 0 ? `_${equiposUnicos.join('-')}` : '';

  prepararYMostrarPdf({
    nombreBase: `AUTOCONTROL_${draft.modulo}${sufijoEq}_${fecha}_${turno}`,
    idEnvio: 'BORRADOR',
    estadoTexto: '📝 Borrador local (aún sin enviar a Sheets)',
    fecha,
    turno,
    supervisor,
    items: itemsOrdenados.map((f) => ({
      area: draft.area,
      modulo: draft.modulo,
      equipo: String(f.equipo || '').trim(),
      observacion: f.observacion || '',
      base64: f.base64,
      width: f.width,
      height: f.height
    }))
  }, moduloId);
}

/* ================= ENVÍO A GOOGLE SHEETS / COLA OFFLINE ================= */

function validarDatosCabecera() {
  const fecha = String(state.meta.fecha || '').trim();
  const turno = String(state.meta.turno || '').trim();
  const supervisor = String(state.meta.supervisor || '').trim();

  if (!fecha) {
    mostrarToast('⚠️ Selecciona la fecha.', 'warn');
    document.getElementById('inputFecha').focus();
    return false;
  }
  if (!turno) {
    mostrarToast('⚠️ Selecciona el turno (6-18 o 18-6).', 'warn');
    document.getElementById('inputTurno').focus();
    return false;
  }
  if (!supervisor) {
    mostrarToast('⚠️ Ingresa el nombre del supervisor.', 'warn');
    document.getElementById('inputSupervisor').focus();
    return false;
  }
  return true;
}

function verificarConfiguracionServidor() {
  if (!scriptUrlConfigurada()) {
    mostrarToast(
      '❌ Falta pegar la URL /exec en SCRIPT_URL dentro de app.js.',
      'err',
      5000
    );
    return false;
  }
  return true;
}

function construirGruposPayload(draft, fotos) {
  const info = MODULO_MAP.get(draft.moduloId);
  const usaValidador = moduloUsaValidador(draft.moduloId);

  if (!usaValidador) {
    return [
      {
        equipo: '',
        moduloEnviar: draft.modulo,
        fotos: fotos.map((f, idx) => ({
          numero: idx + 1,
          observacion: String(f.observacion || '').trim(),
          base64: f.base64,
          mimeType: f.mimeType || 'image/jpeg'
        })),
        itemsPdf: fotos.map((f) => ({
          area: draft.area,
          modulo: draft.modulo,
          equipo: '',
          observacion: String(f.observacion || '').trim(),
          base64: f.base64,
          width: f.width,
          height: f.height
        }))
      }
    ];
  }

  const equipos = ordenarEquipos(info, fotos.map((f) => String(f.equipo || '').trim()));
  return equipos.map((eq) => {
    const lista = fotos.filter((f) => String(f.equipo || '').trim() === eq);
    return {
      equipo: eq,
      moduloEnviar: `${draft.modulo} - ${eq}`,
      fotos: lista.map((f, idx) => ({
        numero: idx + 1,
        observacion: String(f.observacion || '').trim(),
        base64: f.base64,
        mimeType: f.mimeType || 'image/jpeg'
      })),
      itemsPdf: lista.map((f) => ({
        area: draft.area,
        modulo: draft.modulo,
        equipo: eq,
        observacion: String(f.observacion || '').trim(),
        base64: f.base64,
        width: f.width,
        height: f.height
      }))
    };
  });
}

async function enviarPayloadAlServidor(payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CONFIG.SEND_TIMEOUT_MS);

  try {
    const res = await fetch(CONFIG.SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller.signal
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('Respuesta no válida del servidor. Revisa los permisos de la Web App.');
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

async function encolarGrupo(payload, moduloId) {
  const item = {
    ...payload,
    moduloId,
    creadoEn: Date.now(),
    intentos: 1
  };
  await idbPut('cola', item);
  state.cola.push(item);
}

async function procesarEnvioDeModulo(moduloId) {
  const draft = state.borradores[moduloId];
  const fotos = fotosListas(draft);
  const grupos = construirGruposPayload(draft, fotos);

  const fecha = state.meta.fecha.trim();
  const turno = state.meta.turno.trim();
  const supervisor = state.meta.supervisor.trim();

  let guardadasDirecto = 0;
  let encoladas = 0;
  let fallidas = 0;
  const equiposFallidos = new Set();
  const itemsPdf = [];
  const ids = [];

  for (const grupo of grupos) {
    const payload = {
      idEnvio: generarIdEnvio(),
      fecha,
      turno,
      supervisor,
      area: draft.area,
      modulo: grupo.moduloEnviar,
      fotos: grupo.fotos
    };

    if (!navigator.onLine) {
      await encolarGrupo(payload, moduloId);
      encoladas += grupo.fotos.length;
      itemsPdf.push(...grupo.itemsPdf);
      ids.push(payload.idEnvio);
      continue;
    }

    try {
      const resp = await enviarPayloadAlServidor(payload);
      if (resp && resp.ok === true) {
        const idResp = resp.idEnvio || payload.idEnvio;
        guardadasDirecto += resp.guardadas || grupo.fotos.length;
        itemsPdf.push(...grupo.itemsPdf);
        ids.push(idResp);
      } else {
        fallidas += grupo.fotos.length;
        equiposFallidos.add(grupo.equipo);
        const msg = (resp && resp.error) ? resp.error : 'El servidor rechazó el registro.';
        mostrarToast(`❌ ${msg}`, 'err', 4500);
      }
    } catch (err) {
      await encolarGrupo(payload, moduloId);
      encoladas += grupo.fotos.length;
      itemsPdf.push(...grupo.itemsPdf);
      ids.push(payload.idEnvio);
    }
  }

  const usaValidador = moduloUsaValidador(moduloId);

  if (equiposFallidos.size === 0) {
    draft.equiposSeleccionados = [];
    draft.slots = usaValidador ? [] : [crearSlotVacio('')];
    delete state.invalidEquipos[moduloId];
    if (guardadasDirecto > 0) {
      draft.ultimoEnvio = {
        idEnvio: ids.length === 1 ? ids[0] : `${ids.length} registros`,
        hora: horaActualCorta(),
        cantidadFotos: guardadasDirecto
      };
      draft.estado = 'enviado';
    } else {
      draft.estado = 'cola';
    }
  } else {
    if (usaValidador) {
      const info = MODULO_MAP.get(moduloId);
      draft.equiposSeleccionados = ordenarEquipos(info, [...equiposFallidos].filter(Boolean));
      draft.slots = draft.slots.filter((s) => equiposFallidos.has(String(s.equipo || '').trim()));
    } else {
      draft.slots = draft.slots.filter((s) => Boolean(s.base64));
      if (draft.slots.length === 0) draft.slots = [crearSlotVacio('')];
    }

    if (guardadasDirecto > 0) {
      draft.ultimoEnvio = {
        idEnvio: ids.length === 1 ? ids[0] : `${ids.length} registros`,
        hora: horaActualCorta(),
        cantidadFotos: guardadasDirecto
      };
    }
    draft.estado = 'borrador';
  }

  await guardarBorrador(moduloId);

  return { guardadasDirecto, encoladas, fallidas, itemsPdf, ids };
}

async function enviarModulo(moduloId) {
  if (state.isSending) return;
  if (!verificarConfiguracionServidor()) return;
  if (!validarDatosCabecera()) return;

  const draft = state.borradores[moduloId];
  const fotos = fotosListas(draft);
  if (fotos.length === 0) {
    mostrarToast('⚠️ Agrega al menos 1 foto antes de enviar.', 'warn');
    return;
  }
  if (!validarEquiposParaEnvio(moduloId, false)) return;

  state.isSending = true;
  actualizarEstadoEnvioUI();

  if (navigator.onLine) {
    mostrarToast(`Enviando ${draft.modulo} a Sheets...`, 'info', 2200);
  }

  let res = null;
  try {
    res = await procesarEnvioDeModulo(moduloId);
  } finally {
    state.isSending = false;
    renderTodo();
  }

  if (!res || res.itemsPdf.length === 0) return;

  const partesEstado = [];
  if (res.guardadasDirecto > 0) partesEstado.push(`✅ ${res.guardadasDirecto} foto(s) en Sheets`);
  if (res.encoladas > 0) partesEstado.push(`🟠 ${res.encoladas} en cola offline`);
  if (res.fallidas > 0) partesEstado.push(`❌ ${res.fallidas} con error`);

  mostrarToast(partesEstado.join(' · '), res.fallidas > 0 ? 'warn' : 'ok', 3500);

  const equiposUnicos = [...new Set(res.itemsPdf.map((x) => x.equipo).filter(Boolean))];
  const sufijoEq = equiposUnicos.length > 0 ? `_${equiposUnicos.join('-')}` : '';
  const fecha = state.meta.fecha.trim();
  const turno = state.meta.turno.trim();

  prepararYMostrarPdf({
    nombreBase: `AUTOCONTROL_${draft.modulo}${sufijoEq}_${fecha}_${turno}`,
    idEnvio: res.ids.length === 1
      ? res.ids[0]
      : `${res.ids.length} registros${equiposUnicos.length ? ` (${equiposUnicos.join(', ')})` : ''}`,
    estadoTexto: partesEstado.join(' · '),
    fecha,
    turno,
    supervisor: state.meta.supervisor.trim(),
    items: res.itemsPdf
  }, moduloId);
}

async function enviarTodosLosListos() {
  if (state.isSending) return;
  if (!verificarConfiguracionServidor()) return;
  if (!validarDatosCabecera()) return;

  const pendientes = [];
  TABS.forEach((t) => {
    t.modulos.forEach((m) => {
      if (fotosListas(state.borradores[m.id]).length > 0) {
        pendientes.push(m.id);
      }
    });
  });

  if (pendientes.length === 0) {
    mostrarToast('No hay autocontroles con fotos listas.', 'info');
    return;
  }

  for (const moduloId of pendientes) {
    if (!validarEquiposParaEnvio(moduloId, true)) return;
  }

  if (pendientes.length === 1) {
    await enviarModulo(pendientes[0]);
    return;
  }

  state.isSending = true;
  actualizarEstadoEnvioUI();

  let totalDirecto = 0;
  let totalEncoladas = 0;
  let totalFallidas = 0;
  const itemsPdfConsolidado = [];
  const idsConsolidados = [];

  try {
    for (const moduloId of pendientes) {
      const res = await procesarEnvioDeModulo(moduloId);
      totalDirecto += res.guardadasDirecto;
      totalEncoladas += res.encoladas;
      totalFallidas += res.fallidas;
      itemsPdfConsolidado.push(...res.itemsPdf);
      idsConsolidados.push(...res.ids);
    }
  } finally {
    state.isSending = false;
    renderTodo();
  }

  const resumen = [];
  if (totalDirecto > 0) resumen.push(`✅ ${totalDirecto} foto(s) en Sheets`);
  if (totalEncoladas > 0) resumen.push(`🟠 ${totalEncoladas} en cola`);
  if (totalFallidas > 0) resumen.push(`❌ ${totalFallidas} con error`);
  mostrarToast(resumen.join(' · '), totalFallidas > 0 ? 'warn' : 'ok', 4200);

  if (itemsPdfConsolidado.length > 0) {
    prepararYMostrarPdf({
      nombreBase: `AUTOCONTROL_Reporte_${state.meta.fecha.trim()}_${state.meta.turno.trim()}`,
      idEnvio: idsConsolidados.length === 1 ? idsConsolidados[0] : `${idsConsolidados.length} registros`,
      estadoTexto: resumen.join(' · '),
      fecha: state.meta.fecha.trim(),
      turno: state.meta.turno.trim(),
      supervisor: state.meta.supervisor.trim(),
      items: itemsPdfConsolidado
    });
  }
}

async function procesarColaPendiente() {
  if (state.isSending || state.cola.length === 0) return;
  if (!verificarConfiguracionServidor()) return;
  if (!navigator.onLine) {
    mostrarToast('🔴 Sigues sin conexión a internet.', 'warn');
    return;
  }

  state.isSending = true;
  actualizarEstadoEnvioUI();

  let enviados = 0;
  const restantes = [];

  for (const item of state.cola) {
    try {
      const payload = {
        idEnvio: item.idEnvio,
        fecha: item.fecha,
        turno: item.turno,
        supervisor: item.supervisor,
        area: item.area,
        modulo: item.modulo,
        fotos: item.fotos
      };
      const resp = await enviarPayloadAlServidor(payload);
      if (resp && resp.ok === true) {
        await idbDelete('cola', item.idEnvio);
        const draft = state.borradores[item.moduloId];
        if (draft) {
          draft.ultimoEnvio = {
            idEnvio: resp.idEnvio || item.idEnvio,
            hora: horaActualCorta(),
            cantidadFotos: resp.guardadas || item.fotos.length
          };
          if (!tieneContenido(draft)) {
            draft.estado = 'enviado';
          }
          await guardarBorrador(item.moduloId);
        }
        enviados++;
      } else {
        item.intentos = (item.intentos || 0) + 1;
        await idbPut('cola', item);
        restantes.push(item);
      }
    } catch (err) {
      item.intentos = (item.intentos || 0) + 1;
      await idbPut('cola', item);
      restantes.push(item);
    }
  }

  state.cola = restantes;
  state.isSending = false;
  renderTodo();

  if (enviados > 0) {
    mostrarToast(`✅ Cola sincronizada: ${enviados} envío(s) guardado(s) en Sheets.`, 'ok', 4000);
  } else {
    mostrarToast('⚠️ No se pudieron enviar los pendientes aún. Reintenta luego.', 'warn', 4000);
  }
}

/* ================= RENDERIZADO ================= */

function renderTodo() {
  renderPestanas();
  renderModulos();
  renderCola();
  actualizarContadoresYResumen();
}

function renderPestanas() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === state.meta.activeTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
}

function renderCola() {
  const banner = document.getElementById('queueBanner');
  if (state.cola.length === 0) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  document.getElementById('queueTitle').textContent =
    `⚠️ ${state.cola.length} envío(s) pendiente(s) en cola`;
}

function renderSlotBoxHtml(m, slot, tituloSlot, canRemove) {
  const filled = Boolean(slot.base64);
  const previewHtml = filled
    ? `
      <div class="preview-wrap">
        <img
          src="${slot.base64}"
          alt="${escapeHtml(tituloSlot)} de ${escapeHtml(m.nombre)}"
          class="preview-img"
          data-action="zoom-photo"
          data-modulo="${m.id}"
          data-slot="${slot.id}"
        />
        <div class="preview-info">
          <span>${slot.width}×${slot.height} · ~${slot.pesoKB} KB</span>
          <span>Toca para ampliar</span>
        </div>
      </div>
    `
    : '';

  return `
    <div class="slot-box ${filled ? 'filled' : ''}" data-modulo="${m.id}" data-slot="${slot.id}">
      <div class="slot-top">
        <span class="slot-label">${escapeHtml(tituloSlot)}</span>
        <div style="display:flex;gap:6px;align-items:center;">
          ${filled
            ? `<button type="button" class="btn btn-danger-ghost" data-action="clear-photo" data-modulo="${m.id}" data-slot="${slot.id}">Quitar foto</button>`
            : ''
          }
          ${canRemove
            ? `<button type="button" class="btn btn-danger-ghost" data-action="remove-slot" data-modulo="${m.id}" data-slot="${slot.id}" aria-label="Eliminar espacio">✕</button>`
            : ''
          }
        </div>
      </div>

      ${previewHtml}

      <div class="slot-actions">
        <button type="button" class="btn btn-cam" data-action="take-photo" data-modulo="${m.id}" data-slot="${slot.id}">
          📷 Tomar foto
        </button>
        <button type="button" class="btn btn-attach" data-action="attach-photo" data-modulo="${m.id}" data-slot="${slot.id}">
          📎 Adjuntar
        </button>
        <input
          type="file"
          accept="image/*"
          capture="environment"
          class="file-input-hidden"
          data-input="cam"
          data-modulo="${m.id}"
          data-slot="${slot.id}"
        />
        <input
          type="file"
          accept="image/*"
          class="file-input-hidden"
          data-input="file"
          data-modulo="${m.id}"
          data-slot="${slot.id}"
        />
      </div>

      <label class="obs-label">
        Observación (${escapeHtml(tituloSlot.toLowerCase())})
        <textarea
          class="obs-input"
          placeholder="Escribe alguna novedad u observación (opcional)..."
          data-modulo="${m.id}"
          data-slot="${slot.id}"
        >${escapeHtml(slot.observacion || '')}</textarea>
      </label>
    </div>
  `;
}

function renderPanelEmpaqueHtml(m, draft) {
  const seleccionados = Array.isArray(draft.equiposSeleccionados) ? draft.equiposSeleccionados : [];
  const totalConFoto = seleccionados.filter((eq) => fotosDeEquipo(draft, eq).length > 0).length;

  let sumClass = 'selector-summary';
  let sumText = '0 elegidas';
  if (seleccionados.length > 0 && totalConFoto === seleccionados.length) {
    sumClass += ' ok';
    sumText = `✅ ${totalConFoto}/${seleccionados.length} con foto`;
  } else if (seleccionados.length > 0) {
    sumClass += ' warn';
    sumText = `${totalConFoto}/${seleccionados.length} con foto`;
  }

  const chipsHtml = m.validatorOptions.map((opt) => {
    const activo = seleccionados.includes(opt);
    const fotosEq = fotosDeEquipo(draft, opt).length;
    const isInvalid = equipoEsInvalido(m.id, opt);

    let cls = 'chip-btn';
    let stateSpan = '';
    if (isInvalid) {
      cls += ' is-invalid';
      stateSpan = '<span class="chip-state">!</span>';
    } else if (activo && fotosEq > 0) {
      cls += ' ready';
      stateSpan = `<span class="chip-state">✓</span>`;
    } else if (activo) {
      cls += ' selected';
      stateSpan = `<span class="chip-state">•</span>`;
    }

    return `
      <button
        type="button"
        class="${cls}"
        aria-pressed="${activo ? 'true' : 'false'}"
        data-action="toggle-equipo"
        data-modulo="${m.id}"
        data-value="${escapeHtml(opt)}"
      ><span>${escapeHtml(opt)}</span>${stateSpan}</button>
    `;
  }).join('');

  const selectorHtml = `
    <div class="equipo-selector-panel">
      <div class="selector-head">
        <span class="selector-title">Toca ${escapeHtml(m.validatorLabelPlural)} a registrar</span>
        <span class="${sumClass}">${escapeHtml(sumText)}</span>
      </div>
      <div class="chip-grid" role="group" aria-label="Selección de ${escapeHtml(m.validatorLabelPlural)}">
        ${chipsHtml}
      </div>
      <div class="selector-legend">Solo aparecerán abajo los equipos que marques arriba.</div>
    </div>
  `;

  // Bloque de seguridad por si quedó alguna foto guardada en v1.2 sin equipo asignado
  const huerfanos = slotsHuerfanos(m.id);
  const huerfanosHtml = huerfanos.map((slot, idx) => {
    const opciones = m.validatorOptions
      .map((opt) => `<option value="${escapeHtml(opt)}">${escapeHtml(opt)}</option>`)
      .join('');
    return `
      <div class="equipo-group is-invalid" data-modulo="${m.id}" data-equipo="__LEGACY__">
        <div class="equipo-group-head">
          <div class="equipo-group-title">
            <span class="equipo-pill">Sin asignar</span>
            <span class="equipo-state-text">Foto guardada antes de v1.3</span>
          </div>
          <select class="legacy-assign-select" data-action="assign-legacy-equipo" data-modulo="${m.id}" data-slot="${slot.id}">
            <option value="">Elegir ${escapeHtml(m.validatorLabel.toLowerCase())}...</option>
            ${opciones}
          </select>
        </div>
        <div class="equipo-group-body">
          ${renderSlotBoxHtml(m, slot, `Foto ${idx + 1}`, true)}
        </div>
      </div>
    `;
  }).join('');

  if (seleccionados.length === 0) {
    const aviso = `
      <div class="empty-selection-box">
        👆 Toca arriba <strong>${escapeHtml(m.validatorLabelPlural)}</strong> que vas a reportar para habilitar la cámara y adjuntar sus fotos.
      </div>
    `;
    return selectorHtml + huerfanosHtml + aviso;
  }

  const gruposHtml = seleccionados.map((eq) => {
    const slotsEq = slotsDeEquipo(draft, eq);
    const fotosEq = slotsEq.filter((s) => Boolean(s.base64)).length;
    const isInvalid = equipoEsInvalido(m.id, eq);

    let gCls = 'equipo-group';
    let stText = 'Falta foto';
    if (isInvalid) {
      gCls += ' is-invalid';
      stText = '❌ Toma o adjunta foto';
    } else if (fotosEq > 0) {
      gCls += ' has-photo';
      stText = `✅ ${fotosEq} foto(s) lista(s)`;
    }

    const boxesHtml = slotsEq.map((slot, idx) =>
      renderSlotBoxHtml(m, slot, `Foto ${idx + 1}`, slotsEq.length > 1)
    ).join('');

    return `
      <div class="${gCls}" data-modulo="${m.id}" data-equipo="${escapeHtml(eq)}">
        <div class="equipo-group-head">
          <div class="equipo-group-title">
            <span class="equipo-pill">${escapeHtml(m.validatorLabel)} ${escapeHtml(eq)}</span>
            <span class="equipo-state-text">${escapeHtml(stText)}</span>
          </div>
          <button
            type="button"
            class="btn btn-danger-ghost"
            data-action="toggle-equipo"
            data-modulo="${m.id}"
            data-value="${escapeHtml(eq)}"
          >Quitar</button>
        </div>
        <div class="equipo-group-body">
          ${boxesHtml}
          <button
            type="button"
            class="btn btn-add-eq"
            data-action="add-slot-equipo"
            data-modulo="${m.id}"
            data-equipo="${escapeHtml(eq)}"
          >＋ Otra foto para ${escapeHtml(eq)}</button>
        </div>
      </div>
    `;
  }).join('');

  return selectorHtml + huerfanosHtml + gruposHtml;
}

function construirTarjetaModuloHtml(tab, m) {
  const draft = state.borradores[m.id] || crearBorradorVacio(m.id);
  const usaVal = moduloUsaValidador(m.id);
  const fotosCount = fotosListas(draft).length;
  const enColaCount = state.cola.filter((c) => c.moduloId === m.id).length;
  const hasSessionPdf = Boolean(state.lastPdfByModule[m.id]);
  const hasErrorSet = Boolean(state.invalidEquipos[m.id] && state.invalidEquipos[m.id].size > 0);

  let cardClass = 'module-card';
  let badgeClass = 'module-badge';
  let badgeText = 'Sin foto';

  if (usaVal) {
    const sel = Array.isArray(draft.equiposSeleccionados) ? draft.equiposSeleccionados : [];
    const selConFoto = sel.filter((eq) => fotosDeEquipo(draft, eq).length > 0).length;

    if (hasErrorSet) {
      cardClass += ' has-error';
      badgeClass += ' err';
      badgeText = '⚠️ Falta foto';
    } else if (sel.length > 0 && selConFoto < sel.length) {
      cardClass += ' has-draft';
      badgeClass += ' draft';
      badgeText = `${selConFoto}/${sel.length} con foto`;
    } else if (sel.length > 0 && selConFoto === sel.length) {
      cardClass += ' has-draft';
      badgeClass += ' draft';
      badgeText = `⚠️ ${fotosCount} foto(s) local`;
    } else if (enColaCount > 0) {
      badgeClass += ' queue';
      badgeText = `🟠 ${enColaCount} en cola`;
    } else if (draft.ultimoEnvio) {
      cardClass += ' is-sent';
      badgeClass += ' sent';
      badgeText = '✅ Enviado';
    } else {
      badgeText = 'Ninguno elegido';
    }
  } else {
    if (fotosCount > 0) {
      cardClass += ' has-draft';
      badgeClass += ' draft';
      badgeText = `⚠️ ${fotosCount} foto(s) local`;
    } else if (enColaCount > 0) {
      badgeClass += ' queue';
      badgeText = `🟠 ${enColaCount} en cola`;
    } else if (draft.ultimoEnvio) {
      cardClass += ' is-sent';
      badgeClass += ' sent';
      badgeText = '✅ Enviado';
    }
  }

  const lastSentHtml = draft.ultimoEnvio
    ? `
      <div class="last-sent-row">
        <div class="last-sent">Último envío: ${escapeHtml(draft.ultimoEnvio.hora)} · ${draft.ultimoEnvio.cantidadFotos} foto(s) · ${escapeHtml(draft.ultimoEnvio.idEnvio)}</div>
        ${hasSessionPdf
          ? `<button type="button" class="btn btn-secondary btn-sm" data-action="open-last-pdf" data-modulo="${m.id}">📄 PDF / WA</button>`
          : ''
        }
      </div>
    `
    : '';

  const bodyHtml = usaVal
    ? renderPanelEmpaqueHtml(m, draft)
    : draft.slots.map((slot, idx) =>
        renderSlotBoxHtml(m, slot, `Foto ${idx + 1}`, draft.slots.length > 1)
      ).join('');

  const addGlobalBtn = usaVal
    ? ''
    : `
      <button type="button" class="btn btn-add" data-action="add-slot" data-modulo="${m.id}">
        ＋ Agregar otra foto y observación
      </button>
    `;

  const showClearBtn = tieneContenido(draft);

  return `
    <article class="${cardClass}" id="card-${m.id}">
      <div class="module-head">
        <div class="module-title-row">
          <div class="module-title-group">
            <div class="module-icon" aria-hidden="true">${tab.icon}</div>
            <div class="module-heading-text">
              <span class="module-eyebrow">${escapeHtml(tab.area)}</span>
              <h2 class="module-title">${escapeHtml(m.nombre)}</h2>
            </div>
          </div>
          <span class="${badgeClass}">${escapeHtml(badgeText)}</span>
        </div>
        ${lastSentHtml}
      </div>

      <div class="slots-list">
        ${bodyHtml}
      </div>

      <div class="module-footer">
        ${addGlobalBtn}
        <div class="module-send-row">
          <button
            type="button"
            class="btn btn-primary"
            data-action="send-module"
            data-modulo="${m.id}"
            ${fotosCount === 0 || state.isSending ? 'disabled' : ''}
          >
            📤 Enviar y PDF${fotosCount > 0 ? ` (${fotosCount})` : ''}
          </button>
          <button
            type="button"
            class="btn btn-secondary"
            data-action="draft-pdf"
            data-modulo="${m.id}"
            ${fotosCount === 0 || state.isSending ? 'disabled' : ''}
          >
            📄 PDF
          </button>
          ${showClearBtn
            ? `<button type="button" class="btn btn-ghost" data-action="clear-module" data-modulo="${m.id}">Limpiar</button>`
            : ''
          }
        </div>
      </div>
    </article>
  `;
}

function renderModulos() {
  const tab = TABS.find((t) => t.key === state.meta.activeTab) || TABS[0];
  const container = document.getElementById('modulesContainer');
  container.innerHTML = tab.modulos.map((m) => construirTarjetaModuloHtml(tab, m)).join('');
}

function reemplazarTarjetaModulo(moduloId) {
  const info = MODULO_MAP.get(moduloId);
  if (!info || info.tabKey !== state.meta.activeTab) return;
  const tab = TABS.find((t) => t.key === info.tabKey);
  const existing = document.getElementById(`card-${moduloId}`);
  if (!tab || !existing) {
    renderModulos();
    return;
  }
  const tpl = document.createElement('template');
  tpl.innerHTML = construirTarjetaModuloHtml(tab, info).trim();
  existing.replaceWith(tpl.content.firstElementChild);
}

function actualizarContadoresYResumen() {
  let totalModulosConFoto = 0;
  let totalFotos = 0;

  TABS.forEach((tab) => {
    let tabConFoto = 0;
    tab.modulos.forEach((m) => {
      const n = fotosListas(state.borradores[m.id]).length;
      if (n > 0) {
        tabConFoto++;
        totalModulosConFoto++;
        totalFotos += n;
      }
    });
    const badge = document.getElementById(`count-${tab.key}`);
    if (badge) badge.textContent = String(tabConFoto);
  });

  document.getElementById('readySummary').textContent =
    `${totalModulosConFoto} autocontrol(es) con foto`;
  document.getElementById('photoSummary').textContent =
    `${totalFotos} foto(s) lista(s) para enviar`;

  const btnAll = document.getElementById('btnSendAll');
  btnAll.disabled = totalModulosConFoto === 0 || state.isSending;
  btnAll.textContent = state.isSending
    ? 'Enviando...'
    : `📤 Enviar y PDF (${totalModulosConFoto})`;
}

function actualizarEstadoEnvioUI() {
  document.getElementById('btnRetryQueue').disabled = state.isSending;
  document.getElementById('btnSendAll').disabled = state.isSending;
  document.querySelectorAll('[data-action="send-module"], [data-action="draft-pdf"]').forEach((btn) => {
    btn.disabled = state.isSending;
  });
}

function actualizarEstadoRed() {
  const el = document.getElementById('netStatus');
  if (navigator.onLine) {
    el.textContent = '🟢 En línea';
    el.classList.remove('offline');
  } else {
    el.textContent = '🔴 Sin conexión';
    el.classList.add('offline');
  }
}

function indicadorGuardado(texto, activo) {
  const el = document.getElementById('saveStatus');
  if (!el) return;
  el.textContent = texto;
  el.classList.toggle('saving', Boolean(activo));
}

/* ================= LIGHTBOX Y TOAST ================= */

function abrirLightbox(moduloId, slotId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  const slot = draft.slots.find((s) => s.id === slotId);
  if (!slot || !slot.base64) return;

  const eq = slot.equipo ? ` (${slot.equipo})` : '';
  document.getElementById('lightboxImg').src = slot.base64;
  document.getElementById('lightboxCaption').textContent =
    `${draft.modulo}${eq} · ${slot.width}×${slot.height} px · ~${slot.pesoKB} KB` +
    (slot.observacion ? ` — ${slot.observacion}` : '');
  document.getElementById('lightbox').classList.remove('hidden');
}

function cerrarLightbox() {
  document.getElementById('lightbox').classList.add('hidden');
  document.getElementById('lightboxImg').src = '';
}

function mostrarToast(mensaje, tipo = 'info', duracion = 3000) {
  const box = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${tipo}`;
  el.textContent = mensaje;
  box.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, duracion);
}
