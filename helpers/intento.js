const Attempt = require('../models/attempt');
const User    = require('../models/user');
const { calcularXpQuiz, calcularXpEstudio, otorgarXp } = require('./leveling');
const { estadoRacha } = require('./racha');
const {
    evaluarMarcosRacha,
    evaluarMarcosPrimerQuiz,
    evaluarMarcosQuizzes,
} = require('./frameRewards');
const { evaluarLogrosAcumulados } = require('./logros');

/**
 * Cierre de un intento ya calificado: XP, guardado, racha y logros.
 *
 * Lo comparten el quiz clásico (POST /api/quiz/calificar) y las sesiones de
 * estudio, repaso y diagnóstico (POST /api/estudio/:id/finalizar). La
 * calificación de cada respuesta la hace quien llama; aquí solo se cierra.
 */

// Modos en los que la respuesta correcta se revela al momento o que miden
// en vez de evaluar: XP de estudio y sin gastar el cupo de intentos del free.
const MODOS_ESTUDIO = new Set(['estudio', 'repaso', 'diagnostico']);

// ─── Racha ─────────────────────────────────────────────────────────────────────

/**
 * Actualiza currentStreak y maxStreak del usuario al guardar un intento.
 * Reglas (los días se cuentan en la zona horaria del usuario):
 *   - Si ya hizo un intento hoy → racha no cambia (ya se contó)
 *   - Si el último intento está dentro de los días de gracia → suma un día
 *   - Si pasaron más días → se reinicia a 1
 * Ver DIAS_GRACIA en helpers/racha.js.
 *
 * Al final evalúa los marcos de racha. Devuelve los recién desbloqueados
 * (array vacío si no hay ninguno).
 */
const actualizarRacha = async (userId) => {
    const user = await User.findById(userId);
    if (!user) return [];

    const { jugoHoy, rachaViva } = estadoRacha(user);

    if (jugoHoy) {
        // Ya hizo un intento hoy: la racha no cambia, pero se revalúan los
        // marcos por si un hito quedó sin otorgar (p. ej. tras un fallo).
        return evaluarMarcosRacha(userId, user.currentStreak);
    }

    const nuevaRacha = rachaViva ? user.currentStreak + 1 : 1;

    await User.findByIdAndUpdate(userId, {
        currentStreak:   nuevaRacha,
        maxStreak:       Math.max(nuevaRacha, user.maxStreak),
        lastAttemptDate: new Date(),
    });

    return evaluarMarcosRacha(userId, nuevaRacha);
};

// ─── Cierre ────────────────────────────────────────────────────────────────────

const formatearTiempo = (secs) => {
    const mins = Math.floor(secs / 60);
    const segs = secs % 60;
    return `${mins}:${String(segs).padStart(2, '0')}`;
};

/**
 * Otorga la XP, guarda el Attempt, actualiza la racha y evalúa logros.
 *
 * respuestasBD: [{ questionId, selectedIndex, correctIndex, isCorrect, topicTag, difficulty }]
 *   (solo las calificadas)
 * totalAnswered: respuestas enviadas, contando las que no se calificaron
 * modo: 'examen' | 'estudio' | 'repaso' | 'diagnostico'
 *
 * Devuelve los campos comunes de la respuesta HTTP (sin `results`, que cada
 * endpoint arma a su manera). Un fallo en la XP o en los logros no tumba el
 * intento: se registra y esos campos llegan vacíos, como ya pasaba en el quiz.
 */
