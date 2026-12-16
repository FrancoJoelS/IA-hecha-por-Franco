require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));
app.use(express.static(__dirname));

function esCorreoUGValido(email) {
  if (typeof email !== 'string') return false;
  const limpio = email.trim().toLowerCase();
  return /^[^\s@]+@ug\.edu\.ec$/.test(limpio);
}

function normalizarRol(rol) {
  if (typeof rol !== 'string') return 'estudiante';
  const limpio = rol.trim().toLowerCase();
  return limpio === 'profesor' || limpio === 'docente' ? 'profesor' : 'estudiante';
}

function obtenerPromptSistemaPorRol(rol) {
  if (normalizarRol(rol) === 'profesor') {
    return (
      'Eres un asistente académico para docentes y profesores de la Universidad de Guayaquil. ' +
      'Responde de forma clara, estructurada y directa, apoyando en guías de clase, rúbricas, ' +
      'ejercicios y evaluación con rigor académico.'
    );
  }
  return (
    'Eres un tutor académico para estudiantes de la Universidad de Guayaquil. ' +
    'Explica los conceptos de forma clara, breve y ordenada, con un ejemplo sencillo ' +
    'y directo al punto para estudiar rápido.'
  );
}

function exigirCorreoUG(req, res, next) {
  const emailHeader = req.headers['x-user-email'];
  if (!esCorreoUGValido(emailHeader)) {
    return res.status(403).json({
      error: 'Acceso denegado: solo se permiten correos institucionales (@ug.edu.ec).',
    });
  }
  req.userEmail = emailHeader.trim().toLowerCase();
  next();
}

function limpiarBase64(rawBase64) {
  const limpio = rawBase64.trim();
  const match = limpio.match(/^data:([^;]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: 'image/jpeg', data: limpio };
}

async function leerRespuestaSegura(response) {
  const texto = await response.text();
  if (!texto) return { texto: '', json: null };
  try {
    return { texto, json: JSON.parse(texto) };
  } catch {
    return { texto, json: null };
  }
}

function describirErrorRed(error, destino) {
  const causa = error?.cause?.code || error?.code || '';
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    return `Tiempo de espera agotado al conectar con ${destino}.`;
  }
  if (causa === 'ECONNREFUSED') {
    return `No se pudo conectar con ${destino} (conexión rechazada; verifica que el servicio esté encendido).`;
  }
  if (causa === 'ENOTFOUND' || causa === 'EAI_AGAIN') {
    return `No se pudo resolver la dirección de ${destino} (revisa la URL o la conexión a internet).`;
  }
  return error?.message || `Error de conexión con ${destino}.`;
}

function resolverProveedorIA(providerSolicitado) {
  if (typeof providerSolicitado === 'string' && providerSolicitado.trim()) {
    return providerSolicitado.trim().toLowerCase();
  }
  if (typeof process.env.AI_PROVIDER === 'string' && process.env.AI_PROVIDER.trim()) {
    return process.env.AI_PROVIDER.trim().toLowerCase();
  }
  if (process.env.RENDER === 'true' || process.env.RENDER_SERVICE_ID) {
    if (process.env.GROQ_API_KEY) return 'groq';
    if (process.env.GEMINI_API_KEY) return 'gemini';
  }
  return 'ollama';
}

function obtenerConfigSupabase() {
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_KEY ||
    ''
  ).trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const dbKey = serviceRoleKey || anonKey;

  if (!supabaseUrl || !dbKey) {
    throw new Error(
      'Falta configurar SUPABASE_URL y las claves de Supabase en el archivo .env o variables de entorno.'
    );
  }

  return { supabaseUrl, anonKey, serviceRoleKey, dbKey };
}

async function supabaseRest(tabla, { method = 'GET', query = '', body = null } = {}) {
  const { supabaseUrl, dbKey } = obtenerConfigSupabase();
  const url = `${supabaseUrl}/rest/v1/${tabla}${query}`;

  const headers = {
    apikey: dbKey,
    Authorization: `Bearer ${dbKey}`,
    'Content-Type': 'application/json',
  };

  if (method === 'POST' || method === 'PATCH') {
    headers.Prefer = 'resolution=merge-duplicates,return=representation';
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      signal: AbortSignal.timeout(20000),
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new Error(describirErrorRed(err, `Supabase (${tabla})`));
  }

  const { json: data } = await leerRespuestaSegura(response);

  if (!response.ok) {
    const detalle =
      (typeof data === 'object' && data !== null && (data.message || data.details || data.hint)) ||
      `Error HTTP ${response.status} en tabla ${tabla}`;
    const err = new Error(detalle);
    err.statusCode = response.status;
    throw err;
  }

  return data;
}

