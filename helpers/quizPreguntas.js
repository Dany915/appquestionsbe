const Question = require('../models/question');

/**
 * Selección de preguntas para quizzes y sesiones de estudio.
 *
 * Vive aquí y no en el controlador porque la usan el quiz clásico
 * (controllers/quiz.js) y el modo estudio (controllers/estudio.js).
 */

// Preguntas por quiz o sesión según el plan
const MAX_PREGUNTAS      = 50;  // tope absoluto (plan pro)
const MAX_PREGUNTAS_FREE = 20;  // tope para plan free — los quizzes largos son perk pro

// ─── Niveles de dificultad ─────────────────────────────────────────────────────

// Tipos de pregunta que forman cada nivel. "mejor_respuesta" está en dos:
// al clasificar una pregunta suelta cuenta como el primero (estratega).
const NIVEL_TIPOS = {
    curioso:   ['literal', 'comprension'],
    analitico: ['aplicacion'],
    estratega: ['analisis', 'mejor_respuesta'],
    genio:     ['sintesis', 'mejor_respuesta'],
};

// Orden de fallback: si no hay suficientes en el nivel pedido, se busca en el siguiente
const NIVEL_ORDER = ['curioso', 'analitico', 'estratega', 'genio'];

// Nivel que se guarda en los intentos que mezclan niveles (diagnóstico y
// repaso). Las estadísticas por nivel lo dejan fuera.
const NIVEL_MIXTO = 'mixto';

/** Nivel al que pertenece una pregunta según su tipo (null si no encaja). */
const nivelDeTipo = (tipo) =>
    NIVEL_ORDER.find((nivel) => NIVEL_TIPOS[nivel].includes(tipo)) || null;

/**
 * Índice del nivel más alto al que puede llegar un usuario: los free no
 * reciben preguntas de "genio" ni siquiera por fallback.
 */
const nivelMaxIndexDe = (esPro) =>
    esPro ? NIVEL_ORDER.length - 1 : NIVEL_ORDER.indexOf('estratega');

// ─── Helper de fetch con fallback ──────────────────────────────────────────────

/**
 * Busca hasta `count` preguntas aleatorias empezando desde `nivelInicial`.
 * Si no hay suficientes en ese nivel, completa con el siguiente nivel, y así sucesivamente.
 * `nivelMaxIndex` limita hasta qué nivel puede llegar el fallback — evita que a un
 * usuario free le lleguen preguntas de "genio" al pedir "estratega".
 * Retorna las preguntas mezcladas aleatoriamente y un mapa de distribución por nivel.
 */
const fetchPreguntasConFallback = async (topicIds, nivelInicial, count, nivelMaxIndex = NIVEL_ORDER.length - 1) => {
    const nivelIndex  = NIVEL_ORDER.indexOf(nivelInicial);
    const preguntas   = [];
    const usedIds     = new Set();
    const distribucion = {};
    let remaining     = count;

    for (let i = nivelIndex; i <= nivelMaxIndex && remaining > 0; i++) {
        const nivel = NIVEL_ORDER[i];
        const tipos = NIVEL_TIPOS[nivel];

        const matchQuery = {
            active:   true,
            topicTag: { $in: topicIds },
            tipo:     { $in: tipos },
        };

        // Excluir preguntas ya seleccionadas en iteraciones anteriores
        if (usedIds.size > 0) {
            matchQuery._id = { $nin: [...usedIds] };
        }

        const batch = await Question.aggregate([
            { $match: matchQuery },
            { $sample: { size: remaining } },
            {
                $project: {
                    text:       1,
                    options:    1,
                    topicTag:   1,
                    difficulty: 1,
                    tipo:       1,
                },
            },
        ]);

        if (batch.length > 0) {
            distribucion[nivel] = batch.length;
            batch.forEach(q => {
                preguntas.push(q);
                usedIds.add(String(q._id));
            });
            remaining -= batch.length;
        }
    }

    mezclar(preguntas);

    return { preguntas, distribucion };
};

/** Mezcla un arreglo en el sitio (Fisher-Yates) y lo devuelve. */
const mezclar = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
};

module.exports = {
    MAX_PREGUNTAS,
    MAX_PREGUNTAS_FREE,
    NIVEL_TIPOS,
    NIVEL_ORDER,
    NIVEL_MIXTO,
    nivelDeTipo,
    nivelMaxIndexDe,
    fetchPreguntasConFallback,
    mezclar,
};
