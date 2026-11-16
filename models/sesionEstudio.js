const { Schema, model } = require('mongoose');

/**
 * Sesión de estudio, repaso o diagnóstico en curso.
 *
 * En modo estudio la app ve la respuesta correcta justo después de responder,
 * así que el servidor tiene que fijar la primera respuesta ANTES de revelarla:
 * si no, bastaría con preguntar, ver la solución y declarar un acierto. Por
 * eso cada respuesta se registra aquí una sola vez (POST .../responder) y al
 * terminar el intento se arma con lo guardado, no con lo que mande la app.
 *
 * Es temporal: al finalizar se crea el Attempt de siempre y las sesiones se
 * borran solas a las 24 h (índice TTL), estén terminadas o abandonadas.
 */

// Horas que vive una sesión antes de que Mongo la borre
const HORAS_VIDA = 24;

const RespuestaSchema = new Schema(
    {
        questionId:    { type: Schema.Types.ObjectId, ref: 'Question', required: true },
        selectedIndex: { type: Number, required: true },
        correctIndex:  { type: Number, required: true },
        isCorrect:     { type: Boolean, required: true },
        topicTag:      { type: Schema.Types.ObjectId, ref: 'Topic' },
        difficulty:    { type: Number, default: 1 },
        // Nivel de la pregunta según su tipo; lo usa el resumen del diagnóstico
        nivel:         { type: String, default: null },
    },
    { _id: false }
);

const SesionEstudioSchema = new Schema(
    {
        userId: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            required: true,
            index: true,
        },

        // estudio · repaso · diagnostico (ver models/attempt.js)
        modo: {
            type: String,
            enum: ['estudio', 'repaso', 'diagnostico'],
            required: true,
        },

        cursoTag:  { type: String, default: null },
        // Nivel pedido, o "mixto" en repaso y diagnóstico
        nivel:     { type: String, default: 'curioso' },
        moduleTag: { type: String, default: '' },
        topicTags: { type: [String], default: [] },

        // Preguntas entregadas, en el orden en que se mostraron
        preguntas: {
            type: [{
                _id:        false,
                questionId: { type: Schema.Types.ObjectId, ref: 'Question', required: true },
                nivel:      { type: String, default: null },
            }],
            default: [],
        },

        // Primera respuesta a cada pregunta. No se puede cambiar.
        respuestas: {
            type: [RespuestaSchema],
            default: [],
        },

        finalizada: { type: Boolean, default: false },
        attemptId:  { type: Schema.Types.ObjectId, ref: 'Attempt', default: null },

        createdAt: {
            type: Date,
            default: Date.now,
            expires: HORAS_VIDA * 60 * 60,
        },
    }
);

module.exports = model('SesionEstudio', SesionEstudioSchema, 'sesionesestudio');