async function guardarUsuarioEnTabla({ id, email, nombre, rol }) {
  const emailLimpio = email.trim().toLowerCase();
  const nombreLimpio = (nombre || '').trim() || emailLimpio.split('@')[0];
  const rolLimpio = normalizarRol(rol);

  const existentes = await supabaseRest('usuarios', {
    method: 'GET',
    query: `?email=eq.${encodeURIComponent(emailLimpio)}&select=id,email,nombre,rol,ultimo_acceso`,
  });

  const ahora = new Date().toISOString();

  if (Array.isArray(existentes) && existentes.length > 0) {
    const actual = existentes[0];
    const actualizados = await supabaseRest('usuarios', {
      method: 'PATCH',
      query: `?id=eq.${encodeURIComponent(actual.id)}`,
      body: {
        nombre: nombreLimpio || actual.nombre,
        rol: rol ? rolLimpio : normalizarRol(actual.rol),
        ultimo_acceso: ahora,
      },
    });
    return Array.isArray(actualizados) && actualizados[0] ? actualizados[0] : actual;
  }

  const payload = {
    email: emailLimpio,
    nombre: nombreLimpio,
    rol: rolLimpio,
    ultimo_acceso: ahora,
  };
  if (id) {
    payload.id = id;
  }

  const insertados = await supabaseRest('usuarios', {
    method: 'POST',
    body: payload,
  });

  return Array.isArray(insertados) && insertados[0] ? insertados[0] : payload;
}

async function asegurarConversacion({ usuarioId, conversacionId, primerMensaje }) {
  if (conversacionId) {
    return conversacionId;
  }

  const titulo = (primerMensaje || 'Nueva conversación')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

  const creadas = await supabaseRest('conversaciones', {
    method: 'POST',
    body: {
      usuario_id: usuarioId || null,
      titulo: titulo || 'Nueva conversación',
    },
  });

  return Array.isArray(creadas) && creadas[0] ? creadas[0].id : null;
}

async function guardarMensaje({ conversacionId, rol, contenido }) {
  if (!conversacionId) return null;

  const insertados = await supabaseRest('mensajes', {
    method: 'POST',
    body: {
      conversacion_id: conversacionId,
      rol,
      contenido,
    },
  });

  return Array.isArray(insertados) && insertados[0] ? insertados[0] : null;
}

async function obtenerHistorialConversacion(conversacionId, limite = 6) {
  if (!conversacionId) return [];
  try {
    const filas = await supabaseRest('mensajes', {
      method: 'GET',
      query: `?conversacion_id=eq.${encodeURIComponent(conversacionId)}&select=rol,contenido&order=creado_en.desc&limit=${limite}`,
    });
    if (!Array.isArray(filas)) return [];
    return filas
      .reverse()
      .filter(
        (m) =>
          m &&
          (m.rol === 'user' || m.rol === 'assistant') &&
          typeof m.contenido === 'string' &&
          m.contenido.trim()
      )
      .map((m) => ({ role: m.rol, content: m.contenido.slice(0, 800) }));
  } catch {
    return [];
  }
}

