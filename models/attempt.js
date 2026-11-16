const { Schema, model } = require('mongoose');

const AttemptSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },

    // Cómo se respondió:
    //   examen      → quiz clásico, la solución se ve al final (default:
    //                 todos los intentos anteriores a la Fase 1 lo son)
    //   estudio     → la solución y la explicación se ven en cada pregunta
    //   repaso      → estudio con las preguntas que el usuario falló
    //   diagnostico → mide qué sabe de un módulo antes de estudiarlo
    // Ver helpers/intento.js y controllers/estudio.js.
    modo: {
      type: String,
      enum: ['examen', 'estudio', 'repaso', 'diagnostico'],
      default: 'examen',
    },

    // Nivel de dificultad solicitado por el usuario al generar el quiz.
    // "mixto" = diagnóstico o repaso, que mezclan niveles; las estadísticas
    // por nivel no lo cuentan.
    nivel: {
      type: String,
      enum: ['curioso', 'analitico', 'estratega', 'genio', 'mixto'],
      default: 'curioso',
      index: true,
    },

    moduleTag: {
      type: String,
      default: '',
      trim: true,
      index: true,
    },

    // topicTag strings usados al generar el quiz (ej: ["mod_1_ley_1105"])
    topicTags: {
      type: [String],
      default: [],
      index: true,
    },

    // Tiempo que tardó el usuario en completar el quiz (en segundos)
    timeTakenSecs: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Resumen del resultado
    totalAnswered: { type: Number, required: true },
    totalGraded:   { type: Number, required: true },
    correct:       { type: Number, required: true },
    scorePercent:  { type: Number, required: true },

    // Dificultad numérica promedio de las preguntas del quiz (1-4)
    difficultySum: { type: Number, default: 0 },
    difficultyAvg: { type: Number, default: 0 },

    // XP efectivamente otorgada por este intento (ya con límites aplicados)
    // — es la base del ranking semanal de XP
    xpGanada: { type: Number, default: 0 },

    // Detalle por pregunta respondida
    answers: [
      {
        questionId:    { type: Schema.Types.ObjectId, ref: 'Question', required: true },
        selectedIndex: { type: Number, required: true },
        correctIndex:  { type: Number, required: true },
        isCorrect:     { type: Boolean, required: true },
        topicTag:      { type: Schema.Types.ObjectId, ref: 'Topic' },
        difficulty:    { type: Number, default: 1 },
      },
    ],
  },
  { timestamps: true }
);

// Índices compuestos para stats de usuario y globales
AttemptSchema.index({ userId: 1, createdAt: -1 });
AttemptSchema.index({ userId: 1, nivel: 1, createdAt: -1 });
AttemptSchema.index({ createdAt: -1, xpGanada: -1 });  // ranking semanal de XP

module.exports = model('Attempt', AttemptSchema);
