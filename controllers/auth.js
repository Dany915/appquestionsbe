const { response }    = require('express');
const bcrypt          = require('bcryptjs');
const jwt             = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const crypto          = require('crypto');

const User = require('../models/user');
const {
    nombreVisible,
    validarDisplayName,
    proximoCambioNombre,
    nombrePendiente,
    DIAS_ENTRE_CAMBIOS,
} = require('../helpers/displayName');
const { parsearOffset } = require('../helpers/diaLocal');
const { avatarVisible, sincronizarAvatarsPro } = require('../helpers/avatars');
const { sincronizarMarcosPro } = require('../helpers/frameRewards');

// ─── Configuración ────────���────────────────────────────────────────────────────

// Se instancia una sola vez al cargar el módulo (no en cada petición).
// GOOGLE_CLIENT_ID admite varios IDs separados por coma (ej: el cliente web
// que usa la app Flutter como serverClientId + otros clientes del proyecto).
// El token se acepta si su `aud` coincide con cualquiera de la lista.
const googleClientIds = (process.env.GOOGLE_CLIENT_ID || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

const googleClient = new OAuth2Client(googleClientIds[0]);

// ─── Helpers ──────────────────────────────────────────────────���────────────────

/**
 * Genera un JWT firmado con el ID del usuario.
 * La duración se toma de JWT_EXPIRES_IN en el .env (default: 2h).
 */
const generarJWT = (uid) => {
    return new Promise((resolve, reject) => {
        jwt.sign(
            { uid },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || '2h' },
            (err, token) => {
                if (err) reject('No se pudo generar el token.');
                else resolve(token);
            }
        );
    });
};

/**
 * Guarda la zona horaria que manda la app (`utcOffsetMin`) si es válida y
 * cambió. Se llama en login, registro, Google y renew, así el offset se
 * mantiene al día aunque el usuario viaje. Devuelve true si se persistió.
 */
const sincronizarOffset = async (user, raw) => {
    const offset = parsearOffset(raw);
    if (offset === null || offset === user.utcOffsetMin) return false;

    user.utcOffsetMin = offset;
    await User.updateOne({ _id: user._id }, { utcOffsetMin: offset });
    return true;
};

/**
 * Username para una cuenta nueva de Google. Es neutro a propósito: el
 * username viaja en algunas respuestas y no debe delatar el nombre real.
 * Lo que ven los demás es el displayName que el usuario elige al registrarse.
 */
const generarUsernameGoogle = async () => {
    for (;;) {
        const username = `g_${crypto.randomBytes(5).toString('hex')}`;
        if (!await User.exists({ username })) return username;
    }
};

/**
 * Retorna solo los campos del usuario que se envían al cliente.
 * Evita exponer la contraseña hasheada u otros campos internos.
 */
const formatearUsuario = (user) => ({
    uid:      user._id,
    username: user.username,
    // Nombre que debe mostrar la app. Ya viene resuelto: si el usuario no ha
    // elegido uno, es el username. Flutter no tiene que hacer fallback.
    displayName: nombreVisible(user),
    // Fecha a partir de la cual puede volver a cambiar el nombre.
    // null = puede cambiarlo ahora.
    proximoCambioNombre: proximoCambioNombre(user),
    // true = cuenta de Google antigua que aún no ha elegido nombre visible:
    // la app le pide uno antes de dejarla seguir. Ver helpers/displayName.js.
    nombrePendiente: nombrePendiente(user),
    email:    user.email,
    role:     user.role,
    plan:     user.plan || 'free',
    // avatar (URL o ''), avatarTipo y avatarId ya resueltos: la app pinta lo
    // que le llega sin tener que decidir nada. Ver helpers/avatars.js.
    ...avatarVisible(user),
    // Curso en el que está estudiando: la app entra directo a sus módulos
    // sin volver a preguntar. null = aún no ha elegido ninguno.
    cursoActivo: user.cursoActivo || null,
});

// ─── Endpoints ─────────────────────────────────────────────────��───────────────

/**
 * POST /api/auth/register
 * Crea una cuenta nueva con email y contraseña.
 * Body: { username, email, password }
 */