async function autenticarEnSupabase({ email, password, nombre, rol, mode }) {
  const { supabaseUrl, anonKey, serviceRoleKey } = obtenerConfigSupabase();
  const esRegistro = mode === 'register';
  const claveAuth = anonKey || serviceRoleKey;
  const rolNormalizado = normalizarRol(rol);

  const endpoint = esRegistro
    ? `${supabaseUrl}/auth/v1/signup`
    : `${supabaseUrl}/auth/v1/token?grant_type=password`;

  const metadata = {
    ...(nombre ? { nombre } : {}),
    rol: rolNormalizado,
  };

  const payload = esRegistro
    ? {
        email,
        password,
        data: metadata,
      }
    : {
        email,
        password,
      };

  try {
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: claveAuth,
          Authorization: `Bearer ${claveAuth}`,
        },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify(payload),
      });
    } catch (netErr) {
      throw new Error(describirErrorRed(netErr, 'Supabase Auth'));
    }

    const { json: data } = await leerRespuestaSegura(response);

    if (!response.ok) {
      const mensajeError =
        data?.error_description ||
        data?.msg ||
        data?.message ||
        (esRegistro
          ? 'No se pudo registrar la cuenta en Supabase.'
          : 'Correo o contraseña incorrectos en Supabase.');

      const error = new Error(mensajeError);
      error.statusCode = response.status;
      error.esErrorDeAuth = true;
      throw error;
    }

    const usuarioSupabase = data?.user || data;
    const requiereConfirmacionCorreo = esRegistro && !data?.session;
    const nombreFinal =
      usuarioSupabase?.user_metadata?.nombre ||
      nombre ||
      email.split('@')[0];
    const rolFinal = normalizarRol(usuarioSupabase?.user_metadata?.rol || rolNormalizado);

    let perfilTabla = null;
    try {
      perfilTabla = await guardarUsuarioEnTabla({
        id: usuarioSupabase?.id || null,
        email: usuarioSupabase?.email || email,
        nombre: nombreFinal,
        rol: rolFinal,
      });
    } catch (dbErr) {
      console.error('Advertencia al guardar en public.usuarios:', dbErr.message);
    }

    return {
      user: {
        id: perfilTabla?.id || usuarioSupabase?.id || null,
        email: usuarioSupabase?.email || email,
        nombre: perfilTabla?.nombre || nombreFinal,
        rol: perfilTabla?.rol || rolFinal,
      },
      session: data?.session || null,
      requiereConfirmacionCorreo,
      respaldoLocal: false,
    };
  } catch (error) {
    const puedeRespaldarEnTabla =
      error?.esErrorDeAuth &&
      (error.statusCode === 401 || error.statusCode === 400 || esRegistro);

    if (puedeRespaldarEnTabla) {
      try {
        const perfilTabla = await guardarUsuarioEnTabla({
          email,
          nombre: nombre || email.split('@')[0],
          rol: rolNormalizado,
        });
        return {
          user: {
            id: perfilTabla?.id || null,
            email: perfilTabla?.email || email,
            nombre: perfilTabla?.nombre || nombre || email.split('@')[0],
            rol: perfilTabla?.rol || rolNormalizado,
          },
          session: null,
          requiereConfirmacionCorreo: false,
          respaldoLocal: true,
          aviso: error.message,
        };
      } catch (dbFallbackErr) {
        console.error('[Supabase Auth Fallback Error]', dbFallbackErr.message);
      }
    }

    throw error;
  }
}

async function consultarGroq({ promptText, tieneImagen, image, historial = [], rol = 'estudiante' }) {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('Falta configurar GROQ_API_KEY en las variables de entorno.');
  }

  const modeloTexto = (process.env.GROQ_MODEL || 'llama-3.1-8b-instant').trim();
  const modeloVision = (
    process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct'
  ).trim();
  const model = tieneImagen ? modeloVision : modeloTexto;

  let contenidoActual;
  if (tieneImagen) {
    const { mimeType, data } = limpiarBase64(image.base64);
    contenidoActual = [
      { type: 'text', text: promptText },
      {
        type: 'image_url',
        image_url: {
          url: `data:${mimeType};base64,${data}`,
        },
      },
    ];
  } else {
    contenidoActual = promptText;
  }

  const messages = [
    { role: 'system', content: obtenerPromptSistemaPorRol(rol) },
    ...historial,
    { role: 'user', content: contenidoActual },
  ];

  let response;
  try {
    response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.6,
      }),
    });
  } catch (err) {
    throw new Error(describirErrorRed(err, 'Groq'));
  }

  const { json: data, texto } = await leerRespuestaSegura(response);
  if (!response.ok) {
    throw new Error(data?.error?.message || texto || 'Error al consultar la API de Groq.');
  }

  return data?.choices?.[0]?.message?.content || 'Sin respuesta de la IA.';
}

