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
      payload.image = imagenAdjunta; // { base64, mimeType, name }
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
  let imagenCargada = null; // { base64, mimeType, name }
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
          ? 'Modo Profesor activo: crea actividades, guías de clase, rúbricas o preguntas sobre tus archivos y descarga el resultado.'
          : 'Modo Estudiante activo: sube un archivo o foto, pide explicaciones paso a paso o genera preguntas y descarga el resultado.';
    }
    if (inputPrompt) {
      inputPrompt.placeholder =
        normalizado === 'profesor'
          ? 'Ejemplo: crea una guía de ejercicios y 10 preguntas de evaluación basadas en este documento...'
          : 'Ejemplo: explícame este tema paso a paso o dame 20 preguntas sobre el documento...';
    }
  }

  function abrirAppPrincipal(nombreUsuario, correo = '', rol = 'estudiante') {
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
        abrirAppPrincipal(etiquetaUsuario, correo, rolFinal);
      } catch (err) {
        if (!esCorreoInstitucionalUG(correo)) {
          setEstadoAuth('Solo se permiten correos institucionales (@ug.edu.ec).', true);
          return;
        }
        const etiquetaUsuario = nombre || correo.split('@')[0];
        setEstadoAuth(modoRegistro ? 'Cuenta creada.' : 'Sesión iniciada.');
        abrirAppPrincipal(etiquetaUsuario, correo, rolElegido);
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
              ? `Procesando parte ${actual} de ${total} con Ollama...`
              : 'Consultando a Ollama...'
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
      doc.save(nombre);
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
      registrarDescarga(nombre);
      setEstado('Word (.docx) descargado.');
      return;
    }

    if (formato === 'xlsx' && window.XLSX) {
      const filas = contenido.split('\n').map((linea) => [linea]);
      const hoja = window.XLSX.utils.aoa_to_sheet(filas);
      const libro = window.XLSX.utils.book_new();
      window.XLSX.utils.book_append_sheet(libro, hoja, 'Respuesta');
      const nombre = 'respuesta-ia.xlsx';
      window.XLSX.writeFile(libro, nombre);
      registrarDescarga(nombre);
      setEstado('Excel (.xlsx) descargado.');
      return;
    }

    const ext = formato === 'md' ? 'md' : 'txt';
    const nombre = `respuesta-ia.${ext}`;
    const blob = new Blob([contenido], { type: 'text/plain;charset=utf-8' });
    dispararDescargaBlob(blob, nombre);
    registrarDescarga(nombre);
    setEstado(`Archivo .${ext} descargado.`);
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