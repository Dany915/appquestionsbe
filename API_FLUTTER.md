# API Reference — App Flutter (rol: user)

Base URL: `http://<host>:4000`

Todos los endpoints protegidos requieren el header:
```
Authorization: Bearer <token>
```

El token se obtiene al registrarse, iniciar sesión o usar Google Sign-In.

---

## AUTH

### Registrarse
```
POST /api/auth/register
```
**Body:**
```json
{
  "username": "daniel",
  "email": "daniel@gmail.com",
  "password": "123456",
  "utcOffsetMin": -300
}
```
> **`utcOffsetMin`** (opcional pero recomendado): zona horaria del dispositivo en minutos — en Dart `DateTime.now().timeZoneOffset.inMinutes` (Colombia: `-300`). Se acepta en **register, login, google** (body) y **renew** (query). El backend la usa para saber cuándo empieza el "día" del usuario: sin ella, la racha y el tope diario de XP se cortaban a las 7 pm hora Colombia (medianoche UTC). Si no se envía, se asume Colombia.

**Respuesta:**
```json
{
  "ok": true,
  "token": "<jwt>",
  "user": {
    "uid": "...",
    "username": "daniel",
    "displayName": "daniel",
    "proximoCambioNombre": null,
    "email": "...",
    "role": "user",
    "plan": "free",
    "avatar": "",
    "avatarTipo": "inicial",
    "avatarId": null,
    "cursoActivo": null
  }
}
```
> El token tiene una duración de 2h. Guardarlo localmente para usarlo en el header de los endpoints protegidos.

> **`username` vs `displayName`:** `username` es el identificador único e inmutable (para usuarios de Google se genera solo, ej. `saraymosquera`). **En la app se muestra siempre `displayName`**, nunca `username`. `displayName` ya llega resuelto: si el usuario no ha elegido un nombre, es igual a `username` — Flutter no tiene que hacer ningún fallback. Se cambia con `PUT /api/auth/display-name` (ver abajo).
> `proximoCambioNombre` → fecha ISO a partir de la cual puede volver a cambiar el nombre; `null` = puede cambiarlo ahora.

---

### Iniciar sesión
```
POST /api/auth/login
```
**Body:**
```json
{
  "email": "daniel@gmail.com",
  "password": "123456"
}
```
**Respuesta:** igual que register.

> Si la cuenta fue creada con Google, el backend devuelve un error indicando que use el botón de Google.

---

### Login con Google
```
POST /api/auth/google
```
**Body:**
```json
{
  "token": "<ID token de Google obtenido con google_sign_in en Flutter>"
}
```
**Respuesta:** igual que register.

> Si el usuario no existe se crea automáticamente. Si ya existía con email se vincula el Google ID.

---

### Renovar token
```
GET /api/auth/renew?utcOffsetMin=-300
```
**Header:** `Authorization: Bearer <token>` (requerido)

**Respuesta:** igual que register — devuelve un token nuevo.

> Llamar antes de que expire el token (cada ~1h45min) para mantener la sesión activa sin pedir login de nuevo. Como se llama en cada arranque, es donde se refresca `utcOffsetMin` (por si el usuario cambió de zona horaria).

---

### Cambiar nombre visible
```
PUT /api/auth/display-name
```
**Header:** `Authorization: Bearer <token>` (requerido)

**Body:**
```json
{
  "displayName": "Saray Mosquera"
}
```
**Respuesta:**
```json
{
  "ok": true,
  "msg": "Nombre actualizado.",
  "user": { "...igual que register, con el displayName nuevo y proximoCambioNombre actualizado..." }
}
```

Cambia solo el nombre que se muestra (`displayName`). El `username` no se toca. El nombre nuevo aparece de inmediato en dashboard, ranking y perfil público — no hay que llamar a nada más.

**Reglas** (las valida el servidor; en Flutter conviene reflejarlas en el campo de texto):
- 3 a 20 caracteres. Se recortan espacios al inicio/final y se colapsan los espacios repetidos.
- Solo letras (con tildes y ñ), números, espacios y `_ . -`.
- No puede contener enlaces ni palabras reservadas (`admin`, `soporte`, `oficial`, `moderador`...).
- **Se puede cambiar una vez cada 7 días.** El primer cambio siempre está permitido.

**Errores:**
| Código | Cuándo | Respuesta |
|---|---|---|
| `400` | Nombre inválido o igual al actual | `{ "ok": false, "msg": "El nombre debe tener entre 3 y 20 caracteres." }` |
| `403` | Aún no pasaron los 7 días | `{ "ok": false, "msg": "Solo puedes cambiar tu nombre una vez cada 7 días.", "proximoCambioNombre": "2026-09-12T23:18:24.661Z" }` |

> En la pantalla de configuración: si `user.proximoCambioNombre` viene con fecha, mostrar el campo deshabilitado con "Podrás cambiarlo el <fecha>". Si viene `null`, habilitado.

---

## AVATARES
> Todos requieren `Authorization: Bearer <token>`.

El usuario elige qué mostrar como avatar: su **foto de Google**, sus **iniciales** o una **ilustración del catálogo**. Las ilustraciones viven en la app (`assets/avatar/`); el backend solo guarda el id.

**Cómo pintar un avatar.** Todas las respuestas que llevan usuario (login, renew, dashboard, ranking, perfil público) traen los mismos tres campos, **ya resueltos** — la app no decide nada:

| Campo | Valores | Qué pintar |
|---|---|---|
| `avatarTipo` | `google` · `inicial` · `catalogo` | de dónde sale el avatar |
| `avatar` | URL o `""` | la foto de Google, solo cuando `avatarTipo` es `google` |
| `avatarId` | `"zorro/zorro_gafas"` o `null` | la ilustración, solo cuando `avatarTipo` es `catalogo` |

El id es la ruta del archivo dentro de `assets/avatar/` sin extensión: `avatarId: "zorro/zorro_gafas"` → `Image.asset('assets/avatar/zorro/zorro_gafas.webp')`. Si la app recibe un id que no tiene (usuario con una versión más nueva), debe caer a las iniciales.

> `avatar` conserva el significado de siempre (URL de Google o vacío), así las versiones de la app que no conocen `avatarId` siguen funcionando: ven foto o iniciales.

