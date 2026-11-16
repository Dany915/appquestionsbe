const mongoose = require('mongoose');
const Attempt  = require('../models/attempt');
const User     = require('../models/user');
const { progresoNivel } = require('../helpers/leveling');
const { cerrarSemanasPendientes } = require('../helpers/weeklyClose');
const { nombreVisible, nombrePublico } = require('../helpers/displayName');
const { estadoRacha }   = require('../helpers/racha');
const { avatarVisible } = require('../helpers/avatars');
const { idSemanaDe, ventanaSemana, idSemanaAnterior } = require('../helpers/semana');
const WeeklyClose      = require('../models/weeklyClose');
const ResultadoSemanal = require('../models/resultadoSemanal');
const { asegurarResultados } = require('../helpers/resultadoSemanal');
const { mensajeResultado }   = require('../helpers/mensajeSemana');
const { filasSemana }   = require('../helpers/rankingSemanal');
const { estiloNombrePorRacha } = require('../helpers/estiloNombre');

const NIVEL_ORDER = ['curioso', 'analitico', 'estratega', 'genio'];

const formatTime = (totalSecs) => {
    if (totalSecs >= 3600) {
        const h = Math.floor(totalSecs / 3600);
        const m = Math.floor((totalSecs % 3600) / 60);
        return `${h}h ${m}m`;
    }
    const m = Math.floor(totalSecs / 60);
    const s = totalSecs % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
};

// ─── Consultas reutilizables ───────────────────────────────────────────────────

/** Totales de todos los intentos de un usuario. */
const resumenGeneral = (userId) => Attempt.aggregate([
    { $match: { userId } },
    {
        $group: {
            _id:            null,
            totalIntentos:  { $sum: 1 },
            totalPreguntas: { $sum: '$totalAnswered' },
            tiempoTotal:    { $sum: '$timeTakenSecs' },
            avgScore:       { $avg: '$scorePercent' },
            bestScore:      { $max: '$scorePercent' },
        },
    },
]);

/** Rendimiento por nivel de dificultad. Siempre devuelve los 4 niveles. */
const statsPorNivel = async (userId) => {
    const stats = await Attempt.aggregate([
        { $match: { userId } },
        {
            $group: {
                _id:           '$nivel',
                totalIntentos: { $sum: 1 },
                avgScore:      { $avg: '$scorePercent' },
                bestScore:     { $max: '$scorePercent' },
                avgTimeSecs:   { $avg: '$timeTakenSecs' },
            },
        },
        {
            $project: {
                _id:           0,
                nivel:         '$_id',
                totalIntentos: 1,
                avgScore:      { $round: ['$avgScore', 1] },
                bestScore:     1,
                avgTimeSecs:   { $round: ['$avgTimeSecs', 0] },
            },
        },
    ]);

    const mapa = Object.fromEntries(stats.map(s => [s.nivel, s]));

    return NIVEL_ORDER.map(nivel => ({
        nivel,
        totalIntentos: mapa[nivel]?.totalIntentos || 0,
        avgScore:      mapa[nivel]?.avgScore      || 0,
        bestScore:     mapa[nivel]?.bestScore     || 0,
        avgTimeSecs:   mapa[nivel]?.avgTimeSecs   || 0,
        avgTimeFormatted: formatTime(mapa[nivel]?.avgTimeSecs || 0),
    }));
};

// ─── Endpoints ─────────────────────────────────────────────────────────────────

/**
 * GET /api/user-stats/dashboard
 * Resumen general del usuario: totales, racha y nivel favorito.
 */
