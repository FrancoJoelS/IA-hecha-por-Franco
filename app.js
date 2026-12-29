// ==========================================
// CONFIGURACIÓN DE SUPABASE
// ==========================================
const SUPABASE_URL = 'https://zivloatnkxfrqftmescr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_rltlFWAQo_zAmEd4lg8avQ_8dLOTCh-';
const SUPABASE_BUCKET_DESCARGAS = 'descargas';
const TABLA_MENSAJES_DOCENTE = 'mensajes_docente';

let supabaseClient = null;
if (
  window.supabase &&
  typeof window.supabase.createClient === 'function' &&
  SUPABASE_URL &&
  !SUPABASE_URL.startsWith('TU_') &&
  SUPABASE_ANON_KEY &&
  !SUPABASE_ANON_KEY.startsWith('TU_')
) {
  supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
}

function dividirTexto(texto, tamanoMaximo = 12000) {
  if (!texto) return [];
  const fragmentos = [];
  for (let i = 0; i < texto.length; i += tamanoMaximo) {
    fragmentos.push(texto.slice(i, i + tamanoMaximo));
  }
  return fragmentos;
}

function esCorreoInstitucionalUG(correo) {
  if (typeof correo !== 'string') return false;
  const limpio = correo.trim().toLowerCase();
  return /^[^\s@]+@ug\.edu\.ec$/.test(limpio);
}

function normalizarRolFrontend(rol) {
  if (typeof rol !== 'string') return 'estudiante';
  const limpio = rol.trim().toLowerCase();
  return limpio === 'profesor' || limpio === 'docente' ? 'profesor' : 'estudiante';
}

function rolParaSupabase(rol) {
  return normalizarRolFrontend(rol) === 'profesor' ? 'docente' : 'estudiante';
}

function etiquetaRol(rol) {
  return normalizarRolFrontend(rol) === 'profesor' ? 'Profesor' : 'Estudiante';
}

