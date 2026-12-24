export default {
  /** As in lang="", the direction of writing, its own name in the menu, and as og:locale. */
  lang: "es",
  dir: "ltr",
  name: "Español",
  locale: "es_ES",
  languages: "Idiomas",
  lost: ["Esta página no está aquí.", "Ir a la página de inicio"],

  title: "AI Tracking System: tus chats de programación con IA, en tu teléfono",
  description: "Ejecuta muchos chats de programación con IA en paralelo en tu propia computadora. La versión en la nube te muestra en el teléfono qué te espera y recoge tu respuesta, a través de un hub que no puede leerla.",
  skip: "Saltar al contenido",
  nav: { what: "Para qué sirve", play: "Pruébalo", phone: "En tu teléfono", needs: "Requisitos", questions: "Preguntas", setup: "Instalación" },
  stop: ["Detener todo", "Seguir"],

  shareAlt: "El logo, las palabras «Deja el escritorio. Llévate el enjambre.» y la app del teléfono con una pregunta y sus respuestas como botones",

  hero: {
    head: ["Deja el escritorio.", "Llévate el enjambre."],
    text: "AI Tracking System lleva muchos trabajos a la vez con las herramientas de programación con IA de distintos proveedores, en una computadora o en varias, bajo un solo gestor. Una app de Android muestra qué te espera y recoge tu respuesta.",
    setup: "Cómo instalarlo",
    source: "Ver en GitHub",
    logoAlt: "El logo: el Ojo de Ra y .ai, pintados con espray blanco; la a es una A dentro de un círculo",
  },

  many: {
    head: ["Muchas computadoras.", "Muchas IA.", "Muchos trabajos.", "Un solo gestor."],
    text: "Claude Code en una computadora, Codex a su lado, Copilot en la siguiente: cada uno toma su propia tarea del mismo plan, todos a la vez. Ra los vigila y solo te trae lo que te toca decidir a ti.",
    label: "Un ejemplo",
    machines: [
      ["MacBook Air", [["Claude Code", "Escribir el backend de registro", "trabajando"], ["Codex", "Crear la landing page", "trabajando"]]],
      ["Mac mini", [["Copilot", "Escribir los textos de la página", "hecha"], ["Antigravity", "Revisarla antes del lanzamiento", "pregunta"]]],
    ],
    ra: ["Ra, el gestor", "responde, revisa, envía la siguiente tarea"],
    you: ["Tú", "decides lo que solo tú puedes decidir"],
    items: [
      ["Mezcla proveedores", "Codex, Claude Code, Copilot, Antigravity, Cursor y DeepSeek en un solo plan, cada uno con tu propio inicio de sesión. Cuando uno llega a su límite de uso, los demás siguen."],
      ["Muchos trabajos a la vez", "Tantos como fijes, en un proyecto o en varios. Lo que debe esperar a algo espera; el resto corre."],
      ["Un plan en cada computadora", "Las mismas tareas y el mismo tablero en todas. Una tarea lista va a la computadora que tiene sitio para ella."],
      ["Un gestor por proyecto", "Tú eliges qué IA es. Trabaja en una de tus computadoras y responde también las preguntas sencillas de los chats de las demás."],
    ],
    note: "Varias computadoras en un proyecto llegan con la próxima versión. Todo lo que dé un permiso a un chat en otra computadora te espera siempre a ti.",
  },

  manifesto: {
    head: "Manifiesto",
    lines: [
      ["Ni dios ni amo. Solo agentes.", "Cada chat corre en su propia sesión. Tú escribes el plan, no las órdenes."],
      ["Sigue la tarea verde.", "Verde: todo lo que esperaba está hecho y su chat está libre. Envíala."],
      ["El tablero lo sabe.", "Cada tarea dice por qué espera. Cada problema viene con su solución."],
      ["Duerme. Ra vigila.", "Una IA que tú eliges responde, aprueba y replanifica mientras no estás."],
      ["Tú hablas, Ra calla.", "Escríbele tú a un chat y su tarea es tuya hasta que la devuelvas."],
      ["127.0.0.1 por defecto.", "Sin cuenta. Sin telemetría. El plan es un archivo al que le haces commit."],
    ],
  },

  what: {
    head: "Para qué sirve",
    text: "Un chat con IA es una conversación. Seis son un caos de ventanas: ¿quién espera a quién, quién preguntó algo hace una hora, qué está hecho? Esta app los mantiene en un solo plan y un solo tablero, y te dice lo único que te necesita a ti.",
    steps: [
      ["Escribe el plan", "Las tareas, qué chat se ocupa de cada una y qué espera a qué. Una IA puede escribirlo contigo, y lo ves entero antes de que se guarde nada."],
      ["Deja trabajar a los chats", "Con el reparto automático, los chats libres empiezan lo que está listo, varios a la vez. Cada uno trabaja en tu repositorio, en su propia sesión, e informa del resultado."],
      ["Responde desde el teléfono", "Un chat que necesita una decisión pregunta. Su pregunta está en tu teléfono, con las opciones como botones: toca una y el chat sigue."],
    ],
  },

  play: {
    head: "Dirige un enjambre",
    text: "Seis tareas, tres chats. Las tareas encendidas están listas: envíalas. Un chat te preguntará algo. O déjaselo todo a Ra y mira qué te sigue tocando a ti.",
    note: "Una simulación en esta página: aquí no trabaja ninguna IA y no se envía nada.",
    lanes: ["Claude A", "Codex A", "Codex B"],
    tasks: [
      { id: "T-01", lane: 0, title: "Acordar la API de registro", waits: [], steps: ["lee el plan", "escribe el contrato", "revisa el contrato"] },
      { id: "T-02", lane: 1, title: "Crear la landing page", waits: ["T-01"], steps: ["lee el contrato", "crea el formulario", "ejecuta los tests"] },
      { id: "T-03", lane: 0, title: "Escribir el backend de registro", waits: ["T-01"], steps: ["escribe el endpoint", "pone el límite", "ejecuta los tests"], ask: ["¿Qué debe contar el límite de registro?", "Dirección y correo", "Solo la dirección"] },
      { id: "T-04", lane: 2, title: "Escribir los textos de la página", waits: [], steps: ["lee el plan", "escribe los dos idiomas", "revisa la longitud"] },
      { id: "T-05", lane: 1, title: "Conectar el formulario", waits: ["T-02", "T-03"], steps: ["quita el mock", "llama a la API real", "ejecuta los tests"] },
      { id: "T-06", lane: 2, title: "Publicar la página", waits: ["T-04", "T-05"], steps: ["genera la página", "espera tu visto bueno", "la publica"], ask: ["Todo está en verde. ¿Publico la página?", "Publicar", "Antes la miro otra vez"], yours: true },
    ],
    states: { wait: "espera a", ready: "lista · enviar", lane: "lista · su chat está ocupado", ask: "te pregunta", done: "hecha", idle: "libre", busy: "trabajando" },
    hand: "Tu teléfono",
    calm: "No tienes nada pendiente.",
    raSees: "Ra lo está mirando…",
    yours: "Esta es tuya. Ra no publica.",
    looked: "Ya la miraste. ¿La publico ahora?",
    ra: "Dejárselo a Ra",
    again: "Otra vez",
    sent: "enviada a", answered: "respondiste:", raAnswered: "Ra respondió:", finished: "hecha:", end: "El plan está hecho. Decisiones que tomaste tú:",
  },

  can: {
    head: "Qué puedes hacer",
    imageAlt: "La app de escritorio: un carril por chat, con las tareas que están en marcha, las que esperan y las que te necesitan",
    items: [
      ["Ejecuta chats en paralelo", "Codex, Claude Code, Copilot, Antigravity, Cursor, DeepSeek o cualquier comando, con tu propio inicio de sesión. Los chats que llevas a mano también encajan."],
      ["Haz que te escriban el plan", "Una IA en tu computadora, cualquier otra con copiar y pegar, o tú. Edita en la app las tareas, los prompts y qué espera a qué."],
      ["Mira qué sigue", "Una tarea se desbloquea cuando todo aquello de lo que depende está hecho y su chat está libre. Las demás dicen por qué esperan."],
      ["Déjalo en marcha toda la noche", "Ra, el gestor, es una IA que tú eliges. Responde a los chats, revisa el trabajo y vuelve a enviar las tareas que fallaron."],
      ["Arregla lo que se rompió", "Lo que falló o se omitió se explica en palabras claras, con un prompt que lo arregla y botones para decidir."],
      ["Sobrevive a los límites de uso", "Un chat que agotó su cuota espera a que se restablezca y luego sigue solo."],
      ["Decide hasta dónde puede llegar un chat", "Solo leer, editar archivos o acceso total. Un paso rechazado te llega con su riesgo, para que lo permitas o no."],
      ["Tenlo siempre encima", "Una ventana pequeña se queda sobre tu editor: quién hace qué, y un clic para actuar."],
      ["Mira cuánto consume", "Tiempo, llamadas a herramientas, tokens y lo llena que está la conversación, mientras trabaja."],
    ],
  },

  phone: {
    head: "En tu teléfono",
    text: "Cuatro pantallas de la app de Android, con un proyecto de ejemplo. Las imágenes de esta página están en inglés. Las apps están en inglés y en turco.",
    screens: [
      ["Lo que te espera", "La pregunta, con sus opciones como botones. La recomendada va rellena.", "La app del teléfono: el ojo, una tarea que espera y su pregunta con dos respuestas como botones"],
      ["Cada tarea", "Por qué espera y qué fue lo último que escribió su chat. Escríbele, déjala para luego o detenla.", "Una tarea en el teléfono: su pregunta, por qué espera, lo que escribió el chat y un campo para escribirle"],
      ["Cada proyecto", "Su tablero: qué te espera, qué está en marcha, qué sigue.", "El tablero de un proyecto en el teléfono: qué te espera, qué está en marcha, qué sigue"],
      ["El gestor", "La misma conversación que en el escritorio, con imágenes de la cámara o de tus fotos.", "La conversación con el gestor en el teléfono"],
    ],
    more: [
      ["Notificaciones", "Con la app cerrada, si las quieres. La pantalla de bloqueo solo dice que algo espera."],
      ["Detener todo", "Un botón, en todas las computadoras a las que se pueda llegar."],
      ["Tu huella para lo arriesgado", "Dar un permiso a un chat desde el teléfono requiere una segunda clave que te pide la huella cada vez. En la próxima versión, esa clave también cambia cuánto puede hacer un chat, una vez que lo permitas en la computadora."],
    ],
  },

  computers: {
    head: "Varias computadoras, un proyecto",
    text: "Abre el proyecto también en una segunda computadora y las dos trabajan en él, a través del mismo hub.",
    items: [
      ["Un solo plan.", "Una tarea que añades o cambias en una también cambia en la otra, aunque estuviera apagada. Si las dos cambiaron lo mismo, ves ambas versiones y eliges."],
      ["Un solo tablero.", "Cada tarea dice en qué computadora trabaja su chat. Lo que se termina en una queda terminado en todas."],
      ["El trabajo va adonde hay sitio.", "Con el reparto automático, una tarea lista va a la otra computadora cuando su chat no está configurado aquí, llegó a su límite de uso o ya hay suficientes chats en marcha. Esa computadora decide según sus propios ajustes."],
      ["Responde desde cualquiera.", "Lo que pregunta un chat aparece en tus otras computadoras, y el gestor responde las preguntas sencillas. Un permiso se da en la computadora donde corre el chat."],
    ],
    note: "Esto llega con la próxima versión. Se probó con dos copias de la app en un solo Mac y un hub real, todavía no con dos Mac.",
    imageAlt: "Dos carriles del tablero: Claude A trabaja en un MacBook Air y su tarea te necesita, con su pregunta; Codex A trabaja en esta computadora",
    caption: "Claude A corre en el MacBook Air y pregunta. Codex A corre en esta computadora.",
  },

  way: {
    head: "El hub no puede leerlo",
    text: "Entre tus computadoras y tu teléfono está el hub, un pequeño servidor tuyo. Transmite lo que va cifrado para los dispositivos que aprobaste. Los chats nunca corren ahí.",
    message: "¿Qué debe contar el límite de registro?",
    computer: ["Tu computadora", "Los chats y el gestor trabajan aquí."],
    hub: ["El hub", "Transmite esto."],
    phone: ["Tu teléfono", "Lo lees y respondes."],
    type: "Escribe algo aquí",
    live: "Se cifra en tu navegador mientras escribes, con AES-256-GCM, y no se envía a ninguna parte. La app usa el mismo cifrado, con claves que solo tienen tus dispositivos.",
    noiseLabel: "Caracteres ilegibles",
  },

  security: {
    head: "La seguridad, en breve",
    items: [
      ["El hub no puede leer", "tus tareas, conversaciones, imágenes ni comandos. Van cifrados para los dispositivos que aprobaste."],
      ["El hub no puede dar órdenes.", "Tu computadora solo hace lo que ha firmado un dispositivo en el que confía. La confianza viene de un código que escribes tú."],
      ["Un teléfono perdido", "se quita en la computadora. Lo que se escriba después queda cerrado para él."],
      ["Lo que el hub sí ve:", "nombres de dispositivos, identificadores de proyectos, cuándo y cuánto se envía, y desde qué dirección."],
      ["Lo que esto no impide:", "un chat con acceso total corre con tu usuario y podría llevarse las claves de tu computadora."],
      ["Hasta dónde fiarse:", "ningún experto en seguridad lo ha revisado. Lo hizo un chat de IA aparte, en cuatro rondas, en diciembre de 2026. Lo que calificó de crítico, alto o medio está cerrado; algunos puntos menores siguen abiertos. No ha visto lo más nuevo, como varias computadoras en un proyecto."],
    ],
    link: "Leerlo todo en GitHub (en inglés)",
    imageAlt: "Los ajustes de Cloud en la app de escritorio: el código de esta computadora, el campo para aprobar un dispositivo, y una computadora y un teléfono aprobados",
    caption: "Tú decides qué dispositivo entra: Settings → Cloud en la app de escritorio.",
  },

  needs: {
    head: "Dónde funciona",
    text: "Con una computadora basta. El teléfono y las demás computadoras son opcionales, y solo ellos necesitan un servidor.",
    columns: ["Sistema", "Qué hace ahí", "Qué necesita"],
    rows: [
      ["macOS", "La app de escritorio, con todo: se instala con doble clic, se actualiza sola y abre los chats en ventanas de Terminal.", "macOS 13 o posterior"],
      ["Windows", "La app de escritorio. Tú compilas el instalador (.exe) desde el código fuente; no lleva firma de código. Todavía sin actualización con un clic ni ventanas de Terminal para los chats.", "Windows 10 o posterior"],
      ["Linux", "La app de escritorio, como un .AppImage que compilas desde el código fuente. Todavía sin actualización con un clic ni ventanas de Terminal para los chats.", "Un escritorio de 64 bits"],
      ["Android", "La app del teléfono: preguntas, tareas, el gestor, notificaciones. Tú la compilas y la pasas al teléfono por cable.", "Android 12 o posterior"],
      ["Tu servidor", "El hub, para el teléfono y las demás computadoras. Transmite lo que no puede leer.", "Ubuntu 24.04, 1 GB de memoria, un nombre de dominio"],
      ["iPhone", "No hay app para él.", "Todavía no"],
    ],
    alsoHead: "Además, en tu computadora",
    also: [
      ["Para compilar la app", "Node.js 22.12 o posterior, y git. La app instalada no necesita Node.js."],
      ["Para chats que trabajan solos", "Al menos una herramienta de IA de la lista de arriba, con la sesión iniciada en tu propia cuenta. Sin ninguna, los chats funcionan con copiar y pegar."],
      ["Para compilar la app del teléfono", "Una terminal de Mac o Linux, JDK 17 o posterior y el Android SDK con la plataforma 37.1."],
    ],
    link: "Instalar la app de escritorio (en inglés)",
  },

  state: {
    head: "En qué punto está",
    tried: ["Probado", "En un teléfono con Android 12 y un servidor real: emparejar, responder, escribir al gestor con una imagen, detener, cambiar de red, notificaciones con el teléfono bloqueado, dar un permiso con la huella."],
    untried: ["Sin probar todavía", "Dos Mac reales en un proyecto. Una computadora con Windows o Linux en el hub, más allá de los tests automáticos. La app del teléfono con un lector de pantalla. La versión firmada de la app del teléfono con un hub real y en un teléfono real."],
    next: ["En la próxima versión", "Varias computadoras en un proyecto, y cambiar desde el teléfono cuánto puede hacer un chat. Ambas cosas están escritas y no están en la versión 0.3.0."],
    missing: ["Todavía no existe", "Una app para iPhone. Una app de escritorio lista para descargar: la compilas desde el código fuente, en un Mac con doble clic."],
  },

  faq: {
    head: "Preguntas",
    items: [
      ["¿Trae su propia IA?", "No. Inicia las herramientas de IA de tu computadora, como Claude Code o Codex, con tu propio inicio de sesión y tu propia suscripción. Un chat que llevas a mano también funciona, con copiar y pegar."],
      ["¿Necesito la versión en la nube?", "En una sola computadora, no. Ahí la app de escritorio funciona sin hub, sin teléfono y sin cuenta. El hub es para el teléfono y para las demás computadoras."],
      ["¿Mi código va al hub?", "Tu repositorio no. El plan, el tablero, las preguntas, las respuestas y las imágenes sí, cifrados para tus dispositivos; un chat puede citar código en lo que escribe. Las herramientas de IA hablan con sus propios proveedores, igual que sin esta app."],
      ["¿Mi computadora tiene que seguir encendida?", "Sí, los chats y el gestor trabajan ahí. Mientras está apagada, el teléfono muestra cuándo se la vio por última vez y el último tablero, y no envía nada."],
      ["¿Y si el hub se cae?", "Los chats de tus computadoras siguen. El teléfono y las otras computadoras reciben lo que se perdieron cuando el hub vuelve."],
      ["¿Qué me deja a mí el gestor?", "Gastar dinero, las cuentas, los términos legales, publicar y borrar."],
      ["¿Puedo usarlo en el trabajo?", "Sí, y para tus clientes. Puedes leerlo, modificarlo y compartirlo, pero no ofrecerlo a otros como un producto comercial que compita con este. Lo que cuenta es el texto de la licencia."],
    ],
  },

  term: {
    head: "Háblale",
    text: "Una terminal como debe ser: responde y no guarda nada.",
    label: "Escribe un comando",
    hello: "eres root. escribe help o pulsa uno de abajo.",
    unknown: "ese comando no existe. aquí tampoco hay órdenes. prueba con help.",
    chips: ["help", "manifesto", "needs", "ra", "sudo"],
    replies: {
      help: "manifesto · needs · play · hub · guide · ra · stop · lang · whoami · sudo · clear",
      whoami: "root. el plan lo escribiste tú.",
      sudo: "ni dios ni amo. nunca te hizo falta.",
      ra: "ra parpadeó. te vio.",
      stop: "todo se detuvo. escribe stop otra vez para seguir.",
      go: "todo sigue.",
      play: "sigue la tarea encendida.",
      hub: "escribe ahí. mira lo que recibe el hub.",
      guide: "cada paso está escrito.",
      lang: "sin fronteras. escribe lang y uno de estos:",
    },
  },

  setup: {
    head: "Móntalo tú",
    text: "La versión en la nube no está en ninguna tienda de apps: tú pones en marcha tu propio hub y compilas la app del teléfono. La guía recorre cada paso.",
    guideLink: "Abrir la guía de instalación (en inglés)",
    stepsHead: "En qué consiste la instalación",
    steps: ["El hub va a tu servidor, con un solo script.", "La app del teléfono se compila, se firma con una clave tuya y se pasa al teléfono por cable.", "Escribes el código de cada dispositivo una vez, en la computadora."],
    needHead: "Qué necesitas",
    need: ["La app de escritorio en tu computadora", "Un teléfono con Android 12 o posterior, y un cable", "Un servidor con Ubuntu 24.04 y 1 GB de memoria, y un nombre de dominio para el hub"],
    source: "El código fuente de la app de escritorio, del hub y de la app del teléfono está en GitHub, con sus guías, bajo la Functional Source License (FSL-1.1-ALv2).",
    sourceLink: "Abrir el repositorio",
  },

  foot: { line: "Sin cookies, sin rastreo.", license: "Licencia (en inglés)", changes: "Novedades (en inglés)", security: "Seguridad (en inglés)" },
};
