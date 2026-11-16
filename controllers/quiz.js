const mongoose = require('mongoose');
const Question  = require('../models/question');
const Topic     = require('../models/topic');
const {
    MAX_PREGUNTAS,
    MAX_PREGUNTAS_FREE,
    NIVEL_ORDER,
    nivelMaxIndexDe,
    fetchPreguntasConFallback,
} = require('../helpers/quizPreguntas');
const { cerrarIntento } = require('../helpers/intento');

// ─── Endpoints ─────────────────────────────────────────────────────────────────

/**
 * GET /api/quiz
 * Genera un quiz con preguntas aleatorias. Requiere autenticación (validarJWT).
 *
 * Dos modos excluyentes:
 *   - Por temas:  ?topicTags=mod_1_ley_1105,mod_1_ley_1106  → uno o varios temas específicos
 *   - Por módulo: ?moduleTag=modulo_1                        → todos los temas activos del módulo
 *
 * Query params:
 *   topicTags → tags de temas separados por coma (ej: "mod_1_ley_1105,mod_1_ley_1106")
 *   moduleTag → tag del módulo completo (ej: "modulo_1")
 *   nivel     → dificultad: "curioso" | "analitico" | "estratega" | "genio" (default: curioso)
 *   count     → cantidad de preguntas (1-50, default 10)
 *
 * No se envía correctIndex ni feedback — se revelan solo al calificar.
 */
const generarQuiz = async (req, res) => {
    const { topicTags, moduleTag, nivel, count } = req.query;

    if (!topicTags && !moduleTag) {
        return res.status(400).json({
            ok: false,
            msg: 'Debes enviar "topicTags" (uno o varios temas) o "moduleTag" (módulo completo).',
        });
    }

    if (topicTags && moduleTag) {
        return res.status(400).json({
            ok: false,
            msg: 'Envía solo uno: "topicTags" o "moduleTag", no ambos a la vez.',
        });
    }

    // Validar nivel
    const nivelKey = (nivel ?? 'curioso').toLowerCase();
    if (!NIVEL_ORDER.includes(nivelKey)) {
        return res.status(400).json({
            ok: false,
            msg: `El parámetro "nivel" debe ser uno de: ${NIVEL_ORDER.join(', ')}.`,
        });
    }

    // El nivel "genio" es exclusivo del plan pro
    const esPro = req.user?.plan === 'pro';
    if (nivelKey === 'genio' && !esPro) {
        return res.status(403).json({
            ok:              false,
            upgradeRequired: true,
            msg:             'El nivel Genio es exclusivo del plan Pro. Mejora tu plan para desbloquearlo.',
        });
    }

    let n = 10;
    if (count !== undefined) {
        n = parseInt(count, 10);
        if (Number.isNaN(n) || n < 1 || n > MAX_PREGUNTAS) {
            return res.status(400).json({
                ok: false,
                msg: `El parámetro "count" debe ser un número entre 1 y ${MAX_PREGUNTAS}.`,
            });
        }
    }

    // Los quizzes de más de MAX_PREGUNTAS_FREE preguntas son exclusivos del plan pro
    if (n > MAX_PREGUNTAS_FREE && !esPro) {
        return res.status(403).json({
            ok:              false,
            upgradeRequired: true,
            msg:             `Los quizzes de más de ${MAX_PREGUNTAS_FREE} preguntas son exclusivos del plan Pro. Mejora tu plan para desbloquearlos.`,
        });
    }

    try {
        let topicIds = [];

        if (topicTags) {
            // Separar por coma y limpiar espacios — soporta uno o varios temas
            const tags = topicTags.split(',').map(t => t.trim()).filter(Boolean);

            if (tags.length === 0) {
                return res.status(400).json({ ok: false, msg: 'El parámetro "topicTags" no puede estar vacío.' });
            }

            const temas = await Topic.find(
                { topicTag: { $in: tags }, active: true },
                '_id topicTag'
            );

            if (temas.length === 0) {
                return res.status(404).json({
                    ok: false,
                    msg: 'No se encontraron temas activos para los topicTags enviados.',
                });
            }

            // Avisar si algún tag no fue encontrado (sin bloquear la petición)
            const encontrados = temas.map(t => t.topicTag);
            const noEncontrados = tags.filter(t => !encontrados.includes(t));

            topicIds = temas.map(t => t._id);

            // Se incluye en la respuesta pero no bloquea el quiz
            req._topicTagsNoEncontrados = noEncontrados;

        } else {
            // Buscar todos los temas activos del módulo para obtener sus _ids
            const temas = await Topic.find(
                { moduleTag: moduleTag.trim(), active: true },
                '_id'
            );

            if (temas.length === 0) {
                return res.status(404).json({
                    ok: false,
                    msg: `No se encontraron temas activos para el módulo "${moduleTag}".`,
                });
            }

            topicIds = temas.map(t => t._id);
        }

        // Buscar preguntas con fallback por nivel.
        // Los usuarios free no reciben preguntas de "genio" ni siquiera por fallback.
        const nivelMaxIndex = nivelMaxIndexDe(esPro);

        const { preguntas, distribucion } = await fetchPreguntasConFallback(topicIds, nivelKey, n, nivelMaxIndex);

        if (preguntas.length === 0) {
            return res.status(404).json({
                ok: false,
                msg: 'No se encontraron preguntas activas para los parámetros enviados.',
            });
        }

        const usedFallback = Object.keys(distribucion).some(k => k !== nivelKey);

        const respuesta = {
            ok:           true,
            nivel:        nivelKey,
            requested:    n,
            returned:     preguntas.length,
            distribucion,                         // ej: { curioso: 8, analitico: 12 }
            fallback:     usedFallback,           // true si se completó con otro nivel
            questions:    preguntas,
        };

        if (req._topicTagsNoEncontrados?.length > 0) {
            respuesta.warning = `Estos topicTags no se encontraron o están desactivados: ${req._topicTagsNoEncontrados.join(', ')}`;
        }

        return res.status(200).json(respuesta);

    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al generar el quiz.' });
    }
};

