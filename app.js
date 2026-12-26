/**
 * ============================================================
 *  FRONTEND PWA: AUTOCONTROL (Empresas Polar)
 *  Créditos: Christian Silva, Rober Aparicio,
 *            Evelia Colmenarez, Rafael Torres y Carlos Betancourd
 *  Versión: 1.0 (Diciembre 2026)
 * ============================================================
 */

const CONFIG = {
  APP_VERSION: 'v1.0',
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
    modulos: [
      { id: 'fab_degerminacion', nombre: 'Autocontrol de Degerminación' },
      { id: 'fab_laminacion', nombre: 'Autocontrol de Laminación' },
      { id: 'fab_molienda', nombre: 'Autocontrol de Molienda' }
    ]
  },
  {
    key: 'empaque',
    area: 'Empaque',
    modulos: [
      { id: 'emp_maquina', nombre: 'Autocontrol por Máquina' },
      { id: 'emp_enfardador', nombre: 'Autocontrol por Enfardador' },
      { id: 'emp_paletizadora', nombre: 'Autocontrol por Paletizadora' }
    ]
  },
  {
    key: 'recepcion',
    area: 'Recepción',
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
    MODULO_MAP.set(m.id, { ...m, tabKey: tab.key, area: tab.area });
  });
});

let db = null;
let saveObsTimer = null;

const state = {
  meta: {
    fecha: fechaLocalHoy(),
    turno: turnoSugerido(),
    supervisor: '',
    activeTab: 'fabrica'
  },
  borradores: {},
  cola: [],
  isSending: false
};

/* ================= INICIALIZACIÓN ================= */

