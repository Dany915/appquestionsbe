const User        = require('../models/user');
const WeeklyClose = require('../models/weeklyClose');
const { otorgarMarcos }    = require('./frames');
const { marcosPorRanking } = require('./frameRewards');
const { nombrePublico }    = require('./displayName');
const { filasSemana }      = require('./rankingSemanal');
const { generarResultados } = require('./resultadoSemanal');
const { idSemanaDe, idSemanaAnterior } = require('./semana');

/** Cuántos usuarios del top se premian como máximo. */
const TOP_PREMIADO = 10;

/**
 * Cierra una semana concreta y reparte los marcos del ranking.
 *
 * `inicioSemana` es el id de la semana (ver `semana.js`), no el instante en
 * el que abre: la ventana real de intentos la da `ventanaSemana`.
 *
 * Concurrencia: el índice único de `inicioSemana` hace de cerrojo. Si dos
 * peticiones intentan cerrar la misma semana a la vez, solo una consigue crear
 * el documento; la otra recibe un error de clave duplicada y se retira sin
 * premiar. Así es imposible entregar los premios dos veces.
 *
 * @returns {Promise<boolean>} true si esta llamada fue la que cerró la semana
 */
const cerrarSemana = async (inicioSemana) => {
    let cierre;
    try {
        // Intento de tomar el cerrojo. Falla si la semana ya está registrada.
        cierre = await WeeklyClose.create({
            inicioSemana,
            estado: 'procesando',
        });
    } catch (error) {
        if (error?.code === 11000) return false; // otro proceso se adelantó
        throw error;
    }

    // XP de esa semana por usuario, con el mismo orden que ve la app
    const filas = await filasSemana(inicioSemana);

    const snapshot = [];

    for (let i = 0; i < Math.min(TOP_PREMIADO, filas.length); i++) {
        const posicion = i + 1;
        const userId   = filas[i]._id;

        const user = await User.findById(
            userId,
            'username displayName password semanasTop1 rachaTop3 ultimaSemanaTop3 active'
        );
        if (!user || !user.active) continue;

        // ── Contadores históricos ──
        const semanasTop1 = (user.semanasTop1 || 0) + (posicion === 1 ? 1 : 0);

        let rachaTop3 = user.rachaTop3 || 0;
        if (posicion <= 3) {
            // Consecutiva solo si la última vez fue justo la semana anterior
            const anterior = idSemanaAnterior(inicioSemana);
            const ultima = user.ultimaSemanaTop3
                ? new Date(user.ultimaSemanaTop3).getTime()
                : null;
            rachaTop3 = ultima === anterior.getTime() ? rachaTop3 + 1 : 1;
        } else {
            rachaTop3 = 0; // salió del top 3: se corta la racha
        }

        await User.findByIdAndUpdate(userId, {
            semanasTop1,
            rachaTop3,
            ...(posicion <= 3 && { ultimaSemanaTop3: inicioSemana }),
        });

        // ── Marcos ──
        const marcos = marcosPorRanking({ posicion, semanasTop1, rachaTop3 });
        if (marcos.length > 0) await otorgarMarcos(userId, marcos);

        snapshot.push({
            userId,
            username: user.username,
            displayName: nombrePublico(user),
            position: posicion,
            xpSemana: filas[i].xpSemana,
        });
    }

    // Posición de todos los participantes, para mostrársela a cada uno.
    // Si falla, se reintenta cuando alguien pida su resultado.
    let resultadosGenerados = false;
    try {
        await generarResultados(inicioSemana);
        resultadosGenerados = true;
    } catch (err) {
        console.error('Error generando resultados semanales:', err);
    }

    cierre.estado              = 'completada';
    cierre.top                 = snapshot;
    cierre.totalParticipantes  = filas.length;
    cierre.resultadosGenerados = resultadosGenerados;
    await cierre.save();

    return true;
};

/**
 * Cierra las semanas pendientes (todas las anteriores a la actual que aún no
 * se hayan procesado). Se invoca de forma perezosa al consultar el ranking:
 * así no hace falta un cron y la app funciona aunque nadie entre en días.
 *
 * Solo mira las últimas `maxSemanas` para no recorrer el histórico completo.
 */
const cerrarSemanasPendientes = async (maxSemanas = 4) => {
    const semanaActual = idSemanaDe(new Date());
    const cerradas = [];

    for (let i = 1; i <= maxSemanas; i++) {
        const id = idSemanaAnterior(semanaActual, i);

        const yaExiste = await WeeklyClose.exists({ inicioSemana: id });
        if (yaExiste) break; // al encontrar una cerrada, las previas también lo están

        const cerrada = await cerrarSemana(id);
        if (cerrada) cerradas.push(id);
    }

    return cerradas;
};

module.exports = { cerrarSemana, cerrarSemanasPendientes };
