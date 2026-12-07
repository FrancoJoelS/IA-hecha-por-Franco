import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';

const SUPABASE_URL = 'https://zivloatnkxfrqftmescr.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_rltlFWAQo_zAmEd4lg8avQ_8dLOTCh-';
const BUCKET_NAME = 'descargas';
const API_URL = '/api/chat';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

let authToken = '';
let usuarioActual = null;
let modoAuth = 'login';
let contenidoArchivo = '';
let nombreArchivoActual = '';

const loginBox = document.getElementById('loginBox');
const mainApp = document.getElementById('mainApp');
const tabLogin = document.getElementById('tabLogin');
const tabRegister = document.getElementById('tabRegister');
const registerFields = document.getElementById('registerFields');
const authNombre = document.getElementById('authNombre');
const authEmail = document.getElementById('authEmail');
const authPassword = document.getElementById('authPassword');
const authSubmitBtn = document.getElementById('authSubmitBtn');
const authStatus = document.getElementById('authStatus');
const userBadge = document.getElementById('userBadge');
const logoutBtn = document.getElementById('logoutBtn');

const fileInput = document.getElementById('fileInput');
const fileInfo = document.getElementById('fileInfo');
const promptEl = document.getElementById('prompt');
const sendBtn = document.getElementById('sendBtn');
const questionsBtn = document.getElementById('questionsBtn');
const formatSelect = document.getElementById('formatSelect');
const downloadBtn = document.getElementById('downloadBtn');
const statusEl = document.getElementById('status');
const responseEl = document.getElementById('response');

const refreshDownloadsBtn = document.getElementById('refreshDownloadsBtn');
const sharedDownloadsList = document.getElementById('sharedDownloadsList');

async function guardarUsuarioEnDatabase(user) {
  if (!user) return;
  const { error } = await supabase.from('usuarios').upsert({
    id: user.id,
    email: user.email,
    nombre: user.user_metadata?.nombre || null,
    ultimo_acceso: new Date().toISOString(),
  });
  if (error) {
    console.error('Error guardando usuario en Database:', error.message);
  }
}

function actualizarVistaAuth() {
  if (usuarioActual) {
    loginBox.style.display = 'none';
    mainApp.style.display = 'block';
    const correo = usuarioActual.email || '';
    const nombre = usuarioActual.user_metadata?.nombre || correo;
    if (userBadge) userBadge.textContent = `${nombre} (${correo})`;
    cargarArchivosCompartidos();
  } else {
    loginBox.style.display = 'block';
    mainApp.style.display = 'none';
    if (userBadge) userBadge.textContent = '';
    if (sharedDownloadsList) {
      sharedDownloadsList.textContent = 'Inicia sesión para ver los archivos compartidos.';
    }
  }
}

supabase.auth.onAuthStateChange(async (_event, session) => {
  usuarioActual = session?.user || null;
  authToken = session?.access_token || '';
  if (usuarioActual) {
    await guardarUsuarioEnDatabase(usuarioActual);
  }
  actualizarVistaAuth();
});

tabLogin.addEventListener('click', () => {
  modoAuth = 'login';
  tabLogin.classList.add('active-tab');
  tabRegister.classList.remove('active-tab');
  registerFields.style.display = 'none';
  authSubmitBtn.textContent = 'Entrar';
  authStatus.textContent = '';
});

tabRegister.addEventListener('click', () => {
  modoAuth = 'register';
  tabRegister.classList.add('active-tab');
  tabLogin.classList.remove('active-tab');
  registerFields.style.display = 'block';
  authSubmitBtn.textContent = 'Registrarme';
  authStatus.textContent = '';
});

authSubmitBtn.addEventListener('click', async () => {
  const email = authEmail.value.trim();
  const password = authPassword.value;
  const nombre = authNombre.value.trim();

  if (!email || !password) {
    authStatus.textContent = 'Completa tu correo y contraseña.';
    return;
  }

  authSubmitBtn.disabled = true;
  authStatus.textContent = modoAuth === 'register' ? 'Creando cuenta...' : 'Iniciando sesión...';

  try {
    if (modoAuth === 'register') {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { nombre } },
      });
      if (error) throw error;
      if (data.user) {
        await guardarUsuarioEnDatabase(data.user);
      }
      if (!data.session) {
        authStatus.textContent = 'Cuenta creada. Revisa tu correo o inicia sesión.';
      } else {
        authStatus.textContent = '';
      }
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (data.user) {
        await guardarUsuarioEnDatabase(data.user);
      }
      authStatus.textContent = '';
    }
  } catch (err) {
    authStatus.textContent = `Error: ${err.message}`;
  } finally {
    authSubmitBtn.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  await supabase.auth.signOut();
});

