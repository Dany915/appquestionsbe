const mongoose = require('mongoose');

const Attempt  = require('../models/attempt');
const Curso    = require('../models/curso');
const Question = require('../models/question');
const Topic    = require('../models/topic');

/**
 * Repaso de preguntas falladas y cursos con funciones de aprendizaje.
 *
 * Una pregunta está "por repasar" si la ÚLTIMA vez que el usuario la respondió
 * (en cualquier modo) la falló. Al acertarla en un intento posterior sale sola
 * de la lista, sin guardar nada aparte: todo sale del historial de Attempt.
 */

/** cursoTags de los cursos activos con modo estudio encendido. */
const cursosConModoEstudio = async () =>
    Curso.find({ modoEstudio: true, active: true }).distinct('cursoTag');

/**
 * Preguntas pendientes de repaso del usuario.
 *
 * Solo cuenta preguntas y temas activos de los cursos indicados (los que
 * tienen modo estudio). Devuelve
 *   [{ questionId, tipo, topicId, topicTag, topicLabel, moduleTag,
 *      moduleTagLabel, cursoTag, falladaEn }]
 * de la más reciente a la más antigua.
 */
const pendientesDeRepaso = async (userId, { cursoTags, moduleTag } = {}) => {
    if (!Array.isArray(cursoTags) || cursoTags.length === 0) return [];

    const filtroTema = {
        'tema.active':   true,
        'tema.cursoTag': { $in: cursoTags },
    };
    if (moduleTag) filtroTema['tema.moduleTag'] = moduleTag;

    return Attempt.aggregate([
        { $match: { userId: new mongoose.Types.ObjectId(String(userId)) } },
        { $project: { createdAt: 1, answers: 1 } },
        { $unwind: '$answers' },
        // Más reciente primero, así $first es la última vez que la respondió
        { $sort: { createdAt: -1 } },
        {
            $group: {
                _id:            '$answers.questionId',
                ultimaCorrecta: { $first: '$answers.isCorrect' },
                falladaEn:      { $first: '$createdAt' },
            },
        },
        { $match: { ultimaCorrecta: false } },

        // La pregunta tiene que seguir activa; el tema se toma de la pregunta
        // (no del intento) por si se movió de tema después.
        {
            $lookup: {
                from:         Question.collection.name,
                localField:   '_id',
                foreignField: '_id',
                as:           'pregunta',
            },
        },
        { $unwind: '$pregunta' },
        { $match: { 'pregunta.active': true } },
        {
            $lookup: {
                from:         Topic.collection.name,
                localField:   'pregunta.topicTag',
                foreignField: '_id',
                as:           'tema',
            },
        },
        { $unwind: '$tema' },
        { $match: filtroTema },

        { $sort: { falladaEn: -1 } },
        {
            $project: {
                _id:            0,
                questionId:     '$_id',
                tipo:           '$pregunta.tipo',
                topicId:        '$tema._id',
                topicTag:       '$tema.topicTag',
                topicLabel:     '$tema.label',
                moduleTag:      '$tema.moduleTag',
                moduleTagLabel: '$tema.moduleTagLabel',
                cursoTag:       '$tema.cursoTag',
                falladaEn:      1,
            },
        },
    ]);
};

/**
 * Agrupa las pendientes por módulo para la tarjeta "Tienes N por repasar".
 * Mantiene el orden de aparición (el módulo con el fallo más reciente primero).
 */
const resumirPorModulo = (pendientes) => {
    const porModulo = new Map();
    for (const p of pendientes) {
        const clave = `${p.cursoTag}::${p.moduleTag}`;
        if (!porModulo.has(clave)) {
            porModulo.set(clave, {
                cursoTag:       p.cursoTag,
                moduleTag:      p.moduleTag,
                moduleTagLabel: p.moduleTagLabel,
                total:          0,
            });
        }
        porModulo.get(clave).total++;
    }
    return [...porModulo.values()];
};

module.exports = {
    cursosConModoEstudio,
    pendientesDeRepaso,
    resumirPorModulo,
};