/**
 * POST /api/quiz/calificar
 * Califica las respuestas de un quiz y guarda el intento. Requiere autenticación (validarJWT).
 * El userId se toma del token JWT (req.uid), no del body.
 *
 * Body: {
 *   answers:       [ { questionId, selectedIndex }, ... ],
 *   nivel:         "curioso" | "analitico" | "estratega" | "genio"
 *   topicTags:     [ "mod_1_ley_1105", ... ],   (topicTag strings usados al generar el quiz)
 *   moduleTag:     "modulo_1",
 *   timeTakenSecs: 240,                          (segundos que tardó el usuario)
 * }
 */
const calificarQuiz = async (req, res) => {
    const { answers, nivel, topicTags, moduleTag, timeTakenSecs } = req.body;
    const userId = req.uid;

    if (!Array.isArray(answers) || answers.length === 0) {
        return res.status(400).json({
            ok: false,
            msg: 'Debes enviar "answers" como un arreglo con al menos 1 respuesta.',
        });
    }

    // Mismo límite de preguntas por plan que al generar el quiz — evita que un
    // usuario free junte varios quizzes en una sola calificación (un solo
    // intento con XP del día para el doble de preguntas)
    const maxRespuestas = req.user?.plan === 'pro' ? MAX_PREGUNTAS : MAX_PREGUNTAS_FREE;
    if (answers.length > maxRespuestas) {
        return res.status(400).json({
            ok:  false,
            msg: `Solo puedes calificar hasta ${maxRespuestas} respuestas por quiz con tu plan.`,
        });
    }

    const idsVistos              = new Set();
    const respuestasNormalizadas = [];

    for (let i = 0; i < answers.length; i++) {
        const a = answers[i];

        const questionId = a?.questionId;
        if (typeof questionId !== 'string' || !mongoose.Types.ObjectId.isValid(questionId)) {
            return res.status(400).json({
                ok:  false,
                msg: `La respuesta [${i}] tiene un "questionId" inválido.`,
            });
        }

        const selectedIndex = a?.selectedIndex;
        if (!Number.isInteger(selectedIndex) || selectedIndex < 0) {
            return res.status(400).json({
                ok:  false,
                msg: `La respuesta [${i}] tiene un "selectedIndex" inválido (debe ser un entero >= 0).`,
            });
        }

        if (idsVistos.has(questionId)) {
            return res.status(400).json({
                ok:  false,
                msg: `La pregunta "${questionId}" está duplicada en las respuestas.`,
            });
        }

        idsVistos.add(questionId);
        respuestasNormalizadas.push({ questionId, selectedIndex });
    }

    try {
        const ids       = respuestasNormalizadas.map(a => a.questionId);
        const preguntas = await Question.find(
            { _id: { $in: ids } },
            'text options correctIndex active feedback topicTag difficulty'
        );

        if (preguntas.length !== ids.length) {
            const idsEncontrados = new Set(preguntas.map(q => String(q._id)));
            const faltantes      = ids.filter(id => !idsEncontrados.has(id));
            return res.status(400).json({
                ok:      false,
                msg:     'Algunas preguntas no existen en la base de datos.',
                missing: faltantes,
            });
        }

        const preguntasPorId = new Map(preguntas.map(q => [String(q._id), q]));

        const resultados   = [];
        const respuestasBD = [];

        for (const a of respuestasNormalizadas) {
            const q = preguntasPorId.get(a.questionId);

            if (!q.active) {
                resultados.push({
                    questionId: a.questionId,
                    isCorrect:  false,
                    calificada: false,
                    msg:        'Esta pregunta fue desactivada y no se califica.',
                });
                continue;
            }

            if (a.selectedIndex >= q.options.length) {
                resultados.push({
                    questionId: a.questionId,
                    isCorrect:  false,
                    calificada: false,
                    msg:        `El índice seleccionado (${a.selectedIndex}) está fuera del rango. La pregunta tiene ${q.options.length} opciones.`,
                });
                continue;
            }

            const isCorrect = a.selectedIndex === q.correctIndex;

            resultados.push({
                questionId:    a.questionId,
                text:          q.text,
                selectedIndex: a.selectedIndex,
                correctIndex:  q.correctIndex,
                isCorrect,
                feedback:      q.feedback || '',
                calificada:    true,
            });

            respuestasBD.push({
                questionId:    q._id,
                selectedIndex: a.selectedIndex,
                correctIndex:  q.correctIndex,
                isCorrect,
                topicTag:      q.topicTag,
                difficulty:    q.difficulty,
            });
        }

        // Puntaje, XP, guardado, racha y logros: helpers/intento.js
        const { respuesta } = await cerrarIntento({
            userId,
            modo:          'examen',
            nivel:         NIVEL_ORDER.includes(nivel) ? nivel : 'curioso',
            moduleTag,
            topicTags,
            timeTakenSecs,
            totalAnswered: respuestasNormalizadas.length,
            respuestasBD,
        });

        return res.status(200).json({ ...respuesta, results: resultados });

    } catch (error) {
        console.error(error);
        return res.status(500).json({ ok: false, msg: 'Error interno al calificar el quiz.' });
    }
};

module.exports = { generarQuiz, calificarQuiz };