function archivoABase64(file, maxAncho = 1024, calidad = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxAncho) {
          height = Math.round((height * maxAncho) / width);
          width = maxAncho;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', calidad);
        resolve(dataUrl.split(',')[1]);
      };
      img.onerror = reject;
      img.src = String(reader.result || '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function dispararDescargaBlob(blob, nombreArchivo) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ==========================================
// FUNCIONES DE SUPABASE (PERFILES, NOTAS, MENSAJES, CSV Y STORAGE)
// ==========================================
async function sincronizarPerfilEnSupabase(nombre, correo, rolFrontend) {
  if (!supabaseClient || !correo) return null;
  const rolBD = rolParaSupabase(rolFrontend);
  const nombreLimpio = (nombre || correo.split('@')[0]).trim();

  try {
    const { data: existente, error: errSelect } = await supabaseClient
      .from('perfiles')
      .select('id, nombre, correo, rol, curso_id')
      .eq('correo', correo.trim().toLowerCase())
      .maybeSingle();

    if (errSelect) {
      console.warn('No se pudo consultar perfil en Supabase:', errSelect.message);
      return null;
    }

    if (existente) {
      const { data: actualizado } = await supabaseClient
        .from('perfiles')
        .update({ nombre: nombreLimpio || existente.nombre, rol: rolBD })
        .eq('id', existente.id)
        .select()
        .single();
      return actualizado || existente;
    }

    const { data: creado, error: errInsert } = await supabaseClient
      .from('perfiles')
      .insert([{ nombre: nombreLimpio, correo: correo.trim().toLowerCase(), rol: rolBD }])
      .select()
      .single();

    if (errInsert) {
      console.warn('No se pudo crear perfil en Supabase:', errInsert.message);
      return null;
    }
    return creado;
  } catch (err) {
    console.warn('Error en sincronizarPerfilEnSupabase:', err);
    return null;
  }
}

async function obtenerOCrearMateria(nombreMateria, cursoId = null) {
  if (!supabaseClient) return null;
  const nombreLimpio = (nombreMateria || 'General').trim();

  const { data: existente } = await supabaseClient
    .from('materias')
    .select('id, nombre, curso_id')
    .ilike('nombre', nombreLimpio)
    .maybeSingle();

  if (existente) return existente.id;

  const { data: creada, error } = await supabaseClient
    .from('materias')
    .insert([{ nombre: nombreLimpio, curso_id: cursoId }])
    .select('id')
    .single();

  if (error) {
    console.warn('Error creando materia en Supabase:', error.message);
    return null;
  }
  return creada?.id || null;
}

function parsearTextoCSV(textoCSV) {
  const lineas = String(textoCSV || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lineas.length === 0) return [];

  const separador = lineas[0].includes(';') ? ';' : ',';
  const partesPrimera = lineas[0].split(separador).map((p) => p.trim().toLowerCase());
  const tieneEncabezado =
    partesPrimera.includes('nombre') ||
    partesPrimera.includes('nota') ||
    partesPrimera.includes('calificacion') ||
    partesPrimera.includes('calificación');

  const inicio = tieneEncabezado ? 1 : 0;
  const filas = [];

  for (let i = inicio; i < lineas.length; i++) {
    const cols = lineas[i].split(separador).map((c) => c.trim().replace(/^"|"$/g, ''));
    if (cols.length < 2) continue;

    const nombre = cols[0] || '';
    const notaRaw = cols[1] === '' || cols[1] === undefined ? NaN : Number(cols[1].replace(',', '.'));
    const materia = cols[2] || 'Evaluación General';
    const correo = cols[3] || '';

    if (nombre) {
      filas.push({ nombre, nota: notaRaw, materia, correo });
    }
  }

  return filas;
}

async function subirCSVCalificaciones(filas, cursoId = null) {
  if (!Array.isArray(filas) || filas.length === 0) {
    throw new Error('El archivo CSV no contiene filas válidas.');
  }
  if (!supabaseClient) {
    throw new Error('Supabase no está configurado. Revisa SUPABASE_URL y SUPABASE_ANON_KEY.');
  }

  let guardados = 0;
  const errores = [];

  for (const fila of filas) {
    const nombre = (fila.nombre || '').trim();
    const nota = Number(fila.nota);
    const nombreMateria = (fila.materia || 'Evaluación General').trim();

    if (!nombre || Number.isNaN(nota) || nota < 0 || nota > 10) {
      errores.push(`Fila omitida (${nombre || 'sin nombre'}): nota inválida.`);
      continue;
    }

    const correo = (
      fila.correo || `${nombre.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@ug.edu.ec`
    ).toLowerCase();

    let { data: perfil } = await supabaseClient
      .from('perfiles')
      .select('id')
      .eq('correo', correo)
      .maybeSingle();

    if (!perfil) {
      const { data: nuevoPerfil, error: errPerfil } = await supabaseClient
        .from('perfiles')
        .insert([
          {
            nombre,
            correo,
            rol: 'estudiante',
            curso_id: cursoId || null,
          },
        ])
        .select('id')
        .single();

      if (errPerfil) {
        errores.push(`Error perfil ${nombre}: ${errPerfil.message}`);
        continue;
      }
      perfil = nuevoPerfil;
    } else if (cursoId) {
      await supabaseClient.from('perfiles').update({ curso_id: cursoId }).eq('id', perfil.id);
    }

    const materiaId = await obtenerOCrearMateria(nombreMateria, cursoId);
    const { error: errCal } = await supabaseClient.from('calificaciones').insert([
      {
        estudiante_id: perfil.id,
        materia_id: materiaId,
        nota,
      },
    ]);

    if (errCal) {
      errores.push(`Error nota ${nombre}: ${errCal.message}`);
    } else {
      guardados++;
    }
  }

  return { guardados, errores };
}

async function cargarDatosEstudiante(correoEstudiante) {
  if (!supabaseClient || !correoEstudiante) return null;

  const { data: perfil } = await supabaseClient
    .from('perfiles')
    .select('id, nombre, correo, curso_id')
    .eq('correo', correoEstudiante.trim().toLowerCase())
    .maybeSingle();

  if (!perfil) {
    return { perfil: null, materias: [], promedioGeneral: 0, aprobadas: 0, totalMaterias: 0 };
  }

  const { data: notas } = await supabaseClient
    .from('calificaciones')
    .select('id, nota, materia_id, materias(nombre)')
    .eq('estudiante_id', perfil.id);

  const lista = (notas || []).map((n) => {
    const tieneNota = n.nota !== null && n.nota !== undefined && !Number.isNaN(Number(n.nota));
    const valorNota = tieneNota ? Number(n.nota) : null;
    return {
      materia: n.materias?.nombre || 'Materia',
      nota: valorNota,
      aprobada: valorNota !== null ? valorNota >= 7 : false,
    };
  });

  const materiasConNota = lista.filter((m) => m.nota !== null);
  const totalMaterias = lista.length;
  const aprobadas = materiasConNota.filter((m) => m.aprobada).length;
  const promedioGeneral =
    materiasConNota.length > 0
      ? Number(
          (materiasConNota.reduce((acc, item) => acc + item.nota, 0) / materiasConNota.length).toFixed(2)
        )
      : 0;

  return {
    perfil,
    materias: lista,
    promedioGeneral,
    aprobadas,
    totalMaterias,
  };
}

async function cargarDatosDocente(cursoId = null) {
  if (!supabaseClient) return null;

  const { data: cursos } = await supabaseClient
    .from('cursos')
    .select('id, nombre, paralelo')
    .order('nombre');

  let consultaEstudiantes = supabaseClient
    .from('perfiles')
    .select('id, nombre, correo, curso_id')
    .eq('rol', 'estudiante');

  if (cursoId) {
    consultaEstudiantes = consultaEstudiantes.eq('curso_id', cursoId);
  }

  const { data: estudiantes } = await consultaEstudiantes;
  const { data: calificaciones } = await supabaseClient
    .from('calificaciones')
    .select('estudiante_id, nota');

  const notasPorEstudiante = new Map();
  for (const c of calificaciones || []) {
    if (c.nota === null || c.nota === undefined || Number.isNaN(Number(c.nota))) continue;
    if (!notasPorEstudiante.has(c.estudiante_id)) {
      notasPorEstudiante.set(c.estudiante_id, []);
    }
    notasPorEstudiante.get(c.estudiante_id).push(Number(c.nota));
  }

  const resumenEstudiantes = (estudiantes || []).map((est) => {
    const notasEst = notasPorEstudiante.get(est.id) || [];
    const promedio =
      notasEst.length > 0
        ? Number((notasEst.reduce((a, b) => a + b, 0) / notasEst.length).toFixed(2))
        : 0;
    return {
      id: est.id,
      nombre: est.nombre,
      correo: est.correo,
      curso_id: est.curso_id,
      promedio,
      estado: promedio >= 7 ? 'Aprobado' : 'En riesgo',
    };
  });

  const totalEstudiantes = resumenEstudiantes.length;
  const aprobados = resumenEstudiantes.filter((e) => e.promedio >= 7).length;
  const enRiesgo = totalEstudiantes - aprobados;

  return {
    cursos: cursos || [],
    estudiantes: resumenEstudiantes,
    totalEstudiantes,
    aprobados,
    enRiesgo,
  };
}

async function enviarMensajeAEstudiante({ correoEstudiante, mensaje, remitente = 'profesor@ug.edu.ec' }) {
  const destino = String(correoEstudiante || '').trim().toLowerCase();
  const texto = String(mensaje || '').trim();
  if (!destino || !texto) {
    throw new Error('Correo y mensaje son obligatorios.');
  }

  if (supabaseClient) {
    const { error } = await supabaseClient.from(TABLA_MENSAJES_DOCENTE).insert([
      {
        correo_estudiante: destino,
        remitente: String(remitente || 'profesor@ug.edu.ec').trim().toLowerCase(),
        mensaje: texto,
      },
    ]);

    if (!error) return true;
    console.warn('No se guardó mensaje en Supabase, usando respaldo local:', error.message);
  }

  try {
    const claveLocal = `mensajes_ug_${destino}`;
    const previos = JSON.parse(localStorage.getItem(claveLocal) || '[]');
    previos.unshift({
      remitente,
      mensaje: texto,
      fecha: new Date().toLocaleString(),
    });
    localStorage.setItem(claveLocal, JSON.stringify(previos));
    return true;
  } catch {
    throw new Error('No se pudo registrar el mensaje.');
  }
}

async function cargarMensajesParaEstudiante(correoEstudiante) {
  const destino = String(correoEstudiante || '').trim().toLowerCase();
  if (!destino) return [];

  if (supabaseClient) {
    const { data, error } = await supabaseClient
      .from(TABLA_MENSAJES_DOCENTE)
      .select('remitente, mensaje, created_at')
      .eq('correo_estudiante', destino)
      .order('created_at', { ascending: false });

    if (!error && Array.isArray(data)) {
      return data.map((item) => ({
        remitente: item.remitente || 'Profesor',
        mensaje: item.mensaje || '',
        fecha: item.created_at ? new Date(item.created_at).toLocaleString() : '',
      }));
    }
  }

  try {
    const claveLocal = `mensajes_ug_${destino}`;
    return JSON.parse(localStorage.getItem(claveLocal) || '[]');
  } catch {
    return [];
  }
}

async function subirDescargaASupabaseStorage(blob, nombreArchivo, correoUsuario = '') {
  if (!supabaseClient || !blob) return false;
  try {
    const carpeta = correoUsuario ? correoUsuario.replace(/[^a-z0-9@._-]/gi, '_') : 'general';
    const ruta = `${carpeta}/${Date.now()}_${nombreArchivo}`;
    const { error } = await supabaseClient.storage
      .from(SUPABASE_BUCKET_DESCARGAS)
      .upload(ruta, blob, { upsert: false });

    if (error) {
      console.warn('No se subió el archivo a Supabase Storage:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Error subiendo descarga a Supabase Storage:', err);
    return false;
  }
}

function descargarReporteCSV(filasEstudiantes, nombreArchivo = 'reporte-calificaciones-ug.csv', correoUsuario = '') {
  if (!Array.isArray(filasEstudiantes) || filasEstudiantes.length === 0) return;
  const encabezados = ['Nombre', 'Correo', 'Promedio', 'Estado'];
  const lineas = [
    encabezados.join(','),
    ...filasEstudiantes.map((f) =>
      [
        `"${String(f.nombre || '').replace(/"/g, '""')}"`,
        `"${String(f.correo || '').replace(/"/g, '""')}"`,
        f.promedio ?? 0,
        `"${String(f.estado || '').replace(/"/g, '""')}"`,
      ].join(',')
    ),
  ];
  const blob = new Blob([lineas.join('\n')], { type: 'text/csv;charset=utf-8;' });
  dispararDescargaBlob(blob, nombreArchivo);
  subirDescargaASupabaseStorage(blob, nombreArchivo, correoUsuario);
}

window.subirCSVCalificaciones = subirCSVCalificaciones;
window.cargarDatosEstudiante = cargarDatosEstudiante;
window.cargarDatosDocente = cargarDatosDocente;
window.descargarReporteCSV = descargarReporteCSV;
window.enviarMensajeAEstudiante = enviarMensajeAEstudiante;
window.cargarMensajesParaEstudiante = cargarMensajesParaEstudiante;

// ==========================================
// ENVÍO A /api/chat Y EXTRACCIÓN DE ARCHIVOS
// ==========================================
async function enviarFragmentos(
  textoArchivo,
  promptUsuario,
  endpointUrl = '/api/chat',
  onProgreso = null,
  imagenAdjunta = null,
  correoUsuario = '',
  rolUsuario = 'estudiante',
  nombreUsuario = ''
) {
  const fragmentos = dividirTexto(textoArchivo, 12000);
  const resultados = [];
  const rolNormalizado = normalizarRolFrontend(rolUsuario);

  const headers = { 'Content-Type': 'application/json' };
  if (correoUsuario) {
    headers['x-user-email'] = correoUsuario;
  }

  if (fragmentos.length === 0) {
    if (typeof onProgreso === 'function') onProgreso(1, 1);

    const payload = {
      prompt: promptUsuario,
      rol: rolNormalizado,
      nombre: nombreUsuario,
    };
    if (imagenAdjunta) {
      payload.image = imagenAdjunta;
    }

    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorTexto = await response.text();
      throw new Error(`Error HTTP ${response.status}: ${errorTexto}`);
    }

    const data = await response.json();
    return (data.reply ?? data.respuesta ?? '').trim();
  }

  for (let i = 0; i < fragmentos.length; i++) {
    if (typeof onProgreso === 'function') onProgreso(i + 1, fragmentos.length);

    const promptFinal = `${promptUsuario}\n\n[Parte ${i + 1} de ${fragmentos.length}]\n${fragmentos[i]}`;

    const payload = {
      prompt: promptFinal,
      rol: rolNormalizado,
      nombre: nombreUsuario,
    };
    if (imagenAdjunta && i === 0) {
      payload.image = imagenAdjunta;
    }

    const response = await fetch(endpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorTexto = await response.text();
      throw new Error(
        `Error HTTP ${response.status} en parte ${i + 1}/${fragmentos.length}: ${errorTexto}`
      );
    }

    const data = await response.json();
    const textoParte = (data.reply ?? data.respuesta ?? '').trim();
    if (textoParte) {
      resultados.push(`### Parte ${i + 1} de ${fragmentos.length}\n\n${textoParte}`);
    }
  }

  return resultados.join('\n\n---\n\n');
}

async function extraerTextoDeArchivo(file) {
  const nombre = file.name.toLowerCase();

  if (nombre.endsWith('.pdf') && window.pdfjsLib) {
    if (window.pdfjsLib.GlobalWorkerOptions) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    let textoCompleto = '';

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const pageText = content.items.map((item) => item.str).join(' ');
      textoCompleto += `\n--- Página ${pageNum} ---\n${pageText}`;
    }
    return textoCompleto.trim();
  }

  if (nombre.endsWith('.docx') && window.mammoth) {
    const arrayBuffer = await file.arrayBuffer();
    const result = await window.mammoth.extractRawText({ arrayBuffer });
    return (result.value || '').trim();
  }

  return (await file.text()).trim();
}

