/**
 * ============================================================
 *  FRONTEND PWA: AUTOCONTROL (Empresas Polar)
 *  Créditos: Christian Silva, Rober Aparicio,
 *            Evelia Colmenarez, Rafael Torres y Carlos Betancourt
 *  Versión: 1.7 (Diciembre 2026) — Auto-limpieza tras envío + Botón Limpiar
 * ============================================================
 */

const CONFIG = {
  APP_VERSION: 'v1.7',
  SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbw6AuJCfQLZJ85Sl88c1AbTPTbELa1zxfXcqXRBXmIkW5gq5-2oTK6FZXabTwFVzV0/exec',
  MAX_IMAGE_SIDE: 1600,   // Mayor nitidez para leer formatos y tablas manuscritas
  JPEG_QUALITY: 0.78,     // Equilibrio lectura/peso (~180–380 KB por hoja)
  ROTATE_QUALITY: 0.82,   // Conserva nitidez al rotar manualmente
  SEND_TIMEOUT_MS: 60000, // Margen adicional para conexiones móviles lentas
  IDB_TIMEOUT_MS: 4000,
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

const TAB_MAP = new Map();
const MODULO_MAP = new Map();
TABS.forEach((tab) => {
  TAB_MAP.set(tab.key, tab);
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
const dirtyModules = new Set();

const state = {
  meta: {
    fecha: fechaLocalHoy(),
    turno: turnoSugerido(),
    supervisor: '',
    activeTab: 'fabrica',
    diaGuardado: fechaLocalHoy()
  },
  borradores: {},
  cola: [],
  invalidEquipos: {},     // moduloId -> Set(equipo | '__LEGACY__')
  isSending: false,
  lastPdf: null,
  lastPdfByTab: {}
};

/* ================= INICIALIZACIÓN ================= */

function $(id) {
  return document.getElementById(id);
}

function on(id, event, handler) {
  const el = $(id);
  if (el) el.addEventListener(event, handler);
}

document.addEventListener('DOMContentLoaded', async () => {
  const vBadge = $('versionBadge');
  if (vBadge) vBadge.textContent = CONFIG.APP_VERSION;

  registrarServiceWorker();
  configurarInstaladorPWA();
  solicitarPersistenciaAlmacenamiento();

  cargarMetaLocal();
  sincronizarControlesMeta();
  inicializarBorradoresEnMemoria();
  enlazarEventosGlobales();
  actualizarEstadoRed();

  renderTodo();

  try {
    db = await abrirBD();
    await cargarBorradoresYCola();
    sincronizarFechaSiSinPendientes();
    renderTodo();
  } catch (err) {
    mostrarToast('⚠️ Almacenamiento local limitado en este navegador.', 'warn', 4000);
  }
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
  const btn = $('btnInstallApp');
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
  const body = $('installModalBody');
  const modal = $('installModal');
  if (!body || !modal) return;

  if (isIOS) {
    body.innerHTML = `
      <ol class="install-steps">
        <li>Abre esta página en <strong>Safari</strong>.</li>
        <li>Toca el botón <strong>Compartir</strong> (cuadro con flecha hacia arriba).</li>
        <li>Elige <strong>Agregar a pantalla de inicio</strong> y pulsa <strong>Agregar</strong>.</li>
      </ol>
      <p class="modal-tip">Si el ícono sale genérico, confirma que <code>apple-touch-icon.png</code> esté en la raíz de GitHub.</p>
    `;
  } else {
    body.innerHTML = `
      <ol class="install-steps">
        <li>Abre esta página en <strong>Google Chrome</strong> (o Edge).</li>
        <li>Toca el menú <strong>⋮</strong> (arriba a la derecha).</li>
        <li>Selecciona <strong>Instalar aplicación</strong> o <strong>Agregar a pantalla principal</strong>.</li>
      </ol>
      <p class="modal-tip">Confirma que <code>icon-192.png</code>, <code>icon-512.png</code> e <code>icon-maskable-512.png</code> estén subidos a la raíz de GitHub.</p>
    `;
  }

  modal.classList.remove('hidden');
}

function cerrarGuiaInstalacion() {
  const modal = $('installModal');
  if (modal) modal.classList.add('hidden');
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
  const unicos = [...new Set((lista || []).map((v) => String(v || '').trim()).filter((eq) => validos.has(eq)))];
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
  return draft.slots.filter((s) => Boolean(s && s.base64));
}

function slotsDeEquipo(draft, equipo) {
  if (!draft || !Array.isArray(draft.slots)) return [];
  return draft.slots.filter((s) => String(s.equipo || '').trim() === equipo);
}

function fotosDeEquipo(draft, equipo) {
  return slotsDeEquipo(draft, equipo).filter((s) => Boolean(s && s.base64));
}

function slotsHuerfanos(moduloId) {
  if (!moduloUsaValidador(moduloId)) return [];
  const draft = state.borradores[moduloId];
  if (!draft || !Array.isArray(draft.slots)) return [];
  return draft.slots.filter(
    (s) => s && !String(s.equipo || '').trim() && (Boolean(s.base64) || String(s.observacion || '').trim().length > 0)
  );
}

function tieneContenido(draft) {
  if (!draft) return false;
  if (Array.isArray(draft.equiposSeleccionados) && draft.equiposSeleccionados.length > 0) {
    return true;
  }
  if (!Array.isArray(draft.slots)) return false;
  return draft.slots.some(
    (s) => s && (Boolean(s.base64) || String(s.observacion || '').trim().length > 0)
  );
}

function totalFotosEnTodasLasPestanas() {
  let total = 0;
  TABS.forEach((tab) => {
    tab.modulos.forEach((m) => {
      total += fotosListas(state.borradores[m.id]).length;
    });
  });
  return total;
}

function resumenPendientesPorPestana() {
  const lista = [];
  TABS.forEach((tab) => {
    let n = 0;
    tab.modulos.forEach((m) => {
      n += fotosListas(state.borradores[m.id]).length;
    });
    if (n > 0) lista.push(`${tab.area} (${n})`);
  });
  return lista;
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
    state.meta.diaGuardado = typeof saved.diaGuardado === 'string' ? saved.diaGuardado : '';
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
    state.meta.diaGuardado = fechaLocalHoy();
    localStorage.setItem(CONFIG.META_KEY, JSON.stringify(state.meta));
  } catch (e) {}
  indicadorGuardado('💾 Guardado', false);
}

function sincronizarFechaSiSinPendientes() {
  const hoy = fechaLocalHoy();
  if (totalFotosEnTodasLasPestanas() === 0 && state.cola.length === 0 && state.meta.diaGuardado !== hoy) {
    state.meta.fecha = hoy;
    state.meta.turno = turnoSugerido();
    guardarMetaLocal();
    sincronizarControlesMeta();
  }
}

function conTimeout(promesa, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Tiempo agotado')), ms);
    promesa.then(
      (val) => { clearTimeout(t); resolve(val); },
      (err) => { clearTimeout(t); reject(err); }
    );
  });
}

function abrirBD() {
  return conTimeout(
    new Promise((resolve, reject) => {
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
    }),
    CONFIG.IDB_TIMEOUT_MS
  );
}

function idbGetAll(storeName) {
  return conTimeout(
    new Promise((resolve, reject) => {
      if (!db) return resolve([]);
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    }),
    CONFIG.IDB_TIMEOUT_MS
  );
}

function idbPut(storeName, value) {
  return conTimeout(
    new Promise((resolve, reject) => {
      if (!db) return resolve();
      const tx = db.transaction(storeName, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Error de escritura'));
      tx.onabort = () => reject(tx.error || new Error('Escritura cancelada'));
      tx.objectStore(storeName).put(value);
    }),
    CONFIG.IDB_TIMEOUT_MS
  );
}

function idbDelete(storeName, key) {
  return conTimeout(
    new Promise((resolve, reject) => {
      if (!db) return resolve();
      const tx = db.transaction(storeName, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Error al borrar'));
      tx.objectStore(storeName).delete(key);
    }),
    CONFIG.IDB_TIMEOUT_MS
  );
}

function idbClear(storeName) {
  return conTimeout(
    new Promise((resolve, reject) => {
      if (!db) return resolve();
      const tx = db.transaction(storeName, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Error al limpiar'));
      tx.onabort = () => reject(tx.error || new Error('Limpieza cancelada'));
      tx.objectStore(storeName).clear();
    }),
    CONFIG.IDB_TIMEOUT_MS
  );
}

async function cargarBorradoresYCola() {
  const [borradoresArr, colaArr] = await Promise.all([
    idbGetAll('borradores').catch(() => []),
    idbGetAll('cola').catch(() => [])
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
      const slotsFinal = slotsNorm.filter((s) => {
        if (s.equipo && seleccionados.includes(s.equipo)) return true;
        if (!s.equipo && (Boolean(s.base64) || String(s.observacion || '').trim().length > 0)) {
          return true;
        }
        return false;
      });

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

    // Limpieza automática de tarjetas viejas marcadas como "enviado" sin fotos pendientes
    if (b.estado === 'enviado' && !tieneContenido(b)) {
      idbDelete('borradores', b.moduloId).catch(() => {});
      state.borradores[b.moduloId] = crearBorradorVacio(b.moduloId);
      return;
    }

    state.borradores[b.moduloId] = b;
  });

  inicializarBorradoresEnMemoria();
  state.cola = Array.isArray(colaArr)
    ? colaArr.sort((a, b) => (a.creadoEn || 0) - (b.creadoEn || 0))
    : [];
}

function guardarBorradorEnFondo(moduloId) {
  const draft = state.borradores[moduloId];
  if (!draft) return Promise.resolve();

  // Si está vacío y no tiene cola asociada, eliminar de IndexedDB para mantener la BD limpia
  if (!tieneContenido(draft) && draft.estado !== 'cola') {
    dirtyModules.delete(moduloId);
    if (!db) {
      indicadorGuardado('💾 Guardado', false);
      return Promise.resolve();
    }
    return idbDelete('borradores', moduloId)
      .then(() => {
        indicadorGuardado('💾 Guardado', false);
      })
      .catch(() => {
        indicadorGuardado('💾 Guardado', false);
      });
  }

  draft.actualizadoEn = Date.now();
  dirtyModules.add(moduloId);
  indicadorGuardado('Guardando...', true);

  if (!db) {
    indicadorGuardado('⚠️ Solo memoria', true);
    return Promise.resolve();
  }

  return idbPut('borradores', draft)
    .then(() => {
      dirtyModules.delete(moduloId);
      indicadorGuardado('💾 Guardado', false);
    })
    .catch(() => {
      indicadorGuardado('⚠️ Sin espacio local', true);
    });
}

/* ================= LIMPIEZA GENERAL / NUEVO TURNO ================= */

async function limpiarTodoFormulario(pedirConfirmacion = true) {
  if (state.isSending) return;

  const pendientesLista = resumenPendientesPorPestana();
  const totalPend = totalFotosEnTodasLasPestanas();
  const hayCola = state.cola.length > 0;

  if (pedirConfirmacion) {
    let msg = '';
    if (totalPend > 0) {
      msg = `Todavía tienes ${totalPend} foto(s) sin enviar en: ${pendientesLista.join(', ')}.\n\n¿Seguro que quieres borrar todo y empezar de cero?`;
    } else {
      msg = '¿Realizar limpieza para iniciar un nuevo turno?\n\nSe actualizará la fecha a hoy, el turno al actual, se borrará el nombre del supervisor y se quitarán los PDFs de pantalla.';
    }
    if (hayCola) {
      msg += `\n\n(Los ${state.cola.length} envío(s) en cola se conservarán para sincronizar.)`;
    }
    if (!confirm(msg)) return;
  }

  dirtyModules.clear();
  state.invalidEquipos = {};
  MODULO_MAP.forEach((info, moduloId) => {
    state.borradores[moduloId] = crearBorradorVacio(moduloId);
  });

  if (db) {
    await idbClear('borradores').catch(() => {});
  }

  state.meta.fecha = fechaLocalHoy();
  state.meta.turno = turnoSugerido();
  state.meta.supervisor = '';
  guardarMetaLocal();
  sincronizarControlesMeta();

  state.lastPdf = null;
  state.lastPdfByTab = {};
  actualizarBotonPdfs();
  cerrarModalPdf();

  renderTodo();
  mostrarToast('🧹 Limpieza completada. Listo para nuevo registro.', 'ok', 3200);
}

/* ================= COMPRESIÓN Y ROTACIÓN DE IMÁGENES ================= */

function esArchivoImagenValido(file) {
  if (!file) return false;
  const type = String(file.type || '').toLowerCase();
  if (type.startsWith('image/')) return true;
  if (type === '') return true;
  return /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(String(file.name || ''));
}

function dibujarEnCanvasYExportar(source, srcW, srcH) {
  if (!srcW || !srcH) {
    throw new Error('Dimensiones de imagen no válidas.');
  }

  let w = srcW;
  let h = srcH;
  const ladoMayor = Math.max(w, h);
  if (ladoMayor > CONFIG.MAX_IMAGE_SIDE) {
    const escala = CONFIG.MAX_IMAGE_SIDE / ladoMayor;
    w = Math.max(1, Math.round(w * escala));
    h = Math.max(1, Math.round(h * escala));
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el procesador de imagen.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);

  const dataUrl = canvas.toDataURL('image/jpeg', CONFIG.JPEG_QUALITY);
  if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,') || dataUrl.length < 100) {
    throw new Error('No se pudo comprimir la foto.');
  }

  const commaIdx = dataUrl.indexOf(',');
  const b64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  const pesoKB = Math.max(1, Math.round((b64Len * 3) / 4 / 1024));

  return { base64: dataUrl, mimeType: 'image/jpeg', pesoKB, width: w, height: h };
}

function cargarImagenDesdeSrc(src, cleanup) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const res = dibujarEnCanvasYExportar(img, img.naturalWidth, img.naturalHeight);
        if (cleanup) cleanup();
        resolve(res);
      } catch (err) {
        if (cleanup) cleanup();
        reject(err);
      }
    };
    img.onerror = () => {
      if (cleanup) cleanup();
      reject(new Error('No se pudo leer la foto seleccionada.'));
    };
    img.src = src;
  });
}

function leerArchivoComoDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Error al leer el archivo de imagen.'));
    reader.readAsDataURL(file);
  });
}

async function comprimirImagen(file) {
  if (!esArchivoImagenValido(file)) {
    throw new Error('Selecciona un archivo de imagen válido.');
  }

  if (typeof window.createImageBitmap === 'function') {
    try {
      const bitmap = await window.createImageBitmap(file);
      try {
        return dibujarEnCanvasYExportar(bitmap, bitmap.width, bitmap.height);
      } finally {
        if (bitmap.close) bitmap.close();
      }
    } catch (e) {}
  }

  if (window.URL && URL.createObjectURL) {
    try {
      const objUrl = URL.createObjectURL(file);
      return await cargarImagenDesdeSrc(objUrl, () => URL.revokeObjectURL(objUrl));
    } catch (e) {}
  }

  const rawDataUrl = await leerArchivoComoDataUrl(file);
  return await cargarImagenDesdeSrc(rawDataUrl, null);
}

async function rotarFotoSlot(moduloId, slotId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  const slot = draft.slots.find((s) => s.id === slotId);
  if (!slot || !slot.base64) return;

  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('No se pudo rotar la imagen.'));
      i.src = slot.base64;
    });

    const canvas = document.createElement('canvas');
    canvas.width = img.naturalHeight;
    canvas.height = img.naturalWidth;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Error al inicializar canvas.');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

    const dataUrl = canvas.toDataURL('image/jpeg', CONFIG.ROTATE_QUALITY);
    const commaIdx = dataUrl.indexOf(',');
    const b64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;

    slot.base64 = dataUrl;
    slot.mimeType = 'image/jpeg';
    slot.width = canvas.width;
    slot.height = canvas.height;
    slot.pesoKB = Math.max(1, Math.round((b64Len * 3) / 4 / 1024));

    reemplazarTarjetaModulo(moduloId);
    actualizarContadoresYResumen();
    guardarBorradorEnFondo(moduloId);
    mostrarToast('↻ Foto rotada 90°', 'ok', 1600);
  } catch (err) {
    mostrarToast(`❌ ${err && err.message ? err.message : 'No se pudo rotar la foto.'}`, 'err', 3000);
  }
}