const cerrarIntento = async ({
    userId,
    modo = 'examen',
    nivel,
    moduleTag,
    topicTags,
    timeTakenSecs,
    totalAnswered,
    respuestasBD,
}) => {
    const esEstudio        = MODOS_ESTUDIO.has(modo);
    const totalCalificadas = respuestasBD.length;
    const totalCorrectas   = respuestasBD.filter((r) => r.isCorrect).length;

    const scorePercent = totalCalificadas === 0
        ? 0
        : Math.round((totalCorrectas / totalCalificadas) * 100);

    let difficultySum = 0;
    let difficultyAvg = 0;
    if (totalCalificadas > 0) {
        difficultySum = respuestasBD.reduce((acc, r) => acc + r.difficulty, 0);
        difficultyAvg = difficultySum / totalCalificadas;
    }

    const tiempoSecs = Number.isInteger(timeTakenSecs) && timeTakenSecs >= 0 ? timeTakenSecs : 0;

    // Otorgar XP y calcular progreso de nivel ANTES de guardar el intento,
    // para persistir en él la XP efectivamente ganada (base del ranking semanal).
    // Si falla, el quiz igual se califica — xp y progreso llegan como null.
    let xpInfo       = null;
    let progresoInfo = null;
    let xpAplicada   = 0;

    try {
        const desglose = esEstudio
            ? calcularXpEstudio(respuestasBD)
            : calcularXpQuiz(respuestasBD, scorePercent, totalCalificadas);
        const resultado = await otorgarXp(userId, desglose.total, {
            usaCupoIntentos: !esEstudio,
        });

        if (resultado) {
            xpAplicada = resultado.xpAplicada;

            xpInfo = {
                ganada:   desglose.total,
                aplicada: resultado.xpAplicada,
                desglose: {
                    respuestasCorrectas: desglose.respuestasCorrectas,
                    quizCompletado:      desglose.quizCompletado,
                    scoreAlto:           desglose.scoreAlto,
                    perfecto:            desglose.perfecto,
                },
                multiplicadorScore:      desglose.multiplicadorScore,
                limiteDiarioAlcanzado:   resultado.limiteDiarioAlcanzado,
                limiteIntentosAlcanzado: resultado.limiteIntentosAlcanzado,
                intentosConXpRestantes:  resultado.intentosConXpRestantes,
                plan:                    resultado.plan,
            };

            progresoInfo = {
                ...resultado.progreso,
                subioNivel:    resultado.subioNivel,
                nivelAnterior: resultado.nivelAntes,
                subioRango:    resultado.subioRango,
                rangoAnterior: resultado.rangoAntes,
            };
        }
    } catch (err) {
        console.error('Error otorgando XP:', err);
    }

    const attempt = await Attempt.create({
        userId,
        modo,
        nivel,
        moduleTag:     typeof moduleTag === 'string' ? moduleTag.trim() : '',
        topicTags:     Array.isArray(topicTags)
                           ? topicTags.map(t => String(t).trim()).filter(Boolean)
                           : [],
        timeTakenSecs: tiempoSecs,
        totalAnswered,
        totalGraded:   totalCalificadas,
        correct:       totalCorrectas,
        scorePercent,
        difficultySum,
        difficultyAvg: Number(difficultyAvg.toFixed(2)),
        xpGanada:      xpAplicada,
        answers:       respuestasBD,
    });

    // Actualizar racha y evaluar los marcos que otorga este intento.
    // Un fallo aquí no debe tumbar la calificación: se registra y se sigue.
    let marcosDesbloqueados  = [];
    let avatarsDesbloqueados = [];
    try {
        const porRacha = await actualizarRacha(userId) || [];
        // "Primer quiz superado de un nivel" no aplica a intentos que mezclan
        // niveles (evaluarMarcosPrimerQuiz ignora los niveles que no conoce).
        const porPrimerQuiz = await evaluarMarcosPrimerQuiz(userId, nivel, scorePercent);
        const porQuizzes = await evaluarMarcosQuizzes(userId, {
            scorePercent,
            totalGraded: totalCalificadas,
            nivel,
        });
        // Avatares y marcos de dedicación: miran el historial completo, así
        // que también entregan lo que el usuario ya tenía ganado de antes.
        const acumulados = await evaluarLogrosAcumulados(userId);

        marcosDesbloqueados  = [...porRacha, ...porPrimerQuiz, ...porQuizzes, ...acumulados.marcos];
        avatarsDesbloqueados = acumulados.avatars;
    } catch (err) {
        console.error('Error evaluando logros:', err);
    }

    return {
        attempt,
        respuesta: {
            ok:                 true,
            modo,
            nivel,
            totalAnswered,
            totalGraded:        totalCalificadas,
            correct:            totalCorrectas,
            scorePercent,
            timeTakenSecs:      tiempoSecs,
            timeTakenFormatted: formatearTiempo(tiempoSecs),
            difficultyAvg:      Number(difficultyAvg.toFixed(2)),
            xp:                 xpInfo,
            progreso:           progresoInfo,
            // Marcos recién desbloqueados con este intento (para celebrarlos)
            marcosDesbloqueados,
            avatarsDesbloqueados,
        },
    };
};

module.exports = {
    MODOS_ESTUDIO,
    actualizarRacha,
    cerrarIntento,
};
