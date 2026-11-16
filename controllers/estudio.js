const { response } = require('express');
const mongoose     = require('mongoose');

const Question      = require('../models/question');
const SesionEstudio = require('../models/sesionEstudio');
const Topic         = require('../models/topic');
const {
    MAX_PREGUNTAS,
    MAX_PREGUNTAS_FREE,
    NIVEL_ORDER,
    NIVEL_TIPOS,
    NIVEL_MIXTO,
    nivelDeTipo,
    nivelMaxIndexDe,
    fetchPreguntasConFallback,
    mezclar,
} = require('../helpers/quizPreguntas');
const { cerrarIntento } = require('../helpers/intento');
const {
    NIVELES_DIAGNOSTICO,
    planDiagnostico,
    resumenDiagnostico,
} = require('../helpers/diagnostico');
const {
    cursosConModoEstudio,
    pendientesDeRepaso,
    resumirPorModulo,
} = require('../helpers/repaso');

/**
 * Modo estudio, repaso de falladas y diagnóstico de módulo.
 *
 * Los tres funcionan por sesiones (models/sesionEstudio.js):
 *   1. POST /api/estudio | /repaso | /diagnostico → crea la sesión y entrega
 *      las preguntas, sin respuestas (igual que GET /api/quiz)
 *   2. POST /api/estudio/:sesionId/responder → fija la respuesta a UNA
 *      pregunta. En estudio y repaso devuelve al momento la correcta y la
 *      explicación; en diagnóstico solo la registra.
 *   3. POST /api/estudio/:sesionId/finalizar → crea el intento con lo que se
 *      registró, da la XP de estudio y devuelve lo mismo que /api/quiz/calificar
 *
 * Solo funciona en cursos con `modoEstudio: true`. El quiz clásico
 * (/api/quiz) no cambia.
 */

// Tope de segundos que cuenta cada respuesta al medir el tiempo de la sesión:
// una sesión abierta toda la tarde no debe sumar horas de práctica.
const MAX_SEGUNDOS_POR_PREGUNTA = 300;

const NO_DISPONIBLE = 'El modo estudio no está disponible en este curso.';

// ─── Helpers ───────────────────────────────────────────────────────────────────

const esPro = (req) => req.user?.plan === 'pro';

/** Acepta topicTags como arreglo o como "a,b,c". */
const listaDeTags = (raw) => {
    if (Array.isArray(raw)) return raw.map((t) => String(t).trim()).filter(Boolean);
    if (typeof raw === 'string') return raw.split(',').map((t) => t.trim()).filter(Boolean);
    return [];
};

/**
 * Temas activos pedidos por topicTags o por moduleTag (excluyentes), en el
 * orden del módulo. Verifica que todos sean de cursos con modo estudio.
 * Devuelve { temas } o { status, body } con el error listo para enviar.
 */
const resolverTemas = async ({ topicTags, moduleTag, cursoTag }) => {
    const tags = listaDeTags(topicTags);
    const modulo = typeof moduleTag === 'string' ? moduleTag.trim() : '';

    if (tags.length === 0 && !modulo) {
        return { status: 400, body: { ok: false, msg: 'Debes enviar "topicTags" (uno o varios temas) o "moduleTag" (módulo completo).' } };
    }
    if (tags.length > 0 && modulo) {
        return { status: 400, body: { ok: false, msg: 'Envía solo uno: "topicTags" o "moduleTag", no ambos a la vez.' } };
    }

    const filtro = { active: true };
    if (tags.length > 0) filtro.topicTag = { $in: tags };
    else filtro.moduleTag = modulo;
    // Sin cursoTag, un moduleTag homónimo de otro curso entraría también
    if (typeof cursoTag === 'string' && cursoTag.trim()) filtro.cursoTag = cursoTag.trim();

    const temas = await Topic.find(filtro, '_id topicTag label cursoTag moduleTag')
        .sort({ orden: 1, label: 1 });

    if (temas.length === 0) {
        return { status: 404, body: { ok: false, msg: 'No se encontraron temas activos para los parámetros enviados.' } };
    }

    const habilitados = new Set(await cursosConModoEstudio());
    if (!temas.every((t) => habilitados.has(t.cursoTag))) {
        return { status: 403, body: { ok: false, modoEstudioNoDisponible: true, msg: NO_DISPONIBLE } };
    }

    return { temas, moduleTag: modulo || temas[0].moduleTag, porTags: tags.length > 0 };
};