async function consultarGemini({ promptText, tieneImagen, image, historial = [], rol = 'estudiante' }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('Falta configurar GEMINI_API_KEY en las variables de entorno.');
  }

  const modelo = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = historial.map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content }],
  }));

  const partsActuales = [{ text: promptText }];
  if (tieneImagen) {
    const { mimeType, data } = limpiarBase64(image.base64);
    partsActuales.push({
      inline_data: {
        mime_type: mimeType,
        data,
      },
    });
  }
  contents.push({ role: 'user', parts: partsActuales });

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: obtenerPromptSistemaPorRol(rol) }],
        },
        contents,
      }),
    });
  } catch (err) {
    throw new Error(describirErrorRed(err, 'Gemini'));
  }

  const { json: data, texto: textoCrudo } = await leerRespuestaSegura(response);
  if (!response.ok) {
    throw new Error(data?.error?.message || textoCrudo || 'Error al consultar la API de Gemini.');
  }

  const texto = data?.candidates?.[0]?.content?.parts
    ?.map((p) => p.text)
    .filter(Boolean)
    .join('\n');

  return texto || 'Sin respuesta de la IA.';
}

async function consultarOllama({ promptText, tieneImagen, image, historial = [], rol = 'estudiante' }) {
  const baseUrl = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434')
    .trim()
    .replace(/\/+$/, '');
  const endpoint = baseUrl.endsWith('/api/chat') ? baseUrl : `${baseUrl}/api/chat`;
  const modeloTexto = (process.env.OLLAMA_MODEL || 'llama3.2:1b').trim();
  const modeloVision = (process.env.OLLAMA_VISION_MODEL || 'moondream').trim();
  const modeloAUsar = tieneImagen ? modeloVision : modeloTexto;

  const mensajeSistema = {
    role: 'system',
    content: obtenerPromptSistemaPorRol(rol),
  };

  const mensajeActual = {
    role: 'user',
    content: promptText,
  };

  if (tieneImagen) {
    const { data } = limpiarBase64(image.base64);
    mensajeActual.images = [data];
  }

  const messages = [mensajeSistema, ...historial, mensajeActual];

  let apiResponse;
  try {
    apiResponse = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(120000),
      body: JSON.stringify({
        model: modeloAUsar,
        messages,
        stream: false,
        keep_alive: '15m',
        options: {
          num_ctx: 2048,
          num_predict: 350,
          temperature: 0.5,
        },
      }),
    });
  } catch (err) {
    throw new Error(describirErrorRed(err, `Ollama (${endpoint})`));
  }

  const { json: data, texto } = await leerRespuestaSegura(apiResponse);
  if (!apiResponse.ok) {
    throw new Error(data?.error || texto || `Error al consultar Ollama (${apiResponse.status}).`);
  }

  return data?.message?.content || 'Sin respuesta de la IA.';
}

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/api/health', async (req, res) => {
  const proveedor = resolverProveedorIA();
  const baseUrl = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434')
    .trim()
    .replace(/\/api\/chat\/?$/, '')
    .replace(/\/+$/, '');

  let ollamaEstado = 'offline';
  let modelos = [];

  try {
    const r = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (r.ok) {
      ollamaEstado = 'online';
      const info = await r.json();
      modelos = Array.isArray(info?.models) ? info.models.map((m) => m.name) : [];
    } else {
      ollamaEstado = 'unreachable';
    }
  } catch {
    ollamaEstado = 'offline';
  }

  res.json({
    ok: true,
    server: 'online',
    provider: proveedor,
    ollama: ollamaEstado,
    modelos,
  });
});

app.post('/api/auth', async (req, res) => {
  try {
    const { email, password, nombre, rol, mode } = req.body || {};

    if (!esCorreoUGValido(email)) {
      return res.status(403).json({
        error: 'Solo se permiten correos institucionales de la Universidad de Guayaquil (@ug.edu.ec).',
      });
    }

    if (typeof password !== 'string' || password.trim().length < 6) {
      return res.status(400).json({
        error: 'La contraseña debe tener al menos 6 caracteres.',
      });
    }

    const correoNormalizado = email.trim().toLowerCase();
    const nombreLimpio = typeof nombre === 'string' ? nombre.trim() : '';
    const rolNormalizado = normalizarRol(rol);
    const modoNormalizado = mode === 'register' ? 'register' : 'login';

    const resultado = await autenticarEnSupabase({
      email: correoNormalizado,
      password,
      nombre: nombreLimpio,
      rol: rolNormalizado,
      mode: modoNormalizado,
    });

    return res.json({
      ok: true,
      mode: modoNormalizado,
      user: resultado.user,
      session: resultado.session,
      requiereConfirmacionCorreo: resultado.requiereConfirmacionCorreo,
      respaldoLocal: Boolean(resultado.respaldoLocal),
      message: resultado.requiereConfirmacionCorreo
        ? 'Cuenta creada. Revisa tu correo institucional para confirmarla o desactiva "Confirm email" en Supabase.'
        : undefined,
    });
  } catch (error) {
    console.error('Error en /api/auth:', error);
    const status =
      error.statusCode && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode
        : 500;

    return res.status(status).json({
      error: error.message || 'No se pudo completar la autenticación con Supabase.',
    });
  }
});