async function extraerTextoPDF(file) {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  let textoCompleto = '';

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items.map((item) => item.str).join(' ');
    textoCompleto += `\n--- Página ${i} ---\n${pageText}`;
  }
  return textoCompleto.trim();
}

async function extraerTextoDOCX(file) {
  const buffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer: buffer });
  return result.value.trim();
}

fileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) {
    contenidoArchivo = '';
    nombreArchivoActual = '';
    fileInfo.textContent = 'Ningún archivo cargado';
    return;
  }

  statusEl.textContent = `Estado: Leyendo archivo ${file.name}...`;
  const ext = file.name.split('.').pop().toLowerCase();

  try {
    if (['txt', 'md', 'csv', 'json'].includes(ext)) {
      contenidoArchivo = await file.text();
    } else if (ext === 'pdf') {
      contenidoArchivo = await extraerTextoPDF(file);
    } else if (ext === 'docx') {
      contenidoArchivo = await extraerTextoDOCX(file);
    } else {
      throw new Error('Formato no soportado');
    }

    nombreArchivoActual = file.name;
    fileInfo.textContent = `${file.name} (${contenidoArchivo.length} caracteres listos)`;
    statusEl.textContent = `Estado: Archivo "${file.name}" cargado`;
  } catch (err) {
    console.error(err);
    contenidoArchivo = '';
    nombreArchivoActual = '';
    fileInfo.textContent = 'Error al leer el archivo';
    statusEl.textContent = `Estado: No se pudo leer ${file.name}`;
  }
});

async function enviarConsulta(textoPrompt, mensajeEstado) {
  statusEl.textContent = `Estado: ${mensajeEstado}`;
  responseEl.textContent = 'Esperando respuesta...';
  sendBtn.disabled = true;
  questionsBtn.disabled = true;

  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify({ prompt: textoPrompt }),
    });

    if (res.status === 401) {
      await supabase.auth.signOut();
      throw new Error('Sesión expirada. Inicia sesión de nuevo.');
    }

    const rawText = await res.text();
    let data = {};
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error(`Respuesta no válida del servidor (${res.status})`);
      }
    }

    if (!res.ok) {
      throw new Error(data.error || `Error en el servidor (${res.status})`);
    }

    responseEl.textContent = data.reply || 'Sin respuesta de la IA.';
    statusEl.textContent = 'Estado: Respuesta lista';
  } catch (err) {
    responseEl.textContent = `Error: ${err.message}`;
    statusEl.textContent = 'Estado: Error de conexión';
  } finally {
    sendBtn.disabled = false;
    questionsBtn.disabled = false;
  }
}

sendBtn.addEventListener('click', () => {
  const instruccion = promptEl.value.trim();
  if (!instruccion && !contenidoArchivo) {
    statusEl.textContent = 'Estado: Escribe un prompt o sube un archivo primero.';
    return;
  }

  const textoFinal = contenidoArchivo
    ? `${instruccion || 'Analiza y resume el contenido del siguiente archivo:'}\n\n--- CONTENIDO DEL ARCHIVO (${nombreArchivoActual}) ---\n${contenidoArchivo}`
    : instruccion;

  enviarConsulta(textoFinal, 'Consultando a IA...');
});

questionsBtn.addEventListener('click', () => {
  const instruccion = promptEl.value.trim();
  if (!contenidoArchivo && !instruccion) {
    statusEl.textContent = 'Estado: Sube un archivo o escribe un tema para generar preguntas.';
    return;
  }

  const textoFinal = contenidoArchivo
    ? `Genera preguntas claras y útiles basadas en este archivo (${nombreArchivoActual}). ${instruccion}\n\n${contenidoArchivo}`
    : `Genera preguntas claras y útiles sobre: ${instruccion}`;

  enviarConsulta(textoFinal, 'Generando preguntas...');
});

function generarBlobDesdeRespuesta(texto, formato) {
  const baseNombre = nombreArchivoActual
    ? nombreArchivoActual.replace(/\.[^/.]+$/, '')
    : 'respuesta_ia_franco';

  if (formato === 'pdf' && window.jspdf?.jsPDF) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const lineas = doc.splitTextToSize(texto, 180);
    doc.text(lineas, 15, 20);
    return {
      nombreArchivo: `${baseNombre}.pdf`,
      blob: doc.output('blob'),
    };
  }

  if (formato === 'xlsx' && window.XLSX) {
    const filas = texto.split('\n').map((linea) => [linea]);
    const ws = XLSX.utils.aoa_to_sheet(filas);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Respuesta');
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return {
      nombreArchivo: `${baseNombre}.xlsx`,
      blob: new Blob([wbout], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    };
  }

  if (formato === 'docx' && window.docx) {
    const { Document, Packer, Paragraph } = window.docx;
    const parrafos = texto
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => new Paragraph(l));
    const doc = new Document({
      sections: [{ children: parrafos.length ? parrafos : [new Paragraph(texto)] }],
    });
    return Packer.toBlob(doc).then((blob) => ({
      nombreArchivo: `${baseNombre}.docx`,
      blob,
    }));
  }

  const ext = formato === 'md' ? 'md' : 'txt';
  const mime = formato === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  return {
    nombreArchivo: `${baseNombre}.${ext}`,
    blob: new Blob([texto], { type: mime }),
  };
}

