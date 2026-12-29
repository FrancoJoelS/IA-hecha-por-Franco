const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname)));

function esCorreoUG(correo) {
  return /^[^\s@]+@ug\.edu\.ec$/.test(String(correo || '').trim().toLowerCase());
}

function normalizarRol(rol) {
  const limpio = String(rol || '').trim().toLowerCase();
  return limpio === 'profesor' || limpio === 'docente' ? 'profesor' : 'estudiante';
}

function construirSistema(rolLabel, nombre) {
  return `Eres un asistente académico para la Universidad de Guayaquil (UG). Responde en español claro, práctico y directo para un usuario con rol de ${rolLabel}${nombre ? ` (${nombre})` : ''}. Ayuda con dudas académicas, organización de estudios, análisis de rendimiento y consultas docentes/estudiantiles.`;
}

async function responderConOllama(prompt, rolLabel, nombre) {
  const baseUrl = String(process.env.OLLAMA_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) return null;

  const modelo = process.env.OLLAMA_MODEL || 'llama3.2';
  const sistema = construirSistema(rolLabel, nombre);

  const resp = await fetch(`${baseUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: modelo,
      system: sistema,
      prompt,
      stream: false,
    }),
  });

  if (!resp.ok) {
    const detalle = await resp.text();
    throw new Error(`Ollama error (${resp.status}): ${detalle}`);
  }

  const data = await resp.json();
  return data?.response?.trim() || null;
}

async function responderConGroq(prompt, rolLabel, nombre) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return null;

  const modelo = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const sistema = construirSistema(rolLabel, nombre);

  const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: modelo,
      temperature: 0.5,
      messages: [
        { role: 'system', content: sistema },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!resp.ok) {
    const detalle = await resp.text();
    throw new Error(`Groq API error (${resp.status}): ${detalle}`);
  }

  const data = await resp.json();
  return data?.choices?.[0]?.message?.content?.trim() || null;
}

async function responderConGemini(prompt, rolLabel, nombre) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const modelo = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const instruccion = construirSistema(rolLabel, nombre);

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: instruccion }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: prompt }],
        },
      ],
    }),
  });

  if (!resp.ok) {
    const detalle = await resp.text();
    throw new Error(`Gemini API error (${resp.status}): ${detalle}`);
  }

  const data = await resp.json();
  const partes = data?.candidates?.[0]?.content?.parts || [];
  const texto = partes.map((p) => p.text || '').join('').trim();
  return texto || null;
}

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    proveedorConfigurado: Boolean(
      process.env.OLLAMA_URL || process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY
    ),
    proveedorActivo: process.env.OLLAMA_URL
      ? 'ollama'
      : process.env.GROQ_API_KEY
        ? 'groq'
        : process.env.GEMINI_API_KEY
          ? 'gemini'
          : 'ninguno',
  });
});

app.post('/api/auth', (req, res) => {
  const { email, nombre, rol } = req.body || {};
  const correo = String(email || '').trim().toLowerCase();

  if (!esCorreoUG(correo)) {
    return res.status(403).json({
      error: 'Solo se permiten correos institucionales (@ug.edu.ec).',
    });
  }

  return res.json({
    ok: true,
    user: {
      email: correo,
      nombre: (nombre && String(nombre).trim()) || correo.split('@')[0],
      rol: normalizarRol(rol),
    },
  });
});

app.post('/api/chat', async (req, res) => {
  const { prompt, rol, nombre } = req.body || {};
  const textoPrompt = String(prompt || '').trim();

  if (!textoPrompt) {
    return res.status(400).json({ error: 'El prompt es obligatorio.' });
  }

  const rolNormalizado = normalizarRol(rol);
  const rolLabel = rolNormalizado === 'profesor' ? 'Profesor' : 'Estudiante';

  try {
    let reply = null;

    if (process.env.OLLAMA_URL) {
      reply = await responderConOllama(textoPrompt, rolLabel, nombre);
    } else if (process.env.GROQ_API_KEY) {
      reply = await responderConGroq(textoPrompt, rolLabel, nombre);
    } else if (process.env.GEMINI_API_KEY) {
      reply = await responderConGemini(textoPrompt, rolLabel, nombre);
    }

    if (!reply) {
      reply = `Solicitud recibida (${rolLabel}${nombre ? ` - ${nombre}` : ''}). Configura OLLAMA_URL, GROQ_API_KEY o GEMINI_API_KEY en las variables de entorno de tu servidor para activar respuestas de IA.`;
    }

    return res.json({ reply });
  } catch (err) {
    console.error('Error en /api/chat:', err);
    return res.status(500).json({ error: 'Error al procesar la consulta con el servicio de IA.' });
  }
});

app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor activo en el puerto ${PORT}`);
});