const register = async (req, res = response) => {
    const { username, email, password } = req.body;

    try {
        // Verificar unicidad de email y username en una sola consulta
        const existente = await User.findOne({
            $or: [{ email: email.toLowerCase() }, { username }],
        });

        if (existente) {
            const msg = existente.email === email.toLowerCase()
                ? 'El email ya está registrado.'
                : 'El nombre de usuario ya está en uso.';
            return res.status(400).json({ ok: false, msg });
        }

        // Hashear la contraseña antes de guardar
        const passwordHash = bcrypt.hashSync(password, bcrypt.genSaltSync());

        const nuevoUsuario = new User({
            username,
            email:    email.toLowerCase(),
            password: passwordHash,
            ...(parsearOffset(req.body.utcOffsetMin) !== null && {
                utcOffsetMin: parsearOffset(req.body.utcOffsetMin),
            }),
        });

        await nuevoUsuario.save();

        const token = await generarJWT(nuevoUsuario._id);

        return res.status(201).json({
            ok: true,
            token,
            user: formatearUsuario(nuevoUsuario),
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al registrar el usuario.' });
    }
};

/**
 * POST /api/auth/login
 * Inicia sesión con email y contraseña.
 * Body: { email, password }
 *
 * NOTA: Se usa el mismo mensaje "Credenciales incorrectas" tanto si el email
 * no existe como si la contraseña es incorrecta. Esto es intencional para no
 * revelar si un email está o no registrado.
 */
const login = async (req, res = response) => {
    const { email, password } = req.body;

    try {
        const user = await User.findOne({ email: email.toLowerCase() });

        // Email no encontrado (mismo mensaje que contraseña incorrecta por seguridad)
        if (!user) {
            return res.status(400).json({ ok: false, msg: 'Credenciales incorrectas.' });
        }

        if (!user.active) {
            return res.status(401).json({ ok: false, msg: 'Tu cuenta ha sido desactivada.' });
        }

        // Esta cuenta fue creada con Google y no tiene contraseña
        if (!user.password) {
            return res.status(400).json({
                ok:  false,
                msg: 'Esta cuenta fue registrada con Google. Usa el botón de Google para ingresar.',
            });
        }

        // Verificar contraseña
        const passwordValida = bcrypt.compareSync(password, user.password);
        if (!passwordValida) {
            return res.status(400).json({ ok: false, msg: 'Credenciales incorrectas.' });
        }

        await sincronizarOffset(user, req.body.utcOffsetMin);

        const token = await generarJWT(user._id);

        return res.status(200).json({
            ok: true,
            token,
            user: formatearUsuario(user),
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al iniciar sesión.' });
    }
};

/**
 * POST /api/auth/google
 * Inicia sesión o registra al usuario usando Google Sign-In.
 * Body: { token, displayName? }
 *   token       → el ID token que entrega Google al hacer Sign-In en Flutter/web
 *   displayName → nombre visible; solo hace falta al crear la cuenta
 *
 * Flujo:
 *   1. Verifica el token con Google
 *   2. Busca al usuario por googleId, luego por email
 *   3. Si no existe y no trae displayName → 428 { requiereNombre: true }.
 *      La app pide el nombre y repite la llamada con el mismo token.
 *   4. Si no existe y trae displayName → crea la cuenta con ese nombre
 *   5. Si existe → vincula el googleId si aún no lo tenía
 *   6. Retorna JWT propio de la app
 *
 * El nombre real de Google nunca se usa como nombre ni como username: los
 * demás usuarios lo verían en el ranking sin que el titular lo haya elegido.
 */
const googleLogin = async (req, res = response) => {
    const { token, displayName } = req.body;

    try {
        // Verificar el token con Google (lanza error si es inválido o expirado)
        const ticket = await googleClient.verifyIdToken({
            idToken:  token,
            audience: googleClientIds,
        });

        const { sub: googleId, email, picture } = ticket.getPayload();

        // Buscar usuario existente: primero por googleId, luego por email
        // (el segundo caso vincula una cuenta existente con Google)
        let user = await User.findOne({ googleId })
                ?? await User.findOne({ email: email.toLowerCase() });

        if (!user) {
            if (displayName === undefined || displayName === null) {
                return res.status(428).json({
                    ok:  false,
                    requiereNombre: true,
                    msg: 'Elige el nombre con el que te verán los demás.',
                });
            }

            const validacion = validarDisplayName(displayName);
            if (!validacion.ok) {
                return res.status(400).json({ ok: false, requiereNombre: true, msg: validacion.msg });
            }

            user = new User({
                username:    await generarUsernameGoogle(),
                // Elegido al registrarse: no cuenta como cambio, así que el
                // primer cambio posterior no tiene que esperar.
                displayName: validacion.value,
                email:       email.toLowerCase(),
                googleId,
                avatar:      picture || '',
                password:    null, // sin contraseña — solo puede entrar por Google
            });

        } else {
            // Usuario existente: vincular googleId si aún no lo tiene y
            // sincronizar el avatar con la foto actual de Google en cada login
            if (!user.googleId) user.googleId = googleId;
            if (picture)        user.avatar   = picture;
        }

        if (!user.active) {
            return res.status(401).json({ ok: false, msg: 'Tu cuenta ha sido desactivada.' });
        }

        // El offset se asigna en memoria y lo persiste el save() de abajo
        const offset = parsearOffset(req.body.utcOffsetMin);
        if (offset !== null) user.utcOffsetMin = offset;

        await user.save();

        const jwtToken = await generarJWT(user._id);

        return res.status(200).json({
            ok:    true,
            token: jwtToken,
            user:  formatearUsuario(user),
        });

    } catch (error) {
        console.error(error);

        // Errores conocidos de google-auth-library
        if (error.message?.includes('Invalid token') || error.message?.includes('Token used too late')) {
            return res.status(401).json({ ok: false, msg: 'El token de Google es inválido o ha expirado.' });
        }
        // Audiencia incorrecta: el token viene de un client ID no registrado en GOOGLE_CLIENT_ID
        if (error.message?.includes('audience') || error.message?.includes('Wrong recipient')) {
            return res.status(401).json({ ok: false, msg: 'El token de Google no corresponde a esta aplicación.' });
        }

        return res.status(500).json({ ok: false, msg: 'Error interno al autenticar con Google.' });
    }
};

/**
 * GET /api/auth/renew?utcOffsetMin=-300
 * Renueva el JWT del usuario autenticado. Requiere token válido (validarJWT).
 * Útil para que Flutter renueve el token antes de que expire sin pedir login de nuevo.
 * Como la app lo llama en cada arranque, es donde se refresca la zona horaria.
 */
const renovarToken = async (req, res = response) => {
    try {
        await sincronizarOffset(req.user, req.query.utcOffsetMin);

        const token = await generarJWT(req.uid);

        return res.status(200).json({
            ok:    true,
            token,
            user:  formatearUsuario(req.user),
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al renovar el token.' });
    }
};

/**
 * PUT /api/auth/plan/:userId
 * Cambia el plan de un usuario (free/pro). Solo admin.
 *
 * Uso temporal para pruebas y gestión manual. Cuando se integre la suscripción
 * de Google Play Billing, el plan se actualizará automáticamente al verificar
 * el purchaseToken — este endpoint quedará como herramienta de soporte.
 */
const cambiarPlan = async (req, res = response) => {
    const { userId } = req.params;
    const { plan }   = req.body;

    try {
        const user = await User.findByIdAndUpdate(userId, { plan }, { new: true });

        if (!user) {
            return res.status(404).json({ ok: false, msg: 'Usuario no encontrado.' });
        }

        // Los avatares y marcos del plan se entregan al activarlo y se
        // quedan para siempre: si el pro caduca, el usuario los conserva. Sin
        // encolar avisos: la celebración del lote es cosa de la bienvenida Pro.
        await Promise.all([
            sincronizarAvatarsPro(user),
            sincronizarMarcosPro(user),
        ]);

        return res.status(200).json({
            ok:   true,
            msg:  `Plan actualizado a "${plan}".`,
            user: formatearUsuario(user),
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al cambiar el plan.' });
    }
};

/**
 * PUT /api/auth/display-name
 * Cambia el nombre visible (label) del usuario autenticado.
 * Body: { displayName }
 *
 * El username único no se toca; solo cambia lo que se muestra en la app.
 * Se puede cambiar una vez cada DIAS_ENTRE_CAMBIOS días. El primer cambio
 * siempre está permitido.
 *
 * Si el nombre está pendiente (nombrePendiente), elegirlo no cuenta como
 * cambio: puede confirmar el que ya tiene y no arranca la espera.
 */
const cambiarDisplayName = async (req, res = response) => {
    const user = req.user;

    try {
        const validacion = validarDisplayName(req.body.displayName);
        if (!validacion.ok) {
            return res.status(400).json({ ok: false, msg: validacion.msg });
        }

        const nuevoNombre = validacion.value;
        const eligiendo   = nombrePendiente(user);

        if (!eligiendo && nuevoNombre === nombreVisible(user)) {
            return res.status(400).json({ ok: false, msg: 'Ese ya es tu nombre actual.' });
        }

        const proximo = proximoCambioNombre(user);
        if (proximo) {
            return res.status(403).json({
                ok:  false,
                msg: `Solo puedes cambiar tu nombre una vez cada ${DIAS_ENTRE_CAMBIOS} días.`,
                proximoCambioNombre: proximo,
            });
        }

        user.displayName = nuevoNombre;
        if (!eligiendo) user.displayNameChangedAt = new Date();
        await user.save();

        return res.status(200).json({
            ok:   true,
            msg:  'Nombre actualizado.',
            user: formatearUsuario(user),
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al cambiar el nombre.' });
    }
};

module.exports = { register, login, googleLogin, renovarToken, cambiarPlan, cambiarDisplayName };
