const API_URL = '/api/chat';
const BASE_AUTH_URL = '/api';

if (window.pdfjsLib) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

let authToken = localStorage.getItem('franco_ia_token') || '';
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

function actualizarVistaAuth() {
  const correo = localStorage.getItem('franco_ia_email') || '';
  const nombre = localStorage.getItem('franco_ia_nombre') || correo;

  if (authToken) {
    loginBox.style.display = 'none';
    mainApp.style.display = 'block';
    if (userBadge) userBadge.textContent = `${nombre} (${correo})`;
  } else {
    loginBox.style.display = 'block';
    mainApp.style.display = 'none';
  }
}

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
    const endpoint = modoAuth === 'register' ? '/register' : '/login';
    const body = modoAuth === 'register' ? { nombre, email, password } : { email, password };

    const res = await fetch(`${BASE_AUTH_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error de autenticación');

    authToken = data.token;
    localStorage.setItem('franco_ia_token', authToken);
    localStorage.setItem('franco_ia_email', data.usuario.email);
    localStorage.setItem('franco_ia_nombre', data.usuario.nombre);
    authStatus.textContent = '';
    actualizarVistaAuth();
  } catch (err) {
    authStatus.textContent = `Error: ${err.message}`;
  } finally {
    authSubmitBtn.disabled = false;
  }
});

logoutBtn.addEventListener('click', () => {
  authToken = '';
  localStorage.removeItem('franco_ia_token');
  localStorage.removeItem('franco_ia_email');
  localStorage.removeItem('franco_ia_nombre');
  actualizarVistaAuth();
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
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ prompt: textoPrompt }),
    });

    if (res.status === 401) {
      authToken = '';
      localStorage.removeItem('franco_ia_token');
      actualizarVistaAuth();
      throw new Error('Sesión expirada. Inicia sesión de nuevo.');
    }

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Error en la respuesta del servidor');
    }

    responseEl.textContent = data.reply;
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
    ? `${instruccion || 'Analiza y resume el contenido del siguiente archivo:'}\n\n--- CONTENIDO DE ${nombreArchivoActual || 'ARCHIVO'} ---\n${contenidoArchivo.slice(0, 80000)}`
    : instruccion;

  enviarConsulta(textoFinal, 'Consultando a Google AI Studio...');
});

questionsBtn.addEventListener('click', () => {
  const instruccion = promptEl.value.trim();
  if (!contenidoArchivo && !instruccion) {
    statusEl.textContent = 'Estado: Sube un archivo o escribe un tema para generar preguntas.';
    return;
  }

  const matchCantidad = instruccion.match(/\b(\d{1,3})\b/);
  const cantidad = matchCantidad
    ? Math.min(Math.max(parseInt(matchCantidad[1], 10), 1), 100)
    : 8;

  const base = contenidoArchivo
    ? `Basándote en el siguiente documento (${nombreArchivoActual || 'archivo'}):\n\n${contenidoArchivo.slice(0, 80000)}`
    : `Sobre el siguiente tema: "${instruccion}"`;

  const extra = instruccion ? `\n\nInstrucción del usuario: ${instruccion}` : '';

  const promptPreguntas = `${base}${extra}\n\nGenera exactamente ${cantidad} preguntas claras, variadas y bien estructuradas para estudiar y evaluar comprensión, numeradas del 1 al ${cantidad}, e incluye sus respuestas al final.`;

  enviarConsulta(promptPreguntas, `Generando ${cantidad} preguntas...`);
});

function guardarBlob(blob, nombreArchivo) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  a.click();
  URL.revokeObjectURL(url);
}

downloadBtn.addEventListener('click', async () => {
  const contenido = responseEl.textContent.trim();
  if (
    !contenido ||
    contenido === 'Aquí aparecerá la respuesta de la IA.' ||
    contenido === 'Esperando respuesta...'
  ) {
    statusEl.textContent = 'Estado: No hay respuesta para descargar.';
    return;
  }

  const formato = formatSelect.value;
  const baseNombre = nombreArchivoActual
    ? `preguntas-${nombreArchivoActual.replace(/\.[^/.]+$/, '')}`
    : 'respuesta-ia-franco';

  try {
    if (formato === 'pdf') {
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ unit: 'mm', format: 'a4' });
      const margen = 15;
      const anchoUtil = 180;

      doc.setFontSize(14);
      doc.text('IA hecha por Franco - Preguntas y Respuestas', margen, 18);

      doc.setFontSize(11);
      const lineas = doc.splitTextToSize(contenido, anchoUtil);
      let y = 28;

      lineas.forEach((linea) => {
        if (y > 280) {
          doc.addPage();
          y = 20;
        }
        doc.text(linea, margen, y);
        y += 6;
      });

      doc.save(`${baseNombre}.pdf`);
    } else if (formato === 'docx') {
      const { Document, Packer, Paragraph, TextRun } = window.docx;
      const parrafos = contenido.split('\n').map(
        (linea) =>
          new Paragraph({
            children: [new TextRun(linea)],
          })
      );

      const doc = new Document({
        sections: [
          {
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: 'IA hecha por Franco',
                    bold: true,
                    size: 28,
                  }),
                ],
              }),
              new Paragraph({ text: '' }),
              ...parrafos,
            ],
          },
        ],
      });

      const blob = await Packer.toBlob(doc);
      guardarBlob(blob, `${baseNombre}.docx`);
    } else if (formato === 'xlsx') {
      const filas = contenido
        .split('\n')
        .filter((l) => l.trim() !== '')
        .map((linea) => {
          if (linea.includes('|')) {
            return linea
              .split('|')
              .map((c) => c.trim())
              .filter((c, i, arr) => !(i === 0 && c === '') && !(i === arr.length - 1 && c === ''));
          }
          return [linea];
        });

      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([['IA hecha por Franco'], ...filas]);
      XLSX.utils.book_append_sheet(wb, ws, 'Preguntas');
      XLSX.writeFile(wb, `${baseNombre}.xlsx`);
    } else if (formato === 'md') {
      const blob = new Blob([`# IA hecha por Franco\n\n${contenido}`], {
        type: 'text/markdown;charset=utf-8',
      });
      guardarBlob(blob, `${baseNombre}.md`);
    } else {
      const blob = new Blob([contenido], { type: 'text/plain;charset=utf-8' });
      guardarBlob(blob, `${baseNombre}.txt`);
    }

    statusEl.textContent = `Estado: Descargado en formato .${formato}`;
  } catch (err) {
    console.error(err);
    statusEl.textContent = `Estado: Error al generar el archivo .${formato}`;
  }
});

actualizarVistaAuth();