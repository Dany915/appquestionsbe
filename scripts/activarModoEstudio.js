/**
 * Enciende (o apaga) el modo estudio de un curso y, opcionalmente, asigna el
 * video de YouTube de sus temas.
 *
 *   node scripts/activarModoEstudio.js sistemas_tecnologia            → solo muestra qué cambiaría
 *   node scripts/activarModoEstudio.js sistemas_tecnologia --aplicar  → escribe los cambios
 *   node scripts/activarModoEstudio.js sistemas_tecnologia --apagar --aplicar
 *
 * Videos: un JSON { "<topicTag>": "<enlace de YouTube>" } con --videos=ruta.json.
 * Se aceptan youtu.be, /watch?v=, /shorts/… y se guardan normalizados.
 * Un enlace vacío ("") quita el video del tema.
 *
 * ⚠️ Aplicar DESPUÉS de desplegar el backend con /api/estudio. Encenderlo no
 * afecta a la versión publicada de la app (ignora el campo); los usuarios lo
 * ven al actualizar a la versión con modo estudio.
 *
 * Es idempotente: ejecutarlo otra vez no cambia nada.
 */
require('dotenv').config();
const fs       = require('fs');
const mongoose = require('mongoose');

const Curso = require('../models/curso');
const Topic = require('../models/topic');
const { normalizarVideoYoutube } = require('../helpers/youtube');

const args      = process.argv.slice(2);
const APLICAR   = args.includes('--aplicar');
const ENCENDER  = !args.includes('--apagar');
const cursoTag  = args.find((a) => !a.startsWith('--'));
const rutaVideos = args.find((a) => a.startsWith('--videos='))?.slice('--videos='.length);

const main = async () => {
    if (!cursoTag) {
        console.error('Uso: node scripts/activarModoEstudio.js <cursoTag> [--apagar] [--videos=archivo.json] [--aplicar]');
        process.exit(1);
    }

    // Validar los videos antes de conectar: si uno está mal no se escribe nada
    let videos = {};
    if (rutaVideos) {
        videos = JSON.parse(fs.readFileSync(rutaVideos, 'utf8'));
        for (const [topicTag, url] of Object.entries(videos)) {
            if (url !== '' && !normalizarVideoYoutube(url)) {
                console.error(`✗ ${topicTag}: "${url}" no es un video de YouTube.`);
                process.exit(1);
            }
        }
    }

    await mongoose.connect(process.env.MONGO_URI);

    const curso = await Curso.findOne({ cursoTag });
    if (!curso) {
        console.error(`✗ No existe el curso "${cursoTag}".`);
        process.exit(1);
    }

    console.log(APLICAR ? '— Aplicando cambios —' : '— Simulación (usa --aplicar para escribir) —');

    if (curso.modoEstudio === ENCENDER) {
        console.log(`= ${cursoTag}: modoEstudio ya está en ${ENCENDER}.`);
    } else {
        console.log(`~ ${cursoTag}: modoEstudio ${curso.modoEstudio === true} → ${ENCENDER}`);
        if (APLICAR) await Curso.updateOne({ _id: curso._id }, { modoEstudio: ENCENDER });
    }

    for (const [topicTag, url] of Object.entries(videos)) {
        const tema = await Topic.findOne({ topicTag, cursoTag });
        if (!tema) {
            console.log(`✗ ${topicTag}: no es un tema de ${cursoTag}, se omite.`);
            continue;
        }
        const nuevo = url === '' ? undefined : normalizarVideoYoutube(url);
        if ((tema.videoUrl || undefined) === nuevo) {
            console.log(`= ${topicTag}: sin cambios.`);
            continue;
        }
        console.log(`~ ${topicTag}: ${tema.videoUrl || '(sin video)'} → ${nuevo || '(sin video)'}`);
        if (APLICAR) {
            await Topic.updateOne(
                { _id: tema._id },
                nuevo ? { videoUrl: nuevo } : { $unset: { videoUrl: 1 } }
            );
        }
    }

    await mongoose.disconnect();
};

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
