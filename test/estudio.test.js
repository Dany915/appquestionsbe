// npm test
// Partes puras del modo estudio: XP, video de YouTube y diagnóstico.
const test   = require('node:test');
const assert = require('node:assert/strict');

const { calcularXpEstudio, calcularXpQuiz } = require('../helpers/leveling');
const { normalizarVideoYoutube } = require('../helpers/youtube');
const { planDiagnostico, resumenDiagnostico } = require('../helpers/diagnostico');
const { nivelDeTipo } = require('../helpers/quizPreguntas');

// ─── XP de estudio ─────────────────────────────────────────────────────────────

const resp = (isCorrect, difficulty) => ({ isCorrect, difficulty });

test('estudio: cada acierto vale la mitad de su XP normal', () => {
    // 3 + 4 + 6 + 8 = 21 → la mitad, redondeada
    const r = calcularXpEstudio([resp(true, 1), resp(true, 2), resp(true, 3), resp(true, 4)]);
    assert.equal(r.total, 11);
    assert.equal(r.respuestasCorrectas, 11);
    assert.equal(r.multiplicadorScore, 0.5);
});

test('estudio: sin bonus aunque el puntaje sea perfecto', () => {
    const diez = Array.from({ length: 10 }, () => resp(true, 2));
    const r = calcularXpEstudio(diez);
    assert.equal(r.quizCompletado, 0);
    assert.equal(r.scoreAlto, 0);
    assert.equal(r.perfecto, 0);
    assert.equal(r.total, 20); // 10 × 4 / 2
});

test('estudio: fallar mucho no deja en cero lo que sí acertó', () => {
    // 1 de 5 (20 %): el examen da 0 XP, el estudio da lo acertado
    const respuestas = [resp(true, 3), resp(false, 1), resp(false, 1), resp(false, 1), resp(false, 1)];
    assert.equal(calcularXpQuiz(respuestas, 20, 5).total, 0);
    assert.equal(calcularXpEstudio(respuestas).total, 3);
});

test('estudio: dificultad desconocida cuenta como la más baja', () => {
    assert.equal(calcularXpEstudio([resp(true, 9)]).total, 2); // 3 / 2 redondeado
});

// ─── Video de YouTube ──────────────────────────────────────────────────────────

const CANON = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

test('youtube: acepta las formas habituales de compartir un video', () => {
    for (const url of [
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
        'https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ',
        'https://youtu.be/dQw4w9WgXcQ',
        'https://youtu.be/dQw4w9WgXcQ?si=abc123',
        'https://www.youtube.com/shorts/dQw4w9WgXcQ',
        'https://www.youtube.com/embed/dQw4w9WgXcQ',
        'https://www.youtube.com/live/dQw4w9WgXcQ?feature=share',
        '  https://youtu.be/dQw4w9WgXcQ  ',
    ]) {
        assert.equal(normalizarVideoYoutube(url), CANON, url);
    }
});

test('youtube: rechaza lo que no es un video de YouTube', () => {
    for (const url of [
        '',
        'dQw4w9WgXcQ',
        'https://www.youtube.com/',
        'https://www.youtube.com/@QLearning',
        'https://www.youtube.com/watch?v=corto',
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ<script>',
        'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
        'https://evil.com/?u=https://youtu.be/dQw4w9WgXcQ',
        'javascript:alert(1)',
        'ftp://youtu.be/dQw4w9WgXcQ',
        null,
        42,
    ]) {
        assert.equal(normalizarVideoYoutube(url), null, String(url));
    }
});

// ─── Plan del diagnóstico ──────────────────────────────────────────────────────

const totalDe = (plan) => plan.reduce((acc, c) => acc + c.cantidad, 0);
const nivelesDe = (plan) => new Set(plan.map((c) => c.nivel));

test('diagnóstico: Mantenimiento (2 temas) pide 2 por tema y nivel = 12', () => {
    const plan = planDiagnostico(2);
    assert.equal(plan.length, 6);
    assert.ok(plan.every((c) => c.cantidad === 2));
    assert.equal(totalDe(plan), 12);
    assert.deepEqual([...nivelesDe(plan)], ['curioso', 'analitico', 'estratega']);
});