// ==========================================
// INICIALIZACIÓN DE INTERFAZ Y EVENTOS
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
  const STORAGE_KEY = 'ia_franco_ug_sesion';

  // Auth y vistas
  const loginBox = document.querySelector('#loginBox');
  const mainApp = document.querySelector('#mainApp');
  const tabLogin = document.querySelector('#tabLogin');
  const tabRegister = document.querySelector('#tabRegister');
  const authRol = document.querySelector('#authRol');
  const registerFields = document.querySelector('#registerFields');
  const authNombre = document.querySelector('#authNombre');
  const authEmail = document.querySelector('#authEmail');
  const authPassword = document.querySelector('#authPassword');
  const authSubmitBtn = document.querySelector('#authSubmitBtn');
  const authStatus = document.querySelector('#authStatus');
  const logoutBtn = document.querySelector('#logoutBtn');
  const userBadge = document.querySelector('#userBadge');
  // Widget Avisos y Mensajes (esquina superior derecha)
  const btnAvisosEsquina = document.querySelector('#btnAvisosEsquina');
  const panelAvisosEsquina = document.querySelector('#panelAvisosEsquina');
  const cerrarAvisosEsquina = document.querySelector('#cerrarAvisosEsquina');
  const badgeAvisosEsquina = document.querySelector('#badgeAvisosEsquina');
  const avisoEsquinaBloque = document.querySelector('#avisoEsquinaBloque');
  const listaMensajesEsquina = document.querySelector('#listaMensajesEsquina');

  if (btnAvisosEsquina && panelAvisosEsquina) {
    btnAvisosEsquina.addEventListener('click', () => {
      panelAvisosEsquina.style.display =
        panelAvisosEsquina.style.display === 'none' ? 'block' : 'none';
    });
  }

  if (cerrarAvisosEsquina && panelAvisosEsquina) {
    cerrarAvisosEsquina.addEventListener('click', () => {
      panelAvisosEsquina.style.display = 'none';
    });
  }
  const roleHint = document.querySelector('#roleHint');
  const bannerGreeting = document.querySelector('#bannerGreeting');

  // Menús y paneles por rol
  const menuEstudiante = document.querySelector('#menuEstudiante');
  const menuDocente = document.querySelector('#menuDocente');
  const vistaEstudiantePanel = document.querySelector('#vistaEstudiantePanel');
  const vistaDocentePanel = document.querySelector('#vistaDocentePanel');

  // Estudiante
  const avisoFaltantesEstudiante = document.querySelector('#avisoFaltantesEstudiante');
  const textoAvisoFaltantes = document.querySelector('#textoAvisoFaltantes');
  const estPromedio = document.querySelector('#est-promedio');
  const estAprobadas = document.querySelector('#est-aprobadas');
  const tablaMateriasEstudiante = document.querySelector('#tabla-materias-estudiante');
  const listaMensajesEstudiante = document.querySelector('#listaMensajesEstudiante');

  // Docente
  const filtroCursoSelect = document.querySelector('#filtroCursoSelect');
  const exportarReporteCsvBtn = document.querySelector('#exportarReporteCsvBtn');
  const docTotal = document.querySelector('#doc-total');
  const docAprobados = document.querySelector('#doc-aprobados');
  const docRiesgo = document.querySelector('#doc-riesgo');
  const csvCalificacionesInput = document.querySelector('#csvCalificacionesInput');
  const btnSubirCsvDocente = document.querySelector('#btnSubirCsvDocente');
  const estadoCsvDocente = document.querySelector('#estadoCsvDocente');
  const tablaEstudiantesDocente = document.querySelector('#tabla-estudiantes-docente');
  const correoDestinoMensaje = document.querySelector('#correoDestinoMensaje');
  const textoMensajeDocente = document.querySelector('#textoMensajeDocente');
  const btnEnviarMensajeDocente = document.querySelector('#btnEnviarMensajeDocente');
  const estadoMensajeDocente = document.querySelector('#estadoMensajeDocente');

  // Chat y descargas (compatibles con IDs del index.html actual)
  const fileInput = document.querySelector('#fileInput');
  const fileInfo = document.querySelector('#fileInfo');
  const imagePreviewBox = document.querySelector('#imagePreviewBox');
  const imagePreview = document.querySelector('#imagePreview');
  const inputPrompt = document.querySelector('#promptInput') || document.querySelector('#prompt');
  const sendBtn = document.querySelector('#sendBtn');
  const questionsBtn = document.querySelector('#questionsBtn');
  const formatSelect = document.querySelector('#formatSelect');
  const downloadBtn = document.querySelector('#downloadBtn');
  const downloadTxtBtn = document.querySelector('#downloadTxtBtn');
  const downloadPdfBtn = document.querySelector('#downloadPdfBtn');
  const downloadDocxBtn = document.querySelector('#downloadDocxBtn');
  const downloadXlsxBtn = document.querySelector('#downloadXlsxBtn');
  const statusEl = document.querySelector('#chatStatus') || document.querySelector('#status');
  const responseEl = document.querySelector('#chatOutput') || document.querySelector('#response');

  let textoArchivoCargado = '';
  let imagenCargada = null;
  let urlVistaPreviaActual = '';
  let ultimaRespuestaIA = '';
  let modoRegistro = false;
  let correoAutenticado = '';
  let nombreAutenticado = '';
  let rolAutenticado = 'estudiante';
  let ultimosEstudiantesDocente = [];

  function setEstadoAuth(mensaje, esError = false) {
    if (!authStatus) return;
    authStatus.textContent = mensaje;
    authStatus.style.color = esError ? '#dc2626' : '';
  }

  function setEstado(mensaje, esError = false) {
    if (!statusEl) return;
    statusEl.textContent = mensaje ? `Estado: ${mensaje}` : '';
    statusEl.style.color = esError ? '#dc2626' : '';
  }

  function setRespuesta(texto) {
    ultimaRespuestaIA = texto || '';
    if (!responseEl) return;
    responseEl.textContent = ultimaRespuestaIA || '';
  }

  function setCargando(bloqueado) {
    if (sendBtn) sendBtn.disabled = bloqueado;
    if (questionsBtn) questionsBtn.disabled = bloqueado;
  }

  function limpiarAdjuntos() {
    textoArchivoCargado = '';
    window.textoPdfExtraido = '';
    imagenCargada = null;
    if (urlVistaPreviaActual) {
      URL.revokeObjectURL(urlVistaPreviaActual);
      urlVistaPreviaActual = '';
    }
    if (imagePreviewBox) imagePreviewBox.style.display = 'none';
    if (imagePreview) imagePreview.removeAttribute('src');
  }

  function mostrarVistaPreviaImagen(file) {
    if (!imagePreviewBox || !imagePreview) return;
    if (urlVistaPreviaActual) {
      URL.revokeObjectURL(urlVistaPreviaActual);
    }
    urlVistaPreviaActual = URL.createObjectURL(file);
    imagePreview.src = urlVistaPreviaActual;
    imagePreviewBox.style.display = 'block';
  }
  function aplicarInterfazPorRol(rol) {
  const normalizado = normalizarRolFrontend(rol);
  const esDocente = normalizado === 'profesor';

  if (menuEstudiante) menuEstudiante.style.display = esDocente ? 'none' : 'block';
  if (menuDocente) menuDocente.style.display = esDocente ? 'block' : 'none';
  if (vistaEstudiantePanel) vistaEstudiantePanel.style.display = esDocente ? 'none' : 'block';
  if (vistaDocentePanel) vistaDocentePanel.style.display = esDocente ? 'block' : 'none';
  const avisosEsquinaDerecha = document.querySelector('#avisosEsquinaDerecha');
  if (avisosEsquinaDerecha) {
    avisosEsquinaDerecha.style.display = esDocente ? 'none' : 'block';
  }
  if (roleHint) {
    roleHint.textContent = 'Bienvenido';
  }

  const inputPrompt = document.getElementById('inputPrompt');
const btnDocGenerarExamen = document.getElementById('btnDocGenerarExamen');
const btnDocRevisarExamen = document.getElementById('btnDocRevisarExamen');
const btnDocGenerarPreguntas = document.getElementById('btnDocGenerarPreguntas');

function prepararAccionDocente(plantilla, placeholder) {
  const caja =
    document.getElementById('promptInput') ||
    document.querySelector('#chatSection textarea');
  const estado = document.getElementById('chatStatus');

  if (!caja) {
    console.warn('No se encontró el textarea de consulta IA.');
    return;
  }

  caja.value = plantilla;
  caja.placeholder = placeholder;
  if (estado) estado.textContent = 'Plantilla cargada';
  caja.scrollIntoView({ behavior: 'smooth', block: 'center' });
  caja.focus();
}

let modoDocenteArchivo = null;
const docFileInput = document.getElementById('docFileInput');

function abrirSelectorDocente(modo) {
  modoDocenteArchivo = modo;
  if (!docFileInput) return;
  docFileInput.value = '';
  docFileInput.click();
}

async function extraerTextoPdf(file) {
  if (!window.pdfjsLib) return '';
  const buffer = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
  let texto = '';

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    texto += content.items.map((item) => item.str).join(' ') + '\n';
  }
  return texto.trim();
}