/** Cantidad pedida validada contra el plan. Devuelve { n } o { status, body }. */
const resolverCantidad = (count, pro, porDefecto = 10) => {
    if (count === undefined || count === null) return { n: porDefecto };

    const n = Number.parseInt(count, 10);
    if (Number.isNaN(n) || n < 1 || n > MAX_PREGUNTAS) {
        return { status: 400, body: { ok: false, msg: `El parámetro "count" debe ser un número entre 1 y ${MAX_PREGUNTAS}.` } };
    }
    if (n > MAX_PREGUNTAS_FREE && !pro) {
        return {
            status: 403,
            body: {
                ok:              false,
                upgradeRequired: true,
                msg:             `Las sesiones de más de ${MAX_PREGUNTAS_FREE} preguntas son exclusivas del plan Pro. Mejora tu plan para desbloquearlas.`,
            },
        };
    }
    return { n };
};

/** Pregunta tal como la ve la app antes de responder (sin solución). */
const preguntaPublica = (q) => ({
    _id:        q._id,
    text:       q.text,
    options:    q.options,
    topicTag:   q.topicTag,
    difficulty: q.difficulty,
    tipo:       q.tipo,
});

/** Guarda la sesión y arma la respuesta con la forma de GET /api/quiz. */
const crearSesion = async (req, res, { modo, nivel, cursoTag, moduleTag, topicTags, preguntas, requested, distribucion = {} }) => {
    const sesion = await SesionEstudio.create({
        userId:    req.uid,
        modo,
        nivel,
        cursoTag,
        moduleTag,
        topicTags,
        preguntas: preguntas.map((q) => ({ questionId: q._id, nivel: nivelDeTipo(q.tipo) })),
    });

    return res.status(201).json({
        ok:           true,
        sesionId:     sesion._id,
        modo,
        nivel,
        requested,
        returned:     preguntas.length,
        distribucion,
        fallback:     modo === 'estudio' && Object.keys(distribucion).some((k) => k !== nivel),
        // En estudio y repaso la app muestra la solución tras cada pregunta
        revelaRespuestas: modo !== 'diagnostico',
        questions:    preguntas.map(preguntaPublica),
    });
};

const PROYECCION_PREGUNTA = 'text options topicTag difficulty tipo';

// ─── Crear sesiones ────────────────────────────────────────────────────────────

/**
 * POST /api/estudio
 * Sesión de modo estudio. Mismos parámetros que GET /api/quiz, en el body:
 * { topicTags | moduleTag, cursoTag?, nivel?, count? }
 */