test('diagnóstico: el total se mantiene corto con cualquier número de temas', () => {
    for (let n = 1; n <= 30; n++) {
        const total = totalDe(planDiagnostico(n));
        assert.ok(total >= 9 && total <= 20, `${n} temas → ${total} preguntas`);
    }
});

test('diagnóstico: con muchos temas, todos entran y se cubren los tres niveles', () => {
    const plan = planDiagnostico(8);
    assert.equal(new Set(plan.map((c) => c.tema)).size, 8);
    assert.equal(nivelesDe(plan).size, 3);
});

test('diagnóstico: nunca pide preguntas de genio', () => {
    for (let n = 1; n <= 25; n++) {
        assert.ok(!nivelesDe(planDiagnostico(n)).has('genio'));
    }
});

test('diagnóstico: sin temas no hay plan', () => {
    assert.deepEqual(planDiagnostico(0), []);
});

// ─── Resumen del diagnóstico ───────────────────────────────────────────────────

const TEMAS = [
    { topicId: 'a', topicTag: 'preparar', label: 'Preparar el mantenimiento' },
    { topicId: 'b', topicTag: 'ejecutar', label: 'Ejecución del mantenimiento' },
];
const r = (topicTag, nivel, isCorrect) => ({ topicTag, nivel, isCorrect });

test('resumen: sugiere el primer nivel donde acierta menos del 70 %', () => {
    const res = resumenDiagnostico({
        temas: TEMAS,
        respuestas: [
            r('a', 'curioso', true),   r('a', 'curioso', true),
            r('a', 'analitico', true), r('a', 'analitico', false),
            r('a', 'estratega', false), r('a', 'estratega', false),
            r('b', 'curioso', false),  r('b', 'curioso', true),
        ],
    });
    const [a, b] = res.temas;
    assert.equal(a.nivelSugerido, 'analitico');
    assert.equal(a.dominado, false);
    assert.equal(b.nivelSugerido, 'curioso');
    // Se empieza por el primer tema del módulo que no domina
    assert.equal(res.temaSugerido, 'preparar');
    assert.equal(res.nivelSugerido, 'analitico');
    assert.match(res.mensaje, /Preparar el mantenimiento.*Analítico/);
});

test('resumen: un tema superado en todos sus niveles queda dominado', () => {
    const res = resumenDiagnostico({
        temas: TEMAS,
        respuestas: [
            r('a', 'curioso', true), r('a', 'analitico', true), r('a', 'estratega', true),
            r('b', 'curioso', false),
        ],
    });
    assert.equal(res.temas[0].dominado, true);
    assert.equal(res.temas[0].nivelSugerido, null);
    assert.equal(res.temaSugerido, 'ejecutar');
    assert.equal(res.todoDominado, false);
});

test('resumen: todo superado → a modo examen', () => {
    const res = resumenDiagnostico({
        temas: TEMAS,
        respuestas: [r('a', 'curioso', true), r('b', 'estratega', true)],
    });
    assert.equal(res.todoDominado, true);
    assert.equal(res.temaSugerido, null);
    assert.equal(res.porcentaje, 100);
    assert.match(res.mensaje, /modo examen/);
});

test('resumen: un tema sin respuestas no cuenta como dominado', () => {
    const res = resumenDiagnostico({ temas: TEMAS, respuestas: [r('a', 'curioso', true)] });
    assert.equal(res.temas[1].sinDatos, true);
    assert.equal(res.temas[1].dominado, false);
    assert.equal(res.temas[1].nivelSugerido, 'curioso');
});

test('resumen: compara ids de tema aunque lleguen como ObjectId', () => {
    const id = { toString: () => 'a' };
    const res = resumenDiagnostico({
        temas: [{ topicId: id, topicTag: 'preparar', label: 'Preparar' }],
        respuestas: [r(id, 'curioso', true)],
    });
    assert.equal(res.temas[0].total, 1);
});

// ─── Nivel de una pregunta ─────────────────────────────────────────────────────

test('nivel de tipo: mejor_respuesta cuenta como estratega', () => {
    assert.equal(nivelDeTipo('literal'), 'curioso');
    assert.equal(nivelDeTipo('aplicacion'), 'analitico');
    assert.equal(nivelDeTipo('mejor_respuesta'), 'estratega');
    assert.equal(nivelDeTipo('sintesis'), 'genio');
    assert.equal(nivelDeTipo('otro'), null);
});