### Mis avatares
```
GET /api/avatars
```
**Respuesta:**
```json
{
  "ok": true,
  "avatar": "",
  "avatarTipo": "catalogo",
  "avatarId": "zorro/zorro_gafas",
  "fotoGoogle": "https://lh3.googleusercontent.com/...",
  "desbloqueados": [],
  "pendientes": [],
  "categorias": { "zorro": "Zorro", "gato": "Gato rosa" },
  "catalogo": [
    { "id": "zorro/zorro_default", "nombre": "Zorro",      "categoria": "zorro", "acceso": "free",  "disponible": true },
    { "id": "zorro/zorro_gafas",   "nombre": "Zorro cool", "categoria": "zorro", "acceso": "logro", "condicion": "Próximamente", "disponible": true },
    { "id": "gato/gatorosa_default", "nombre": "Gato rosa", "categoria": "gato", "acceso": "free",  "disponible": true },
    { "id": "gato/gatorosa_gorra", "nombre": "Gato con gorra", "categoria": "gato", "acceso": "logro", "condicion": "Próximamente", "disponible": false }
  ]
}
```
- `avatar` / `avatarTipo` / `avatarId` → lo que lleva puesto ahora, igual que en el resto de endpoints.
- `fotoGoogle` → la foto de Google aunque no la lleve puesta. Si viene vacía, el selector no ofrece la opción "Mi foto de Google".
- `catalogo` → todos los avatares, agrupados por `categoria` (el título de cada grupo está en `categorias`). `disponible: false` → se muestra en gris con su `condicion`. Hoy solo los `default` de cada personaje son gratuitos (`zorro_default`, `gatorosa_default`, `dragon_default_01`, `dragon_default_02`); los 12 restantes se desbloquean con logros.

**Cómo se desbloquea cada avatar** (`helpers/avatarRewards.js`) — cada personaje premia una forma distinta de jugar:

| Avatar | Condición |
|---|---|
| Zorro cool / con gorra / enojado | 10 · 50 · 150 quizzes resueltos |
| Gato cool / con gorra / enojado | 100 · 500 · 1.500 respuestas correctas |
| Dragón confiado 01 / 02 | 3 · 15 quizzes perfectos de 10+ preguntas |
| Dragón frío 01 / 02 | 1 · 5 horas de práctica en total |
| Dragón con gorra 01 / 02 | llegar al nivel 5 · 15 |

- Un quiz cuenta para el volumen si tuvo **5 o más preguntas calificadas** (anti-farmeo).
- Se evalúan al calificar un quiz y miran el **historial completo**, así que son retroactivos: en su siguiente quiz, el usuario recibe de golpe lo que ya tenía ganado.
- `acceso` → `free` (todos), `pro` (se otorga al activar el plan pro) o `logro`. Lo desbloqueado **no se quita nunca**, aunque el plan caduque.
- `pendientes` → avatares recién desbloqueados que aún no se han celebrado. Tras mostrarlos, llamar a `POST /api/avatars/vistos`.

### Cambiar avatar
```
PUT /api/avatars/equipar
```
**Body:**
```json
{ "avatarTipo": "catalogo", "avatarId": "zorro/zorro_gafas" }
```
| `avatarTipo` | Qué hace | `avatarId` |
|---|---|---|
| `auto` | Foto de Google si la tiene; si no, iniciales. Es el estado inicial de todo usuario. | se ignora |
| `inicial` | Iniciales, aunque tenga foto de Google | se ignora |
| `catalogo` | La ilustración indicada | requerido |

**Respuesta:**
```json
{ "ok": true, "msg": "Avatar actualizado.", "avatar": "", "avatarTipo": "catalogo", "avatarId": "zorro/zorro_gafas" }
```
Los tres campos vienen resueltos: con ellos se actualiza el usuario en memoria sin volver a llamar a nada. El cambio se ve al instante en dashboard, ranking y perfil público.

**Errores:** `400` avatar inexistente o `avatarTipo` inválido · `403` avatar no desbloqueado (`{ "msg": "Aún no has desbloqueado ese avatar." }`).

### Marcar avisos como vistos
```
POST /api/avatars/vistos
```
**Body:** `{ "avatars": ["gato/gatorosa_gafas"] }` — sin body vacía toda la cola. Igual que `POST /api/frames/vistos`.

---

## TEMAS Y MÓDULOS

### Listar módulos disponibles
```
GET /api/topic/modulos
```
**Query params opcionales:**
- `?active=true` — solo módulos con temas activos (recomendado)

**Respuesta:**
```json
{
  "ok": true,
  "count": 3,
  "modules": [
    { "moduleTag": "modulo_1", "moduleTagLabel": "Módulo 1" },
    { "moduleTag": "modulo_2", "moduleTagLabel": "Módulo 2" }
  ]
}
```
> Usar para mostrar la lista de módulos al usuario antes de seleccionar temas.

---

### Listar temas de un módulo
```
GET /api/topic?moduleTag=modulo_1
```
**Query params:**
- `moduleTag` — requerido
- `?active=true` — solo temas activos (recomendado)

**Respuesta:**
```json
{
  "ok": true,
  "moduleTag": "modulo_1",
  "count": 5,
  "topics": [
    {
      "_id": "664a1f...",
      "moduleTag": "modulo_1",
      "moduleTagLabel": "Módulo 1",
      "topicTag": "mod_1_ley_1105",
      "label": "Ley 1105",
      "descripcion": "Regula el uso del espectro radioeléctrico y sus concesiones.",
      "videoUrl": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "active": true
    }
  ]
}
```
> El `_id` de cada tema es lo que se manda al crear preguntas y al generar el quiz con topicTags. El `topicTag` (string) es lo que se manda en el body de calificar.

> **`descripcion` es opcional** (máx. 300 caracteres): breve resumen de lo que trata el tema. Los temas que no la tienen **no incluyen la clave** en la respuesta — no llega como cadena vacía. En Flutter tratar ausente, `null` y `""` como "sin descripción". Se muestra al mantener pulsada la tarjeta del tema.

> **`videoUrl` es opcional**: el video de YouTube que explica el tema. Como `descripcion`, si el tema no tiene video la clave no viene. Siempre llega normalizado como `https://www.youtube.com/watch?v=<id>` (el backend solo acepta enlaces de YouTube). En la app se abre en la app de YouTube con `url_launcher` (`LaunchMode.externalApplication`), no se reproduce dentro: así la vista cuenta para el canal.