downloadBtn.addEventListener('click', async () => {
  const texto = responseEl.textContent.trim();
  if (!texto || texto === 'Aquí aparecerá la respuesta de la IA.') {
    statusEl.textContent = 'Estado: No hay respuesta para descargar.';
    return;
  }

  if (!usuarioActual) {
    statusEl.textContent = 'Estado: Inicia sesión primero.';
    return;
  }

  downloadBtn.disabled = true;
  statusEl.textContent = 'Estado: Guardando archivo en la base de datos...';

  try {
    const formato = formatSelect.value;
    const { nombreArchivo, blob } = await generarBlobDesdeRespuesta(texto, formato);

    const safeName = nombreArchivo.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${usuarioActual.id}/${Date.now()}_${safeName}`;

    // 1. Subir archivo a Supabase Storage
    const { error: uploadError } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(storagePath, blob, {
        contentType: blob.type || 'application/octet-stream',
        upsert: false,
      });
    if (uploadError) throw new Error(`Storage: ${uploadError.message}`);

    // 2. Registrar en tabla archivos_descargados
    const { error: dbError } = await supabase.from('archivos_descargados').insert({
      nombre_archivo: nombreArchivo,
      formato,
      storage_path: storagePath,
      usuario_email: usuarioActual.email,
      usuario_nombre: usuarioActual.user_metadata?.nombre || null,
      user_id: usuarioActual.id,
    });
    if (dbError) throw new Error(`Base de datos: ${dbError.message}`);

    // 3. Descargar en el navegador
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nombreArchivo;
    a.click();
    URL.revokeObjectURL(url);

    // 4. Actualizar lista visible para todos los usuarios
    await cargarArchivosCompartidos();
    statusEl.textContent = `Estado: "${nombreArchivo}" guardado y descargado.`;
  } catch (err) {
    console.error('Error al guardar:', err);
    statusEl.textContent = `Estado: Error al guardar (${err.message})`;
  } finally {
    downloadBtn.disabled = false;
  }
});

async function cargarArchivosCompartidos() {
  if (!sharedDownloadsList) return;
  sharedDownloadsList.textContent = 'Cargando archivos...';

  const { data, error } = await supabase
    .from('archivos_descargados')
    .select('*')
    .order('creado_en', { ascending: false })
    .limit(50);

  if (error) {
    sharedDownloadsList.textContent = `Error al cargar lista: ${error.message}`;
    return;
  }

  if (!data || data.length === 0) {
    sharedDownloadsList.textContent = 'Aún no hay archivos descargados.';
    return;
  }

  sharedDownloadsList.innerHTML = '';
  data.forEach((item) => {
    const fila = document.createElement('div');
    fila.style.padding = '8px 0';
    fila.style.borderBottom = '1px solid rgba(255,255,255,0.1)';

    const autor = item.usuario_nombre
      ? `${item.usuario_nombre} (${item.usuario_email})`
      : item.usuario_email;
    const fecha = new Date(item.creado_en).toLocaleString('es-EC');

    const detalle = document.createElement('div');
    detalle.textContent = `${item.nombre_archivo} — Descargado por ${autor} (${fecha})`;

    const btnDescargar = document.createElement('button');
    btnDescargar.type = 'button';
    btnDescargar.textContent = 'Descargar este archivo';
    btnDescargar.style.marginTop = '4px';
    btnDescargar.addEventListener('click', async () => {
      const { data: signed, error: signErr } = await supabase.storage
        .from(BUCKET_NAME)
        .createSignedUrl(item.storage_path, 120);

      if (signErr) {
        alert(`No se pudo descargar: ${signErr.message}`);
        return;
      }
      window.open(signed.signedUrl, '_blank', 'noopener,noreferrer');
    });

    fila.appendChild(detalle);
    fila.appendChild(btnDescargar);
    sharedDownloadsList.appendChild(fila);
  });
}

if (refreshDownloadsBtn) {
  refreshDownloadsBtn.addEventListener('click', cargarArchivosCompartidos);
}