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

  if (!prompt || !String(prompt).trim()) {
    return res.status(400).json({ error: 'El prompt es obligatorio.' });
  }

  try {
    const rolLabel = normalizarRol(rol) === 'profesor' ? 'Profesor' : 'Estudiante';
    return res.json({
      reply: `Solicitud recibida (${rolLabel}${nombre ? ` - ${nombre}` : ''}). Configura aquí tu proveedor de IA en el servidor para generar respuestas completas.`,
    });
  } catch (err) {
    console.error('Error en /api/chat:', err);
    return res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor activo en el puerto ${PORT}`);
});