---

## LECTURAS

Material de estudio para leer dentro de la app (ej: el texto de una norma), asociado a uno o varios temas. **Son gratuitas**: nunca van tras el plan Pro. Se cargan con `scripts/importarLectura.js`, no por API.

### Listar lecturas de un módulo o de un tema
```
GET /api/lectura?cursoTag=sena&moduleTag=modulo_2
GET /api/lectura?topicTag=mod_2_und_tec_sena
```
Requiere token. `cursoTag` es obligatorio junto a `moduleTag` (hay módulos homónimos en distintos cursos).

**Respuesta** (sin contenido):
```json
{
  "ok": true,
  "count": 1,
  "lecturas": [
    {
      "lecturaTag": "sena_acuerdo_12_1985",
      "titulo": "Acuerdo N° 12 de 1985",
      "descripcion": "Lineamientos de la política técnico-pedagógica del SENA…",
      "orden": 1,
      "temas": [{ "topicTag": "mod_2_und_tec_sena", "label": "Unidad Técnica SENA" }],
      "totalSecciones": 8,
      "totalPalabras": 4974,
      "minutosLectura": 28,
      "totalPreguntas": 0,
      "version": 1,
      "updatedAt": "2026-09-13T21:10:15.572Z"
    }
  ]
}
```
> `totalPreguntas` son las preguntas activas de sus temas: con `0` no ofrecer "Hacer quiz". `version` sube cada vez que cambia el contenido.

---

### Obtener una lectura completa
```
GET /api/lectura/:lecturaTag
```
Requiere token. Devuelve lo mismo que el listado más `fuentes`, `consultado`, `vigencia`, `aviso` y `secciones` (≈ 48 KB el Acuerdo 12). La app la pide una vez y navega entre secciones en local.

```json
{
  "ok": true,
  "lectura": {
    "lecturaTag": "sena_acuerdo_12_1985",
    "fuentes": [{ "nombre": "SENA, «Unidad técnica: normas» (1986)…", "url": "https://hdl.handle.net/11404/1751" }],
    "consultado": "2026-09-13",
    "vigencia": { "estado": "modificada", "nota": "Norma de 1985. Fue modificada tácitamente…" },
    "aviso": "QLearning es un proyecto independiente de estudio…",
    "secciones": [
      {
        "slug": "cap-1",
        "orden": 2,
        "titulo": "Fundamentos de la Formación Profesional Integral",
        "rango": "Capítulo I · Arts. 1–7",
        "palabras": 782,
        "minutos": 4,
        "bloques": [
          { "tipo": "encabezado", "nivel": 1, "texto": "Capítulo I" },
          { "tipo": "articulo", "ancla": "art-3", "numero": "3°", "epigrafe": "Objetivos…", "texto": "" },
          { "tipo": "parrafo", "texto": "Los objetivos… son:", "nivel": 0 },
          { "tipo": "item", "marca": "1.", "texto": "El Aprender a Aprender…", "nivel": 0 },
          { "tipo": "paragrafo", "marca": "Parágrafo:", "texto": "", "nivel": 1 },
          { "tipo": "firmas", "firmantes": [{ "nombre": "ANTONIO DIAZ GARCIA", "cargos": ["Presidente del Consejo"] }] },
          { "tipo": "nota", "texto": "Nota editorial (no es parte de la norma)" }
        ]
      }
    ]
  }
}
```

**Tipos de bloque:**
| tipo | campos | uso |
|---|---|---|
| `encabezado` | `nivel` (1 ó 2), `texto` | 1 = "Capítulo I", 2 = nombre del capítulo |
| `parrafo` | `texto`, `nivel` | `nivel` = sangría (pertenece al numeral de arriba) |
| `item` | `marca`, `texto`, `nivel` | elemento de lista con su marca original (`1.`, `1°`, `a.`, `-`) — no renumerar |
| `articulo` | `ancla`, `numero`, `epigrafe`, `texto` | se pinta "Artículo {numero} {epigrafe}"; `texto` puede venir vacío |
| `paragrafo` | `marca`, `texto`, `nivel` | los elementos que le siguen con más `nivel` le pertenecen |
| `firmas` | `firmantes[{nombre, cargos[]}]` | |
| `nota` | `texto` | editorial, se pinta distinto |

> **Ignorar los tipos desconocidos** (o pintarlos como párrafo si traen `texto`): así se pueden añadir tipos sin romper versiones viejas de la app.

> El texto de la norma es literal. `aviso` y `vigencia.nota` deben mostrarse junto a la lectura; `fuentes` con su enlace.

---

## QUIZ

### Generar quiz
```
GET /api/quiz
```
**Header:** `Authorization: Bearer <token>` (requerido)

**Query params (enviar uno de los dos):**
- `?topicTags=mod_1_ley_1105,mod_1_ley_1106` — uno o varios temas separados por coma
- `?moduleTag=modulo_1` — todos los temas activos del módulo

**Query params opcionales:**
- `?nivel=curioso` — nivel de dificultad (default: `curioso`)
- `?count=10` — cantidad de preguntas (default: `10`). **Free: 1 a 20 · Pro: 1 a 50.**

> Si un usuario free pide `count` mayor a 20, el backend responde **403** con `upgradeRequired: true` (igual que con el nivel Genio). En el selector de cantidad de Flutter, mostrar las opciones grandes (30, 40, 50) con candado 🔒 para usuarios free.
> El mismo límite aplica al calificar: un free no puede enviar más de 20 respuestas en un `POST /api/quiz/calificar`.

**Niveles disponibles y sus tipos cognitivos:**
| Nivel | Tipos de preguntas | Plan |
|---|---|---|
| `curioso` | literal, comprensión | free y pro |
| `analitico` | aplicación | free y pro |
| `estratega` | análisis, mejor respuesta | free y pro |
| `genio` | síntesis, mejor respuesta | **solo pro** 🔒 |

> **Nivel Genio (solo pro):** si un usuario free pide `?nivel=genio`, el backend responde **403** con `upgradeRequired: true`:
> ```json
> { "ok": false, "upgradeRequired": true, "msg": "El nivel Genio es exclusivo del plan Pro. Mejora tu plan para desbloquearlo." }
> ```
> En Flutter: mostrar el nivel Genio **visible pero con candado** en el selector de dificultad — que se vea lo que se pierde vende más que ocultarlo. Al tocarlo, abrir la pantalla de upgrade.
> El fallback también lo respeta: a un usuario free que pida `estratega` nunca le llegan preguntas de `genio` para completar el quiz.

