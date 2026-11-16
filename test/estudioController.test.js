// npm test
// Controlador del modo estudio con los modelos simulados (sin base de datos).
// Cubre lo que protege la XP: la primera respuesta es la que vale, una sesión
// solo se finaliza una vez y el modo estudio solo existe en cursos habilitados.
const test   = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

// Los stubs se instalan ANTES de cargar el controlador, que desestructura
// estas funciones al hacer require.
const intento = require('../helpers/intento');
const repaso  = require('../helpers/repaso');

let cierres = [];
intento.cerrarIntento = async (args) => {
    cierres.push(args);
    return {
        attempt: { _id: new mongoose.Types.ObjectId() },
        respuesta: { ok: true, modo: args.modo, nivel: args.nivel, scorePercent: 0, xp: null },
    };
};
let cursosHabilitados = ['sistemas_tecnologia'];
repaso.cursosConModoEstudio = async () => cursosHabilitados;

const SesionEstudio = require('../models/sesionEstudio');
const Question      = require('../models/question');
const Topic         = require('../models/topic');
const estudio       = require('../controllers/estudio');

// ─── Utilidades ────────────────────────────────────────────────────────────────

const oid = () => new mongoose.Types.ObjectId();
const USER = oid();

const fakeRes = () => ({
    code: null,
    body: null,
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; },
});

const llamar = async (handler, { params = {}, body = {}, query = {}, user = {} } = {}) => {
    const res = fakeRes();
    await handler({ params, body, query, uid: String(USER), user: { plan: 'free', ...user } }, res);
    return res;
};

const Q1 = oid();
const Q2 = oid();

const pregunta = (id, correctIndex = 1) => ({
    _id: id, options: ['a', 'b', 'c', 'd'], correctIndex,
    feedback: 'porque sí', difficulty: 2, topicTag: oid(), tipo: 'literal', active: true,
});

const sesionBase = (extra = {}) => ({
    _id: oid(),
    userId: USER,
    modo: 'estudio',
    nivel: 'curioso',
    preguntas: [{ questionId: Q1, nivel: 'curioso' }, { questionId: Q2, nivel: 'curioso' }],
    respuestas: [],
    finalizada: false,
    createdAt: new Date(Date.now() - 60 * 1000),
    topicTags: [],
    ...extra,
});

test.afterEach(() => {
    test.mock.restoreAll();
    cierres = [];
    cursosHabilitados = ['sistemas_tecnologia'];
});

// ─── responder ─────────────────────────────────────────────────────────────────

test('responder: registra la primera respuesta y revela la solución', async (t) => {
    const sesion = sesionBase();
    t.mock.method(SesionEstudio, 'findOne', async () => sesion);
    t.mock.method(Question, 'findById', async () => pregunta(Q1, 1));
    const push = t.mock.method(SesionEstudio, 'findOneAndUpdate', async (filtro, cambio) => ({
        ...sesion, respuestas: [cambio.$push.respuestas],
    }));

    const res = await llamar(estudio.responder, {
        params: { sesionId: String(sesion._id) },
        body: { questionId: String(Q1), selectedIndex: 1 },
    });

    assert.equal(res.code, 200);
    assert.equal(res.body.isCorrect, true);
    assert.equal(res.body.correctIndex, 1);
    assert.equal(res.body.feedback, 'porque sí');
    assert.equal(res.body.yaRespondida, false);
    // El guardado exige que la pregunta no esté ya respondida (atómico)
    const [filtro] = push.mock.calls[0].arguments;
    assert.deepEqual(filtro['respuestas.questionId'], { $ne: Q1 });
    assert.equal(filtro.finalizada, false);
});

test('responder: volver a responder no cambia la primera respuesta', async (t) => {
    const sesion = sesionBase({
        respuestas: [{ questionId: Q1, selectedIndex: 3, correctIndex: 1, isCorrect: false }],
    });
    t.mock.method(SesionEstudio, 'findOne', async () => sesion);
    t.mock.method(Question, 'findById', async () => pregunta(Q1, 1));
    const push = t.mock.method(SesionEstudio, 'findOneAndUpdate', async () => {
        throw new Error('no debería guardar');
    });

    // Ya vio que la correcta es la 1 e intenta "corregir"
    const res = await llamar(estudio.responder, {
        params: { sesionId: String(sesion._id) },
        body: { questionId: String(Q1), selectedIndex: 1 },
    });

    assert.equal(res.code, 200);
    assert.equal(res.body.yaRespondida, true);
    assert.equal(res.body.selectedIndex, 3);
    assert.equal(res.body.isCorrect, false);
    assert.equal(push.mock.callCount(), 0);
});