const dashboard = async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.uid);

    try {
        const [user, resumen, nivelFavorito] = await Promise.all([

            User.findById(userId, 'username displayName avatar avatarTipo avatarId currentStreak maxStreak lastAttemptDate utcOffsetMin xp marcoEquipado'),

            resumenGeneral(userId),

            // El nivel en el que más quizzes ha hecho (sin los "mixto" de
            // diagnóstico y repaso, que no son un nivel)
            Attempt.aggregate([
                { $match: { userId, nivel: { $in: NIVEL_ORDER } } },
                { $group: { _id: '$nivel', count: { $sum: 1 } } },
                { $sort: { count: -1 } },
                { $limit: 1 },
            ]),

        ]);

        if (!user) {
            return res.status(404).json({ ok: false, msg: 'Usuario no encontrado.' });
        }

        const s     = resumen[0] || {};
        const racha = estadoRacha(user);

        return res.status(200).json({
            ok:   true,
            user: {
                username:      user.username,
                displayName:   nombreVisible(user),
                // avatar, avatarTipo y avatarId ya resueltos (helpers/avatars.js)
                ...avatarVisible(user),
                // Racha real: 0 si ya la perdió aunque la BD guarde la vieja
                currentStreak: racha.rachaEfectiva,
                maxStreak:     user.maxStreak,
                marcoEquipado: user.marcoEquipado || null,
                estiloNombre:  estiloNombrePorRacha(racha.rachaEfectiva),
            },
            // Para que la app avise antes de que se pierda (notificación local)
            racha: {
                // OJO: no es "jugó hoy" literal. La app (v actual) solo usa
                // este campo para los recordatorios locales, que asumen racha
                // diaria: con `false` avisa "tu racha está en juego hoy". Con
                // días de gracia eso solo es cierto el último día, así que
                // mandamos `true` mientras hoy no haga falta jugar.
                // Cuando la app lea `enRiesgo`, volver a racha.jugoHoy.
                jugoHoy:  racha.cubiertoHoy,
                enRiesgo: racha.enRiesgo,
                expiraEn: racha.expiraEn,
            },
            progreso: progresoNivel(user.xp || 0),
            stats: {
                totalIntentos:        s.totalIntentos  || 0,
                totalPreguntas:       s.totalPreguntas || 0,
                tiempoTotal:          s.tiempoTotal    || 0,
                tiempoTotalFormateado: formatTime(s.tiempoTotal || 0),
                avgScore:             s.avgScore ? Math.round(s.avgScore * 10) / 10 : 0,
                bestScore:            s.bestScore || 0,
                nivelFavorito:        nivelFavorito[0]?._id || null,
            },
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al obtener el dashboard.' });
    }
};

/**
 * GET /api/user-stats/por-tema
 * Rendimiento del usuario en cada tema: % de acierto, total respondidas.
 * Ordenado de peor a mejor para que el usuario vea dónde enfocarse.
 */
const porTema = async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.uid);

    try {
        const temas = await Attempt.aggregate([
            { $match: { userId } },
            { $unwind: '$answers' },
            { $match: { 'answers.topicTag': { $exists: true, $ne: null } } },
            {
                $group: {
                    _id:            '$answers.topicTag',
                    totalAnswers:   { $sum: 1 },
                    correctAnswers: { $sum: { $cond: ['$answers.isCorrect', 1, 0] } },
                },
            },
            {
                $project: {
                    totalAnswers:   1,
                    correctAnswers: 1,
                    successRate: {
                        $round: [
                            { $multiply: [{ $divide: ['$correctAnswers', '$totalAnswers'] }, 100] },
                            1,
                        ],
                    },
                },
            },
            { $sort: { successRate: 1 } }, // peor primero
            {
                $lookup: {
                    from:         'topics',
                    localField:   '_id',
                    foreignField: '_id',
                    as:           'topic',
                },
            },
            { $unwind: { path: '$topic', preserveNullAndEmptyArrays: true } },
            {
                $project: {
                    _id:            0,
                    topicId:        '$_id',
                    label:          { $ifNull: ['$topic.label', 'Desconocido'] },
                    moduleTag:      { $ifNull: ['$topic.moduleTag', ''] },
                    moduleTagLabel: { $ifNull: ['$topic.moduleTagLabel', ''] },
                    totalAnswers:   1,
                    correctAnswers: 1,
                    successRate:    1,
                },
            },
        ]);

        return res.status(200).json({ ok: true, count: temas.length, topics: temas });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al obtener rendimiento por tema.' });
    }
};

/**
 * GET /api/user-stats/por-nivel
 * Rendimiento del usuario en cada nivel: intentos, score promedio, mejor score, tiempo promedio.
 */
const porNivel = async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.uid);

    try {
        const resultado = await statsPorNivel(userId);
        return res.status(200).json({ ok: true, stats: resultado });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al obtener rendimiento por nivel.' });
    }
};

/**
 * GET /api/user-stats/evolucion?limit=20
 * Últimos N intentos del usuario para mostrar tendencia de mejora.
 * Retorna fecha, score, nivel y tiempo — suficiente para dibujar una gráfica en Flutter.
 */
const evolucion = async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.uid);
    const limit  = Math.min(parseInt(req.query.limit) || 20, 50);

    try {
        const intentos = await Attempt.find({ userId })
            .select('scorePercent nivel timeTakenSecs totalGraded correct createdAt')
            .sort({ createdAt: -1 })
            .limit(limit);

        // Invertir para que Flutter los reciba en orden cronológico (más antiguo primero)
        const resultado = intentos.reverse().map(a => ({
            date:               a.createdAt,
            scorePercent:       a.scorePercent,
            nivel:              a.nivel,
            timeTakenSecs:      a.timeTakenSecs,
            timeTakenFormatted: formatTime(a.timeTakenSecs),
            correct:            a.correct,
            totalGraded:        a.totalGraded,
        }));

        return res.status(200).json({ ok: true, count: resultado.length, attempts: resultado });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al obtener la evolución.' });
    }
};

