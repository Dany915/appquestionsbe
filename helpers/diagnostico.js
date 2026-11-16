/**
 * Diagnóstico de un módulo: unas pocas preguntas de cada tema y de cada nivel
 * para decirle al usuario qué domina y por dónde empezar a estudiar.
 *
 * Aquí solo está la parte pura (qué pedir y cómo leer el resultado), para
 * poder probarla sin base de datos. La consulta vive en controllers/estudio.js.
 */

// Niveles que mide el diagnóstico. "genio" queda fuera: es del plan Pro y el
// diagnóstico es igual para todos.
const NIVELES_DIAGNOSTICO = ['curioso', 'analitico', 'estratega'];

// Preguntas que se buscan cuando el módulo tiene pocos temas
const OBJETIVO_PREGUNTAS = 12;

// Máximo de preguntas aunque el módulo tenga muchos temas
const MAX_PREGUNTAS = 20;

// Acierto mínimo en un nivel para darlo por superado
const UMBRAL_DOMINIO = 0.7;

// Nombres visibles de los niveles, para el mensaje
const ETIQUETA_NIVEL = { curioso: 'Curioso', analitico: 'Analítico', estratega: 'Estratega' };

/**
 * Qué preguntas pedir: lista de { tema, nivel, cantidad } donde `tema` es el
 * índice del tema dentro del módulo.
 *
 *   - Pocos temas: todas las combinaciones tema × nivel, repartiendo unas 12
 *     preguntas (1 tema → 4 por nivel, 2 temas → 2, 4 temas → 1).
 *   - Más de 5 temas: 2 por tema, rotando los niveles para que entre todos
 *     se cubran los tres.
 *   - Más de 10 temas: 1 por tema hasta MAX_PREGUNTAS.
 */
const planDiagnostico = (nTemas) => {
    if (!Number.isInteger(nTemas) || nTemas <= 0) return [];

    const N = NIVELES_DIAGNOSTICO;
    const celdas = nTemas * N.length;
    const plan = [];

    if (celdas <= 15) {
        const porCelda = Math.min(4, Math.max(1, Math.floor(OBJETIVO_PREGUNTAS / celdas)));
        for (let tema = 0; tema < nTemas; tema++) {
            for (const nivel of N) plan.push({ tema, nivel, cantidad: porCelda });
        }
        return plan;
    }

    if (nTemas <= MAX_PREGUNTAS / 2) {
        for (let tema = 0; tema < nTemas; tema++) {
            plan.push({ tema, nivel: N[tema % N.length], cantidad: 1 });
            plan.push({ tema, nivel: N[(tema + 1) % N.length], cantidad: 1 });
        }
        return plan;
    }

    for (let tema = 0; tema < Math.min(nTemas, MAX_PREGUNTAS); tema++) {
        plan.push({ tema, nivel: N[tema % N.length], cantidad: 1 });
    }
    return plan;
};

const porcentaje = (c, t) => (t === 0 ? 0 : Math.round((c / t) * 100));

/**
 * Lee las respuestas y arma el resultado.
 *
 * temas:      [{ topicId, topicTag, label }] en el orden del módulo
 * respuestas: [{ topicTag (id del tema), nivel, isCorrect }]
 *
 * Por tema, el nivel sugerido es el primero (de fácil a difícil) en el que
 * acertó menos del 70 %. Si los supera todos, el tema está dominado.
 */
const resumenDiagnostico = ({ temas, respuestas }) => {
    const filas = temas.map((t) => {
        const propias = respuestas.filter((r) => String(r.topicTag) === String(t.topicId));

        const niveles = NIVELES_DIAGNOSTICO.map((nivel) => {
            const delNivel = propias.filter((r) => r.nivel === nivel);
            const correctas = delNivel.filter((r) => r.isCorrect).length;
            return { nivel, correctas, total: delNivel.length };
        });

        const correctas = propias.filter((r) => r.isCorrect).length;
        const total     = propias.length;
        const flojo     = niveles.find((n) => n.total > 0 && n.correctas / n.total < UMBRAL_DOMINIO);

        // Sin respuestas de este tema no se puede decir nada: se empieza por
        // lo básico, pero no se marca como dominado.
        const sinDatos = total === 0;
        const dominado = !sinDatos && !flojo;

        return {
            topicId:       String(t.topicId),
            topicTag:      t.topicTag,
            label:         t.label,
            correctas,
            total,
            porcentaje:    porcentaje(correctas, total),
            niveles,
            dominado,
            sinDatos,
            // null = dominado: puede ponerse a prueba en modo examen
            nivelSugerido: dominado ? null : (flojo?.nivel || NIVELES_DIAGNOSTICO[0]),
        };
    });

    const correctas = filas.reduce((acc, f) => acc + f.correctas, 0);
    const total     = filas.reduce((acc, f) => acc + f.total, 0);

    // Por dónde empezar: el primer tema (orden pedagógico del módulo) que no
    // domina, al nivel sugerido para ese tema.
    const empezar = filas.find((f) => !f.dominado) || null;
    const todoDominado = filas.length > 0 && !empezar;

    let mensaje;
    if (todoDominado) {
        mensaje = 'Dominas este módulo. Ponte a prueba en modo examen.';
    } else if (empezar) {
        const nivel = ETIQUETA_NIVEL[empezar.nivelSugerido];
        mensaje = `Empieza por "${empezar.label}" en modo estudio, nivel ${nivel}.`;
    } else {
        mensaje = 'No hay temas para diagnosticar en este módulo.';
    }

    return {
        correctas,
        total,
        porcentaje: porcentaje(correctas, total),
        temas: filas,
        temaSugerido:  empezar ? empezar.topicTag : null,
        nivelSugerido: empezar ? empezar.nivelSugerido : null,
        todoDominado,
        mensaje,
    };
};

module.exports = {
    NIVELES_DIAGNOSTICO,
    UMBRAL_DOMINIO,
    planDiagnostico,
    resumenDiagnostico,
};
