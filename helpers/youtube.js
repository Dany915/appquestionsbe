/**
 * Enlaces de YouTube para el video de cada tema.
 *
 * Se acepta cualquier forma habitual de compartir un video y se guarda una
 * sola: https://www.youtube.com/watch?v=<id>. Así la app no tiene que
 * interpretar nada y nunca se guarda un enlace que no sea de YouTube.
 */

// Los ids de video de YouTube tienen 11 caracteres de este alfabeto
const ID_VIDEO = /^[A-Za-z0-9_-]{11}$/;

const HOSTS_YOUTUBE = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
]);

/**
 * Devuelve la URL canónica del video, o null si no es un video de YouTube.
 *
 * Formatos admitidos:
 *   https://www.youtube.com/watch?v=ID   (con o sin más parámetros)
 *   https://youtu.be/ID
 *   https://www.youtube.com/shorts/ID
 *   https://www.youtube.com/embed/ID
 *   https://www.youtube.com/live/ID
 */
const normalizarVideoYoutube = (raw) => {
    if (typeof raw !== 'string') return null;

    let url;
    try {
        url = new URL(raw.trim());
    } catch {
        return null;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

    const host = url.hostname.toLowerCase();
    let id = null;

    if (host === 'youtu.be') {
        id = url.pathname.split('/')[1] || null;
    } else if (HOSTS_YOUTUBE.has(host)) {
        if (url.pathname === '/watch') {
            id = url.searchParams.get('v');
        } else {
            const [, tipo, valor] = url.pathname.split('/');
            if (['shorts', 'embed', 'live'].includes(tipo)) id = valor || null;
        }
    }

    if (!id || !ID_VIDEO.test(id)) return null;
    return `https://www.youtube.com/watch?v=${id}`;
};

module.exports = { normalizarVideoYoutube };
