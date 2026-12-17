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

// Espera filas con { nombre, nota, materia (opcional), correo (opcional) } y cursoId opcional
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
  } catch (err) {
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

// Exponer funciones útiles para la interfaz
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

    const promptFinal =
      `${promptUsuario}\n\n[Parte ${i + 1} de ${fragmentos.length}]\n${fragmentos[i]}`;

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
  const roleHint = document.querySelector('#roleHint');

  // App principal
  const fileInput = document.querySelector('#fileInput');
  const fileInfo = document.querySelector('#fileInfo');
  const imagePreviewBox = document.querySelector('#imagePreviewBox');
  const imagePreview = document.querySelector('#imagePreview');
  const inputPrompt = document.querySelector('#prompt');
  const sendBtn = document.querySelector('#sendBtn');
  const questionsBtn = document.querySelector('#questionsBtn');
  const formatSelect = document.querySelector('#formatSelect');
  const downloadBtn = document.querySelector('#downloadBtn');
  const statusEl = document.querySelector('#status');
  const responseEl = document.querySelector('#response');

  // Descargas compartidas
  const refreshDownloadsBtn = document.querySelector('#refreshDownloadsBtn');
  const sharedDownloadsList = document.querySelector('#sharedDownloadsList');

  let textoArchivoCargado = '';
  let imagenCargada = null;
  let urlVistaPreviaActual = '';
  let ultimaRespuestaIA = '';
  let modoRegistro = false;
  let correoAutenticado = '';
  let nombreAutenticado = '';
  let rolAutenticado = 'estudiante';
  const historialDescargas = [];

  function setEstadoAuth(mensaje, esError = false) {
    if (!authStatus) return;
    authStatus.textContent = mensaje;
    authStatus.style.color = esError ? '#f87171' : '';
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
    if (roleHint) {
      roleHint.textContent =
        normalizado === 'profesor'
          ? 'Modo Profesor activo: sube listas CSV de calificaciones, envía avisos a estudiantes, revisa cursos y reportes, o crea actividades y guías con IA.'
          : 'Modo Estudiante activo: consulta tu rendimiento por materia, promedio general, materias aprobadas o pide ayuda paso a paso con IA.';
    }
    if (inputPrompt) {
      inputPrompt.placeholder =
        normalizado === 'profesor'
          ? 'Ejemplo: crea una guía de ejercicios y 10 preguntas de evaluación basadas en este documento...'
          : 'Ejemplo: explícame este tema paso a paso o dame recomendaciones para mejorar mis notas...';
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
    renderizarDescargasCompartidas();

    if (correoAutenticado) {
      await sincronizarPerfilEnSupabase(nombreAutenticado, correoAutenticado, rolAutenticado);
      if (rolAutenticado === 'estudiante') {
        const datosEst = await cargarDatosEstudiante(correoAutenticado);
        if (datosEst) {
          const promEl = document.querySelector('#est-promedio');
          const aprobEl = document.querySelector('#est-aprobadas');
          if (promEl && datosEst.totalMaterias > 0) promEl.textContent = datosEst.promedioGeneral;
          if (aprobEl && datosEst.totalMaterias > 0) {
            aprobEl.textContent = `${datosEst.aprobadas}/${datosEst.totalMaterias}`;
          }
        }
      } else {
        const datosDoc = await cargarDatosDocente();
        if (datosDoc) {
          const totEl = document.querySelector('#doc-total');
          const aprEl = document.querySelector('#doc-aprobados');
          const rieEl = document.querySelector('#doc-riesgo');
          if (totEl) totEl.textContent = datosDoc.totalEstudiantes;
          if (aprEl) aprEl.textContent = datosDoc.aprobados;
          if (rieEl) rieEl.textContent = datosDoc.enRiesgo;
        }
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
    setEstadoAuth('Sesión cerrada.');
  }

  function renderizarDescargasCompartidas() {
    if (!sharedDownloadsList) return;
    if (historialDescargas.length === 0) {
      sharedDownloadsList.textContent = 'Aún no hay archivos descargados en esta sesión.';
      return;
    }

    sharedDownloadsList.innerHTML = historialDescargas
      .map(
        (item) =>
          `<div>• <strong>${item.nombre}</strong> (${item.hora}) — ${etiquetaRol(item.rol)}</div>`
      )
      .join('');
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
      } catch (err) {
        if (!esCorreoInstitucionalUG(correo)) {
          setEstadoAuth('Solo se permiten correos institucionales (@ug.edu.ec).', true);
          return;
        }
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

  if (refreshDownloadsBtn) {
    refreshDownloadsBtn.addEventListener('click', renderizarDescargasCompartidas);
  }

  function setEstado(mensaje, esError = false) {
    if (!statusEl) return;
    statusEl.textContent = `Estado: ${mensaje}`;
    statusEl.style.color = esError ? '#f87171' : '';
  }

  function setRespuesta(texto) {
    ultimaRespuestaIA = texto || '';
    if (!responseEl) return;
    responseEl.textContent = ultimaRespuestaIA || 'Sin respuesta de la IA.';
  }

  function setCargando(bloqueado) {
    if (sendBtn) sendBtn.disabled = bloqueado;
    if (questionsBtn) questionsBtn.disabled = bloqueado;
  }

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
        imagenCargada = {
          base64,
          mimeType: 'image/jpeg',
          name: file.name,
        };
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

      if (fileInfo) {
        fileInfo.textContent = `${file.name} (${texto.length} caracteres listos)`;
      }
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

  // Permitir pegar capturas o imágenes con Ctrl + V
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
            ? 'Genera preguntas de evaluación y comprensión basadas en el documento'
            : 'Genera preguntas clave de estudio basadas en el documento'
          : 'Analiza el contenido proporcionado';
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

  function registrarDescarga(nombreArchivo) {
    const hora = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    historialDescargas.unshift({ nombre: nombreArchivo, hora, rol: rolAutenticado });
    renderizarDescargasCompartidas();
  }

  async function descargarArchivo() {
    const contenido = (ultimaRespuestaIA || responseEl?.textContent || '').trim();
    if (!contenido || contenido === 'Aquí aparecerá la respuesta de la IA.') {
      setEstado('No hay contenido generado para descargar.', true);
      return;
    }

    const formato = (formatSelect?.value || 'txt').toLowerCase();

    if (formato === 'pdf' && window.jspdf?.jsPDF) {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF();
      const lineas = doc.splitTextToSize(contenido, 180);
      doc.text(lineas, 15, 20);
      const nombre = 'respuesta-ia.pdf';
      const blob = doc.output('blob');
      doc.save(nombre);
      await subirDescargaASupabaseStorage(blob, nombre, correoAutenticado);
      registrarDescarga(nombre);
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
      registrarDescarga(nombre);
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
      registrarDescarga(nombre);
      setEstado('Excel (.xlsx) descargado.');
      return;
    }

    const ext = formato === 'md' ? 'md' : 'txt';
    const nombre = `respuesta-ia.${ext}`;
    const blob = new Blob([contenido], { type: 'text/plain;charset=utf-8' });
    dispararDescargaBlob(blob, nombre);
    await subirDescargaASupabaseStorage(blob, nombre, correoAutenticado);
    registrarDescarga(nombre);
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
    downloadBtn.addEventListener('click', descargarArchivo);
  }
});