test('responder: dos respuestas simultáneas → gana la que entró primero', async (t) => {
    const sesion = sesionBase();
    t.mock.method(SesionEstudio, 'findOne', async () => sesion);
    t.mock.method(Question, 'findById', async () => pregunta(Q1, 1));
    // Otra petición la registró justo antes: el guardado atómico no encuentra nada
    t.mock.method(SesionEstudio, 'findOneAndUpdate', async () => null);
    t.mock.method(SesionEstudio, 'findById', async () => ({
        ...sesion,
        respuestas: [{ questionId: Q1, selectedIndex: 0, correctIndex: 1, isCorrect: false }],
    }));

    const res = await llamar(estudio.responder, {
        params: { sesionId: String(sesion._id) },
        body: { questionId: String(Q1), selectedIndex: 1 },
    });

    assert.equal(res.code, 200);
    assert.equal(res.body.yaRespondida, true);
    assert.equal(res.body.selectedIndex, 0);
    assert.equal(res.body.isCorrect, false);
});

test('responder: en diagnóstico no revela la solución', async (t) => {
    const sesion = sesionBase({ modo: 'diagnostico', nivel: 'mixto' });
    t.mock.method(SesionEstudio, 'findOne', async () => sesion);
    t.mock.method(Question, 'findById', async () => pregunta(Q1, 1));
    t.mock.method(SesionEstudio, 'findOneAndUpdate', async (f, cambio) => ({
        ...sesion, respuestas: [cambio.$push.respuestas],
    }));

    const res = await llamar(estudio.responder, {
        params: { sesionId: String(sesion._id) },
        body: { questionId: String(Q1), selectedIndex: 2 },
    });

    assert.equal(res.code, 200);
    assert.equal(res.body.calificada, true);
    assert.equal('correctIndex' in res.body, false);
    assert.equal('isCorrect' in res.body, false);
    assert.equal('feedback' in res.body, false);
});

test('responder: una pregunta que no es de la sesión se rechaza', async (t) => {
    t.mock.method(SesionEstudio, 'findOne', async () => sesionBase());
    const res = await llamar(estudio.responder, {
        params: { sesionId: String(oid()) },
        body: { questionId: String(oid()), selectedIndex: 0 },
    });
    assert.equal(res.code, 400);
});

test('responder: sesión de otro usuario o expirada → 404', async (t) => {
    const busqueda = t.mock.method(SesionEstudio, 'findOne', async () => null);
    const res = await llamar(estudio.responder, {
        params: { sesionId: String(oid()) },
        body: { questionId: String(Q1), selectedIndex: 0 },
    });
    assert.equal(res.code, 404);
    // Siempre se busca por el usuario del token
    assert.equal(busqueda.mock.calls[0].arguments[0].userId, String(USER));
});

test('responder: índice fuera de rango → 400 sin guardar', async (t) => {
    t.mock.method(SesionEstudio, 'findOne', async () => sesionBase());
    t.mock.method(Question, 'findById', async () => pregunta(Q1, 1));
    const push = t.mock.method(SesionEstudio, 'findOneAndUpdate', async () => null);
    const res = await llamar(estudio.responder, {
        params: { sesionId: String(oid()) },
        body: { questionId: String(Q1), selectedIndex: 7 },
    });
    assert.equal(res.code, 400);
    assert.equal(push.mock.callCount(), 0);
});

// ─── finalizar ─────────────────────────────────────────────────────────────────

const respuestaGuardada = (questionId, isCorrect) => ({
    questionId, selectedIndex: 0, correctIndex: isCorrect ? 0 : 1, isCorrect,
    topicTag: oid(), difficulty: 2, nivel: 'curioso',
});

test('finalizar: sin respuestas no se puede terminar', async (t) => {
    t.mock.method(SesionEstudio, 'findOne', async () => sesionBase());
    const res = await llamar(estudio.finalizar, { params: { sesionId: String(oid()) } });
    assert.equal(res.code, 400);
    assert.equal(cierres.length, 0);
});

test('finalizar: si otra petición ya la cerró, no da XP otra vez', async (t) => {
    t.mock.method(SesionEstudio, 'findOne', async () =>
        sesionBase({ respuestas: [respuestaGuardada(Q1, true)] }));
    t.mock.method(SesionEstudio, 'findOneAndUpdate', async () => null);

    const res = await llamar(estudio.finalizar, { params: { sesionId: String(oid()) } });

    assert.equal(res.code, 409);
    assert.equal(cierres.length, 0);
});

