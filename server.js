require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
// Aumenta el límite del cuerpo JSON para fotos y capturas en base64
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Servir archivos estáticos desde la raíz (index.html, app.js, styles.css, logo-ug.png)
app.use(express.static(__dirname));

// Valida que el correo sea institucional de la Universidad de Guayaquil (@ug.edu.ec)
function esCorreoUGValido(email) {
  if (typeof email !== 'string') return false;
  const limpio = email.trim().toLowerCase();
  return /^[^\s@]+@ug\.edu\.ec$/.test(limpio);
}

// Middleware para proteger rutas de API exigiendo cabecera x-user-email de la UG
function exigirCorreoUG(req, res, next) {
  const emailHeader = req.headers['x-user-email'];
  if (!esCorreoUGValido(emailHeader)) {
    return res.status(403).json({
      error: 'Acceso denegado: solo se permiten correos institucionales (@ug.edu.ec).',
    });
  }
  next();
}

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Ruta para validar login o registro en el servidor con correo institucional UG
app.post('/api/auth', (req, res) => {
  const { email, password, nombre, mode } = req.body || {};

  if (!esCorreoUGValido(email)) {
    return res.status(403).json({
      error: 'Solo se permiten correos institucionales de la Universidad de Guayaquil (@ug.edu.ec).',
    });
  }

  if (typeof password !== 'string' || password.trim().length < 4) {
    return res.status(400).json({
      error: 'La contraseña debe tener al menos 4 caracteres.',
    });
  }

  const correoNormalizado = email.trim().toLowerCase();

  return res.json({
    ok: true,
    mode: mode === 'register' ? 'register' : 'login',
    user: {
      email: correoNormalizado,
      nombre: typeof nombre === 'string' && nombre.trim() ? nombre.trim() : correoNormalizado.split('@')[0],
    },
  });
});

app.post('/api/chat', exigirCorreoUG, async (req, res) => {
  try {
    const { prompt, image } = req.body || {};
    const tieneImagen = Boolean(image && typeof image.base64 === 'string' && image.base64.trim());
    const textoPrompt = typeof prompt === 'string' ? prompt.trim() : '';

    if (!textoPrompt && !tieneImagen) {
      return res.status(400).json({ error: 'Escribe un prompt o sube una foto antes de enviar.' });
    }

    const ollamaUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434/api/chat';
    const modeloTexto = process.env.OLLAMA_MODEL || 'llama3.2';
    const modeloVision = process.env.OLLAMA_VISION_MODEL || 'llava';

    const modeloAUsar = tieneImagen ? modeloVision : modeloTexto;

    const mensaje = {
      role: 'user',
      content:
        textoPrompt ||
        'Analiza esta imagen o captura en detalle y dime qué muestra o qué información relevante contiene.',
    };

    if (tieneImagen) {
      mensaje.images = [image.base64.trim()];
    }

    const apiResponse = await fetch(ollamaUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(90000),
      body: JSON.stringify({
        model: modeloAUsar,
        messages: [mensaje],
        stream: false,
        keep_alive: '10m',
      }),
    });

    const data = await apiResponse.json();

    if (!apiResponse.ok) {
      console.error('Detalle error Ollama:', data);
      return res.status(apiResponse.status).json({
        error: data.error || 'Error al consultar Ollama local.',
      });
    }

    const respuestaDeLaIA = data.message?.content || 'Sin respuesta de la IA.';

    res.json({ reply: respuestaDeLaIA });
  } catch (error) {
    console.error('Error en /api/chat:', error);

    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      return res.status(504).json({
        error: 'Ollama tardó demasiado en responder (se superó el límite de 90 segundos).',
      });
    }

    res.status(500).json({
      error: 'No se pudo conectar con Ollama. Verifica que esté activo en el puerto 11434.',
    });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});