/* ================= GENERADOR PDF 1.4: 1 HOJA POR AUTOCONTROL ================= */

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
    `${(cx - r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx - k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx - r).toFixed(2)} ${cy.toFixed(2)} c`,
    `${(cx + k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx + r).toFixed(2)} ${cy.toFixed(2)} c`
  ].join('\n');
}

function generarPdfBlob(report) {
  const validItems = [];
  for (const item of (report.items || [])) {
    if (!item || !item.base64) continue;
    try {
      const jpegBytes = dataUrlToBytes(item.base64);
      if (!jpegBytes || jpegBytes.length < 10) continue;
      const dims = readJpegSize(jpegBytes) || {
        width: Number(item.width) || 1200,
        height: Number(item.height) || 1600
      };
      validItems.push({ item, jpegBytes, dims });
    } catch (e) {}
  }

  if (validItems.length === 0) {
    throw new Error('No hay fotos válidas para generar el PDF.');
  }

  const totalPages = validItems.length;
  const pageIds = [];
  const objDefs = [];

  objDefs.push(null, null, null, null);
  let nextId = 5;

  const pdfText = (fontKey, size, x, y, text) =>
    `BT /${fontKey} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${toWinAnsiEscaped(text)}) Tj ET\n`;

  const dibujarImagenAjustada = (imgName, dims, bx, by, bw, bh, pad = 5) => {
    const maxW = Math.max(10, bw - pad * 2);
    const maxH = Math.max(10, bh - pad * 2);
    const scale = Math.min(maxW / dims.width, maxH / dims.height);
    const drawW = dims.width * scale;
    const drawH = dims.height * scale;
    const drawX = bx + (bw - drawW) / 2;
    const drawY = by + (bh - drawH) / 2;
    return `q ${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(2)} cm /${imgName} Do Q\n`;
  };

  validItems.forEach((entry, idx) => {
    const { item, jpegBytes, dims } = entry;
    const isLandscape = dims.width > dims.height;
    const pw = isLandscape ? 792 : 612;
    const ph = isLandscape ? 612 : 792;

    const imgId = nextId++;
    const imgName = `Im${idx + 1}`;
    const equipoTxt = String(item.equipo || '').trim();
    const obsTxt = String(item.observacion || '').trim();
    const creditosTxt = 'Créditos: Christian Silva, Rober Aparicio, Evelia Colmenarez, Rafael Torres y Carlos Betancourt';

    let c = '';

    if (isLandscape) {
      // ===== HOJA HORIZONTAL (792 × 612) =====
      c += '0.000 0.176 0.353 rg 0 554 792 58 re f\n';
      c += '0.220 0.741 0.973 rg 0 550 792 4 re f\n';

      // Logo
      c += '1 1 1 rg 26 564 36 36 re f\n';
      c += '0.000 0.231 0.443 rg 32.5 574 23 14.5 re f\n';
      c += '0.000 0.231 0.443 rg 38.5 588.5 11 3.5 re f\n';
      c += '1 1 1 rg\n' + pdfCirclePath(44, 581.25, 4.6) + '\nf\n';
      c += '0.086 0.639 0.290 RG 1.6 w 1 J 1 j 41.1 581.25 m 43.1 579.25 l 47.0 583.25 l S\n';

      c += '1 1 1 rg\n';
      c += pdfText('F2', 17, 72, 584, 'AUTOCONTROL');
      c += '0.800 0.878 0.961 rg\n';
      c += pdfText('F1', 9, 72, 569, `Empresas Polar · Pestaña: ${report.area || ''}`);

      c += '1 1 1 rg\n';
      c += pdfText('F2', 7.4, 538, 589, 'ID: ' + (wrapText(report.idEnvio || 'BORRADOR', 42, 1)[0] || ''));
      c += '0.859 0.918 0.996 rg\n';
      c += pdfText('F1', 7.2, 538, 576, 'Estado: ' + (wrapText(report.estadoTexto || 'Registrado', 44, 1)[0] || ''));
      c += pdfText('F1', 7.0, 538, 563, 'Generado: ' + (report.fechaHoraGen || ''));

      // Barra de datos + autocontrol
      c += '0.902 0.941 0.980 rg 0.773 0.851 0.925 RG 1 w 26 496 740 46 re B\n';
      c += '0.773 0.851 0.925 RG 0.8 w 356 502 m 356 536 l S\n';

      c += '0.000 0.231 0.443 rg\n';
      c += pdfText('F2', 6.6, 36, 529, 'FECHA');
      c += pdfText('F2', 6.6, 102, 529, 'TURNO');
      c += pdfText('F2', 6.6, 146, 529, 'SUPERVISOR');
      c += pdfText('F2', 6.6, 286, 529, 'ÁREA');
      c += pdfText('F2', 6.6, 368, 529, 'AUTOCONTROL');
      if (equipoTxt) {
        c += pdfText('F2', 6.6, 622, 529, 'EQUIPO');
      }
      c += pdfText('F2', 6.6, 702, 529, 'HOJA');

      c += '0.106 0.165 0.231 rg\n';
      c += pdfText('F1', 9.0, 36, 511, report.fecha || 'Sin fecha');
      c += pdfText('F1', 9.0, 102, 511, report.turno || 'Sin turno');
      c += pdfText('F1', 9.0, 146, 511, wrapText(report.supervisor || 'Sin especificar', 24, 1)[0] || '');
      c += pdfText('F1', 9.0, 286, 511, report.area || '');

      const mLines = wrapText(item.modulo || '', equipoTxt ? 46 : 64, 2);
      c += '0.000 0.231 0.443 rg\n';
      if (mLines.length === 1) {
        c += pdfText('F2', 9.4, 368, 511, mLines[0]);
      } else {
        c += pdfText('F2', 8.0, 368, 517, mLines[0]);
        c += pdfText('F2', 8.0, 368, 505, mLines[1]);
      }

      if (equipoTxt) {
        c += pdfText('F2', 10.0, 622, 511, wrapText(equipoTxt, 12, 1)[0] || equipoTxt);
      }
      c += '0.106 0.165 0.231 rg\n';
      c += pdfText('F2', 9.2, 702, 511, `${idx + 1} de ${totalPages}`);

      // Marco amplio de foto
      c += '1 1 1 rg 0.720 0.810 0.900 RG 1 w 26 94 740 394 re B\n';
      c += dibujarImagenAjustada(imgName, dims, 26, 94, 740, 394, 5);

      // Observación
      c += '0.972 0.984 0.996 rg 0.773 0.851 0.925 RG 0.9 w 26 38 740 48 re B\n';
      c += '0.000 0.231 0.443 rg\n';
      c += pdfText('F2', 7.5, 36, 73, 'OBSERVACIÓN:');
      if (obsTxt) {
        c += '0.106 0.165 0.231 rg\n';
        wrapText(obsTxt, 140, 3).forEach((ln, li) => {
          c += pdfText('F1', 8.2, 36, 62 - li * 10, ln);
        });
      } else {
        c += '0.353 0.420 0.490 rg\n';
        c += pdfText('F1', 8.2, 36, 60, 'Sin observaciones registradas.');
      }

      // Pie de página
      c += '0.773 0.851 0.925 RG 0.8 w 26 30 m 766 30 l S\n';
      c += '0.353 0.420 0.490 rg\n';
      c += pdfText('F1', 6.8, 26, 16, creditosTxt);
      c += '0.000 0.231 0.443 rg\n';
      c += pdfText('F2', 7.5, 702, 16, `Página ${idx + 1} / ${totalPages}`);

    } else {
      // ===== HOJA VERTICAL (612 × 792) =====
      c += '0.000 0.176 0.353 rg 0 732 612 60 re f\n';
      c += '0.220 0.741 0.973 rg 0 728 612 4 re f\n';

      // Logo
      c += '1 1 1 rg 30 742 38 38 re f\n';
      c += '0.000 0.231 0.443 rg 37 753 24 15 re f\n';
      c += '0.000 0.231 0.443 rg 43 768 12 3.5 re f\n';
      c += '1 1 1 rg\n' + pdfCirclePath(49, 760.5, 4.8) + '\nf\n';
      c += '0.086 0.639 0.290 RG 1.7 w 1 J 1 j 46.0 760.5 m 48.0 758.5 l 52.0 762.5 l S\n';

      c += '1 1 1 rg\n';
      c += pdfText('F2', 17, 78, 763, 'AUTOCONTROL');
      c += '0.800 0.878 0.961 rg\n';
      c += pdfText('F1', 9, 78, 747, `Empresas Polar · Pestaña: ${report.area || ''}`);

      c += '1 1 1 rg\n';
      c += pdfText('F2', 7.4, 380, 768, 'ID: ' + (wrapText(report.idEnvio || 'BORRADOR', 36, 1)[0] || ''));
      c += '0.859 0.918 0.996 rg\n';
      c += pdfText('F1', 7.2, 380, 755, 'Estado: ' + (wrapText(report.estadoTexto || 'Registrado', 38, 1)[0] || ''));
      c += pdfText('F1', 7.0, 380, 742, 'Generado: ' + (report.fechaHoraGen || ''));

      // Tarjeta de metadatos + autocontrol
      c += '0.902 0.941 0.980 rg 0.773 0.851 0.925 RG 1 w 26 648 560 70 re B\n';
      c += '0.773 0.851 0.925 RG 0.8 w 26 683 m 586 683 l S\n';

      c += '0.000 0.231 0.443 rg\n';
      c += pdfText('F2', 6.8, 36, 706, 'FECHA');
      c += pdfText('F2', 6.8, 122, 706, 'TURNO');
      c += pdfText('F2', 6.8, 184, 706, 'SUPERVISOR');
      c += pdfText('F2', 6.8, 404, 706, 'ÁREA');
      c += pdfText('F2', 6.8, 514, 706, 'HOJA');
      c += pdfText('F2', 6.8, 36, 671, 'AUTOCONTROL');
      if (equipoTxt) {
        c += pdfText('F2', 6.8, 470, 671, 'EQUIPO / LÍNEA');
      }

      c += '0.106 0.165 0.231 rg\n';
      c += pdfText('F1', 9.6, 36, 691, report.fecha || 'Sin fecha');
      c += pdfText('F1', 9.6, 122, 691, report.turno || 'Sin turno');
      c += pdfText('F1', 9.6, 184, 691, wrapText(report.supervisor || 'Sin especificar', 34, 1)[0] || '');
      c += pdfText('F1', 9.6, 404, 691, report.area || '');
      c += pdfText('F2', 9.6, 514, 691, `${idx + 1} de ${totalPages}`);

      c += '0.000 0.231 0.443 rg\n';
      const mLines = wrapText(item.modulo || '', equipoTxt ? 68 : 88, 2);
      if (mLines.length === 1) {
        c += pdfText('F2', 10.2, 36, 657, mLines[0]);
      } else {
        c += pdfText('F2', 8.4, 36, 661, mLines[0]);
        c += pdfText('F2', 8.4, 36, 651, mLines[1]);
      }

      if (equipoTxt) {
        c += pdfText('F2', 10.5, 470, 656, wrapText(equipoTxt, 16, 1)[0] || equipoTxt);
      }

      // Marco amplio de foto
      c += '1 1 1 rg 0.720 0.810 0.900 RG 1 w 26 104 560 536 re B\n';
      c += dibujarImagenAjustada(imgName, dims, 26, 104, 560, 536, 5);

      // Observación
      c += '0.972 0.984 0.996 rg 0.773 0.851 0.925 RG 0.9 w 26 42 560 54 re B\n';
      c += '0.000 0.231 0.443 rg\n';
      c += pdfText('F2', 7.6, 36, 83, 'OBSERVACIÓN:');
      if (obsTxt) {
        c += '0.106 0.165 0.231 rg\n';
        wrapText(obsTxt, 104, 3).forEach((ln, li) => {
          c += pdfText('F1', 8.4, 36, 71 - li * 11, ln);
        });
      } else {
        c += '0.353 0.420 0.490 rg\n';
        c += pdfText('F1', 8.4, 36, 67, 'Sin observaciones registradas.');
      }

      // Pie de página
      c += '0.773 0.851 0.925 RG 0.8 w 26 34 m 586 34 l S\n';
      c += '0.353 0.420 0.490 rg\n';
      c += pdfText('F1', 6.7, 26, 20, creditosTxt);
      c += '0.000 0.231 0.443 rg\n';
      c += pdfText('F2', 7.5, 520, 20, `Página ${idx + 1} / ${totalPages}`);
    }

    const contentId = nextId++;
    const pageId = nextId++;
    pageIds.push(pageId);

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

    const contentBytes = asciiBytes(c);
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
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] ` +
          `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /${imgName} ${imgId} 0 R >> >> ` +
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

  return {
    blob: new Blob(chunks, { type: 'application/pdf' }),
    totalPages,
    photoCount: validItems.length
  };
}

function construirTextoWhatsApp(report) {
  const lineas = [
    `*AUTOCONTROL · ${report.area} (Empresas Polar)*`,
    `📅 Fecha: ${report.fecha || 'N/A'}`,
    `🕒 Turno: ${report.turno || 'N/A'}`,
    `👤 Supervisor: ${report.supervisor || 'N/A'}`
  ];

  if (report.idEnvio) {
    lineas.push(`🆔 Registro: ${report.idEnvio}`);
  }
  lineas.push(`📌 Estado: ${report.estadoTexto}`);
  lineas.push(`📄 PDF: ${report.totalPages} hoja(s) (1 por autocontrol)`);

  const porModulo = new Map();
  report.items.forEach((x) => {
    if (!porModulo.has(x.modulo)) porModulo.set(x.modulo, []);
    if (x.equipo) porModulo.get(x.modulo).push(x.equipo);
  });

  lineas.push('');
  lineas.push('*Autocontroles incluidos:*');
  porModulo.forEach((equipos, modNombre) => {
    const uniqEq = [...new Set(equipos)];
    lineas.push(uniqEq.length > 0 ? `• ${modNombre} (${uniqEq.join(', ')})` : `• ${modNombre}`);
  });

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

function actualizarBotonPdfs() {
  const btnLast = $('btnLastPdf');
  if (!btnLast) return;
  const count = Object.keys(state.lastPdfByTab).length;
  if (count > 0) {
    btnLast.classList.remove('hidden');
    btnLast.textContent = `📄 PDFs (${count})`;
  } else {
    btnLast.classList.add('hidden');
  }
}

function prepararYMostrarPdfPestana(tabKey, report) {
  try {
    const tab = TAB_MAP.get(tabKey);
    const fechaHoraGen = `${fechaLocalHoy()} ${horaActualCorta()}`;
    const enriched = { ...report, area: tab ? tab.area : report.area, fechaHoraGen };
    const { blob, totalPages, photoCount } = generarPdfBlob(enriched);
    const sizeKB = Math.max(1, Math.round(blob.size / 1024));
    const fileName = `${limpiarParaArchivo(enriched.nombreBase)}.pdf`;
    const whatsappText = construirTextoWhatsApp({ ...enriched, totalPages, photoCount });

    const pdfObj = {
      tabKey,
      area: enriched.area,
      blob,
      fileName,
      whatsappText,
      statusText: enriched.estadoTexto,
      idEnvio: enriched.idEnvio || '',
      photoCount,
      pages: totalPages,
      sizeKB
    };

    state.lastPdfByTab[tabKey] = pdfObj;
    state.lastPdf = pdfObj;

    actualizarBotonPdfs();
    abrirModalPdf(pdfObj);
  } catch (err) {
    mostrarToast(`❌ No se pudo generar el PDF: ${err.message || err}`, 'err', 4500);
  }
}

function renderPdfTabSwitcher(activeTabKey) {
  const box = $('pdfTabSwitcher');
  if (!box) return;
  const disponibles = TABS.filter((t) => Boolean(state.lastPdfByTab[t.key]));

  if (disponibles.length <= 1) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  box.classList.remove('hidden');
  box.innerHTML = disponibles.map((t) => {
    const isAct = t.key === activeTabKey;
    return `
      <button
        type="button"
        class="pdf-switch-btn ${isAct ? 'active' : ''}"
        data-pdf-tab="${t.key}"
      >${t.icon} ${escapeHtml(t.area)}</button>
    `;
  }).join('');
}

function abrirModalPdf(pdfObj) {
  if (!pdfObj) return;
  state.lastPdf = pdfObj;

  const title = $('pdfModalTitle');
  const status = $('pdfModalStatus');
  const name = $('pdfFileName');
  const meta = $('pdfFileMeta');
  const tip = $('pdfShareTip');
  const btnCleanModal = $('btnCleanAfterSend');
  const modal = $('pdfModal');
  if (!modal) return;

  if (title) title.textContent = `📄 PDF de ${pdfObj.area} listo`;
  if (status) status.textContent = `${pdfObj.statusText} · Pestaña limpiada`;
  if (name) name.textContent = pdfObj.fileName;
  if (meta) {
    const idPart = pdfObj.idEnvio ? ` · ${pdfObj.idEnvio}` : '';
    meta.textContent = `${pdfObj.pages} hoja(s) (1 por foto) · ~${pdfObj.sizeKB} KB${idPart}`;
  }

  if (btnCleanModal) {
    const todoEnviado = totalFotosEnTodasLasPestanas() === 0 && state.cola.length === 0;
    btnCleanModal.classList.toggle('hidden', !todoEnviado);
  }

  renderPdfTabSwitcher(pdfObj.tabKey);

  let canShareFile = false;
  try {
    const testFile = new File([pdfObj.blob], pdfObj.fileName, { type: 'application/pdf' });
    canShareFile = Boolean(navigator.canShare && navigator.canShare({ files: [testFile] }));
  } catch (e) {}

  if (tip) {
    tip.innerHTML = canShareFile
      ? 'Al pulsar <strong>Compartir PDF por WhatsApp</strong> se abrirá el menú de tu teléfono con el archivo PDF adjunto. Elige WhatsApp y tu grupo o contacto.'
      : 'Tu navegador no permite adjuntar el PDF directamente desde la web. Pulsa <strong>Descargar PDF</strong> y luego compártelo desde WhatsApp como documento.';
  }

  modal.classList.remove('hidden');
}

function cerrarModalPdf() {
  const modal = $('pdfModal');
  if (modal) modal.classList.add('hidden');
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
  const f = $('inputFecha');
  const t = $('inputTurno');
  const s = $('inputSupervisor');
  if (f) f.value = state.meta.fecha;
  if (t) t.value = state.meta.turno;
  if (s) s.value = state.meta.supervisor;
}

function enlazarEventosGlobales() {
  on('inputFecha', 'change', (e) => {
    state.meta.fecha = e.target.value;
    guardarMetaLocal();
  });

  on('inputTurno', 'change', (e) => {
    state.meta.turno = e.target.value;
    guardarMetaLocal();
  });

  on('inputSupervisor', 'input', (e) => {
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
      actualizarContadoresYResumen();
    });
  });

  const container = $('modulesContainer');
  if (container) {
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action], img[data-action]');
      if (!btn) return;

      const action = btn.dataset.action;
      const moduloId = btn.dataset.modulo;
      const slotId = btn.dataset.slot;

      if (action === 'toggle-equipo') {
        toggleEquipoModulo(moduloId, btn.dataset.value || '');
      } else if (action === 'rotate-photo') {
        rotarFotoSlot(moduloId, slotId);
      } else if (action === 'clear-photo') {
        quitarFotoSlot(moduloId, slotId);
      } else if (action === 'remove-slot') {
        eliminarSlot(moduloId, slotId);
      } else if (action === 'add-slot') {
        agregarSlot(moduloId, '');
      } else if (action === 'add-slot-equipo') {
        agregarSlot(moduloId, btn.dataset.equipo || '');
      } else if (action === 'clear-module') {
        limpiarBorradorModulo(moduloId);
      } else if (action === 'zoom-photo') {
        abrirLightbox(moduloId, slotId);
      }
    });

    container.addEventListener('change', async (e) => {
      const target = e.target;

      if (target.matches('select[data-action="assign-legacy-equipo"]')) {
        const moduloId = target.dataset.modulo;
        const slotId = target.dataset.slot;
        const equipo = target.value;
        if (equipo) asignarEquipoASlotHuerfano(moduloId, slotId, equipo);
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
      if (tieneContenido(draft)) {
        draft.estado = 'borrador';
      }
      dirtyModules.add(moduloId);
      indicadorGuardado('Guardando...', true);
      clearTimeout(saveObsTimer);
      saveObsTimer = setTimeout(() => {
        guardarBorradorEnFondo(moduloId);
      }, 220);
    });
  }

  on('btnSendTab', 'click', () => enviarPestana(state.meta.activeTab));
  on('btnRetryQueue', 'click', procesarColaPendiente);
  on('btnCleanAll', 'click', () => limpiarTodoFormulario(true));
  on('btnCleanAfterSend', 'click', () => limpiarTodoFormulario(false));

  on('btnLastPdf', 'click', () => {
    const preferido = state.lastPdfByTab[state.meta.activeTab] || state.lastPdf;
    if (preferido) abrirModalPdf(preferido);
  });

  on('pdfTabSwitcher', 'click', (e) => {
    const btn = e.target.closest('[data-pdf-tab]');
    if (!btn) return;
    const tKey = btn.dataset.pdfTab;
    if (state.lastPdfByTab[tKey]) abrirModalPdf(state.lastPdfByTab[tKey]);
  });

  on('pdfModalClose', 'click', cerrarModalPdf);
  on('pdfModal', 'click', (e) => {
    if (e.target.id === 'pdfModal') cerrarModalPdf();
  });
  on('btnSharePdfWa', 'click', () => compartirPdfWhatsApp(state.lastPdf));
  on('btnDownloadPdf', 'click', () => descargarPdfObj(state.lastPdf));
  on('btnShareTextWa', 'click', () => abrirWhatsAppSoloTexto(state.lastPdf));

  on('installModalClose', 'click', cerrarGuiaInstalacion);
  on('installModal', 'click', (e) => {
    if (e.target.id === 'installModal') cerrarGuiaInstalacion();
  });

  on('lightboxClose', 'click', cerrarLightbox);
  on('lightbox', 'click', (e) => {
    if (e.target.id === 'lightbox') cerrarLightbox();
  });

  const flushOnExit = () => {
    guardarMetaLocal();
    if (!db || dirtyModules.size === 0) return;
    dirtyModules.forEach((moduloId) => {
      const draft = state.borradores[moduloId];
      if (!draft) {
        dirtyModules.delete(moduloId);
        return;
      }
      if (!tieneContenido(draft) && draft.estado !== 'cola') {
        idbDelete('borradores', moduloId)
          .then(() => dirtyModules.delete(moduloId))
          .catch(() => {});
      } else {
        idbPut('borradores', draft)
          .then(() => dirtyModules.delete(moduloId))
          .catch(() => {});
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

/* ================= ACCIONES SOBRE EQUIPOS Y SLOTS ================= */

function toggleEquipoModulo(moduloId, valor) {
  const info = MODULO_MAP.get(moduloId);
  const val = String(valor || '').trim();
  if (!info || !val || !info.validatorOptions.includes(val)) return;

  if (!state.borradores[moduloId]) {
    state.borradores[moduloId] = crearBorradorVacio(moduloId);
  }
  const draft = state.borradores[moduloId];

  if (!Array.isArray(draft.equiposSeleccionados)) {
    draft.equiposSeleccionados = [];
  }

  const yaActivo = draft.equiposSeleccionados.includes(val);

  if (yaActivo) {
    const slotsEq = slotsDeEquipo(draft, val);
    const tieneDatos = slotsEq.some(
      (s) => Boolean(s.base64) || String(s.observacion || '').trim().length > 0
    );

    if (tieneDatos) {
      const ok = confirm(
        `¿Desmarcar ${info.validatorLabel} ${val}? Se borrarán sus fotos y observaciones guardadas.`
      );
      if (!ok) return;
    }

    draft.equiposSeleccionados = draft.equiposSeleccionados.filter((e) => e !== val);
    draft.slots = draft.slots.filter((s) => String(s.equipo || '').trim() !== val);
    limpiarErrorEquipo(moduloId, val);
  } else {
    draft.equiposSeleccionados = ordenarEquipos(info, [...draft.equiposSeleccionados, val]);
    if (!draft.slots.some((s) => String(s.equipo || '').trim() === val)) {
      draft.slots.push(crearSlotVacio(val));
    }
    limpiarErrorEquipo(moduloId, val);
  }

  draft.estado = tieneContenido(draft) ? 'borrador' : 'vacio';

  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
  guardarBorradorEnFondo(moduloId);
}

function asignarEquipoASlotHuerfano(moduloId, slotId, equipo) {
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

  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
  guardarBorradorEnFondo(moduloId);
  mostrarToast(`✅ Foto asignada a ${info.validatorLabel} ${equipo}.`, 'ok');
}

async function cargarFotoEnSlot(moduloId, slotId, file) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  const slot = draft.slots.find((s) => s.id === slotId);
  if (!slot) return;

  mostrarToast('Procesando foto...', 'info', 1800);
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

    reemplazarTarjetaModulo(moduloId);
    actualizarContadoresYResumen();
    guardarBorradorEnFondo(moduloId);

    const etiqueta = slot.equipo ? ` de ${slot.equipo}` : '';
    mostrarToast(`✅ Foto${etiqueta} cargada (~${imgData.pesoKB} KB)`, 'ok', 2800);
  } catch (err) {
    mostrarToast(`❌ ${err && err.message ? err.message : 'Error al cargar la imagen.'}`, 'err', 4500);
  }
}

function quitarFotoSlot(moduloId, slotId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  const slot = draft.slots.find((s) => s.id === slotId);
  if (!slot) return;

  slot.base64 = '';
  slot.pesoKB = 0;
  slot.width = 0;
  slot.height = 0;
  draft.estado = tieneContenido(draft) ? 'borrador' : 'vacio';

  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
  guardarBorradorEnFondo(moduloId);
}

function agregarSlot(moduloId, equipo = '') {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  draft.slots.push(crearSlotVacio(equipo));
  reemplazarTarjetaModulo(moduloId);
  guardarBorradorEnFondo(moduloId);
}

function eliminarSlot(moduloId, slotId) {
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
  draft.estado = tieneContenido(draft) ? 'borrador' : 'vacio';
  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
  guardarBorradorEnFondo(moduloId);
}

function limpiarBorradorModulo(moduloId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  if (!confirm(`¿Seguro que quieres borrar la selección, fotos y observaciones guardadas de "${draft.modulo}"?`)) {
    return;
  }
  state.borradores[moduloId] = crearBorradorVacio(moduloId);
  delete state.invalidEquipos[moduloId];
  dirtyModules.delete(moduloId);
  if (db) idbDelete('borradores', moduloId).catch(() => {});
  reemplazarTarjetaModulo(moduloId);
  actualizarContadoresYResumen();
  mostrarToast('Borrador limpiado.', 'info');
}

function validarPestanaParaEnvio(tabKey) {
  const tab = TAB_MAP.get(tabKey);
  if (!tab) return false;

  for (const m of tab.modulos) {
    if (!moduloUsaValidador(m.id)) continue;
    const draft = state.borradores[m.id];
    if (!draft) continue;

    const huerfanos = slotsHuerfanos(m.id).filter((s) => Boolean(s.base64));
    const sinFoto = (draft.equiposSeleccionados || []).filter(
      (eq) => fotosDeEquipo(draft, eq).length === 0
    );

    if (huerfanos.length === 0 && sinFoto.length === 0) {
      delete state.invalidEquipos[m.id];
      continue;
    }

    const errSet = new Set();
    if (huerfanos.length > 0) errSet.add('__LEGACY__');
    sinFoto.forEach((eq) => errSet.add(eq));
    state.invalidEquipos[m.id] = errSet;
    reemplazarTarjetaModulo(m.id);

    if (sinFoto.length > 0) {
      const primero = sinFoto[0];
      mostrarToast(
        `⚠️ Falta foto en ${m.validatorLabel} ${primero} (${m.nombre}). Tómala o desmárcalo.`,
        'err',
        4500
      );
      requestAnimationFrame(() => {
        const grupos = document.querySelectorAll('.equipo-group');
        for (const g of grupos) {
          if (g.dataset.modulo === m.id && g.dataset.equipo === primero) {
            g.scrollIntoView({ behavior: 'smooth', block: 'center' });
            break;
          }
        }
      });
    } else {
      mostrarToast(
        `⚠️ Asigna ${m.validatorLabel.toLowerCase()} a la(s) foto(s) pendiente(s) de ${m.nombre}.`,
        'err',
        4500
      );
    }
    return false;
  }

  return true;
}

/* ================= ENVÍO POR PESTAÑA A GOOGLE SHEETS / COLA OFFLINE ================= */

function validarDatosCabecera() {
  const fecha = String(state.meta.fecha || '').trim();
  const turno = String(state.meta.turno || '').trim();
  const supervisor = String(state.meta.supervisor || '').trim();

  if (!fecha) {
    mostrarToast('⚠️ Selecciona la fecha.', 'warn');
    if ($('inputFecha')) $('inputFecha').focus();
    return false;
  }
  if (!turno) {
    mostrarToast('⚠️ Selecciona el turno (6-18 o 18-6).', 'warn');
    if ($('inputTurno')) $('inputTurno').focus();
    return false;
  }
  if (!supervisor) {
    mostrarToast('⚠️ Ingresa el nombre del supervisor.', 'warn');
    if ($('inputSupervisor')) $('inputSupervisor').focus();
    return false;
  }
  return true;
}

function verificarConfiguracionServidor() {
  if (!scriptUrlConfigurada()) {
    mostrarToast('❌ Falta pegar la URL /exec en SCRIPT_URL dentro de app.js.', 'err', 5000);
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
  state.cola.push(item);
  await idbPut('cola', item).catch(() => {});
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
    // Limpieza automática completa del módulo enviado (vuelve a tarjeta limpia)
    delete state.invalidEquipos[moduloId];
    dirtyModules.delete(moduloId);

    if (encoladas > 0) {
      const limpioCola = crearBorradorVacio(moduloId);
      limpioCola.estado = 'cola';
      state.borradores[moduloId] = limpioCola;
      await guardarBorradorEnFondo(moduloId);
    } else {
      state.borradores[moduloId] = crearBorradorVacio(moduloId);
      if (db) {
        await idbDelete('borradores', moduloId).catch(() => {});
      }
      indicadorGuardado('💾 Guardado', false);
    }
  } else {
    // Solo conserva los bloques con error para que el usuario no pierda fotos
    if (usaValidador) {
      const info = MODULO_MAP.get(moduloId);
      draft.equiposSeleccionados = ordenarEquipos(info, [...equiposFallidos].filter(Boolean));
      draft.slots = draft.slots.filter((s) => equiposFallidos.has(String(s.equipo || '').trim()));
    } else {
      draft.slots = draft.slots.filter((s) => Boolean(s.base64));
      if (draft.slots.length === 0) draft.slots = [crearSlotVacio('')];
    }
    draft.estado = 'borrador';
    await guardarBorradorEnFondo(moduloId);
  }

  return { guardadasDirecto, encoladas, fallidas, itemsPdf, ids };
}

async function enviarPestana(tabKey) {
  if (state.isSending) return;
  if (!verificarConfiguracionServidor()) return;
  if (!validarDatosCabecera()) return;

  const tab = TAB_MAP.get(tabKey);
  if (!tab) return;

  const modulosConFoto = tab.modulos
    .filter((m) => fotosListas(state.borradores[m.id]).length > 0)
    .map((m) => m.id);

  if (modulosConFoto.length === 0) {
    mostrarToast(`⚠️ Agrega al menos 1 foto en ${tab.area} antes de enviar.`, 'warn');
    return;
  }

  if (!validarPestanaParaEnvio(tabKey)) return;

  state.isSending = true;
  actualizarEstadoEnvioUI();

  if (navigator.onLine) {
    mostrarToast(`Enviando ${tab.area} a Sheets...`, 'info', 2500);
  }

  let totalDirecto = 0;
  let totalEncoladas = 0;
  let totalFallidas = 0;
  const itemsPdf = [];
  const ids = [];

  try {
    for (const moduloId of modulosConFoto) {
      const res = await procesarEnvioDeModulo(moduloId);
      totalDirecto += res.guardadasDirecto;
      totalEncoladas += res.encoladas;
      totalFallidas += res.fallidas;
      itemsPdf.push(...res.itemsPdf);
      ids.push(...res.ids);
    }
  } finally {
    state.isSending = false;
    renderTodo();
  }

  if (itemsPdf.length === 0) return;

  const resumen = [];
  if (totalDirecto > 0) resumen.push(`✅ ${totalDirecto} en Sheets`);
  if (totalEncoladas > 0) resumen.push(`🟠 ${totalEncoladas} en cola`);
  if (totalFallidas > 0) resumen.push(`❌ ${totalFallidas} con error`);
  mostrarToast(
    `${tab.area} enviada y limpiada: ${resumen.join(' · ')}`,
    totalFallidas > 0 ? 'warn' : 'ok',
    3800
  );

  const fecha = state.meta.fecha.trim();
  const turno = state.meta.turno.trim();

  prepararYMostrarPdfPestana(tabKey, {
    nombreBase: `AUTOCONTROL_${tab.area}_${fecha}_${turno}`,
    idEnvio: ids.length === 1 ? ids[0] : `${ids.length} registros (${tab.area})`,
    estadoTexto: resumen.join(' · '),
    fecha,
    turno,
    supervisor: state.meta.supervisor.trim(),
    items: itemsPdf
  });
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
  const modulosSincronizados = new Set();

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
        await idbDelete('cola', item.idEnvio).catch(() => {});
        modulosSincronizados.add(item.moduloId);
        enviados++;
      } else {
        item.intentos = (item.intentos || 0) + 1;
        await idbPut('cola', item).catch(() => {});
        restantes.push(item);
      }
    } catch (err) {
      item.intentos = (item.intentos || 0) + 1;
      await idbPut('cola', item).catch(() => {});
      restantes.push(item);
    }
  }

  // Limpiar los módulos que ya no tienen nada pendiente en cola ni en borrador
  for (const moduloId of modulosSincronizados) {
    const sigueEnCola = restantes.some((r) => r.moduloId === moduloId);
    const draft = state.borradores[moduloId];
    if (!sigueEnCola && draft && !tieneContenido(draft)) {
      state.borradores[moduloId] = crearBorradorVacio(moduloId);
      dirtyModules.delete(moduloId);
      if (db) await idbDelete('borradores', moduloId).catch(() => {});
    }
  }

  state.cola = restantes;
  state.isSending = false;
  renderTodo();

  if (enviados > 0) {
    mostrarToast(`✅ Cola sincronizada y limpiada: ${enviados} envío(s) en Sheets.`, 'ok', 4000);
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
  const banner = $('queueBanner');
  if (!banner) return;
  if (state.cola.length === 0) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  const qTitle = $('queueTitle');
  if (qTitle) qTitle.textContent = `⚠️ ${state.cola.length} envío(s) pendiente(s) en cola`;
}

function renderSlotBoxHtml(m, slot, tituloSlot, canRemove) {
  const filled = Boolean(slot.base64);
  const wTxt = slot.width || '?';
  const hTxt = slot.height || '?';
  const kbTxt = slot.pesoKB || '?';
  const orientTxt = filled
    ? (slot.width > slot.height ? 'Horizontal' : 'Vertical')
    : '';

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
          <span>${orientTxt} · ${wTxt}×${hTxt} · ~${kbTxt} KB</span>
          <span>Toca para ampliar</span>
        </div>
      </div>
    `
    : '';

  return `
    <div class="slot-box ${filled ? 'filled' : ''}" data-modulo="${m.id}" data-slot="${slot.id}">
      <div class="slot-top">
        <span class="slot-label">${escapeHtml(tituloSlot)}</span>
        <div class="slot-top-actions">
          ${filled
            ? `<button type="button" class="btn btn-rotate" data-action="rotate-photo" data-modulo="${m.id}" data-slot="${slot.id}">↻ Rotar</button>`
            : ''
          }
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
        <label class="btn btn-cam">
          📷 Tomar foto
          <input
            type="file"
            accept="image/*"
            capture="environment"
            class="file-input-hidden"
            data-input="cam"
            data-modulo="${m.id}"
            data-slot="${slot.id}"
          />
        </label>
        <label class="btn btn-attach">
          📎 Adjuntar
          <input
            type="file"
            accept="image/*"
            class="file-input-hidden"
            data-input="file"
            data-modulo="${m.id}"
            data-slot="${slot.id}"
          />
        </label>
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
      stateSpan = '<span class="chip-state">✓</span>';
    } else if (activo) {
      cls += ' selected';
      stateSpan = '<span class="chip-state">•</span>';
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
            <span class="equipo-state-text">Asigna un equipo a esta foto</span>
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
    }
  }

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

  const clearHtml = tieneContenido(draft)
    ? `
      <div class="module-clean-row">
        <button type="button" class="btn btn-ghost btn-sm" data-action="clear-module" data-modulo="${m.id}">
          Limpiar este bloque
        </button>
      </div>
    `
    : '';

  const footerHtml = (addGlobalBtn || clearHtml)
    ? `<div class="module-footer">${addGlobalBtn}${clearHtml}</div>`
    : '';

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
      </div>

      <div class="slots-list">
        ${bodyHtml}
      </div>

      ${footerHtml}
    </article>
  `;
}

function renderModulos() {
  const tab = TAB_MAP.get(state.meta.activeTab) || TABS[0];
  const container = $('modulesContainer');
  if (!container) return;
  container.innerHTML = tab.modulos.map((m) => construirTarjetaModuloHtml(tab, m)).join('');
}

function reemplazarTarjetaModulo(moduloId) {
  const info = MODULO_MAP.get(moduloId);
  if (!info || info.tabKey !== state.meta.activeTab) return;
  const tab = TAB_MAP.get(info.tabKey);
  const existing = $(`card-${moduloId}`);
  if (!tab || !existing) {
    renderModulos();
    return;
  }
  const tpl = document.createElement('template');
  tpl.innerHTML = construirTarjetaModuloHtml(tab, info).trim();
  existing.replaceWith(tpl.content.firstElementChild);
}

function actualizarContadoresYResumen() {
  let activeTabModulos = 0;
  let activeTabFotos = 0;
  let otrasPestanasFotos = 0;

  TABS.forEach((tab) => {
    let tabModulos = 0;
    let tabFotos = 0;
    tab.modulos.forEach((m) => {
      const n = fotosListas(state.borradores[m.id]).length;
      if (n > 0) {
        tabModulos++;
        tabFotos += n;
      }
    });
    const badge = $(`count-${tab.key}`);
    if (badge) badge.textContent = String(tabFotos);

    if (tab.key === state.meta.activeTab) {
      activeTabModulos = tabModulos;
      activeTabFotos = tabFotos;
    } else {
      otrasPestanasFotos += tabFotos;
    }
  });

  const activeTab = TAB_MAP.get(state.meta.activeTab) || TABS[0];
  const readyEl = $('readySummary');
  const photoEl = $('photoSummary');
  const btnSend = $('btnSendTab');

  if (readyEl) {
    readyEl.textContent = `${activeTab.icon} ${activeTab.area}: ${activeTabFotos} foto(s)`;
  }

  if (photoEl) {
    let subText = '';
    if (activeTabFotos === 0) {
      subText = otrasPestanasFotos > 0
        ? `Sin fotos aquí · ${otrasPestanasFotos} en otras pestañas`
        : 'Agrega al menos 1 foto en esta pestaña';
    } else {
      subText = `${activeTabModulos} módulo(s) · PDF de ${activeTabFotos} hoja(s)`;
      if (otrasPestanasFotos > 0) {
        subText += ` (+${otrasPestanasFotos} en otras)`;
      }
    }
    photoEl.textContent = subText;
  }

  if (btnSend) {
    btnSend.disabled = activeTabFotos === 0 || state.isSending;
    btnSend.textContent = state.isSending
      ? 'Enviando...'
      : `📤 Enviar ${activeTab.area}`;
  }
}

function actualizarEstadoEnvioUI() {
  const retry = $('btnRetryQueue');
  const send = $('btnSendTab');
  if (retry) retry.disabled = state.isSending;
  if (send) send.disabled = state.isSending;
}

function actualizarEstadoRed() {
  const el = $('netStatus');
  if (!el) return;
  if (navigator.onLine) {
    el.textContent = '🟢 En línea';
    el.classList.remove('offline');
  } else {
    el.textContent = '🔴 Sin conexión';
    el.classList.add('offline');
  }
}

function indicadorGuardado(texto, activo) {
  const el = $('saveStatus');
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

  const img = $('lightboxImg');
  const cap = $('lightboxCaption');
  const lb = $('lightbox');
  if (!img || !lb) return;

  const eq = slot.equipo ? ` (${slot.equipo})` : '';
  img.src = slot.base64;
  if (cap) {
    cap.textContent =
      `${draft.modulo}${eq} · ${slot.width}×${slot.height} px · ~${slot.pesoKB} KB` +
      (slot.observacion ? ` — ${slot.observacion}` : '');
  }
  lb.classList.remove('hidden');
}

function cerrarLightbox() {
  const lb = $('lightbox');
  const img = $('lightboxImg');
  if (lb) lb.classList.add('hidden');
  if (img) img.src = '';
}

function mostrarToast(mensaje, tipo = 'info', duracion = 3000) {
  const box = $('toastContainer');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast ${tipo}`;
  el.textContent = mensaje;
  box.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, duracion);
}