if (docFileInput) {
  docFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const estado = document.getElementById('chatStatus');
    if (estado) estado.textContent = `Leyendo ${file.name}...`;

    let contenido = '';
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      contenido = await extraerTextoPdf(file);
    } else if (file.type.startsWith('text/')) {
      contenido = await file.text();
    }

    const recorte = contenido.slice(0, 12000);
    const plantillas = {
      'generar-preguntas': `Genera 10 preguntas de evaluación (variadas y con respuestas) basadas en este documento (${file.name}):\n\n${recorte || '[PDF sin texto seleccionable: envíalo al backend para OCR/visión]'}`,
      'revisar-examen': `Revisa este examen subido (${file.name}), califica cada respuesta, señala errores y da retroalimentación breve:\n\n${recorte || '[Examen escaneado: envíalo al endpoint de visión/OCR]'}`,
      'generar-examen': `Crea un examen completo (con rúbrica y solucionario) a partir de este PDF (${file.name}):\n\n${recorte || '[PDF sin texto seleccionable: envíalo al endpoint de visión/OCR]'}`
    };

    prepararAccionDocente(
      plantillas[modoDocenteArchivo] || recorte,
      'Revisa el prompt generado y pulsa Enviar consulta'
    );
  });
}


if (btnDocGenerarExamen) {
  btnDocGenerarExamen.addEventListener('click', () => abrirSelectorDocente('generar-examen'));
}
if (btnDocRevisarExamen) {
  btnDocRevisarExamen.addEventListener('click', () => abrirSelectorDocente('revisar-examen'));
}
if (btnDocGenerarPreguntas) {
  btnDocGenerarPreguntas.addEventListener('click', () => abrirSelectorDocente('generar-preguntas'));
}
if (docFileInput) {
  docFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const estado = document.getElementById('chatStatus');
    if (estado) estado.textContent = `Leyendo ${file.name}...`;

    let contenido = '';
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      contenido = await extraerTextoPdf(file);
    } else if (file.type.startsWith('text/')) {
      contenido = await file.text();
    }

    const recorte = contenido.slice(0, 12000);
    const plantillas = {
      'generar-preguntas': `Genera 10 preguntas de evaluación (variadas y con respuestas) basadas en este documento (${file.name}):\n\n${recorte || '[PDF sin texto seleccionable: envíalo al backend para OCR/visión]'}`,
      'revisar-examen': `Revisa este examen subido (${file.name}), califica cada respuesta, señala errores y da retroalimentación breve:\n\n${recorte || '[Examen escaneado: envíalo al endpoint de visión/OCR]'}`,
      'generar-examen': `Crea un examen completo (con rúbrica y solucionario) a partir de este PDF (${file.name}):\n\n${recorte || '[PDF sin texto seleccionable: envíalo al endpoint de visión/OCR]'}`
    };

    prepararAccionDocente(
      plantillas[modoDocenteArchivo] || recorte,
      'Revisa el prompt generado y pulsa Enviar consulta'
    );
  });
}