const crearSesionEstudio = async (req, res = response) => {
    const { topicTags, moduleTag, cursoTag, nivel, count } = req.body || {};
    const pro = esPro(req);

    const nivelKey = String(nivel ?? 'curioso').toLowerCase();
    if (!NIVEL_ORDER.includes(nivelKey)) {
        return res.status(400).json({ ok: false, msg: `El parámetro "nivel" debe ser uno de: ${NIVEL_ORDER.join(', ')}.` });
    }
    if (nivelKey === 'genio' && !pro) {
        return res.status(403).json({
            ok:              false,
            upgradeRequired: true,
            msg:             'El nivel Genio es exclusivo del plan Pro. Mejora tu plan para desbloquearlo.',
        });
    }

    const cantidad = resolverCantidad(count, pro);
    if (cantidad.status) return res.status(cantidad.status).json(cantidad.body);

    try {
        const resuelto = await resolverTemas({ topicTags, moduleTag, cursoTag });
        if (resuelto.status) return res.status(resuelto.status).json(resuelto.body);

        const { preguntas, distribucion } = await fetchPreguntasConFallback(
            resuelto.temas.map((t) => t._id),
            nivelKey,
            cantidad.n,
            nivelMaxIndexDe(pro)
        );
        if (preguntas.length === 0) {
            return res.status(404).json({ ok: false, msg: 'No se encontraron preguntas activas para los parámetros enviados.' });
        }

        return crearSesion(req, res, {
            modo:      'estudio',
            nivel:     nivelKey,
            cursoTag:  resuelto.temas[0].cursoTag,
            moduleTag: resuelto.moduleTag,
            topicTags: resuelto.temas.map((t) => t.topicTag),
            preguntas,
            requested: cantidad.n,
            distribucion,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al preparar la sesión de estudio.' });
    }
};

/**
 * POST /api/estudio/repaso
 * Sesión con preguntas que el usuario falló la última vez que las respondió.
 * Body: { cursoTag?, moduleTag?, count? }  (sin filtros: todos sus cursos con modo estudio)
 */
const crearSesionRepaso = async (req, res = response) => {
    const { cursoTag, moduleTag, count } = req.body || {};
    const pro = esPro(req);

    const cantidad = resolverCantidad(count, pro);
    if (cantidad.status) return res.status(cantidad.status).json(cantidad.body);

    try {
        let cursoTags = await cursosConModoEstudio();
        if (typeof cursoTag === 'string' && cursoTag.trim()) {
            if (!cursoTags.includes(cursoTag.trim())) {
                return res.status(403).json({ ok: false, modoEstudioNoDisponible: true, msg: NO_DISPONIBLE });
            }
            cursoTags = [cursoTag.trim()];
        }

        const todas = await pendientesDeRepaso(req.uid, {
            cursoTags,
            moduleTag: typeof moduleTag === 'string' ? moduleTag.trim() : undefined,
        });
        // Un usuario que dejó de ser pro no repasa preguntas de "genio"
        const maxIndex = nivelMaxIndexDe(pro);
        const pendientes = todas.filter((p) => NIVEL_ORDER.indexOf(nivelDeTipo(p.tipo)) <= maxIndex);

        if (pendientes.length === 0) {
            return res.status(404).json({
                ok:            false,
                sinPendientes: true,
                msg:           'No tienes preguntas por repasar. ¡Buen trabajo!',
            });
        }

        const elegidas = mezclar(pendientes).slice(0, cantidad.n);
        const docs = await Question.find(
            { _id: { $in: elegidas.map((p) => p.questionId) } },
            PROYECCION_PREGUNTA
        );
        const porId = new Map(docs.map((q) => [String(q._id), q]));
        const preguntas = elegidas.map((p) => porId.get(String(p.questionId))).filter(Boolean);

        return crearSesion(req, res, {
            modo:      'repaso',
            nivel:     NIVEL_MIXTO,
            cursoTag:  elegidas[0].cursoTag,
            moduleTag: typeof moduleTag === 'string' ? moduleTag.trim() : '',
            topicTags: [...new Set(elegidas.map((p) => p.topicTag))],
            preguntas,
            requested: cantidad.n,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al preparar el repaso.' });
    }
};

/**
 * GET /api/estudio/repaso?cursoTag=
 * Cuántas preguntas tiene el usuario por repasar, por módulo. Para la tarjeta
 * de la pantalla principal. Sin cursoTag usa el curso activo del usuario.
 */
const resumenRepaso = async (req, res = response) => {
    try {
        const cursoTag = (typeof req.query.cursoTag === 'string' && req.query.cursoTag.trim())
            || req.user?.cursoActivo
            || null;

        const habilitados = await cursosConModoEstudio();
        if (!cursoTag || !habilitados.includes(cursoTag)) {
            return res.status(200).json({ ok: true, disponible: false, cursoTag, total: 0, modulos: [] });
        }

        const maxIndex = nivelMaxIndexDe(esPro(req));
        const pendientes = (await pendientesDeRepaso(req.uid, { cursoTags: [cursoTag] }))
            .filter((p) => NIVEL_ORDER.indexOf(nivelDeTipo(p.tipo)) <= maxIndex);

        return res.status(200).json({
            ok:         true,
            disponible: true,
            cursoTag,
            total:      pendientes.length,
            modulos:    resumirPorModulo(pendientes),
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al contar las preguntas por repasar.' });
    }
};

/**
 * POST /api/estudio/diagnostico
 * Unas pocas preguntas de cada tema y nivel del módulo, de fácil a difícil.
 * Las respuestas no se revelan hasta finalizar, donde llega el resumen con
 * lo que domina y por dónde empezar.
 * Body: { moduleTag, cursoTag? }
 */
const crearSesionDiagnostico = async (req, res = response) => {
    const { moduleTag, cursoTag } = req.body || {};

    if (typeof moduleTag !== 'string' || !moduleTag.trim()) {
        return res.status(400).json({ ok: false, msg: 'El campo "moduleTag" es requerido.' });
    }

    try {
        const resuelto = await resolverTemas({ moduleTag, cursoTag });
        if (resuelto.status) return res.status(resuelto.status).json(resuelto.body);

        const { temas } = resuelto;
        const usadas = [];
        const elegidas = [];

        for (const celda of planDiagnostico(temas.length)) {
            const tema = temas[celda.tema];
            // Si el tema no tiene bastantes del nivel pedido, se completa con
            // los otros niveles del diagnóstico, empezando por el pedido.
            const orden = [celda.nivel, ...NIVELES_DIAGNOSTICO.filter((n) => n !== celda.nivel)];
            let faltan = celda.cantidad;

            for (const nivel of orden) {
                if (faltan === 0) break;
                const lote = await Question.aggregate([
                    {
                        $match: {
                            active:   true,
                            topicTag: tema._id,
                            tipo:     { $in: NIVEL_TIPOS[nivel] },
                            _id:      { $nin: usadas },
                        },
                    },
                    { $sample: { size: faltan } },
                    { $project: { text: 1, options: 1, topicTag: 1, difficulty: 1, tipo: 1 } },
                ]);
                for (const q of lote) {
                    usadas.push(q._id);
                    elegidas.push(q);
                }
                faltan -= lote.length;
            }
        }

        if (elegidas.length === 0) {
            return res.status(404).json({ ok: false, msg: 'Este módulo aún no tiene preguntas para el diagnóstico.' });
        }

        // De fácil a difícil, mezclando los temas dentro de cada nivel
        const indice = (q) => NIVEL_ORDER.indexOf(nivelDeTipo(q.tipo));
        mezclar(elegidas).sort((a, b) => indice(a) - indice(b));

        return crearSesion(req, res, {
            modo:      'diagnostico',
            nivel:     NIVEL_MIXTO,
            cursoTag:  temas[0].cursoTag,
            moduleTag: resuelto.moduleTag,
            topicTags: temas.map((t) => t.topicTag),
            preguntas: elegidas,
            requested: elegidas.length,
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al preparar el diagnóstico.' });
    }
};

// ─── Responder y finalizar ─────────────────────────────────────────────────────

/** Busca la sesión del usuario. Devuelve { sesion } o { status, body }. */
const sesionDelUsuario = async (req) => {
    const sesion = await SesionEstudio.findOne({ _id: req.params.sesionId, userId: req.uid });
    if (!sesion) {
        return { status: 404, body: { ok: false, msg: 'La sesión no existe o ya expiró. Empieza una nueva.' } };
    }
    if (sesion.finalizada) {
        return { status: 409, body: { ok: false, finalizada: true, msg: 'Esta sesión ya terminó.' } };
    }
    return { sesion };
};

const respuestaResponder = ({ sesion, r, feedback, yaRespondida, respondidas }) => {
    const base = {
        ok:            true,
        questionId:    String(r.questionId),
        calificada:    true,
        selectedIndex: r.selectedIndex,
        yaRespondida,
        respondidas,
        total:         sesion.preguntas.length,
    };
    if (sesion.modo === 'diagnostico') return base;

    return {
        ...base,
        isCorrect:    r.isCorrect,
        correctIndex: r.correctIndex,
        feedback:     feedback || '',
    };
};

/**
 * POST /api/estudio/:sesionId/responder
 * Body: { questionId, selectedIndex }
 *
 * La primera respuesta a cada pregunta es la que vale: si se vuelve a enviar,
 * se devuelve la ya registrada (yaRespondida: true) sin cambiarla.
 */
const responder = async (req, res = response) => {
    const { questionId, selectedIndex } = req.body || {};

    if (typeof questionId !== 'string' || !mongoose.Types.ObjectId.isValid(questionId)) {
        return res.status(400).json({ ok: false, msg: 'El "questionId" no es válido.' });
    }
    if (!Number.isInteger(selectedIndex) || selectedIndex < 0) {
        return res.status(400).json({ ok: false, msg: 'El "selectedIndex" debe ser un entero >= 0.' });
    }

    try {
        const encontrada = await sesionDelUsuario(req);
        if (encontrada.status) return res.status(encontrada.status).json(encontrada.body);
        const { sesion } = encontrada;

        const entregada = sesion.preguntas.find((p) => String(p.questionId) === questionId);
        if (!entregada) {
            return res.status(400).json({ ok: false, msg: 'Esa pregunta no es de esta sesión.' });
        }

        const q = await Question.findById(questionId, 'options correctIndex feedback difficulty topicTag tipo active');

        const previa = sesion.respuestas.find((r) => String(r.questionId) === questionId);
        if (previa) {
            return res.status(200).json(respuestaResponder({
                sesion, r: previa, feedback: q?.feedback, yaRespondida: true,
                respondidas: sesion.respuestas.length,
            }));
        }

        if (!q || !q.active) {
            return res.status(200).json({
                ok:         true,
                questionId,
                calificada: false,
                msg:        'Esta pregunta fue desactivada y no se califica.',
            });
        }
        if (selectedIndex >= q.options.length) {
            return res.status(400).json({
                ok:  false,
                msg: `El índice seleccionado (${selectedIndex}) está fuera del rango. La pregunta tiene ${q.options.length} opciones.`,
            });
        }

        const r = {
            questionId:    q._id,
            selectedIndex,
            correctIndex:  q.correctIndex,
            isCorrect:     selectedIndex === q.correctIndex,
            topicTag:      q.topicTag,
            difficulty:    q.difficulty,
            nivel:         entregada.nivel || nivelDeTipo(q.tipo),
        };

        // Atómico: si llegan dos respuestas a la vez a la misma pregunta, solo
        // entra la primera; la otra recibe la ya registrada.
        const guardada = await SesionEstudio.findOneAndUpdate(
            { _id: sesion._id, finalizada: false, 'respuestas.questionId': { $ne: q._id } },
            { $push: { respuestas: r } },
            { new: true }
        );

        if (!guardada) {
            const actual = await SesionEstudio.findById(sesion._id);
            const ganadora = actual?.respuestas.find((x) => String(x.questionId) === questionId);
            if (actual && !actual.finalizada && ganadora) {
                return res.status(200).json(respuestaResponder({
                    sesion: actual, r: ganadora, feedback: q.feedback, yaRespondida: true,
                    respondidas: actual.respuestas.length,
                }));
            }
            return res.status(409).json({ ok: false, finalizada: true, msg: 'Esta sesión ya terminó.' });
        }

        return res.status(200).json(respuestaResponder({
            sesion: guardada, r, feedback: q.feedback, yaRespondida: false,
            respondidas: guardada.respuestas.length,
        }));
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al registrar la respuesta.' });
    }
};

/**
 * POST /api/estudio/:sesionId/finalizar
 * Body: { timeTakenSecs? }
 *
 * Cierra la sesión con las respuestas registradas: las que no se respondieron
 * no cuentan. Devuelve lo mismo que POST /api/quiz/calificar y, en
 * diagnóstico, además `diagnostico` con el resumen por tema.
 *
 * Solo se puede finalizar una vez: la marca es atómica para que dos llamadas
 * seguidas no den la XP dos veces.
 */
const finalizar = async (req, res = response) => {
    try {
        const encontrada = await sesionDelUsuario(req);
        if (encontrada.status) return res.status(encontrada.status).json(encontrada.body);

        if (encontrada.sesion.respuestas.length === 0) {
            return res.status(400).json({ ok: false, msg: 'Responde al menos una pregunta antes de terminar.' });
        }

        const sesion = await SesionEstudio.findOneAndUpdate(
            { _id: encontrada.sesion._id, finalizada: false },
            { finalizada: true },
            { new: true }
        );
        if (!sesion) {
            return res.status(409).json({ ok: false, finalizada: true, msg: 'Esta sesión ya terminó.' });
        }

        // Tiempo: el que diga la app, pero nunca más que el real desde que se
        // creó la sesión ni más de MAX_SEGUNDOS_POR_PREGUNTA por respuesta.
        const reales = Math.max(0, Math.round((Date.now() - sesion.createdAt.getTime()) / 1000));
        const deApp  = req.body?.timeTakenSecs;
        const tiempo = Math.min(
            reales,
            Number.isInteger(deApp) && deApp >= 0 ? deApp : reales,
            sesion.respuestas.length * MAX_SEGUNDOS_POR_PREGUNTA
        );

        const respuestasBD = sesion.respuestas.map((r) => ({
            questionId:    r.questionId,
            selectedIndex: r.selectedIndex,
            correctIndex:  r.correctIndex,
            isCorrect:     r.isCorrect,
            topicTag:      r.topicTag,
            difficulty:    r.difficulty,
        }));

        // Si algo falla de aquí en adelante la sesión queda cerrada: es
        // preferible a reabrirla y arriesgar dar la XP dos veces.
        const { attempt, respuesta } = await cerrarIntento({
            userId:        req.uid,
            modo:          sesion.modo,
            nivel:         sesion.nivel,
            moduleTag:     sesion.moduleTag,
            topicTags:     sesion.topicTags,
            timeTakenSecs: tiempo,
            totalAnswered: sesion.respuestas.length,
            respuestasBD,
        });

        await SesionEstudio.updateOne({ _id: sesion._id }, { attemptId: attempt._id });

        // Detalle por pregunta, en el orden en que se mostraron
        const textos = await Question.find(
            { _id: { $in: sesion.respuestas.map((r) => r.questionId) } },
            'text feedback'
        );
        const textoPorId = new Map(textos.map((q) => [String(q._id), q]));
        const respuestaPorId = new Map(sesion.respuestas.map((r) => [String(r.questionId), r]));

        const results = sesion.preguntas
            .filter((p) => respuestaPorId.has(String(p.questionId)))
            .map((p) => {
                const r = respuestaPorId.get(String(p.questionId));
                const q = textoPorId.get(String(p.questionId));
                return {
                    questionId:    String(p.questionId),
                    text:          q?.text || '',
                    selectedIndex: r.selectedIndex,
                    correctIndex:  r.correctIndex,
                    isCorrect:     r.isCorrect,
                    feedback:      q?.feedback || '',
                    calificada:    true,
                };
            });

        const salida = { ...respuesta, results };

        if (sesion.modo === 'diagnostico') {
            const temas = await Topic.find(
                { topicTag: { $in: sesion.topicTags } },
                '_id topicTag label'
            ).sort({ orden: 1, label: 1 });

            salida.diagnostico = resumenDiagnostico({
                temas:      temas.map((t) => ({ topicId: t._id, topicTag: t.topicTag, label: t.label })),
                respuestas: sesion.respuestas,
            });
        }

        return res.status(200).json(salida);
    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al terminar la sesión.' });
    }
};

module.exports = {
    crearSesionEstudio,
    crearSesionRepaso,
    resumenRepaso,
    crearSesionDiagnostico,
    responder,
    finalizar,
};