test('finalizar: arma el intento con lo registrado y limita el tiempo', async (t) => {
    const guardadas = [respuestaGuardada(Q1, true), respuestaGuardada(Q2, false)];
    const sesion = sesionBase({
        respuestas: guardadas,
        // Sesión abierta hace 2 h: no puede sumar 2 h de práctica por 2 respuestas
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    });
    t.mock.method(SesionEstudio, 'findOne', async () => sesion);
    t.mock.method(SesionEstudio, 'findOneAndUpdate', async () => ({ ...sesion, finalizada: true }));
    t.mock.method(SesionEstudio, 'updateOne', async () => ({}));
    t.mock.method(Question, 'find', async () => [
        { _id: Q1, text: 'P1', feedback: 'F1' },
        { _id: Q2, text: 'P2', feedback: 'F2' },
    ]);

    const res = await llamar(estudio.finalizar, {
        params: { sesionId: String(sesion._id) },
        body: { timeTakenSecs: 99999 },
    });

    assert.equal(res.code, 200);
    assert.equal(cierres.length, 1);
    const [args] = cierres;
    assert.equal(args.modo, 'estudio');
    assert.equal(args.respuestasBD.length, 2);
    assert.equal(args.timeTakenSecs, 600); // 2 respuestas × 300 s
    assert.deepEqual(res.body.results.map((r) => r.text), ['P1', 'P2']);
    assert.equal(res.body.results[1].isCorrect, false);
});

test('finalizar: diagnóstico devuelve el resumen por tema', async (t) => {
    const temaId = oid();
    const guardadas = [{ ...respuestaGuardada(Q1, true), topicTag: temaId }];
    const sesion = sesionBase({
        modo: 'diagnostico', nivel: 'mixto', respuestas: guardadas, topicTags: ['preparar'],
    });
    t.mock.method(SesionEstudio, 'findOne', async () => sesion);
    t.mock.method(SesionEstudio, 'findOneAndUpdate', async () => ({ ...sesion, finalizada: true }));
    t.mock.method(SesionEstudio, 'updateOne', async () => ({}));
    t.mock.method(Question, 'find', async () => [{ _id: Q1, text: 'P1', feedback: 'F1' }]);
    t.mock.method(Topic, 'find', () => ({
        sort: async () => [{ _id: temaId, topicTag: 'preparar', label: 'Preparar' }],
    }));

    const res = await llamar(estudio.finalizar, { params: { sesionId: String(sesion._id) } });

    assert.equal(res.code, 200);
    assert.equal(res.body.diagnostico.temas[0].topicTag, 'preparar');
    assert.equal(res.body.diagnostico.todoDominado, true);
});

// ─── Crear sesiones ────────────────────────────────────────────────────────────

const temasDe = (cursoTag) => ({
    sort: async () => [{ _id: oid(), topicTag: 'sena_mod_1_x', label: 'X', cursoTag, moduleTag: 'modulo_1' }],
});

test('estudio: un curso sin modoEstudio no tiene sesiones', async (t) => {
    t.mock.method(Topic, 'find', () => temasDe('sena'));
    const crear = t.mock.method(SesionEstudio, 'create', async () => ({ _id: oid() }));

    const res = await llamar(estudio.crearSesionEstudio, { body: { moduleTag: 'modulo_1' } });

    assert.equal(res.code, 403);
    assert.equal(res.body.modoEstudioNoDisponible, true);
    assert.equal(crear.mock.callCount(), 0);
});

test('estudio: genio y más de 20 preguntas siguen siendo del plan Pro', async () => {
    const genio = await llamar(estudio.crearSesionEstudio, { body: { moduleTag: 'm', nivel: 'genio' } });
    assert.equal(genio.code, 403);
    assert.equal(genio.body.upgradeRequired, true);

    const largo = await llamar(estudio.crearSesionEstudio, { body: { moduleTag: 'm', count: 30 } });
    assert.equal(largo.code, 403);
    assert.equal(largo.body.upgradeRequired, true);
});

test('repaso: un curso sin modoEstudio no tiene repaso', async () => {
    const res = await llamar(estudio.crearSesionRepaso, { body: { cursoTag: 'sena' } });
    assert.equal(res.code, 403);
});

test('repaso: el resumen de un curso sin modoEstudio sale vacío', async () => {
    const res = await llamar(estudio.resumenRepaso, { user: { cursoActivo: 'sena' } });
    assert.equal(res.code, 200);
    assert.equal(res.body.disponible, false);
    assert.equal(res.body.total, 0);
});