if (btnDocGenerarExamen) {
  btnDocGenerarExamen.addEventListener('click', () => abrirSelectorDocente('generar-examen'));
}
if (btnDocRevisarExamen) {
  btnDocRevisarExamen.addEventListener('click', () => abrirSelectorDocente('revisar-examen'));
}
if (btnDocGenerarPreguntas) {
  btnDocGenerarPreguntas.addEventListener('click', () => abrirSelectorDocente('generar-preguntas'));
}

  const usuarioBanner =
    typeof usuarioActual !== 'undefined'
      ? usuarioActual
      : { email: correoAutenticado, user_metadata: { nombre: nombreAutenticado } };

  if (typeof formatearNombreBanner === 'function') {
    formatearNombreBanner(usuarioBanner, esDocente ? 'profesor' : 'estudiante');
  }

  if (inputPrompt) {
    inputPrompt.placeholder = esDocente
      ? 'Ejemplo: crea una guía de ejercicios y 10 preguntas de evaluación...'
      : 'Ejemplo: explícame este tema paso a paso o dame recomendaciones para mejorar mis notas...';
  }
}
  async function refrescarPanelEstudiante(correo) {
    const datosEst = await cargarDatosEstudiante(correo);
    if (datosEst) {
      if (estPromedio) {
        estPromedio.textContent = datosEst.totalMaterias > 0 ? datosEst.promedioGeneral : '—';
      }
      if (estAprobadas) {
        estAprobadas.textContent = `${datosEst.aprobadas}/${datosEst.totalMaterias}`;
      }

      const sinNota = (datosEst.materias || []).filter((m) => m.nota === null);
      const enRiesgo = (datosEst.materias || []).filter((m) => m.nota !== null && m.nota < 7);

      if (avisoFaltantesEstudiante && textoAvisoFaltantes) {
        const avisos = [];
        if (sinNota.length > 0) {
          avisos.push(
            `Tienes ${sinNota.length} materia(s) pendiente(s) de calificación: ${sinNota
              .map((m) => m.materia)
              .join(', ')}.`
          );
        }
        if (enRiesgo.length > 0) {
          avisos.push(
            `Materias con nota menor a 7.00: ${enRiesgo
              .map((m) => `${m.materia} (${m.nota})`)
              .join(', ')}.`
          );
        }
        if (avisos.length > 0) {
          textoAvisoFaltantes.textContent = avisos.join(' ');
          avisoFaltantesEstudiante.style.display = 'block';
        } else {
          avisoFaltantesEstudiante.style.display = 'none';
        }
      }

      if (tablaMateriasEstudiante) {
        if (!datosEst.materias || datosEst.materias.length === 0) {
          tablaMateriasEstudiante.innerHTML = `
            <tr>
              <td colspan="3" style="padding: 10px;">
                Aún no hay materias ni calificaciones registradas. Aparecerán aquí cuando tu profesor las suba.
              </td>
            </tr>`;
        } else {
          tablaMateriasEstudiante.innerHTML = datosEst.materias
            .map((m) => {
              const notaTexto = m.nota !== null ? m.nota.toFixed(2) : 'Pendiente';
              const estadoTexto =
                m.nota === null ? 'Sin calificar' : m.aprobada ? 'Aprobada' : 'En riesgo';
              return `
                <tr>
                  <td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${m.materia}</td>
                  <td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${notaTexto}</td>
                  <td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${estadoTexto}</td>
                </tr>`;
            })
            .join('');
        }
      }
    }

    const mensajes = await cargarMensajesParaEstudiante(correo);
    const listaMensajesEsquina = document.querySelector('#listaMensajesEsquina');
const badgeAvisosEsquina = document.querySelector('#badgeAvisosEsquina');

const totalMensajes = Array.isArray(mensajes) ? mensajes.length : 0;
const htmlMensajes = totalMensajes === 0
  ? 'No tienes mensajes del profesor por el momento.'
  : mensajes
      .map(
        (msg) => `
          <div style="padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 8px; margin-bottom: 8px;">
            <div style="font-size: 0.82rem; opacity: 0.75; margin-bottom: 4px;">
              <strong>${msg.remitente || 'Profesor'}</strong>${msg.fecha ? ` · ${msg.fecha}` : ''}
            </div>
            <div>${msg.mensaje}</div>
          </div>
        `
      )
      .join('');

if (listaMensajesEstudiante) {
  if (totalMensajes === 0) {
    listaMensajesEstudiante.textContent = htmlMensajes;
  } else {
    listaMensajesEstudiante.innerHTML = htmlMensajes;
  }
}

if (listaMensajesEsquina) {
  if (totalMensajes === 0) {
    listaMensajesEsquina.textContent = htmlMensajes;
  } else {
    listaMensajesEsquina.innerHTML = htmlMensajes;
  }
}

if (badgeAvisosEsquina) {
  const avisoVisible = document.querySelector('#avisoFaltantesEstudiante')?.style.display !== 'none' ? 1 : 0;
  badgeAvisosEsquina.textContent = String(totalMensajes + avisoVisible);
}
  }

  async function refrescarPanelDocente(cursoId = null) {
    const datosDoc = await cargarDatosDocente(cursoId);
    if (!datosDoc) return;

    ultimosEstudiantesDocente = datosDoc.estudiantes || [];

    if (filtroCursoSelect) {
      const valorActual = filtroCursoSelect.value;
      filtroCursoSelect.innerHTML = '<option value="">Todos los cursos</option>';
      for (const c of datosDoc.cursos || []) {
        const opt = document.createElement('option');
        opt.value = c.id;
        opt.textContent = c.paralelo ? `${c.nombre} (${c.paralelo})` : c.nombre;
        filtroCursoSelect.appendChild(opt);
      }
      if (valorActual) filtroCursoSelect.value = valorActual;
    }

    if (docTotal) docTotal.textContent = datosDoc.totalEstudiantes;
    if (docAprobados) docAprobados.textContent = datosDoc.aprobados;
    if (docRiesgo) docRiesgo.textContent = datosDoc.enRiesgo;

    if (tablaEstudiantesDocente) {
      if (ultimosEstudiantesDocente.length === 0) {
        tablaEstudiantesDocente.innerHTML =
          '<tr><td colspan="3" style="padding: 8px;">Sin estudiantes cargados aún.</td></tr>';
      } else {
        tablaEstudiantesDocente.innerHTML = ultimosEstudiantesDocente
          .map(
            (est) => `
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${est.nombre} (${est.correo})</td>
                <td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${est.promedio.toFixed(2)}</td>
                <td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">${est.estado}</td>
              </tr>`
          )
          .join('');
      }
    }
  }

  async function abrirAppPrincipal(nombreUsuario, correo = '', rol = 'estudiante') {
    correoAutenticado = correo;
    nombreAutenticado = nombreUsuario;
    rolAutenticado = normalizarRolFrontend(rol);

    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          nombre: nombreAutenticado,
          correo: correoAutenticado,
          rol: rolAutenticado,
        })
      );
    } catch {
      // Ignorar si localStorage no está disponible
    }

    if (loginBox) loginBox.style.display = 'none';
    if (mainApp) mainApp.style.display = 'block';
    if (userBadge) {
      const textoRol = etiquetaRol(rolAutenticado);
      userBadge.textContent = correoAutenticado
        ? `Usuario: ${nombreAutenticado} (${correoAutenticado}) · Rol: ${textoRol}`
        : `Usuario: ${nombreAutenticado} · Rol: ${textoRol}`;
    }

    aplicarInterfazPorRol(rolAutenticado);

    if (correoAutenticado) {
      await sincronizarPerfilEnSupabase(nombreAutenticado, correoAutenticado, rolAutenticado);
      if (rolAutenticado === 'estudiante') {
        await refrescarPanelEstudiante(correoAutenticado);
      } else {
        await refrescarPanelDocente(filtroCursoSelect?.value || null);
      }
    }
  }

 function cerrarSesion() {
  correoAutenticado = '';
  nombreAutenticado = '';
  rolAutenticado = 'estudiante';
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignorar si localStorage no está disponible
  }
  if (mainApp) mainApp.style.display = 'none';
  if (loginBox) loginBox.style.display = 'block';
  if (authPassword) authPassword.value = '';
  if (typeof formatearNombreBanner === 'function') {
    formatearNombreBanner(null, 'estudiante');
  }
  setEstadoAuth('Sesión cerrada.');
}

  // Restaurar sesión previa si existe y es válida
  let sesionGuardada = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) sesionGuardada = JSON.parse(raw);
  } catch {
    sesionGuardada = null;
  }

  if (sesionGuardada && esCorreoInstitucionalUG(sesionGuardada.correo)) {
    abrirAppPrincipal(
      sesionGuardada.nombre || sesionGuardada.correo.split('@')[0],
      sesionGuardada.correo,
      sesionGuardada.rol || 'estudiante'
    );
  } else {
    if (loginBox) loginBox.style.display = 'block';
    if (mainApp) mainApp.style.display = 'none';
  }

  if (tabLogin && tabRegister) {
    tabLogin.addEventListener('click', () => {
      modoRegistro = false;
      tabLogin.classList.add('active-tab');
      tabRegister.classList.remove('active-tab');
      if (registerFields) registerFields.style.display = 'none';
      if (authSubmitBtn) authSubmitBtn.textContent = 'Entrar';
      setEstadoAuth('');
    });

    tabRegister.addEventListener('click', () => {
      modoRegistro = true;
      tabRegister.classList.add('active-tab');
      tabLogin.classList.remove('active-tab');
      if (registerFields) registerFields.style.display = 'block';
      if (authSubmitBtn) authSubmitBtn.textContent = 'Crear cuenta';
      setEstadoAuth('');
    });
  }

  if (authSubmitBtn) {
    authSubmitBtn.addEventListener('click', async () => {
      const correo = (authEmail?.value || '').trim().toLowerCase();
      const clave = (authPassword?.value || '').trim();
      const nombre = (authNombre?.value || '').trim();
      const rolElegido = normalizarRolFrontend(authRol?.value || 'estudiante');

      if (!correo || !esCorreoInstitucionalUG(correo)) {
        setEstadoAuth(
          'Acceso denegado: solo se permiten correos institucionales de la UG (@ug.edu.ec).',
          true
        );
        return;
      }

      if (clave.length < 6) {
        setEstadoAuth('La contraseña debe tener al menos 6 caracteres.', true);
        return;
      }

      authSubmitBtn.disabled = true;
      setEstadoAuth(`Verificando correo institucional como ${etiquetaRol(rolElegido)}...`);

      try {
        const res = await fetch('/api/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: correo,
            password: clave,
            nombre,
            rol: rolElegido,
            mode: modoRegistro ? 'register' : 'login',
          }),
        });

        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          setEstadoAuth(
            data.error || 'Solo se permiten correos institucionales (@ug.edu.ec).',
            true
          );
          return;
        }

        const etiquetaUsuario = data.user?.nombre || nombre || correo.split('@')[0];
        const rolFinal = normalizarRolFrontend(data.user?.rol || rolElegido);
        setEstadoAuth(
          modoRegistro
            ? `Cuenta institucional validada (${etiquetaRol(rolFinal)}).`
            : `Sesión iniciada (${etiquetaRol(rolFinal)}).`
        );
        await abrirAppPrincipal(etiquetaUsuario, correo, rolFinal);
      } catch {
        const etiquetaUsuario = nombre || correo.split('@')[0];
        setEstadoAuth(modoRegistro ? 'Cuenta creada.' : 'Sesión iniciada.');
        await abrirAppPrincipal(etiquetaUsuario, correo, rolElegido);
      } finally {
        authSubmitBtn.disabled = false;
      }
    });
  }

  if (logoutBtn) {
    logoutBtn.addEventListener('click', cerrarSesion);
  }

  // Eventos del panel docente
  if (filtroCursoSelect) {
    filtroCursoSelect.addEventListener('change', async () => {
      await refrescarPanelDocente(filtroCursoSelect.value || null);
    });
  }

  if (exportarReporteCsvBtn) {
    exportarReporteCsvBtn.addEventListener('click', () => {
      if (!ultimosEstudiantesDocente || ultimosEstudiantesDocente.length === 0) {
        if (estadoCsvDocente) estadoCsvDocente.textContent = 'No hay datos cargados para exportar.';
        return;
      }
      descargarReporteCSV(
        ultimosEstudiantesDocente,
        'reporte-calificaciones-ug.csv',
        correoAutenticado
      );
    });
  }

  if (btnSubirCsvDocente && csvCalificacionesInput) {
    btnSubirCsvDocente.addEventListener('click', () => {
      csvCalificacionesInput.click();
    });

    csvCalificacionesInput.addEventListener('change', async (e) => {
      const archivo = e.target.files?.[0];
      if (!archivo) return;

      try {
        if (estadoCsvDocente) estadoCsvDocente.textContent = `Procesando ${archivo.name}...`;
        const texto = await archivo.text();
        const filas = parsearTextoCSV(texto);
        const cursoSeleccionado = filtroCursoSelect?.value || null;
        const resultado = await subirCSVCalificaciones(filas, cursoSeleccionado);

        if (estadoCsvDocente) {
          estadoCsvDocente.textContent = `Guardados: ${resultado.guardados} registro(s).${
            resultado.errores.length > 0 ? ` Observaciones: ${resultado.errores.join(' | ')}` : ''
          }`;
        }
        await refrescarPanelDocente(cursoSeleccionado);
      } catch (err) {
        if (estadoCsvDocente) {
          estadoCsvDocente.textContent = `Error al subir CSV: ${err.message}`;
        }
      } finally {
        csvCalificacionesInput.value = '';
      }
    });
  }

  if (btnEnviarMensajeDocente) {
    btnEnviarMensajeDocente.addEventListener('click', async () => {
      const destino = (correoDestinoMensaje?.value || '').trim().toLowerCase();
      const mensaje = (textoMensajeDocente?.value || '').trim();

      if (!destino || !esCorreoInstitucionalUG(destino)) {
        if (estadoMensajeDocente) {
          estadoMensajeDocente.textContent = 'Ingresa un correo institucional válido (@ug.edu.ec).';
        }
        return;
      }
      if (!mensaje) {
        if (estadoMensajeDocente) {
          estadoMensajeDocente.textContent = 'Escribe un mensaje antes de enviar.';
        }
        return;
      }

      btnEnviarMensajeDocente.disabled = true;
      try {
        await enviarMensajeAEstudiante({
          correoEstudiante: destino,
          mensaje,
          remitente: correoAutenticado || 'profesor@ug.edu.ec',
        });
        if (textoMensajeDocente) textoMensajeDocente.value = '';
        if (estadoMensajeDocente) {
          estadoMensajeDocente.textContent = `Mensaje enviado a ${destino}.`;
        }
      } catch (err) {
        if (estadoMensajeDocente) {
          estadoMensajeDocente.textContent = `Error al enviar mensaje: ${err.message}`;
        }
      } finally {
        btnEnviarMensajeDocente.disabled = false;
      }
    });
  }

  // Archivos y chat
  async function procesarArchivo(file) {
    limpiarAdjuntos();
    if (!file) {
      if (fileInfo) fileInfo.textContent = 'Ningún archivo cargado';
      return;
    }

    try {
      if (file.type && file.type.startsWith('image/')) {
        setEstado(`Cargando imagen ${file.name}...`);
        const base64 = await archivoABase64(file);
        imagenCargada = { base64, mimeType: 'image/jpeg', name: file.name };
        mostrarVistaPreviaImagen(file);
        if (fileInfo) {
          const kb = Math.max(1, Math.round(file.size / 1024));
          fileInfo.textContent = `${file.name} (${kb} KB · Imagen lista)`;
        }
        setEstado('Listo');
        return;
      }

      setEstado(`Leyendo ${file.name}...`);
      const texto = await extraerTextoDeArchivo(file);
      textoArchivoCargado = texto;
      window.textoPdfExtraido = texto;
      if (fileInfo) fileInfo.textContent = `${file.name} (${texto.length} caracteres listos)`;
      setEstado('Listo');
    } catch (err) {
      console.error(err);
      limpiarAdjuntos();
      setEstado(`Error al leer archivo: ${err.message}`, true);
    }
  }

  if (fileInput) {
    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0] || null;
      await procesarArchivo(file);
    });
  }

  window.addEventListener('paste', async (e) => {
    const clipboardData = e.clipboardData || window.clipboardData;
    if (!clipboardData) return;

    if (clipboardData.files && clipboardData.files.length > 0) {
      const archivoDirecto = clipboardData.files[0];
      if (archivoDirecto && archivoDirecto.type && archivoDirecto.type.startsWith('image/')) {
        e.preventDefault();
        await procesarArchivo(archivoDirecto);
        return;
      }
    }

    const items = clipboardData.items;
    if (!items) return;

    for (const item of items) {
      if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          const ext = item.type.split('/')[1] || 'png';
          const archivoCaptura = new File([blob], `captura.${ext}`, { type: item.type });
          await procesarArchivo(archivoCaptura);
          break;
        }
      }
    }
  });

  async function manejarEnvio(promptForzado, esModoPreguntas = false) {
    const promptUsuario = (promptForzado ?? inputPrompt?.value ?? '').trim();
    const textoActual = (textoArchivoCargado || window.textoPdfExtraido || '').trim();

    if (!promptUsuario && !textoActual && !imagenCargada) {
      setEstado('Escribe un prompt o sube una foto/archivo antes de enviar.', true);
      return;
    }

    let promptFinal = promptUsuario;
    if (!promptFinal) {
      if (imagenCargada) {
        promptFinal = esModoPreguntas
          ? 'Genera preguntas claras y útiles basadas en esta imagen o captura.'
          : 'Analiza esta imagen o captura y dime qué muestra o qué información relevante contiene.';
      } else {
        promptFinal = esModoPreguntas
          ? rolAutenticado === 'profesor'
            ? 'Genera preguntas de evaluación y comprensión basadas en el documento.'
            : 'Genera preguntas clave de estudio basadas en el documento.'
          : 'Analiza el contenido proporcionado.';
      }
    }

    setCargando(true);
    setRespuesta('');

    try {
      const respuestaFinal = await enviarFragmentos(
        textoActual,
        promptFinal,
        '/api/chat',
        (actual, total) => {
          setEstado(
            total > 1
              ? `Procesando parte ${actual} de ${total}...`
              : 'Consultando a la IA...'
          );
        },
        imagenCargada,
        correoAutenticado,
        rolAutenticado,
        nombreAutenticado
      );

      setRespuesta(respuestaFinal);
      setEstado('Listo');
    } catch (err) {
      console.error(err);
      setEstado(`Error de conexión: ${err.message}`, true);
    } finally {
      setCargando(false);
    }
  }

  async function descargarArchivo(formatoForzado = null) {
    const contenido = (ultimaRespuestaIA || responseEl?.textContent || '').trim();
    if (!contenido) {
      setEstado('No hay contenido generado para descargar.', true);
      return;
    }

    const formato = (formatoForzado || formatSelect?.value || 'txt').toLowerCase();

    if (formato === 'pdf' && window.jspdf?.jsPDF) {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      const lineas = doc.splitTextToSize(contenido, 180);
      doc.text(lineas, 15, 20);
      const nombre = 'respuesta-ia.pdf';
      const blob = doc.output('blob');
      doc.save(nombre);
      await subirDescargaASupabaseStorage(blob, nombre, correoAutenticado);
      setEstado('PDF descargado.');
      return;
    }

    if (formato === 'docx' && window.docx) {
      const { Document, Packer, Paragraph } = window.docx;
      const parrafos = contenido.split('\n').map((linea) => new Paragraph(linea));
      const doc = new Document({ sections: [{ children: parrafos }] });
      const blob = await Packer.toBlob(doc);
      const nombre = 'respuesta-ia.docx';
      dispararDescargaBlob(blob, nombre);
      await subirDescargaASupabaseStorage(blob, nombre, correoAutenticado);
      setEstado('Word (.docx) descargado.');
      return;
    }

    if (formato === 'xlsx' && window.XLSX) {
      const filas = contenido.split('\n').map((linea) => [linea]);
      const hoja = window.XLSX.utils.aoa_to_sheet(filas);
      const libro = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(libro, hoja, 'Respuesta IA');
      const nombre = 'respuesta-ia.xlsx';
      window.XLSX.writeFile(libro, nombre);
      const wbout = window.XLSX.write(libro, { bookType: 'xlsx', type: 'array' });
      await subirDescargaASupabaseStorage(
        new Blob([wbout], { type: 'application/octet-stream' }),
        nombre,
        correoAutenticado
      );
      setEstado('Excel (.xlsx) descargado.');
      return;
    }

    const ext = formato === 'md' ? 'md' : 'txt';
    const nombre = `respuesta-ia.${ext}`;
    const blob = new Blob([contenido], { type: 'text/plain;charset=utf-8' });
    dispararDescargaBlob(blob, nombre);
    await subirDescargaASupabaseStorage(blob, nombre, correoAutenticado);
    setEstado(`Archivo .${ext} descargado.`);
  }

  if (sendBtn) {
    sendBtn.addEventListener('click', () => manejarEnvio(undefined, false));
  }

  if (questionsBtn) {
    questionsBtn.addEventListener('click', () => {
      const textoBase = inputPrompt?.value?.trim() || '';
      manejarEnvio(textoBase, true);
    });
  }

  if (downloadBtn) {
    downloadBtn.addEventListener('click', () => descargarArchivo());
  }
  if (downloadTxtBtn) {
    downloadTxtBtn.addEventListener('click', () => descargarArchivo('txt'));
  }
  if (downloadPdfBtn) {
    downloadPdfBtn.addEventListener('click', () => descargarArchivo('pdf'));
  }
  if (downloadDocxBtn) {
    downloadDocxBtn.addEventListener('click', () => descargarArchivo('docx'));
  }
  if (downloadXlsxBtn) {
    downloadXlsxBtn.addEventListener('click', () => descargarArchivo('xlsx'));
  }
});
function formatearNombreBanner(usuario, rol) {
  const rawName =
    usuario?.user_metadata?.nombre ||
    usuario?.user_metadata?.full_name ||
    (usuario?.email ? usuario.email.split("@")[0].replace(/[._-]+/g, " ") : "Usuario");

  const nombreLimpio = rawName.trim().toUpperCase();
  const esDocente = rol === "profesor" || rol === "docente";
  const prefijo = esDocente && !nombreLimpio.startsWith("ING.") ? "ING. " : "";

  const greetingEl = document.getElementById("bannerGreeting");
  const hintEl = document.getElementById("roleHint");

  if (greetingEl) greetingEl.textContent = `Hola, ${prefijo}${nombreLimpio}`;
  if (hintEl) hintEl.textContent = "Bienvenido";
}