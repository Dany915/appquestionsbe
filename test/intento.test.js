// npm test
// Cierre de intentos (helpers/intento.js): lo usan el quiz clásico y el modo
// estudio. Modelos y logros simulados: no toca la base de datos.
const test   = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

// Stubs antes de cargar intento.js, que desestructura al hacer require
const leveling     = require('../helpers/leveling');
const frameRewards = require('../helpers/frameRewards');
const logros       = require('../helpers/logros');

let otorgados = [];
let fallarXp = false;
leveling.otorgarXp = async (userId, xp, opciones) => {
    if (fallarXp) throw new Error('BD caída');
    otorgados.push({ xp, opciones });
    return {
        xpAplicada: xp, limiteDiarioAlcanzado: false, limiteIntentosAlcanzado: false,
        intentosConXpRestantes: 4, plan: 'free', nivelAntes: 1, nivelDespues: 1,
        subioNivel: false, rangoAntes: 'Novato', rangoDespues: 'Novato', subioRango: false,
        progreso: { nivel: 1 },
    };
};
frameRewards.evaluarMarcosRacha      = async () => [];
frameRewards.evaluarMarcosPrimerQuiz = async () => [];
frameRewards.evaluarMarcosQuizzes    = async () => [];
logros.evaluarLogrosAcumulados       = async () => ({ avatars: [], marcos: [] });

const Attempt = require('../models/attempt');
const User    = require('../models/user');
const { cerrarIntento } = require('../helpers/intento');

const USER = new mongoose.Types.ObjectId();

const respuestas = (aciertos, total, difficulty = 3) =>
    Array.from({ length: total }, (_, i) => ({
        questionId: new mongoose.Types.ObjectId(),
        selectedIndex: 0,
        correctIndex: i < aciertos ? 0 : 1,
        isCorrect: i < aciertos,
        topicTag: new mongoose.Types.ObjectId(),
        difficulty,
    }));

const preparar = (t) => {
    otorgados = [];
    const creados = [];
    t.mock.method(Attempt, 'create', async (doc) => { creados.push(doc); return { _id: 'a1', ...doc }; });
    // actualizarRacha: usuario sin intentos previos
    t.mock.method(User, 'findById', async () => ({ _id: USER, currentStreak: 0, maxStreak: 0, lastAttemptDate: null, utcOffsetMin: -300 }));
    t.mock.method(User, 'findByIdAndUpdate', async () => ({}));
    return creados;
};

test('examen: misma forma de respuesta que tenía /api/quiz/calificar', async (t) => {
    preparar(t);
    const { respuesta } = await cerrarIntento({
        userId: USER, modo: 'examen', nivel: 'curioso', moduleTag: 'm', topicTags: [],
        timeTakenSecs: 125, totalAnswered: 5, respuestasBD: respuestas(4, 5),
    });

    for (const k of ['ok', 'nivel', 'totalAnswered', 'totalGraded', 'correct', 'scorePercent',
        'timeTakenSecs', 'timeTakenFormatted', 'difficultyAvg', 'xp', 'progreso',
        'marcosDesbloqueados', 'avatarsDesbloqueados']) {
        assert.ok(k in respuesta, k);
    }
    assert.equal(respuesta.scorePercent, 80);
    assert.equal(respuesta.timeTakenFormatted, '2:05');
    assert.equal(respuesta.difficultyAvg, 3);
});

test('examen: aplica la puerta del 40 % y gasta intento', async (t) => {
    const creados = preparar(t);
    await cerrarIntento({
        userId: USER, modo: 'examen', nivel: 'curioso', totalAnswered: 5,
        respuestasBD: respuestas(1, 5),
    });
    assert.deepEqual(otorgados, [{ xp: 0, opciones: { usaCupoIntentos: true } }]);
    assert.equal(creados[0].modo, 'examen');
    assert.equal(creados[0].scorePercent, 20);
});

test('examen: con 80 % suma XP completa y bonus', async (t) => {
    preparar(t);
    await cerrarIntento({
        userId: USER, modo: 'examen', nivel: 'curioso', totalAnswered: 5,
        respuestasBD: respuestas(4, 5),
    });
    // 4 × 6 + 10 (completado) + 5 (score alto)
    assert.equal(otorgados[0].xp, 39);
});

test('estudio: mitad de XP, sin puerta y sin gastar intento', async (t) => {
    const creados = preparar(t);
    const { respuesta } = await cerrarIntento({
        userId: USER, modo: 'estudio', nivel: 'curioso', totalAnswered: 5,
        respuestasBD: respuestas(1, 5),
    });
    assert.deepEqual(otorgados, [{ xp: 3, opciones: { usaCupoIntentos: false } }]);
    assert.equal(respuesta.modo, 'estudio');
    assert.equal(respuesta.xp.multiplicadorScore, 0.5);
    assert.equal(creados[0].modo, 'estudio');
    assert.equal(creados[0].xpGanada, 3);
});

test('repaso y diagnóstico usan las reglas de estudio', async (t) => {
    preparar(t);
    for (const modo of ['repaso', 'diagnostico']) {
        await cerrarIntento({
            userId: USER, modo, nivel: 'mixto', totalAnswered: 2, respuestasBD: respuestas(2, 2, 2),
        });
    }
    assert.deepEqual(otorgados.map((o) => [o.xp, o.opciones.usaCupoIntentos]), [[4, false], [4, false]]);
});

test('si la XP falla, el intento igual se guarda con 0 XP', async (t) => {
    const creados = preparar(t);
    fallarXp = true;
    t.after(() => { fallarXp = false; });
    t.mock.method(console, 'error', () => {});

    const { respuesta } = await cerrarIntento({
        userId: USER, modo: 'estudio', nivel: 'curioso', totalAnswered: 1, respuestasBD: respuestas(1, 1),
    });
    assert.equal(creados.length, 1);
    assert.equal(creados[0].xpGanada, 0);
    assert.equal(respuesta.ok, true);
    assert.equal(respuesta.xp, null);
});