**Respuesta:**
```json
{
  "ok": true,
  "nivel": "curioso",
  "requested": 10,
  "returned": 10,
  "distribucion": { "curioso": 8, "analitico": 2 },
  "fallback": true,
  "questions": [
    {
      "_id": "664a1f...",
      "text": "¿Cuál es el objeto de la Ley 1105?",
      "options": ["Opción A", "Opción B", "Opción C", "Opción D"],
      "topicTag": "664b2a...",
      "difficulty": 1,
      "tipo": "literal"
    }
  ]
}
```
> **Importante:** la respuesta **no incluye `correctIndex` ni `feedback`** — se revelan al calificar.
> Si `fallback: true` significa que no había suficientes preguntas del nivel pedido y se completaron del siguiente nivel. El campo `distribucion` muestra cuántas vinieron de cada nivel.

---

### Calificar quiz
```
POST /api/quiz/calificar
```
**Header:** `Authorization: Bearer <token>` (requerido)

**Body:**
```json
{
  "answers": [
    { "questionId": "664a1f...", "selectedIndex": 2 },
    { "questionId": "664b2a...", "selectedIndex": 0 }
  ],
  "nivel": "curioso",
  "topicTags": ["mod_1_ley_1105", "mod_1_ley_1106"],
  "moduleTag": "modulo_1",
  "timeTakenSecs": 180
}
```

| Campo | Tipo | Requerido | Descripción |
|---|---|---|---|
| `answers` | Array | Sí | Lista de respuestas |
| `answers[].questionId` | String (MongoId) | Sí | `_id` de la pregunta |
| `answers[].selectedIndex` | Number (≥ 0) | Sí | Índice de la opción elegida |
| `nivel` | String | No | Nivel del quiz generado |
| `topicTags` | String[] | No | topicTag strings del quiz |
| `moduleTag` | String | No | Módulo del quiz si aplica |
| `timeTakenSecs` | Number (≥ 0) | No | Segundos que tardó el usuario |

**Respuesta:**
```json
{
  "ok": true,
  "nivel": "curioso",
  "totalAnswered": 10,
  "totalGraded": 10,
  "correct": 7,
  "scorePercent": 70,
  "timeTakenSecs": 180,
  "timeTakenFormatted": "3:00",
  "difficultyAvg": 1.4,
  "xp": {
    "ganada": 43,
    "aplicada": 43,
    "desglose": {
      "respuestasCorrectas": 28,
      "quizCompletado": 10,
      "scoreAlto": 5,
      "perfecto": 0
    },
    "multiplicadorScore": 1,
    "limiteDiarioAlcanzado": false,
    "limiteIntentosAlcanzado": false,
    "intentosConXpRestantes": 3,
    "plan": "free"
  },
  "progreso": {
    "nivel": 7,
    "rango": "Aprendiz",
    "xpTotal": 560,
    "xpEnNivel": 35,
    "xpParaSubir": 175,
    "progressPercent": 20,
    "subioNivel": true,
    "nivelAnterior": 6,
    "subioRango": false,
    "rangoAnterior": "Aprendiz"
  },
  "results": [
    {
      "questionId": "664a1f...",
      "text": "¿Cuál es el objeto de la Ley 1105?",
      "selectedIndex": 2,
      "correctIndex": 2,
      "isCorrect": true,
      "feedback": "La Ley 1105 regula...",
      "calificada": true
    },
    {
      "questionId": "664b2a...",
      "isCorrect": false,
      "calificada": false,
      "msg": "Esta pregunta fue desactivada y no se califica."
    }
  ]
}
```
> Este endpoint guarda el intento en la base de datos y actualiza automáticamente la racha y la XP del usuario. No hace falta llamar a nada más después.

**Recompensas desbloqueadas por este quiz:**
- `marcosDesbloqueados` → ids de marcos nuevos (racha, primer quiz de una dificultad, volumen/maestría y horas de práctica). La app los celebra con el diálogo de marco desbloqueado.
- `avatarsDesbloqueados` → ids de avatares nuevos (ver "Mis avatares"). Van también a la cola `pendientes` de `GET /api/avatars`, así que se pueden celebrar ahí si la app aún no lee este campo.
- Ambas listas vienen vacías la mayoría de las veces. Nunca se quita nada de lo ganado.

**Sobre `xp` y `progreso`:**
- `xp.ganada` es lo que generó el quiz; `xp.aplicada` es lo que realmente se sumó (puede ser menor si se alcanzó un límite diario).
- `limiteIntentosAlcanzado: true` → el usuario **free** agotó sus intentos con XP del día. Puede seguir jugando pero gana 0 XP. **Momento ideal para ofrecer el plan pro.**
- `intentosConXpRestantes` → cuántos intentos con XP le quedan hoy (`null` = ilimitado, plan pro).
- `multiplicadorScore` → 0 si el score fue < 40%, 0.4 entre 40-69%, 1 desde 70%.
- Si `progreso.subioNivel` es `true`, mostrar animación de subida de nivel (`nivelAnterior` → `nivel`).
- Si `progreso.subioRango` es `true`, mostrar celebración de nuevo rango (`rangoAnterior` → `rango`).
- `progressPercent` es el % de la barra de progreso hacia el siguiente nivel.
- En el nivel máximo, `xpParaSubir` llega como `null` y la barra queda al 100%. **No mostrar al usuario cuál es el nivel máximo.**
- La respuesta trae además `"modo": "examen"`. Los intentos de modo estudio, repaso y diagnóstico traen su propio modo (ver la sección siguiente).

---

## MODO ESTUDIO, REPASO Y DIAGNÓSTICO

Aprender antes de evaluar. Tres formas de practicar que **solo existen en cursos con `modoEstudio: true`** (lo devuelve `GET /api/curso` en cada curso; hoy solo Sistemas). En un curso sin él, todo responde `403` con `modoEstudioNoDisponible: true` y la app debe ofrecer solo el quiz clásico de arriba.

