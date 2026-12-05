require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const AUTH_SECRET = process.env.AUTH_SECRET || 'clave-secreta-por-defecto-franco';
const USERS_FILE = path.join(__dirname, 'usuarios.json');

app.use(cors());
app.use(express.json());

// Servir archivos estáticos desde la raíz (index.html, app.js, styles.css)
app.use(express.static(__dirname));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

function leerUsuarios() {
  if (!fs.existsSync(USERS_FILE)) {
    fs.writeFileSync(USERS_FILE, JSON.stringify([], null, 2), 'utf8');
    return [];
  }
  try {
    return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  } catch {
    return [];
  }
}

function guardarUsuarios(lista) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(lista, null, 2), 'utf8');
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verificarPassword(password, stored) {
  const [salt, hashOriginal] = String(stored || '').split(':');
  if (!salt || !hashOriginal) return false;
  const hashIntento = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(
    Buffer.from(hashOriginal, 'hex'),
    Buffer.from(hashIntento, 'hex')
  );
}

function crearToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const firma = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(data)
    .digest('base64url');
  return `${data}.${firma}`;
}

function verificarToken(token) {
  if (!token) return null;
  const partes = token.split('.');
  if (partes.length !== 2) return null;
  const [data, firma] = partes;
  const firmaEsperada = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(data)
    .digest('base64url');
  if (firma !== firmaEsperada) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function exigirLogin(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const usuario = verificarToken(token);
  if (!usuario) {
    return res.status(401).json({ error: 'Debes iniciar sesión con tu correo.' });
  }
  req.usuario = usuario;
  next();
}

app.post('/api/register', (req, res) => {
  const { nombre, email, password } = req.body || {};
  const correo = String(email || '').trim().toLowerCase();
  const clave = String(password || '');
  const nombreLimpio = String(nombre || '').trim() || correo.split('@')[0];

  if (!correo || !correo.includes('@')) {
    return res.status(400).json({ error: 'Ingresa un correo electrónico válido.' });
  }
  if (clave.length < 4) {
    return res.status(400).json({ error: 'La contraseña debe tener al menos 4 caracteres.' });
  }

  const usuarios = leerUsuarios();
  if (usuarios.some((u) => u.email.toLowerCase() === correo)) {
    return res.status(409).json({ error: 'Ese correo ya está registrado. Inicia sesión.' });
  }

  const nuevoUsuario = {
    id: crypto.randomUUID(),
    nombre: nombreLimpio,
    email: correo,
    passwordHash: hashPassword(clave),
    creadoEn: new Date().toISOString(),
  };

  usuarios.push(nuevoUsuario);
  guardarUsuarios(usuarios);

  const token = crearToken({
    id: nuevoUsuario.id,
    email: nuevoUsuario.email,
    nombre: nuevoUsuario.nombre,
    exp: Date.now() + 1000 * 60 * 60 * 24,
  });

  res.status(201).json({
    token,
    usuario: { email: nuevoUsuario.email, nombre: nuevoUsuario.nombre },
  });
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  const correo = String(email || '').trim().toLowerCase();
  const clave = String(password || '');

  const usuarios = leerUsuarios();
  const encontrado = usuarios.find((u) => u.email.toLowerCase() === correo);

  if (!encontrado || !verificarPassword(clave, encontrado.passwordHash)) {
    return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
  }

  const token = crearToken({
    id: encontrado.id,
    email: encontrado.email,
    nombre: encontrado.nombre,
    exp: Date.now() + 1000 * 60 * 60 * 24,
  });

  res.json({
    token,
    usuario: { email: encontrado.email, nombre: encontrado.nombre },
  });
});

app.post('/api/chat', exigirLogin, async (req, res) => {
  try {
    const { prompt } = req.body || {};

    if (!prompt || !prompt.trim()) {
      return res.status(400).json({ error: 'Escribe un prompt antes de enviar.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'Falta GEMINI_API_KEY en el entorno del servidor.' });
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;

    const apiResponse = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }],
          },
        ],
      }),
    });

    const data = await apiResponse.json();

    if (!apiResponse.ok) {
      console.error('Detalle error Gemini:', data);
      return res.status(apiResponse.status).json({
        error: data.error?.message || 'Error al consultar Google AI Studio.',
      });
    }

    const respuestaDeLaIA =
      data.candidates?.[0]?.content?.parts?.[0]?.text || 'Sin respuesta de la IA.';

    res.json({ reply: respuestaDeLaIA });
  } catch (error) {
    console.error('Error en /api/chat:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});