app.post('/api/chat', exigirCorreoUG, async (req, res) => {
  try {
    const { prompt, image, conversacionId, nombre, rol, provider } = req.body || {};
    const tieneImagen = Boolean(image && typeof image.base64 === 'string' && image.base64.trim());
    const textoPrompt = typeof prompt === 'string' ? prompt.trim() : '';

    if (!textoPrompt && !tieneImagen) {
      return res.status(400).json({ error: 'Escribe un prompt o sube una foto antes de enviar.' });
    }

    const promptFinal =
      textoPrompt ||
      'Analiza esta imagen o captura en detalle y dime qué muestra o qué información relevante contiene.';

    let usuarioDb = null;
    let convIdActiva = conversacionId || null;
    let historialPrevio = [];

    try {
      usuarioDb = await guardarUsuarioEnTabla({
        email: req.userEmail,
        nombre,
        rol,
      });
      convIdActiva = await asegurarConversacion({
        usuarioId: usuarioDb?.id || null,
        conversacionId: convIdActiva,
        primerMensaje: promptFinal,
      });
      historialPrevio = await obtenerHistorialConversacion(convIdActiva, 6);
      await guardarMensaje({
        conversacionId: convIdActiva,
        rol: 'user',
        contenido: promptFinal,
      });
    } catch (dbErr) {
      console.error('Error guardando usuario/mensaje inicial en Supabase:', dbErr.message);
    }

    const rolActivo = normalizarRol(rol || usuarioDb?.rol);
    const proveedorElegido = resolverProveedorIA(provider);
    let reply;

    if (proveedorElegido === 'groq') {
      reply = await consultarGroq({
        promptText: promptFinal,
        tieneImagen,
        image,
        historial: historialPrevio,
        rol: rolActivo,
      });
    } else if (proveedorElegido === 'gemini') {
      reply = await consultarGemini({
        promptText: promptFinal,
        tieneImagen,
        image,
        historial: historialPrevio,
        rol: rolActivo,
      });
    } else if (proveedorElegido === 'ollama') {
      reply = await consultarOllama({
        promptText: promptFinal,
        tieneImagen,
        image,
        historial: historialPrevio,
        rol: rolActivo,
      });
    } else {
      throw new Error(`Proveedor de IA no soportado: "${proveedorElegido}".`);
    }

    try {
      await guardarMensaje({
        conversacionId: convIdActiva,
        rol: 'assistant',
        contenido: reply,
      });
    } catch (dbErr) {
      console.error('Error guardando respuesta de IA en Supabase:', dbErr.message);
    }

    res.json({
      reply,
      conversacionId: convIdActiva,
      usuarioId: usuarioDb?.id || null,
      rol: rolActivo,
      provider: proveedorElegido,
    });
  } catch (error) {
    console.error('Error en /api/chat:', error);

    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return res.status(504).json({
        error: 'La IA tardó demasiado en responder (se superó el límite de tiempo).',
      });
    }

    res.status(500).json({
      error: error.message || 'No se pudo conectar con el servicio de IA.',
    });
  }
});

app.get('/api/conversaciones', exigirCorreoUG, async (req, res) => {
  try {
    const usuarios = await supabaseRest('usuarios', {
      method: 'GET',
      query: `?email=eq.${encodeURIComponent(req.userEmail)}&select=id`,
    });

    if (!Array.isArray(usuarios) || usuarios.length === 0) {
      return res.json({ conversaciones: [] });
    }

    const conversaciones = await supabaseRest('conversaciones', {
      method: 'GET',
      query: `?usuario_id=eq.${encodeURIComponent(usuarios[0].id)}&order=creado_en.desc`,
    });

    res.json({ conversaciones: conversaciones || [] });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});