document.addEventListener('DOMContentLoaded', async () => {
  document.getElementById('versionBadge').textContent = CONFIG.APP_VERSION;
  registrarServiceWorker();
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

function escapeHtml(txt) {
  return String(txt === undefined || txt === null ? '' : txt)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function crearSlotVacio() {
  return {
    id: generarId('S'),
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
  return {
    moduloId,
    area: info ? info.area : '',
    modulo: info ? info.nombre : moduloId,
    slots: [crearSlotVacio()],
    estado: 'vacio', // vacio | borrador | cola | enviado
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

function tieneContenido(draft) {
  if (!draft || !Array.isArray(draft.slots)) return false;
  return draft.slots.some((s) => Boolean(s.base64) || String(s.observacion || '').trim().length > 0);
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
    if (b && MODULO_MAP.has(b.moduloId)) {
      if (!Array.isArray(b.slots) || b.slots.length === 0) {
        b.slots = [crearSlotVacio()];
      }
      state.borradores[b.moduloId] = b;
    }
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

  // Cambio de pestañas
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

  // Acciones dentro de las tarjetas (delegación)
  const container = document.getElementById('modulesContainer');

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;

    const action = btn.dataset.action;
    const moduloId = btn.dataset.modulo;
    const slotId = btn.dataset.slot;

    if (action === 'take-photo') {
      const input = container.querySelector(
        `input[data-input="cam"][data-modulo="${moduloId}"][data-slot="${slotId}"]`
      );
      if (input) input.click();
    } else if (action === 'attach-photo') {
      const input = container.querySelector(
        `input[data-input="file"][data-modulo="${moduloId}"][data-slot="${slotId}"]`
      );
      if (input) input.click();
    } else if (action === 'clear-photo') {
      quitarFotoSlot(moduloId, slotId);
    } else if (action === 'remove-slot') {
      eliminarSlot(moduloId, slotId);
    } else if (action === 'add-slot') {
      agregarSlot(moduloId);
    } else if (action === 'send-module') {
      enviarModulo(moduloId);
    } else if (action === 'clear-module') {
      limpiarBorradorModulo(moduloId);
    } else if (action === 'zoom-photo') {
      abrirLightbox(moduloId, slotId);
    }
  });

  container.addEventListener('change', async (e) => {
    const input = e.target;
    if (!input.matches('input[type="file"][data-modulo][data-slot]')) return;

    const file = input.files && input.files[0];
    const moduloId = input.dataset.modulo;
    const slotId = input.dataset.slot;
    input.value = ''; // Permite volver a elegir el mismo archivo si hace falta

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

  // Botones globales
  document.getElementById('btnSendAll').addEventListener('click', enviarTodosLosListos);
  document.getElementById('btnRetryQueue').addEventListener('click', procesarColaPendiente);

  // Lightbox
  document.getElementById('lightboxClose').addEventListener('click', cerrarLightbox);
  document.getElementById('lightbox').addEventListener('click', (e) => {
    if (e.target.id === 'lightbox') cerrarLightbox();
  });

  // Guardado preventivo al salir o bloquear pantalla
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

  // Estado de red
  window.addEventListener('online', () => {
    actualizarEstadoRed();
    if (state.cola.length > 0 && scriptUrlConfigurada()) {
      mostrarToast('🟢 Conexión recuperada. Enviando cola pendiente...', 'ok');
      procesarColaPendiente();
    }
  });
  window.addEventListener('offline', actualizarEstadoRed);
}

/* ================= ACCIONES SOBRE SLOTS ================= */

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

    await guardarBorrador(moduloId);
    renderModulos();
    actualizarContadoresYResumen();
    mostrarToast(`✅ Foto guardada (${imgData.width}×${imgData.height} · ~${imgData.pesoKB} KB)`, 'ok');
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
  renderModulos();
  actualizarContadoresYResumen();
}

async function agregarSlot(moduloId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  draft.slots.push(crearSlotVacio());
  await guardarBorrador(moduloId);
  renderModulos();
}

async function eliminarSlot(moduloId, slotId) {
  const draft = state.borradores[moduloId];
  if (!draft || draft.slots.length <= 1) return;
  draft.slots = draft.slots.filter((s) => s.id !== slotId);
  draft.estado = tieneContenido(draft) ? 'borrador' : (draft.ultimoEnvio ? 'enviado' : 'vacio');
  await guardarBorrador(moduloId);
  renderModulos();
  actualizarContadoresYResumen();
}

async function limpiarBorradorModulo(moduloId) {
  const draft = state.borradores[moduloId];
  if (!draft) return;
  if (!confirm(`¿Seguro que quieres borrar las fotos y observaciones guardadas de "${draft.modulo}"?`)) {
    return;
  }
  draft.slots = [crearSlotVacio()];
  draft.estado = draft.ultimoEnvio ? 'enviado' : 'vacio';
  await guardarBorrador(moduloId);
  renderModulos();
  actualizarContadoresYResumen();
  mostrarToast('Borrador limpiado.', 'info');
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

async function encolarEnvio(payload, moduloId) {
  const item = {
    ...payload,
    moduloId,
    creadoEn: Date.now(),
    intentos: 1
  };
  await idbPut('cola', item);
  state.cola.push(item);

  const draft = state.borradores[moduloId];
  if (draft) {
    draft.slots = [crearSlotVacio()];
    draft.estado = 'cola';
    await guardarBorrador(moduloId);
  }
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

  const payload = {
    idEnvio: generarIdEnvio(),
    fecha: state.meta.fecha.trim(),
    turno: state.meta.turno.trim(),
    supervisor: state.meta.supervisor.trim(),
    area: draft.area,
    modulo: draft.modulo,
    fotos: fotos.map((f, idx) => ({
      numero: idx + 1,
      observacion: String(f.observacion || '').trim(),
      base64: f.base64,
      mimeType: f.mimeType || 'image/jpeg'
    }))
  };

  state.isSending = true;
  actualizarEstadoEnvioUI();

  if (!navigator.onLine) {
    await encolarEnvio(payload, moduloId);
    state.isSending = false;
    renderTodo();
    mostrarToast('🟠 Sin conexión: guardado en cola para enviar luego.', 'warn', 4200);
    return;
  }

  mostrarToast(`Enviando ${draft.modulo}...`, 'info', 2200);

  try {
    const resp = await enviarPayloadAlServidor(payload);
    if (resp && resp.ok === true) {
      draft.ultimoEnvio = {
        idEnvio: resp.idEnvio || payload.idEnvio,
        hora: horaActualCorta(),
        cantidadFotos: resp.guardadas || fotos.length
      };
      draft.slots = [crearSlotVacio()];
      draft.estado = 'enviado';
      await guardarBorrador(moduloId);
      mostrarToast(`✅ Guardado en Sheets (${draft.ultimoEnvio.cantidadFotos} foto(s))`, 'ok', 3500);
    } else {
      const msg = (resp && resp.error) ? resp.error : 'El servidor rechazó el registro.';
      mostrarToast(`❌ ${msg}`, 'err', 5000);
    }
  } catch (err) {
    await encolarEnvio(payload, moduloId);
    mostrarToast('⚠️ Conexión interrumpida: guardado en cola para reintentar.', 'warn', 4500);
  } finally {
    state.isSending = false;
    renderTodo();
  }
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

  state.isSending = true;
  actualizarEstadoEnvioUI();

  let enviados = 0;
  let encolados = 0;
  let fallidos = 0;

  for (const moduloId of pendientes) {
    const draft = state.borradores[moduloId];
    const fotos = fotosListas(draft);
    const payload = {
      idEnvio: generarIdEnvio(),
      fecha: state.meta.fecha.trim(),
      turno: state.meta.turno.trim(),
      supervisor: state.meta.supervisor.trim(),
      area: draft.area,
      modulo: draft.modulo,
      fotos: fotos.map((f, idx) => ({
        numero: idx + 1,
        observacion: String(f.observacion || '').trim(),
        base64: f.base64,
        mimeType: f.mimeType || 'image/jpeg'
      }))
    };

    if (!navigator.onLine) {
      await encolarEnvio(payload, moduloId);
      encolados++;
      continue;
    }

    try {
      const resp = await enviarPayloadAlServidor(payload);
      if (resp && resp.ok === true) {
        draft.ultimoEnvio = {
          idEnvio: resp.idEnvio || payload.idEnvio,
          hora: horaActualCorta(),
          cantidadFotos: resp.guardadas || fotos.length
        };
        draft.slots = [crearSlotVacio()];
        draft.estado = 'enviado';
        await guardarBorrador(moduloId);
        enviados++;
      } else {
        fallidos++;
      }
    } catch (err) {
      await encolarEnvio(payload, moduloId);
      encolados++;
    }
  }

  state.isSending = false;
  renderTodo();

  const resumen = [];
  if (enviados > 0) resumen.push(`✅ ${enviados} enviado(s)`);
  if (encolados > 0) resumen.push(`🟠 ${encolados} en cola`);
  if (fallidos > 0) resumen.push(`❌ ${fallidos} con error`);
  mostrarToast(resumen.join(' · '), fallidos > 0 ? 'warn' : 'ok', 4500);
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

function renderModulos() {
  const tab = TABS.find((t) => t.key === state.meta.activeTab) || TABS[0];
  const container = document.getElementById('modulesContainer');

  const html = tab.modulos.map((m) => {
    const draft = state.borradores[m.id] || crearBorradorVacio(m.id);
    const fotosCount = fotosListas(draft).length;
    const enColaCount = state.cola.filter((c) => c.moduloId === m.id).length;

    let cardClass = 'module-card';
    let badgeClass = 'module-badge';
    let badgeText = 'Sin foto';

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

    const lastSentHtml = draft.ultimoEnvio
      ? `<div class="last-sent">Último envío: ${escapeHtml(draft.ultimoEnvio.hora)} · ${draft.ultimoEnvio.cantidadFotos} foto(s) · ${escapeHtml(draft.ultimoEnvio.idEnvio)}</div>`
      : '';

    const slotsHtml = draft.slots.map((slot, idx) => {
      const filled = Boolean(slot.base64);
      const canRemoveSlot = draft.slots.length > 1;
      const previewHtml = filled
        ? `
          <div class="preview-wrap">
            <img
              src="${slot.base64}"
              alt="Foto ${idx + 1} de ${escapeHtml(m.nombre)}"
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
        <div class="slot-box ${filled ? 'filled' : ''}">
          <div class="slot-top">
            <span class="slot-label">Foto ${idx + 1}</span>
            <div style="display:flex;gap:6px;align-items:center;">
              ${filled
                ? `<button type="button" class="btn btn-danger-ghost" data-action="clear-photo" data-modulo="${m.id}" data-slot="${slot.id}">Quitar foto</button>`
                : ''
              }
              ${canRemoveSlot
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
            Observación (foto ${idx + 1})
            <textarea
              class="obs-input"
              placeholder="Escribe alguna novedad u observación (opcional)..."
              data-modulo="${m.id}"
              data-slot="${slot.id}"
            >${escapeHtml(slot.observacion || '')}</textarea>
          </label>
        </div>
      `;
    }).join('');

    const showClearBtn = tieneContenido(draft);

    return `
      <article class="${cardClass}" id="card-${m.id}">
        <div class="module-head">
          <div class="module-title-row">
            <h2 class="module-title">${escapeHtml(m.nombre)}</h2>
            <span class="${badgeClass}">${badgeText}</span>
          </div>
          ${lastSentHtml}
        </div>

        <div class="slots-list">
          ${slotsHtml}
        </div>

        <div class="module-footer">
          <button type="button" class="btn btn-add" data-action="add-slot" data-modulo="${m.id}">
            ＋ Agregar otra foto y observación
          </button>
          <div class="module-send-row">
            <button
              type="button"
              class="btn btn-primary"
              data-action="send-module"
              data-modulo="${m.id}"
              ${fotosCount === 0 || state.isSending ? 'disabled' : ''}
            >
              📤 Enviar autocontrol${fotosCount > 0 ? ` (${fotosCount})` : ''}
            </button>
            ${showClearBtn
              ? `<button type="button" class="btn btn-ghost" data-action="clear-module" data-modulo="${m.id}">Limpiar</button>`
              : ''
            }
          </div>
        </div>
      </article>
    `;
  }).join('');

  container.innerHTML = html;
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
    : `📤 Enviar listos (${totalModulosConFoto})`;
}

function actualizarEstadoEnvioUI() {
  document.getElementById('btnRetryQueue').disabled = state.isSending;
  document.getElementById('btnSendAll').disabled = state.isSending;
  document.querySelectorAll('[data-action="send-module"]').forEach((btn) => {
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

  document.getElementById('lightboxImg').src = slot.base64;
  document.getElementById('lightboxCaption').textContent =
    `${draft.modulo} · ${slot.width}×${slot.height} px · ~${slot.pesoKB} KB` +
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