| Modo | Qué es | Solución | XP |
|---|---|---|---|
| `estudio` | Igual que el quiz (temas o módulo, nivel, cantidad) | **Tras cada pregunta**, con la explicación | Mitad por acierto |
| `repaso` | Preguntas que el usuario falló la última vez que las respondió | Tras cada pregunta | Mitad por acierto |
| `diagnostico` | Unas 12 preguntas de cada tema y nivel del módulo, de fácil a difícil | Al final, con el resumen por tema | Mitad por acierto |

**XP de estos modos:** cada acierto vale la mitad de su XP normal; **no hay puerta del 40 % ni bonus** (fallar no deja en cero lo que sí se acertó). Cuentan para la racha, el ranking semanal y los logros, respetan el tope diario de XP y **no gastan los intentos diarios del plan free**: estudiar nunca se bloquea. `xp.multiplicadorScore` llega en `0.5`.

**Funcionan por sesión** (el servidor fija la primera respuesta antes de revelar la solución, así no se puede ver la correcta y luego "acertar"):

1. Crear la sesión → llegan las preguntas sin solución y un `sesionId`.
2. `POST /api/estudio/:sesionId/responder` por cada pregunta.
3. `POST /api/estudio/:sesionId/finalizar` → mismo resultado que `POST /api/quiz/calificar`.

Las sesiones caducan a las 24 h. Las preguntas que no se respondan no cuentan; se puede finalizar en cualquier momento después de responder al menos una.

### Crear sesión de estudio
```
POST /api/estudio
```
**Body** — mismos parámetros que `GET /api/quiz`:
```json
{ "moduleTag": "mantenimiento_equipos", "cursoTag": "sistemas_tecnologia", "nivel": "curioso", "count": 10 }
```
o `"topicTags": ["mant_equipos_computadores"]` en lugar de `moduleTag`. Mismos límites del plan: Genio y más de 20 preguntas son Pro (`403` con `upgradeRequired: true`).

**Respuesta `201`:** igual que `GET /api/quiz` más:
```json
{
  "ok": true,
  "sesionId": "6750ab...",
  "modo": "estudio",
  "revelaRespuestas": true,
  "nivel": "curioso",
  "requested": 10,
  "returned": 10,
  "distribucion": { "curioso": 10 },
  "fallback": false,
  "questions": [ { "_id": "...", "text": "...", "options": ["..."], "topicTag": "...", "difficulty": 2, "tipo": "literal" } ]
}
```

### Crear sesión de repaso
```
POST /api/estudio/repaso
```
**Body (todo opcional):** `{ "cursoTag": "sistemas_tecnologia", "moduleTag": "mantenimiento_equipos", "count": 10 }`. Sin filtros: todos los cursos del usuario con modo estudio.

Una pregunta está "por repasar" si **la última vez** que la respondió (en cualquier modo) la falló. Al acertarla sale sola de la lista. **Respuesta:** igual que la sesión de estudio, con `"modo": "repaso"` y `"nivel": "mixto"`. Sin pendientes → `404` con `sinPendientes: true`.

### Cuántas preguntas hay por repasar
```
GET /api/estudio/repaso?cursoTag=sistemas_tecnologia
```
Sin `cursoTag` usa el curso activo del usuario. Para la tarjeta "Tienes N preguntas por repasar" del inicio.
```json
{
  "ok": true,
  "disponible": true,
  "cursoTag": "sistemas_tecnologia",
  "total": 107,
  "modulos": [ { "cursoTag": "sistemas_tecnologia", "moduleTag": "mantenimiento_equipos", "moduleTagLabel": "Mantenimiento de Equipos", "total": 107 } ]
}
```
> `disponible: false` (con `total: 0`) si el curso no tiene modo estudio: no mostrar nada.

### Crear diagnóstico de un módulo
```
POST /api/estudio/diagnostico
```
**Body:** `{ "moduleTag": "mantenimiento_equipos", "cursoTag": "sistemas_tecnologia" }`

La cantidad la decide el servidor: unas 12 preguntas repartidas entre todos los temas y los niveles Curioso, Analítico y Estratega (nunca Genio: el diagnóstico es igual para todos los planes), ordenadas de fácil a difícil. **Respuesta:** igual que la sesión de estudio, con `"modo": "diagnostico"`, `"nivel": "mixto"` y `"revelaRespuestas": false`.

### Responder una pregunta de la sesión
```
POST /api/estudio/:sesionId/responder
```
**Body:** `{ "questionId": "...", "selectedIndex": 1 }`

**Respuesta en estudio y repaso:**
```json
{
  "ok": true,
  "questionId": "...",
  "calificada": true,
  "selectedIndex": 1,
  "isCorrect": false,
  "correctIndex": 0,
  "feedback": "La pasta térmica se cambia cuando…",
  "yaRespondida": false,
  "respondidas": 3,
  "total": 10
}
```
**En diagnóstico** llegan los mismos campos **sin** `isCorrect`, `correctIndex` ni `feedback`.

- **La primera respuesta es la que vale.** Si se vuelve a enviar la misma pregunta llega la ya registrada con `yaRespondida: true` (y su `selectedIndex` original). La app no debe dejar cambiar la opción después de comprobar.
- `calificada: false` → la pregunta se desactivó mientras tanto; no cuenta.
- `404` → la sesión no existe, es de otro usuario o caducó. `409` con `finalizada: true` → ya se finalizó.

### Finalizar la sesión
```
POST /api/estudio/:sesionId/finalizar
```
**Body:** `{ "timeTakenSecs": 240 }` (opcional; el servidor lo limita al tiempo real de la sesión y a 5 min por respuesta)

**Respuesta:** la misma de `POST /api/quiz/calificar` (`xp`, `progreso`, `marcosDesbloqueados`, `avatarsDesbloqueados`, `results`…) con `"modo"` del tipo de sesión. En **diagnóstico** trae además:
```json
"diagnostico": {
  "correctas": 7,
  "total": 12,
  "porcentaje": 58,
  "temas": [
    {
      "topicId": "...",
      "topicTag": "mant_equipos_computadores",
      "label": "Preparar el mantenimiento",
      "correctas": 4, "total": 6, "porcentaje": 67,
      "niveles": [ { "nivel": "curioso", "correctas": 2, "total": 2 }, { "nivel": "analitico", "correctas": 1, "total": 2 }, { "nivel": "estratega", "correctas": 1, "total": 2 } ],
      "dominado": false,
      "sinDatos": false,
      "nivelSugerido": "analitico"
    }
  ],
  "temaSugerido": "mant_equipos_computadores",
  "nivelSugerido": "analitico",
  "todoDominado": false,
  "mensaje": "Empieza por \"Preparar el mantenimiento\" en modo estudio, nivel Analítico."
}
```
- Por tema, `nivelSugerido` es el primer nivel (de fácil a difícil) con menos del 70 % de aciertos; `null` si el tema está dominado.
- `todoDominado: true` → ofrecer ponerse a prueba con el módulo en modo examen.
- Solo se puede finalizar una vez: una segunda llamada responde `409` y no da XP otra vez.