/**
 * GET /api/user-stats/nivel
 * Progreso de nivel del usuario: nivel, rango, XP y barra de progreso.
 * No expone el nivel máximo — en el tope, xpParaSubir llega como null.
 */
const nivelUsuario = async (req, res) => {
    try {
        const user = await User.findById(req.uid, 'xp');

        if (!user) {
            return res.status(404).json({ ok: false, msg: 'Usuario no encontrado.' });
        }

        return res.status(200).json({
            ok:       true,
            progreso: progresoNivel(user.xp || 0),
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al obtener el nivel del usuario.' });
    }
};

// ─── Ranking semanal de XP ─────────────────────────────────────────────────────

/**
 * GET /api/user-stats/perfil/:uid
 * Perfil público de otro usuario (el que se abre desde el ranking).
 *
 * Solo expone información pública: nombre, avatar, racha, nivel/rango,
 * totales de actividad y rendimiento por dificultad.
 * NUNCA devuelve email, rol ni plan.
 */
const perfilPublico = async (req, res) => {
    const { uid } = req.params;

    if (!mongoose.Types.ObjectId.isValid(uid)) {
        return res.status(400).json({ ok: false, msg: 'El ID proporcionado no es válido.' });
    }

    const userId = new mongoose.Types.ObjectId(uid);

    try {
        const [user, resumen, porNivelStats] = await Promise.all([
            User.findById(userId, 'username displayName password avatar avatarTipo avatarId currentStreak maxStreak lastAttemptDate utcOffsetMin xp active marcoEquipado'),
            resumenGeneral(userId),
            statsPorNivel(userId),
        ]);

        if (!user || !user.active) {
            return res.status(404).json({ ok: false, msg: 'Usuario no encontrado.' });
        }

        const s     = resumen[0] || {};
        const racha = estadoRacha(user).rachaEfectiva;

        return res.status(200).json({
            ok:   true,
            user: {
                uid:           user._id,
                displayName:   nombrePublico(user),
                // avatar, avatarTipo y avatarId ya resueltos (helpers/avatars.js)
                ...avatarVisible(user),
                currentStreak: racha,
                maxStreak:     user.maxStreak,
                marcoEquipado: user.marcoEquipado || null,
                estiloNombre:  estiloNombrePorRacha(racha),
            },
            progreso: progresoNivel(user.xp || 0),
            stats: {
                totalIntentos:         s.totalIntentos  || 0,
                totalPreguntas:        s.totalPreguntas || 0,
                tiempoTotal:           s.tiempoTotal    || 0,
                tiempoTotalFormateado: formatTime(s.tiempoTotal || 0),
                avgScore:              s.avgScore ? Math.round(s.avgScore * 10) / 10 : 0,
                bestScore:             s.bestScore || 0,
            },
            porNivel: porNivelStats,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al obtener el perfil.' });
    }
};

/**
 * GET /api/user-stats/ranking-semanal?limit=10
 * Ranking de XP ganada esta semana. Va de lunes 00:00 a domingo 24:00 en la
 * hora de referencia de la app (ver `helpers/semana.js`), así que se reinicia
 * el lunes a medianoche y no el domingo a las 7 pm.
 *
 * Retorna:
 *   - top:     los mejores N de la semana (podio)
 *   - yo:      posición y XP del usuario autenticado (null si no ha jugado esta semana)
 *   - vecinos: los 2 usuarios arriba y 2 abajo del usuario (sus rivales directos)
 */
const rankingSemanal = async (req, res) => {
    const userId = req.uid;
    const limit  = Math.min(parseInt(req.query.limit) || 10, 50);

    try {
        // Cierre perezoso: si quedaron semanas sin premiar, se reparten ahora.
        // Falla en silencio para no tumbar el ranking si algo va mal.
        cerrarSemanasPendientes().catch(
            (err) => console.error('Error cerrando semanas pendientes:', err)
        );

        const semana = idSemanaDe();
        const { inicio, fin } = ventanaSemana(semana);

        // XP semanal por usuario, ordenada de mayor a menor
        const filas = await filasSemana(semana);

        const miIndex = filas.findIndex(f => String(f._id) === userId);

        // Índices que necesitamos resolver a usuario: top N + ventana alrededor del usuario
        const indices = new Set();
        for (let i = 0; i < Math.min(limit, filas.length); i++) indices.add(i);
        if (miIndex >= 0) {
            const desde = Math.max(0, miIndex - 2);
            const hasta = Math.min(filas.length - 1, miIndex + 2);
            for (let i = desde; i <= hasta; i++) indices.add(i);
        }

        const ids      = [...indices].map(i => filas[i]._id);
        const usuarios = await User.find(
            { _id: { $in: ids }, active: true },
            'username displayName password avatar avatarTipo avatarId xp marcoEquipado currentStreak lastAttemptDate utcOffsetMin'
        );
        const porId    = new Map(usuarios.map(u => [String(u._id), u]));

        const filaRanking = (i) => {
            const f = filas[i];
            const u = porId.get(String(f._id));
            // El nivel se deriva de la XP total (misma fuente de verdad que el
            // dashboard y el perfil). No se usa el campo `level` denormalizado
            // para que el ranking no quede desincronizado.
            const prog = progresoNivel(u?.xp || 0);
            return {
                position:     i + 1,
                // Necesario para abrir el perfil público desde el ranking
                uid:          String(f._id),
                displayName:  nombrePublico(u),
                ...avatarVisible(u),
                marcoEquipado: u?.marcoEquipado || null,
                // Plata → diamante reluciente según la racha viva (null = normal)
                estiloNombre: u ? estiloNombrePorRacha(estadoRacha(u).rachaEfectiva) : null,
                nivel:        prog.nivel,
                rango:        prog.rango,
                xpSemana:     f.xpSemana,
                quizzes:      f.quizzes,
                esMiPosicion: String(f._id) === userId,
            };
        };

        const top = [];
        for (let i = 0; i < Math.min(limit, filas.length); i++) top.push(filaRanking(i));

        let yo      = null;
        let vecinos = [];

        if (miIndex >= 0) {
            yo = filaRanking(miIndex);

            const desde = Math.max(0, miIndex - 2);
            const hasta = Math.min(filas.length - 1, miIndex + 2);
            for (let i = desde; i <= hasta; i++) {
                if (i !== miIndex) vecinos.push(filaRanking(i));
            }
        }

        return res.status(200).json({
            ok:     true,
            semana: { inicio, fin },
            totalParticipantes: filas.length,
            top,
            yo,       // null si el usuario aún no ganó XP esta semana
            vecinos,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al obtener el ranking semanal.' });
    }
};

/**
 * GET /api/user-stats/resultado-semana
 * Posición final del usuario en la última semana cerrada, con un mensaje según
 * el puesto. La app lo muestra una vez al abrir y luego lo marca como visto.
 *
 * Devuelve `resultado: null` si esa semana no ganó XP o si ya lo vio. Si pasó
 * varias semanas sin entrar solo se muestra la más reciente.
 */
const resultadoSemana = async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.uid);

    try {
        // Garantiza que la semana pasada esté cerrada aunque nadie haya
        // abierto el ranking desde el lunes
        await cerrarSemanasPendientes().catch(
            (err) => console.error('Error cerrando semanas pendientes:', err)
        );

        const semana = idSemanaAnterior(idSemanaDe());
        const cierre = await WeeklyClose.findOne({ inicioSemana: semana, estado: 'completada' });
        if (!cierre) return res.status(200).json({ ok: true, resultado: null });

        await asegurarResultados(cierre);

        const r = await ResultadoSemanal.findOne({ userId, semana, visto: false }).lean();
        if (!r) return res.status(200).json({ ok: true, resultado: null });

        const { inicio, fin } = ventanaSemana(semana);
        const { grupo, titulo, mensaje } = mensajeResultado(r, `${req.uid}:${semana.toISOString()}`);

        return res.status(200).json({
            ok: true,
            resultado: {
                // Para marcarlo como visto
                semana:             semana,
                inicio,
                fin,
                posicion:           r.posicion,
                totalParticipantes: r.totalParticipantes,
                xpSemana:           r.xpSemana,
                posicionAnterior:   r.posicionAnterior,
                grupo,
                titulo,
                mensaje,
            },
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al obtener el resultado de la semana.' });
    }
};

/**
 * POST /api/user-stats/resultado-semana/visto
 * Marca como visto el resultado de esa semana (y los anteriores que quedaran
 * pendientes, que ya no se van a mostrar).
 */
const marcarResultadoVisto = async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.uid);

    try {
        await ResultadoSemanal.updateMany(
            { userId, semana: { $lte: new Date(req.body.semana) }, visto: false },
            { $set: { visto: true } },
        );
        return res.status(200).json({ ok: true });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al marcar el resultado como visto.' });
    }
};

module.exports = {
    dashboard,
    porTema,
    porNivel,
    evolucion,
    nivelUsuario,
    rankingSemanal,
    perfilPublico,
    resultadoSemana,
    marcarResultadoVisto,
};
