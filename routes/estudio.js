const { Router } = require('express');
const { body, param, query } = require('express-validator');
const { validarCampos } = require('../middlewares/validar-campos');
const { validarJWT }    = require('../middlewares/validar-jwt');
const {
    crearSesionEstudio,
    crearSesionRepaso,
    resumenRepaso,
    crearSesionDiagnostico,
    responder,
    finalizar,
} = require('../controllers/estudio');

/**
 * Modo estudio, repaso de falladas y diagnóstico de módulo.
 * Todo requiere sesión iniciada. Ver controllers/estudio.js.
 */
const router = Router();

router.use(validarJWT);

const sesionIdValido = param('sesionId').isMongoId().withMessage('El "sesionId" no es válido.');

// GET /api/estudio/repaso?cursoTag= — cuántas preguntas hay por repasar
router.get('/repaso', [
    query('cursoTag').optional().isString().withMessage('El parámetro "cursoTag" debe ser un texto.'),
    validarCampos,
], resumenRepaso);

// POST /api/estudio/repaso — sesión con las preguntas falladas
router.post('/repaso', [
    body('cursoTag').optional().isString().withMessage('El campo "cursoTag" debe ser un texto.'),
    body('moduleTag').optional().isString().withMessage('El campo "moduleTag" debe ser un texto.'),
    validarCampos,
], crearSesionRepaso);

// POST /api/estudio/diagnostico — diagnóstico de un módulo
router.post('/diagnostico', [
    body('moduleTag').isString().notEmpty().withMessage('El campo "moduleTag" es requerido.'),
    body('cursoTag').optional().isString().withMessage('El campo "cursoTag" debe ser un texto.'),
    validarCampos,
], crearSesionDiagnostico);

// POST /api/estudio — sesión de modo estudio
router.post('/', [
    body('cursoTag').optional().isString().withMessage('El campo "cursoTag" debe ser un texto.'),
    body('moduleTag').optional().isString().withMessage('El campo "moduleTag" debe ser un texto.'),
    body('nivel').optional().isString().withMessage('El campo "nivel" debe ser un texto.'),
    validarCampos,
], crearSesionEstudio);

// POST /api/estudio/:sesionId/responder — fija la respuesta a una pregunta
router.post('/:sesionId/responder', [sesionIdValido, validarCampos], responder);

// POST /api/estudio/:sesionId/finalizar — cierra la sesión y da la XP
router.post('/:sesionId/finalizar', [sesionIdValido, validarCampos], finalizar);

module.exports = router;