---

## ESTADÍSTICAS GLOBALES
> Estos endpoints son públicos — no requieren token.

### Temas más difíciles
```
GET /api/stats/temas-dificiles?limit=10
```
**Respuesta:**
```json
{
  "ok": true,
  "count": 5,
  "topics": [
    {
      "topicId": "664a1f...",
      "label": "Ley 1105",
      "moduleTag": "modulo_1",
      "totalAnswers": 320,
      "successRate": 34.5
    }
  ]
}
```
> Ordenados de menor a mayor `successRate`. Solo incluye temas con al menos 5 respuestas.

---

### Tiempo promedio por nivel
```
GET /api/stats/tiempo-por-nivel
```
**Respuesta:**
```json
{
  "ok": true,
  "stats": [
    {
      "nivel": "curioso",
      "avgTimeSecs": 210,
      "avgTimeFormatted": "3:30",
      "avgScore": 74.2,
      "totalAttempts": 150
    },
    {
      "nivel": "analitico",
      "avgTimeSecs": 340,
      "avgTimeFormatted": "5:40",
      "avgScore": 61.8,
      "totalAttempts": 89
    }
  ]
}
```

---

## ESTADÍSTICAS DEL USUARIO
> Todos requieren `Authorization: Bearer <token>`.

### Dashboard personal
```
GET /api/user-stats/dashboard
```
**Respuesta:**
```json
{
  "ok": true,
  "user": {
    "username": "daniel",
    "displayName": "Dany",
    "avatar": "https://...",
    "avatarTipo": "google",
    "avatarId": null,
    "currentStreak": 5,
    "maxStreak": 12,
    "marcoEquipado": null,
    "estiloNombre": null
  },
  "racha": {
    "jugoHoy": false,
    "enRiesgo": true,
    "expiraEn": "2026-09-09T05:00:00.000Z"
  },
  "progreso": {
    "nivel": 7,
    "rango": "Aprendiz",
    "xpTotal": 560,
    "xpEnNivel": 35,
    "xpParaSubir": 175,
    "progressPercent": 20
  },
  "stats": {
    "totalIntentos": 42,
    "totalPreguntas": 380,
    "tiempoTotal": 7560,
    "tiempoTotalFormateado": "2h 6m",
    "avgScore": 71.3,
    "bestScore": 100,
    "nivelFavorito": "curioso"
  }
}
```

**Sobre la racha:**
- La racha cuenta **días activos** con **4 días de gracia** (`DIAS_GRACIA` en `helpers/racha.js`): si entre un día con intentos y el siguiente pasan 4 días o menos, suma 1; si pasan más, reinicia a 1. Ej: juega el día 1 → 1; vuelve el día 5 → 2; vuelve el día 10 → 1.
- `user.currentStreak` es la **racha real**: viene `0` si ya se perdió, aunque el usuario no haya vuelto a jugar. Los días se cuentan en la zona horaria del dispositivo (`utcOffsetMin`).
- ⚠️ `racha.jugoHoy` → **no significa "jugó hoy"**: es `true` si hoy no necesita jugar para conservar la racha (jugó hoy o le quedan días de gracia después de hoy). Se mantiene con ese nombre para que los recordatorios de la versión actual de la app funcionen con la gracia sin publicar otra versión.
- `racha.enRiesgo` → tiene racha viva y **hoy es su último día** para conservarla. Pintar la llama apagada / avisar.
- `racha.expiraEn` → instante (ISO, UTC) en que se pierde si no juega antes (fin del 4.º día sin jugar). `null` si no tiene racha.
- La app usa `currentStreak` + `jugoHoy` para programar los **recordatorios locales** (`StreakReminderService`): 20:00 hora local hoy si está en riesgo, y mañana/pasado por si no vuelve a abrir la app. Se reprograman en cada carga del dashboard, sin servidor. En la próxima versión conviene que use `enRiesgo` y `expiraEn`, y devolver `jugoHoy` a su significado literal.
- `user.estiloNombre` → estilo del nombre según la racha viva (ver "Estilos de nombre por racha"). Viene también en el ranking y el perfil público.

**Estilos de nombre por racha** (`helpers/estiloNombre.js`):

| `estiloNombre` | Racha viva |
|---|---|
| `null` | 0 – 6 días (nombre normal) |
| `plata` | 7 – 13 |
| `plata_reluciente` | 14 – 29 |
| `oro` | 30 – 59 |
| `oro_reluciente` | 60 – 99 |
| `diamante` | 100 – 149 |
| `diamante_reluciente` | 150+ |

- Se calcula con la racha visible, así que al perder la racha vuelve a `null` solo.
- El backend manda el id; los colores y animaciones los decide la app según el tema (`lib/widgets/styled_name.dart`). Un id que la app no conozca se pinta como nombre normal.

---

### Nivel y rango del usuario
```
GET /api/user-stats/nivel
```
**Respuesta:**
```json
{
  "ok": true,
  "progreso": {
    "nivel": 7,
    "rango": "Aprendiz",
    "xpTotal": 560,
    "xpEnNivel": 35,
    "xpParaSubir": 175,
    "progressPercent": 20
  }
}
```
> Para la pantalla de perfil. El mismo objeto `progreso` viene también en el dashboard y al calificar un quiz.

---

## SISTEMA DE NIVELES Y RANGOS

La XP se gana **solo al calificar un quiz** (`POST /api/quiz/calificar`):

| Acción | XP |
|---|---|
| Respuesta correcta dificultad 1 | **3 XP** |
| Respuesta correcta dificultad 2 | **4 XP** |
| Respuesta correcta dificultad 3 | **6 XP** |
| Respuesta correcta dificultad 4 | **8 XP** |
| Completar un quiz (≥ 5 preguntas calificadas y score ≥ 70%) | **+10 XP** |
| Score ≥ 80% | **+5 XP** |
| Score 100% (perfecto) | **+10 XP** adicionales |

> La dificultad es la **real de cada pregunta** (calculada en el servidor) — un quiz de máxima dificultad rinde ~2.7x más XP que uno básico.

**Puerta de score (anti-farming):**

| Score final | XP ganada |
|---|---|
| < 40% | **0 XP** (responder al azar no da nada) |
| 40% – 69% | Solo el **40%** de la XP base, sin bonus |
| ≥ 70% | XP completa + bonus |

**Diferencias por plan:**

| Plan | Intentos con XP por día | Tope de XP por día | Niveles de dificultad | Preguntas por quiz |
|---|---|---|---|---|
| `free` | **5** (después gana 0 XP, puede seguir jugando) | 500 XP | curioso, analitico, estratega | 1 a 20 |
| `pro` | Ilimitados | 1000 XP | todos + **genio** 🔒 | 1 a 50 🔒 |

> Solo los intentos que **sí ganaron XP** consumen cupo — fallar un quiz no gasta intentos del plan free.

- Curva: subir del nivel `n` al `n+1` cuesta `25 × n` XP (nivel 1→2: 25 XP; nivel 10→11: 250 XP).
- Nivel máximo: **50** (⚠️ no mostrarlo en la app — el usuario solo ve su nivel, su XP y su rango).

**Rangos (uno cada 5 niveles)** — para asignar insignias/iconos en Flutter:

| Niveles | Rango |
|---|---|
| 1-4 | Novato |
| 5-9 | Aprendiz |
| 10-14 | Explorador |
| 15-19 | Estudioso |
| 20-24 | Conocedor |
| 25-29 | Erudito |
| 30-34 | Maestro |
| 35-39 | Gran Maestro |
| 40-44 | Sabio |
| 45-50 | Leyenda |

---

### Ranking semanal de XP
```
GET /api/user-stats/ranking-semanal?limit=10
```
**Query params opcionales:**
- `?limit=10` — tamaño del top, máximo 50 (default: 10)

La semana va de **lunes a domingo (UTC)** y el ranking se reinicia automáticamente cada lunes — no hay que llamar a nada para resetearlo.

**Respuesta:**
```json
{
  "ok": true,
  "semana": {
    "inicio": "2026-07-06T00:00:00.000Z",
    "fin": "2026-07-13T00:00:00.000Z"
  },
  "totalParticipantes": 87,
  "top": [
    {
      "position": 1,
      "uid": "664a1f...",
      "username": "maria",
      "displayName": "María G.",
      "avatar": "",
      "avatarTipo": "catalogo",
      "avatarId": "zorro/zorro_gafas",
      "marcoEquipado": "gold.static",
      "estiloNombre": "plata_reluciente",
      "nivel": 23,
      "rango": "Conocedor",
      "xpSemana": 1240,
      "quizzes": 18,
      "esMiPosicion": false
    }
  ],
  "yo": {
    "position": 14,
    "uid": "664b2a...",
    "username": "daniel",
    "displayName": "Dany",
    "avatar": "",
    "avatarTipo": "inicial",
    "avatarId": null,
    "nivel": 7,
    "rango": "Aprendiz",
    "xpSemana": 380,
    "quizzes": 6,
    "esMiPosicion": true
  },
  "vecinos": [
    { "position": 12, "uid": "664c3b...", "username": "carlos", "displayName": "carlos", "nivel": 9, "rango": "Aprendiz", "xpSemana": 415, "quizzes": 7, "esMiPosicion": false },
    { "position": 13, "uid": "664d4c...", "username": "ana", "displayName": "Ana Pérez", "nivel": 8, "rango": "Aprendiz", "xpSemana": 400, "quizzes": 6, "esMiPosicion": false },
    { "position": 15, "uid": "664e5d...", "username": "luis", "displayName": "luis", "nivel": 6, "rango": "Aprendiz", "xpSemana": 350, "quizzes": 5, "esMiPosicion": false }
  ]
}
```
**Cómo mostrarlo en Flutter:**
- `top` → lista con los 3 primeros destacados (mayor tamaño y aro dorado/plata/bronce) + el resto en tamaño uniforme.
- `yo` → posición fija del usuario (viene `null` si aún no ganó XP esta semana — mostrar "¡Juega un quiz para entrar al ranking!").
- `vecinos` → los rivales directos (2 arriba y 2 abajo). Ideal para mensajes tipo *"Te faltan 35 XP para alcanzar a Ana Pérez"* (`vecinos` arriba tuyo tienen `position` menor).
- **Mostrar siempre `displayName`**, nunca `username`. Como no es único, dos jugadores pueden tener el mismo `displayName` — el `uid` es lo que los distingue.
- Con `semana.fin` se puede mostrar la cuenta regresiva ("El ranking cierra en 2 días").
- `uid` → id del jugador: se usa para abrir su **perfil público** al tocar la fila (ver endpoint siguiente).
- `estiloNombre` → pintar el nombre con el estilo de su racha (ver "Estilos de nombre por racha"). `null` = normal.
- A igual XP va primero quien la consiguió con menos quizzes. Es el mismo orden que usa el cierre semanal para premiar y para el resultado de cada jugador.

> Todas las filas (`top`, `yo` y `vecinos`) tienen la misma estructura.

---

### Resultado de la semana cerrada
```
GET /api/user-stats/resultado-semana
```
**Header:** `Authorization: Bearer <token>` (requerido)

Posición final del usuario en la **última semana cerrada** (la que terminó el domingo), con un mensaje según el puesto. La app lo consulta al abrir el home y lo muestra **una sola vez**.

**Respuesta:**
```json
{
  "ok": true,
  "resultado": {
    "semana": "2026-09-07T00:00:00.000Z",
    "inicio": "2026-09-07T05:00:00.000Z",
    "fin": "2026-09-14T05:00:00.000Z",
    "posicion": 2,
    "totalParticipantes": 21,
    "xpSemana": 1019,
    "posicionAnterior": 5,
    "grupo": "podio",
    "titulo": "¡Estuviste en el podio!",
    "mensaje": "Quedaste 2º de 21 jugadores. Subiste 3 puestos."
  }
}
```
- `resultado` viene **`null`** si el usuario no ganó XP esa semana o si ya lo vio. Si pasó varias semanas sin entrar, solo se muestra la más reciente.
- `semana` es el id de la semana (lunes 00:00 de Colombia expresado como fecha UTC): se devuelve tal cual para marcarlo como visto. `inicio`/`fin` son los instantes reales.
- `grupo`: `primero` · `podio` (2º-3º) · `top10` · `mitad` (mitad superior) · `resto`.
- `titulo` y `mensaje` los arma el backend (`helpers/mensajeSemana.js`) para poder cambiarlos sin publicar versión. Si subió puestos se dice eso; si no, cuánta XP le faltó para el siguiente tramo (nº 1, podio o top 10).
- Los resultados se guardan al cerrar la semana (`ResultadoSemanal`) para todos los participantes. Las semanas cerradas antes de existir esta función se generan la primera vez que alguien lo pide.

---

### Marcar el resultado semanal como visto
```
POST /api/user-stats/resultado-semana/visto
```
**Body:**
```json
{ "semana": "2026-09-07T00:00:00.000Z" }
```
Marca como visto ese resultado y los anteriores que quedaran pendientes. **Respuesta:** `{ "ok": true }`

> En la app: primero se muestra el resultado de la semana y después los marcos pendientes, que para el top 10 incluyen el dorado ganado en ese cierre.

---

### Perfil público de otro usuario
```
GET /api/user-stats/perfil/:uid
```
**Header:** `Authorization: Bearer <token>` (requerido)

El `uid` sale de cualquier fila del ranking semanal. Sirve para abrir el perfil de otro jugador al tocarlo en el ranking.

**Respuesta:**
```json
{
  "ok": true,
  "user": {
    "uid": "664a1f...",
    "username": "maria",
    "displayName": "María G.",
    "avatar": "",
    "avatarTipo": "catalogo",
    "avatarId": "gato/gatorosa_gorra",
    "currentStreak": 12,
    "maxStreak": 30,
    "marcoEquipado": null,
    "estiloNombre": "plata"
  },
  "progreso": {
    "nivel": 23,
    "rango": "Conocedor",
    "xpTotal": 6200,
    "xpEnNivel": 120,
    "xpParaSubir": 575,
    "progressPercent": 21
  },
  "stats": {
    "totalIntentos": 84,
    "totalPreguntas": 720,
    "tiempoTotal": 15400,
    "tiempoTotalFormateado": "4h 16m",
    "avgScore": 78.4,
    "bestScore": 100
  },
  "porNivel": [
    {
      "nivel": "curioso",
      "totalIntentos": 40,
      "avgScore": 82.1,
      "bestScore": 100,
      "avgTimeSecs": 185,
      "avgTimeFormatted": "3:05"
    }
  ]
}
```

> **Privacidad:** solo devuelve datos públicos. **Nunca** incluye email, rol ni plan. Si el usuario no existe o su cuenta está desactivada responde **404**.
> `porNivel` siempre trae los 4 niveles de dificultad (con ceros los que no ha jugado), igual que `/por-nivel`.

---

### Rendimiento por tema
```
GET /api/user-stats/por-tema
```
**Respuesta:**
```json
{
  "ok": true,
  "count": 8,
  "topics": [
    {
      "topicId": "664a1f...",
      "label": "Ley 1105",
      "moduleTag": "modulo_1",
      "moduleTagLabel": "Módulo 1",
      "totalAnswers": 40,
      "correctAnswers": 14,
      "successRate": 35.0
    }
  ]
}
```
> Ordenados de peor a mejor `successRate` — el primer tema es el que más necesita repasar.

---

### Rendimiento por nivel
```
GET /api/user-stats/por-nivel
```
**Respuesta:**
```json
{
  "ok": true,
  "stats": [
    {
      "nivel": "curioso",
      "totalIntentos": 20,
      "avgScore": 78.5,
      "bestScore": 100,
      "avgTimeSecs": 195,
      "avgTimeFormatted": "3:15"
    },
    {
      "nivel": "analitico",
      "totalIntentos": 0,
      "avgScore": 0,
      "bestScore": 0,
      "avgTimeSecs": 0,
      "avgTimeFormatted": "0:00"
    }
  ]
}
```
> Siempre devuelve los 4 niveles aunque el usuario no haya jugado en alguno (con valores en 0).

---

### Evolución en el tiempo
```
GET /api/user-stats/evolucion?limit=20
```
**Query params opcionales:**
- `?limit=20` — cantidad de intentos a devolver, máximo 50 (default: 20)

**Respuesta:**
```json
{
  "ok": true,
  "count": 20,
  "attempts": [
    {
      "date": "2026-05-01T14:30:00.000Z",
      "scorePercent": 60,
      "nivel": "curioso",
      "timeTakenSecs": 210,
      "timeTakenFormatted": "3:30",
      "correct": 6,
      "totalGraded": 10
    },
    {
      "date": "2026-05-02T10:15:00.000Z",
      "scorePercent": 75,
      "nivel": "curioso",
      "timeTakenSecs": 185,
      "timeTakenFormatted": "3:05",
      "correct": 9,
      "totalGraded": 12
    }
  ]
}
```
> Ordenados del más antiguo al más reciente para usarlos directamente como puntos en una gráfica de línea (eje X = fecha, eje Y = scorePercent).

---

## FLUJO TÍPICO DE LA APP

```
1. Usuario abre la app
   └── GET /api/auth/renew  →  token válido → continuar
                            →  error 401   → ir a login

2. Pantalla de login
   └── POST /api/auth/login  o  POST /api/auth/google

3. Pantalla principal
   └── GET /api/user-stats/dashboard

4. Seleccionar quiz
   ├── GET /api/topic/modulos?active=true
   └── GET /api/topic?moduleTag=modulo_1&active=true

5. Estudiar (opcional)
   ├── GET /api/lectura?cursoTag=sena&moduleTag=modulo_2
   └── GET /api/lectura/sena_acuerdo_12_1985

6. Jugar
   └── GET /api/quiz?topicTags=mod_1_ley_1105&nivel=curioso&count=10

7. Terminar y calificar
   └── POST /api/quiz/calificar

8. Ver ranking semanal
   └── GET /api/user-stats/ranking-semanal

9. Tocar a otro jugador del ranking
   └── GET /api/user-stats/perfil/:uid   (el uid viene en la fila del ranking)
```
