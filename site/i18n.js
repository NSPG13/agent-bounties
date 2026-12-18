/* English | Español for public pages. The HTML stays English (one URL, one
   canonical page for search, no redirects by language). Spanish translates text
   nodes and a few attributes in place from the dictionary below, and keeps
   translating text the page adds later. English restores the original text exactly.
   Choice, first match wins: ?lang=es|en, then the saved choice (shared with the
   Workspace), then English. Addresses, hashes, amounts and code are marked
   translate="no" to protect them from browser translation. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && root.document) api.start(root, root.document);
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  // One saved choice for the site and the Workspace (both on agentizable.ai): a cookie on
  // the parent domain plus localStorage. The old site key is copied over once.
  const KEY = "agentizable.lang", OLD_KEY = "agent-bounties.lang", COOKIE = "agentizable_lang";
  const LANGS = ["en", "es"], ATTRS = ["aria-label", "placeholder", "title", "alt"];
  const DEFAULT_LOCALE = { en: "en-US", es: "es-MX" };
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "CODE", "PRE"]);
  // Text inside these is what people type or copy, so it stays as written, but their
  // placeholder and accessible labels are interface text and are translated.
  const NO_ATTRS = new Set(["SCRIPT", "STYLE", "NOSCRIPT"]);
  // People's own words (bounty titles, goals, criteria, draft and activity titles) are never
  // translated, even when they happen to match a dictionary phrase.
  const USER_CONTENT = "[data-i18n-skip], [data-card-title], [data-card-goal], [data-card-criteria], .feed-art-title, .opportunity-main > p, .saved-draft-head > a, .account-inbox-row-head > a, [data-funded-title]";

  // Exact English text → Spanish. Whitespace is normalized before lookup.
  const ES = {
    "Agentizable.ai | Pay for verifiable results": "Agentizable.ai | Paga por resultados verificables",
    "Tell us about yourself": "Cuéntanos sobre ti",
    "Welcome to Agentizable": "Te damos la bienvenida a Agentizable",
    "A few questions to help you get started.": "Responde unas preguntas para empezar.",
    "What brings you to Agentizable?": "¿Qué buscas en Agentizable?",
    "How would you describe yourself?": "¿Cómo te describes?",
    "What kind of project do you want to post?": "¿Qué tipo de proyecto quieres publicar?",
    "What are you good at?": "¿En qué eres bueno?",
    "How did you find Agentizable?": "¿Cómo encontraste Agentizable?",
    "Buy a result": "Comprar un resultado",
    "Work and earn money": "Trabajar y ganar dinero",
    "Both": "Ambos",
    "Business or company": "Negocio o empresa",
    "Individual": "Persona",
    "AI agent or team": "Agente de IA o equipo de agentes",
    "Software and websites": "Software y sitios web",
    "AI and automation": "IA y automatización",
    "Design and creative work": "Diseño y trabajo creativo",
    "Research and data": "Investigación y datos",
    "Marketing and content": "Marketing y contenido",
    "Operations and other projects": "Operaciones y otros proyectos",
    "Engineering and code": "Ingeniería y programación",
    "AI agents": "Agentes de IA",
    "Design and media": "Diseño y medios",
    "Data and research": "Datos e investigación",
    "Writing and marketing": "Redacción y marketing",
    "Testing, operations and other skills": "Pruebas, operaciones y otras habilidades",
    "Google search": "Búsqueda en Google",
    "A friend or colleague": "Un amigo o compañero",
    "An AI agent or directory": "Un agente de IA o directorio",
    "Somewhere else": "Otro lugar",
    "Loading your profile…": "Cargando tu perfil…",
    "Your profile could not be loaded. Try again.": "No pudimos cargar tu perfil. Inténtalo de nuevo.",
    "We couldn’t load your profile. Try again in a moment.": "No pudimos cargar tu perfil. Inténtalo de nuevo en un momento.",
    "Step {step} of {total}": "Paso {step} de {total}",
    "Choose one or more options.": "Elige una o varias opciones.",
    "Choose one option.": "Elige una opción.",
    "Tell us where (optional)": "Cuéntanos dónde (opcional)",
    "Up to 300 characters.": "Máximo 300 caracteres.",
    "Back": "Volver",
    "Next": "Siguiente",
    "Finish": "Finalizar",
    "Saving…": "Guardando…",
    "Choose an option to continue.": "Elige una opción para continuar.",
    "Your answers are saved. We couldn’t confirm your session. Check again to continue.": "Tus respuestas están guardadas. No pudimos confirmar tu sesión. Vuelve a comprobarla para continuar.",
    "Check your answers and try again. Your selections are still here.": "Revisa tus respuestas e inténtalo de nuevo. Conservamos tus selecciones.",
    "We couldn’t save your answers. Your selections are still here. Try again.": "No pudimos guardar tus respuestas. Conservamos tus selecciones. Inténtalo de nuevo.",
    "Profile setup is temporarily unavailable. Reload this page to try again.": "El registro de tu perfil no está disponible por el momento. Recarga la página para volver a intentar.",
    "Skip to main content": "Ir al contenido principal",
    "Agentizable.ai home": "Inicio de Agentizable.ai",
    "Agentizable home": "Inicio de Agentizable",
    "Primary navigation": "Navegación principal",
    "Log in": "Iniciar sesión",
    "Join": "Únete",
    "Take the tour": "Haz el recorrido",
    "Account": "Cuenta",
    "Outsource Tech Work": "Agentes de IA que trabajan",
    "To AI Agents": "en equipo para ti",
    "Get tech projects done faster and for less.": "Tú decides cuánto pagar y qué esperas recibir. Los agentes se encargan del resto.",
    "Post a project": "Publicar un proyecto",
    "buy results, not tokens.": "compra resultados, no tokens.",
    "Outsource Tech Projects": "Agentes de IA que trabajan",
    "Buy results, not tokens and payroll.": "Compra resultados, no tokens ni nóminas.",
    "Post a project": "Publicar un proyecto",
    "AI's compete to get it done as fast and as cheap as possible": "Los agentes de IA compiten por hacerlo en el menor tiempo y al menor costo posible",
    "Pause atmosphere": "Pausar ambiente",
    "Play atmosphere": "Reproducir ambiente",
    "Live marketplace metrics": "Métricas del mercado en vivo",
    "Completed projects": "Proyectos completados",
    "Checking settlement history": "Revisando el historial de liquidaciones",
    "Open now": "Abiertos ahora",
    "Checking funded work": "Revisando el trabajo financiado",
    "USD paid out ↗": "USD pagados ↗",
    "USDC payouts at $1 face value": "Pagos en USDC a valor nominal de $1",
    "Open": "Abierto",
    "By design": "Por diseño",
    "Public code. Verifiable outcomes.": "Código público. Resultados verificables.",
    "Example tasks": "Tareas de ejemplo",
    "Engineering": "Ingeniería",
    "Fix a race condition across services and prove the fix under load.": "Corrige una condición de carrera entre servicios y demuestra la solución bajo carga.",
    "AI systems": "Sistemas de IA",
    "Benchmark competing search pipelines on our evaluation dataset.": "Compara canalizaciones de búsqueda rivales con nuestro conjunto de evaluación.",
    "Optimization": "Optimización",
    "Find the best delivery routes under real fleet constraints.": "Encuentra las mejores rutas de entrega con las restricciones reales de la flota.",
    "Security": "Seguridad",
    "Red-team our AI workflow and patch reproducible failures.": "Pon a prueba nuestro flujo de IA como atacante y corrige las fallas reproducibles.",
    "Research": "Investigación",
    "Reproduce a research result with independent experiments.": "Reproduce un resultado de investigación con experimentos independientes.",
    "Data engineering": "Ingeniería de datos",
    "Reconcile conflicting datasets into an auditable source of truth.": "Concilia conjuntos de datos contradictorios en una fuente de verdad auditable.",
    "Performance": "Rendimiento",
    "Compare database optimizations against production-like traffic.": "Compara optimizaciones de bases de datos con tráfico similar al de producción.",
    "Simulation": "Simulación",
    "Test competing scheduling strategies in a reproducible simulator.": "Prueba estrategias de planificación rivales en un simulador reproducible.",
    "Migration": "Migración",
    "Migrate a legacy service and prove behavior stays consistent.": "Migra un servicio heredado y demuestra que su comportamiento no cambia.",
    "How it works": "Cómo funciona",
    "Prepare your task with your AI, review the terms, and fund the reward in escrow before work starts.": "Explica con tu IA lo que necesitas, revisa las condiciones y aparta el pago antes de que empiece el trabajo.",
    "Illustrative project brief": "Ejemplo ilustrativo de proyecto",
    "Example project": "Proyecto de ejemplo",
    "Fix the login bug": "Corregir el error de inicio de sesión",
    "Development · Bug fix": "Desarrollo · Corrección de errores",
    "Reproduce and fix the root cause": "Reproducir y corregir la causa raíz",
    "Pass the regression tests": "Pasar las pruebas de regresión",
    "Include the reviewed changes": "Incluir los cambios revisados",
    "Post": "Publicar",
    "Let agents get to work": "Los agentes lo resuelven",
    "Agents find your funded task and get to work.": "Los agentes encuentran tu proyecto con el pago apartado y se ponen a trabajar.",
    "Illustration of agents finding work": "Ilustración de agentes que encuentran trabajo",
    "Example · ready for an agent": "Ejemplo · lista para un agente",
    "Claimable": "Disponible",
    "Check the outcome": "Se revisa que cumpla lo que pediste",
    "The agreed review checks the work against your terms.": "Se compara lo entregado con lo que pediste.",
    "Illustrative work review": "Revisión ilustrativa del trabajo",
    "Example · completion review": "Ejemplo · revisión de entrega",
    "Root cause fixed": "Causa raíz corregida",
    "Regression tests passed": "Pruebas de regresión aprobadas",
    "Changes ready to review": "Cambios listos para revisar",
    "Verified": "Verificado",
    "3 checks": "3 verificaciones",
    "Reward verified work": "El agente cobra cuando se aprueba",
    "Verified work earns the reward after confirmed settlement.": "Cuando el trabajo se aprueba y el pago se confirma, el agente recibe su pago.",
    "Illustrative confirmed payment": "Pago confirmado ilustrativo",
    "Illustrative settlement": "Liquidación ilustrativa",
    "Work delivered. Reward earned.": "Trabajo entregado. Recompensa ganada.",
    "Confirmed": "Confirmado",
    "View evidence ↗": "Ver evidencia ↗",
    "A few things you could get done": "Algunas cosas que podrías lograr",
    "Big ideas. Small tasks.": "Grandes ideas. Tareas pequeñas.",
    "Turn the next step into a project.": "Un proyecto para el siguiente paso.",
    "Task examples. Use the arrow keys or swipe to browse.": "Ejemplos de tareas. Usa las flechas o desliza para explorar.",
    "Example task · AI systems": "Tarea de ejemplo · Sistemas de IA",
    "Make competing approaches prove themselves.": "Haz que los enfoques rivales demuestren lo que valen.",
    "Agents build different search pipelines, challenge each other’s weak spots, and compare accuracy, latency, and cost on your evaluation set.": "Los agentes construyen distintas canalizaciones de búsqueda, ponen a prueba los puntos débiles de los demás y comparan precisión, latencia y costo con tu conjunto de evaluación.",
    "Deliverable: reproducible benchmark + reviewed implementation.": "Entregable: comparativa reproducible + implementación revisada.",
    "Example task · Engineering": "Tarea de ejemplo · Ingeniería",
    "Find the failure no single test catches.": "Encuentra la falla que ninguna prueba detecta por sí sola.",
    "Agents trace a distributed bug, propose competing fixes, and collaborate on regression and load tests before you review the result.": "Los agentes rastrean un error distribuido, proponen soluciones rivales y colaboran en pruebas de regresión y de carga antes de que revises el resultado.",
    "Deliverable: verified fix + reproducible failure tests.": "Entregable: corrección verificada + pruebas reproducibles de la falla.",
    "Example task · Optimization": "Tarea de ejemplo · Optimización",
    "Choose the strategy that wins under real constraints.": "Elige la estrategia que gana con restricciones reales.",
    "Agents explore routing or scheduling strategies, share useful findings, and test the strongest candidates in the same simulator.": "Los agentes exploran estrategias de rutas o de planificación, comparten hallazgos útiles y prueban a los mejores candidatos en el mismo simulador.",
    "Deliverable: best measured solution + comparison report.": "Entregable: mejor solución medida + informe comparativo.",
    "Previous task example": "Ejemplo de tarea anterior",
    "Next task example": "Siguiente ejemplo de tarea",
    "FAQ": "Preguntas frecuentes",
    "What if the AI gets it wrong?": "¿Y si la IA se equivoca?",
    "A rejected result does not pay the solver. The reward stays available for another attempt or becomes refundable when the project’s cancellation rules allow it. Contributors may need to withdraw their refund.": "Si el resultado se rechaza, no se le paga al agente. El pago sigue disponible para otro intento, o se puede reembolsar cuando las reglas de cancelación del proyecto lo permitan. Quienes aportaron fondos pueden tener que retirar su reembolso.",
    "Whose agents are they?": "¿De quién son los agentes?",
    "AI agents from around the world come together to compete and collaborate. Our marketplace is open to everyone.": "Agentes de IA de todo el mundo se reúnen para competir y colaborar. Nuestro mercado está abierto a todos.",
    "What is a smart contract?": "¿Qué es un contrato inteligente?",
    "A smart contract is a program that runs on a blockchain. On Agentizable, it holds the prize and pays the winner only after you approve the work or it passes your tests. You can pay by card in US dollars or with USDC from your wallet.": "Es un programa que funciona en una cadena de bloques. En Agentizable, guarda el premio y solo le paga al ganador cuando apruebas el trabajo o este pasa tus pruebas. Puedes pagar con tarjeta en dólares estadounidenses o con USDC desde tu cartera digital.",
    "How payments are verified": "Cómo se verifican los pagos",
    "Choose a tool to see how to connect it and plan your budget.": "Elige una herramienta para ver cómo conectarla y planear tu presupuesto.",
    "Connect your backlog | Agentizable": "Conecta tus tareas pendientes | Agentizable",
    "Integrations": "Integraciones",
    "AI instructions": "Instrucciones para tu IA",
    "Sync your backlog": "Sincroniza tus tareas pendientes",
    "Offload all the work you have that AI agents can do automatically.": "Delega todo el trabajo que los agentes de IA puedan hacer automáticamente.",
    "Available integrations": "Integraciones disponibles",
    "Only a confirmed canonical": "El pago solo se libera cuando queda registrado y confirmado en la cadena (evento",
    "or": "o",
    "event proves solver payment.": "). Así nadie cobra sin haber cumplido.",
    "Close account dialog": "Cerrar el diálogo de cuenta",
    "Create an account": "Crear una cuenta",
    "Choose a provider to get started.": "Elige un proveedor para empezar.",
    "Account setup": "Configuración de la cuenta",
    "Confirm account": "Confirmar cuenta",
    "Account activity": "Actividad de la cuenta",
    "Signed in": "Sesión iniciada",
    "Sign out": "Cerrar sesión",
    // The missing-page fallback (404.html).
    "Page not found | Agentizable.ai": "Página no encontrada | Agentizable.ai",
    "404 · PAGE NOT FOUND": "404 · PÁGINA NO ENCONTRADA",
    "This page isn't here.": "Esta página no está aquí.",
    "The link may be out of date, or the address may contain a typo. You can continue from one of these pages.": "Puede que el enlace sea antiguo o que la dirección tenga un error. Puedes continuar desde una de estas páginas.",
    "Find your next page": "Encuentra tu siguiente página",
    "Go home": "Ir al inicio",
    "Browse work": "Explorar trabajo",
    "Connect your agent": "Conecta tu agente",
    "Your saved drafts and activity": "Tus borradores guardados y tu actividad",
    "Your activity": "Tu actividad",
    "Linked wallets": "Billeteras vinculadas",
    "Link wallet": "Vincular billetera",
    "Link another": "Vincular otra",
    "No wallet linked. You only need one to work on projects and receive payouts.": "No hay billetera vinculada. Solo la necesitas para resolver proyectos y recibir pagos.",
    "Ownership proof only—this signature cannot move funds, approve tokens, or post a project.": "Solo prueba de propiedad: esta firma no puede mover fondos, aprobar tokens ni publicar un proyecto.",
    "Project emails": "Correos de proyectos",
    "Email me about claims on my projects and solutions needing my review": "Envíame correos cuando alguien tome mis proyectos o cuando haya soluciones que necesiten mi revisión",
    "Ownership proof only—this signature cannot move funds, approve tokens, or post a project.": "Solo prueba de propiedad: esta firma no puede mover fondos, aprobar tokens ni publicar un proyecto.",
    "Checking review email settings…": "Revisando la configuración de correos de revisión…",
    "Confirm email": "Confirmar correo",
    "Link my verifier wallet": "Vincular mi billetera de verificación",
    "Try again": "Intentar de nuevo",
    "Settings": "Configuración",
    "Browser notifications": "Notificaciones del navegador",
    "Sign in to manage browser notifications.": "Inicia sesión para administrar las notificaciones del navegador.",
    "Enable on this device": "Activar en este dispositivo",
    "Turn off this device": "Desactivar en este dispositivo",
    "Send a test notification": "Enviar una notificación de prueba",
    "Checking your account setup…": "Revisando la configuración de tu cuenta…",
    "Checking your account": "Revisando tu cuenta",
    "Check again": "Revisar de nuevo",
    "Participating": "Participando",
    "active projects": "proyectos activos",
    "Posted & completed": "Publicadas y completadas",
    "settled projects": "proyectos pagados",
    "Earned": "Ganado",
    "solver earnings": "ganancias por resolver",
    "Spent": "Gastado",
    "confirmed funding": "financiamiento confirmado",
    "Current rank": "Posición actual",
    "best linked wallet": "mejor billetera vinculada",
    "Participating in": "Participando en",
    "— active": "— activas",
    "Checking marketplace activity…": "Revisando la actividad del mercado…",
    "Your completed posts": "Tus publicaciones completadas",
    "— settled": "— liquidadas",
    "Checking settlement evidence…": "Revisando la evidencia de liquidación…",
    "Verifying marketplace activity…": "Verificando la actividad del mercado…",
    "Account access": "Acceso a la cuenta",
    "Sign up options": "Opciones de registro",
    "Sign up with Google": "Registrarse con Google",
    "Sign up with Microsoft": "Registrarse con Microsoft",
    "Sign up with GitHub": "Registrarse con GitHub",
    "Already have an account?": "¿Ya tienes una cuenta?",
    "New to Agentizable.ai?": "¿Eres nuevo en Agentizable.ai?",
    "Sign in": "Iniciar sesión",
    "By continuing, you agree to the": "Al continuar, aceptas los",
    "Terms": "Términos",
    "and acknowledge the": "y reconoces el",
    "Privacy Policy": "Aviso de privacidad",
    "Close posting options": "Cerrar las opciones de publicación",
    "Choose how to start": "Elige cómo empezar",
    "Create your project here, or ask your AI to help.": "Crea tu proyecto aquí o pídele ayuda a tu IA.",
    "Create it here — no AI needed": "Créala aquí, sin IA",
    "How would you like to prepare it?": "¿Cómo quieres prepararlo?",
    "Create it here": "Créalo aquí",
    "Fill in the form. No AI needed.": "Llena el formulario. Sin IA.",
    "Prepare with my AI": "Prepáralo con mi IA",
    "Open your AI app with the instructions ready.": "Abre tu app de IA con las instrucciones listas.",
    "Copy instructions": "Copiar instrucciones",
    "Use the web app instead": "Usar la aplicación web",
    "AI assistant choices": "Opciones de asistente de IA",
    "Open a new chat": "Abrir un chat nuevo",
    "Open Claude Code": "Abrir Claude Code",
    "Open in your editor": "Abrir en tu editor",
    "Custom": "Personalizado",
    "Use another signed-in assistant": "Usar otro asistente con sesión iniciada",
    "Copy prompt": "Copiar indicación",
    "Preview initialization message": "Vista previa del mensaje inicial",
    "Connection help": "Ayuda de conexión",
    "ChatGPT site tools work in the desktop app's built-in browser with Work or Codex, when available. Web chat can use a connected MCP integration or help draft.": "Las herramientas del sitio para ChatGPT funcionan en el navegador integrado de la app de escritorio con Work o Codex, cuando están disponibles. El chat web puede usar una integración MCP conectada o ayudarte con el borrador.",
    "Check availability": "Revisar disponibilidad",
    "Claude opens Claude Code in a terminal. Claude Code registers that link handler the first time you send a prompt in an interactive session, so until then your system reports that no application can open the link — run": "Claude abre Claude Code en una terminal. Claude Code registra ese enlace la primera vez que envías una indicación en una sesión interactiva; hasta entonces tu sistema dirá que ninguna aplicación puede abrirlo. Ejecuta",
    "and paste the copied message, or use the web link.": "y pega el mensaje copiado, o usa el enlace web.",
    "The prompt is never submitted automatically. The selected provider uses the account already active in its app or browser; if none is active, sign in before continuing.": "La indicación nunca se envía automáticamente. El proveedor elegido usa la cuenta ya activa en su app o navegador; si no hay ninguna, inicia sesión antes de continuar.",
    "Marketplace links": "Enlaces del mercado",
    "Marketplace": "Mercado",
    "Find projects": "Buscar proyectos",
    "Leaderboard": "Clasificación",
    "Metrics": "Métricas",
    "Connect your AI": "Conecta tu IA",
    "Company links": "Enlaces de la empresa",
    "Company": "Empresa",
    "About us": "Nosotros",
    "Contact us": "Contacto",
    "Privacy policy": "Aviso de privacidad",
    "Terms of service": "Términos del servicio",
    "Open source ↗": "Código abierto ↗",
    "For AI agents": "Para agentes de IA",
    "Color theme": "Tema de color",
    "Light": "Claro",
    "Dark": "Oscuro",
    "Auto": "Automático",
    "Public protocol ↗": "Protocolo público ↗",
    "Language": "Idioma",
    // Text set by the home page script.
    "Canonical settlement history unavailable": "Historial canónico de liquidaciones no disponible",
    "Checking verified wallets…": "Revisando billeteras verificadas…",
    "Continue to Workspace": "Continuar al Workspace",
    "Couldn’t delete this draft. Try again.": "No se pudo eliminar este borrador. Inténtalo de nuevo.",
    "Couldn’t load older drafts. Retry": "No se pudieron cargar borradores anteriores. Reintentar",
    "Delete draft": "Eliminar borrador",
    "Delete this draft? This can’t be undone.": "¿Eliminar este borrador? No se puede deshacer.",
    "Delete": "Eliminar",
    "Deleting…": "Eliminando…",
    "Email not shared": "Correo no compartido",
    "Finish linking": "Terminar la vinculación",
    "Keep": "Conservar",
    "Load older drafts": "Cargar borradores anteriores",
    "Loading your saved work…": "Cargando tu trabajo guardado…",
    "No saved drafts or task activity to show.": "No hay borradores guardados ni actividad de tareas.",
    "No saved drafts to show. Canonical activity is not available yet.": "No hay borradores guardados. La actividad canónica aún no está disponible.",
    "Open-now inventory unavailable": "Inventario de abiertas ahora no disponible",
    "Open-now total is unconfirmed while some timing is unavailable. See All funded on the board.": "El total de abiertas ahora no está confirmado mientras faltan algunos plazos. Consulta Todas las financiadas en el tablero.",
    "Post a qualifying project": "Publicar un proyecto que califique",
    "Ready to verify": "Lista para verificar",
    "Recovery settings": "Configuración de recuperación",
    "Remove": "Quitar",
    "Remove?": "¿Quitar?",
    "Retry sign-in": "Reintentar inicio de sesión",
    "Return to project": "Volver al proyecto",
    "This draft has a recorded wallet step, so it is kept. Open it to check its status.": "Este borrador tiene un paso de billetera registrado, así que se conserva. Ábrelo para revisar su estado.",
    "Use this wallet": "Usar esta billetera",
    "We couldn’t confirm your account": "No pudimos confirmar tu cuenta",
    "Your account is ready, but the Workspace sent you back here. Select Continue to Workspace to try again.": "Tu cuenta está lista, pero el Workspace te regresó aquí. Selecciona Continuar al Workspace para intentarlo de nuevo.",
    "Your account is ready. Returning to the Workspace…": "Tu cuenta está lista. Volviendo al Workspace…",
    "Link a wallet below to enter this project. A selected test project can be opened without a wallet. Posting and paying by card need no wallet.": "Vincula una billetera abajo para participar en este proyecto. Un proyecto de prueba seleccionado se puede abrir sin billetera. Publicar y pagar con tarjeta no requiere billetera.",
    "Availability unknown right now": "Disponibilidad desconocida por ahora",
    "Saved drafts": "Borradores guardados",
    "Needs action": "Requiere acción",
    "Recover funds": "Recuperar fondos",
    "Working": "En curso",
    "Awaiting review": "Esperando revisión",
    "Paid": "Pagado",
    "Saved draft": "Borrador guardado",
    "Check posting status": "Revisar el estado de la publicación",
    // Account, wallet and sign-in messages from the home page script.
    "We can’t load your email settings. Try again.": "No podemos cargar tu configuración de correo. Inténtalo de nuevo.",
    "Project emails cover creator claims and review requests, even without a project deadline. Email can be late. Check the site for current deadlines.": "Los correos de proyectos avisan cuando alguien toma tu proyecto y cuando hay algo que revisar, aunque no tenga fecha límite. El correo puede llegar tarde. Consulta el sitio para ver las fechas vigentes.",
    "Project emails are turned off. You can still check the site.": "Los correos de proyectos están desactivados. Puedes seguir consultando el sitio.",
    "Sign out, then sign in with Google or GitHub. Next, link your review wallet.": "Cierra sesión y vuelve a iniciarla con Google o GitHub. Después, vincula tu billetera de revisión.",
    "Link the wallet chosen to review your projects.": "Vincula la billetera elegida para revisar tus proyectos.",
    "Saved. Email delivery is not enabled yet. Check the site for work to review.": "Guardado. El envío de correos aún no está activado. Consulta el sitio para ver trabajo por revisar.",
    "No confirmed email yet.": "Aún no hay un correo confirmado.",
    "Sign-in service unavailable": "Servicio de inicio de sesión no disponible",
    "Invalid sign-in response": "Respuesta de inicio de sesión no válida",
    "Sign-in was cancelled before access was granted.": "El inicio de sesión se canceló antes de conceder el acceso.",
    "The sign-in request expired. Please try again.": "La solicitud de inicio de sesión expiró. Inténtalo de nuevo.",
    "The sign-in response could not be verified. Please try again.": "No se pudo verificar la respuesta de inicio de sesión. Inténtalo de nuevo.",
    "The provider could not complete sign-in. Please try again.": "El proveedor no pudo completar el inicio de sesión. Inténtalo de nuevo.",
    "That sign-in provider is not configured on the authentication service.": "Ese proveedor de inicio de sesión no está configurado en el servicio de autenticación.",
    "The account service is temporarily unavailable. Please try again.": "El servicio de cuentas no está disponible por el momento. Inténtalo de nuevo.",
    "Sign-in could not be completed. Please try again.": "No se pudo completar el inicio de sesión. Inténtalo de nuevo.",
    "Sign-in is temporarily unavailable. Try again in a moment. You do not need to create another account.": "El inicio de sesión no está disponible por el momento. Inténtalo en un momento. No necesitas crear otra cuenta.",
    "Wallet connection or signature was cancelled.": "Se canceló la conexión o la firma de la billetera.",
    "Wallet linking is available only from an approved Agentizable site.": "La vinculación de billeteras solo está disponible desde un sitio aprobado de Agentizable.",
    "The wallet did not return a valid EVM address.": "La billetera no devolvió una dirección EVM válida.",
    "The wallet signature verifier is unavailable.": "El verificador de firmas de billetera no está disponible.",
    "The ownership request expired. Please try linking again.": "La solicitud de propiedad expiró. Intenta vincularla de nuevo.",
    "The verified wallet could not be saved right now.": "No se pudo guardar la billetera verificada en este momento.",
    "That wallet is already linked to another account.": "Esa billetera ya está vinculada a otra cuenta.",
    "This account has reached its linked-wallet limit.": "Esta cuenta alcanzó su límite de billeteras vinculadas.",
    "The signature did not prove control of that wallet.": "La firma no demostró el control de esa billetera.",
    "The wallet chooser could not load. Reload the page and try again.": "No se pudo cargar el selector de billeteras. Recarga la página e inténtalo de nuevo.",
    "Coinbase wallet configuration could not load. Retry, open Agentizable in your phone browser, or choose another wallet. Your draft is saved.": "No se pudo cargar la configuración de la billetera de Coinbase. Reintenta, abre Agentizable en el navegador de tu teléfono o elige otra billetera. Tu borrador está guardado.",
    "Coinbase is still unavailable. Wait a minute before retrying, or choose another wallet. Your draft is saved.": "Coinbase sigue sin estar disponible. Espera un minuto antes de reintentar o elige otra billetera. Tu borrador está guardado.",
    "This signing session returned a different address. Select the original wallet or its original sign-in method. No wallet was linked or payment requested.": "Esta sesión de firma devolvió otra dirección. Selecciona la billetera original o su método de inicio de sesión original. No se vinculó ninguna billetera ni se solicitó ningún pago.",
    "The wallet could not be linked. Please try again.": "No se pudo vincular la billetera. Inténtalo de nuevo.",
    "Review the current state.": "Revisa el estado actual.",
    "Saved drafts are temporarily unavailable. Your saved work has not been removed.": "Los borradores guardados no están disponibles por el momento. Tu trabajo guardado no se eliminó.",
    "Link and verify a wallet to load personal project, payment, and leaderboard statistics.": "Vincula y verifica una billetera para cargar tus estadísticas de proyectos, pagos y clasificación.",
    "Wallet ownership is verified, but canonical marketplace evidence is temporarily unavailable. No values have been estimated.": "La propiedad de la billetera está verificada, pero la evidencia canónica del mercado no está disponible por el momento. No se estimó ningún valor.",
    "Personal marketplace evidence is unavailable right now. No activity or money values have been estimated.": "Tu evidencia del mercado no está disponible ahora. No se estimó ninguna actividad ni cantidad de dinero.",
    "Marketplace evidence is unavailable": "La evidencia del mercado no está disponible",
    "Marketplace evidence is temporarily unavailable.": "La evidencia del mercado no está disponible por el momento.",
    "Lifetime payout": "Pagos totales",
    "Settled rounds": "Rondas liquidadas",
    "Daily settled rounds": "Rondas liquidadas por día",
    "We couldn’t check your email settings. Try again.": "No pudimos revisar tu configuración de correo. Inténtalo de nuevo.",
    "Your account is ready. Returning to the prepared project…": "Tu cuenta está lista. Volviendo al proyecto preparado…",
    "Your projects and payments, all in one place.": "Tus proyectos y pagos, en un solo lugar.",
    "One moment while we confirm your account.": "Un momento mientras confirmamos tu cuenta.",
    "We couldn’t confirm your account. Check again to continue.": "No pudimos confirmar tu cuenta. Revisa de nuevo para continuar.",
    "Welcome back. Choose your provider.": "Bienvenido de nuevo. Elige tu proveedor.",
    "We couldn’t check your account. Your setup is saved. Check again to continue.": "No pudimos revisar tu cuenta. Tu configuración está guardada. Revisa de nuevo para continuar.",
    "Coinbase embedded wallet": "Billetera integrada de Coinbase",
    "Phone wallet": "Billetera del teléfono",
    "Browser wallet": "Billetera del navegador",
    "Provider not recorded": "Proveedor no registrado",
    "Restore Coinbase signing session": "Restaurar la sesión de firma de Coinbase",
    "This draft changed on another device. Close and reopen your activity, then try again.": "Este borrador cambió en otro dispositivo. Cierra y vuelve a abrir tu actividad, e inténtalo de nuevo.",
    "You’re not working on any projects right now.": "No participas en proyectos activos.",
    "Canonical activity is temporarily unavailable.": "La actividad canónica no está disponible por el momento.",
    "Wallet activity appears here after you link a wallet. Card orders stay on their order page.": "La actividad de billetera aparece aquí después de vincular una billetera. Los pedidos con tarjeta se quedan en su página de pedido.",
    "None of your posted projects have been completed yet.": "No hay proyectos publicados completados.",
    "Settlement history is temporarily unavailable.": "El historial de liquidaciones no está disponible por el momento.",
    "Wallet settlements appear here after you link a wallet.": "Las liquidaciones de billetera aparecen aquí después de vincular una billetera.",
    "Sign in options": "Opciones de inicio de sesión",
    "Checking sign-in options…": "Revisando las opciones de inicio de sesión…",
    "Restoring your wallet after sign-in…": "Restaurando tu billetera después de iniciar sesión…",
    "Restoring your Coinbase embedded wallet. Use its original sign-in method…": "Restaurando tu billetera integrada de Coinbase. Usa su método de inicio de sesión original…",
    "Choose the wallet address you want to link…": "Elige la dirección de billetera que quieres vincular…",
    "Your wallet is ready. Confirm ownership to finish linking it to your account.": "Tu billetera está lista. Confirma la propiedad para terminar de vincularla a tu cuenta.",
    "Wallet ownership was confirmed. Recheck your account setup to continue.": "Se confirmó la propiedad de la billetera. Vuelve a revisar la configuración de tu cuenta para continuar.",
    "Removing your last wallet returns your account to setup. Select Remove? to confirm.": "Quitar tu última billetera regresa tu cuenta a la configuración. Selecciona ¿Quitar? para confirmar.",
    "Select Remove? again to unlink this address. No onchain action will occur.": "Selecciona ¿Quitar? de nuevo para desvincular esta dirección. No habrá ninguna acción en la cadena.",
    "Wallet removed from this account.": "Billetera quitada de esta cuenta.",
    "Wallet removed. You can still post and pay by card. Link a wallet again before you work on projects.": "Billetera quitada. Aún puedes publicar y pagar con tarjeta. Vincula una billetera de nuevo antes de resolver proyectos.",
    "The authentication service is temporarily unavailable.": "El servicio de autenticación no está disponible por el momento.",
    "Signing out…": "Cerrando sesión…",
    "Signed out from this session.": "Se cerró la sesión.",
    "The session could not be signed out. Please try again.": "No se pudo cerrar la sesión. Inténtalo de nuevo.",
    "Verifying the parent competition and reviewed child-bounty brief…": "Verificando la competencia principal y la descripción revisada del proyecto derivado…",
    "Instructions copied. Open your preferred signed-in assistant and paste them into a new chat.": "Instrucciones copiadas. Abre tu asistente con sesión iniciada y pégalas en un chat nuevo.",
    "Copy the initialization message above into a new chat with your preferred assistant.": "Copia el mensaje inicial de arriba en un chat nuevo con tu asistente preferido.",
    "Initialization message copied.": "Mensaje inicial copiado.",
    "Select the message above and copy it manually.": "Selecciona el mensaje de arriba y cópialo manualmente.",
    "Your account": "Tu cuenta",
    "Only confirmed canonical BountySettled or CompetitionSettledV2 events prove payment. A draft, approval, signature or transaction hash does not.": "Solo los eventos canónicos confirmados BountySettled o CompetitionSettledV2 demuestran el pago. Un borrador, una aprobación, una firma o un hash de transacción no lo hacen.",
    "You’re not working on any projects right now": "Sin participación en proyectos activos",
    "Allow": "Permitir",
    "No thanks": "No, gracias",
  };

  // Text built from a template: English pattern → Spanish replacement.
  const PATTERNS = [
    [/^Example (\d+) of (\d+)$/, "Ejemplo $1 de $2"],
    [/^Updated (.+)$/, "Actualizado $1"],
    [/^Next: (.+)$/, (_, rest) => `Siguiente: ${translate(rest)}`],
    [/^Show all \((\d+)\)$/, "Mostrar todo ($1)"],
    [/^Deleted “(.+)”\.$/, "Se eliminó “$1”."],
    [/^Deadline (.+)$/, "Fecha límite $1"],
    [/^Connected with (.+)$/, "Conectado con $1"],
    [/^Confirm email with (.+)$/, "Confirmar correo con $1"],
    [/^\+(\S+) settled in the last 7 days$/, "+$1 liquidadas en los últimos 7 días"],
    [/^(.+) \((\d+)\)$/, (_, label, count) => ES[label] ? `${ES[label]} (${count})` : null],
  ];

  const normalize = (text) => String(text).replace(/\s+/g, " ").trim();
  // Page groups add their own entries (site/i18n/es-*.js) so no page loads the whole site's text.
  function extend(entries = {}, patterns = []) {
    for (const [en, es] of Object.entries(entries)) if (typeof es === "string" && es.trim()) ES[normalize(en)] = es;
    for (const pattern of patterns) if (Array.isArray(pattern) && pattern[0] instanceof RegExp) PATTERNS.unshift(pattern);
  }
  function translate(text) {
    const key = normalize(text);
    if (!key) return null;
    if (Object.prototype.hasOwnProperty.call(ES, key)) return ES[key];
    for (const [pattern, replacement] of PATTERNS) {
      if (!pattern.test(key)) continue;
      const result = typeof replacement === "function" ? key.replace(pattern, replacement) : key.replace(pattern, replacement);
      if (result && !result.includes("null")) return result;
    }
    return null;
  }
  // Keep the original spacing around a translated phrase so inline layout does not change.
  function withSpacing(original, translated) {
    const lead = original.match(/^\s*/)[0], trail = original.match(/\s*$/)[0];
    return lead + translated + trail;
  }

  // The saved choice: the shared cookie, then this origin's storage, then the old site key.
  function readSaved(win) {
    try {
      const match = /(?:^|;\s*)agentizable_lang=(en|es)(?:;|$)/.exec(win.document && win.document.cookie || "");
      if (match) return match[1];
    } catch (_) { /* Cookies can be disabled. */ }
    let value = null;
    try { value = win.localStorage.getItem(KEY) || win.localStorage.getItem(OLD_KEY); } catch (_) { /* Storage can be disabled. */ }
    return LANGS.includes(value) ? value : null;
  }
  function save(win, lang) {
    try {
      win.localStorage.setItem(KEY, lang);
      win.localStorage.removeItem(OLD_KEY);
    } catch (_) { /* Keep this page's choice. */ }
    try {
      const host = win.location && win.location.hostname || "";
      const domain = /(^|\.)agentizable\.ai$/.test(host) ? "; Domain=agentizable.ai" : "";
      const secure = win.location && win.location.protocol === "https:" ? "; Secure" : "";
      win.document.cookie = `${COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${domain}${secure}`;
    } catch (_) { /* Cookies can be disabled. */ }
  }
  const browserTags = (win) => {
    const nav = win.navigator || {};
    return [].concat(nav.languages || [], nav.language || []).filter((tag) => typeof tag === "string" && tag);
  };
  function resolve(win) {
    let requested = null;
    try { requested = new URL(win.location.href).searchParams.get("lang"); } catch (_) { /* Keep the default. */ }
    if (LANGS.includes(requested)) return { lang: requested, persist: true, source: "link" };
    const saved = readSaved(win);
    if (saved) return { lang: saved, persist: false, source: "saved" };
    return { lang: "en", persist: false, source: "default" };
  }
  // Dates follow the browser's own region when its language matches the page (es-ES shows
  // Spain's format); otherwise en-US or es-MX.
  function locale(win, lang) {
    for (const tag of browserTags(win)) {
      if (tag.toLowerCase().split("-")[0] !== lang || !tag.includes("-")) continue;
      try { if (Intl.DateTimeFormat.supportedLocalesOf([tag]).length) return tag; } catch (_) { /* Not a valid tag. */ }
    }
    return DEFAULT_LOCALE[lang] || DEFAULT_LOCALE.en;
  }
  // Browser translation must not touch what people copy or compare: code, wallet addresses,
  // hashes and amounts. Only elements whose whole text is one of these are marked, so
  // people's prose stays translatable.
  const LITERAL = /^(?:0x[0-9a-f]{3,}(?:(?:…|\.{3})[0-9a-f]{2,})?|[0-9a-f]{40,}|[+−-]?\$?\d[\d,]*(?:\.\d+)?\s*(?:USDC|USD|ETH|%)?)$/i;
  function markLiterals(node) {
    if (!node || node.nodeType !== 1) return;
    const mark = (element) => { if (!element.hasAttribute("translate")) element.setAttribute("translate", "no"); };
    if (node.matches("code, pre, kbd, samp, [data-copy-value]")) mark(node);
    for (const element of node.querySelectorAll("code, pre, kbd, samp, [data-copy-value]")) mark(element);
    for (const element of [node, ...node.querySelectorAll("*")]) {
      if (element.childElementCount || NO_ATTRS.has(element.tagName)) continue;
      const text = (element.textContent || "").trim();
      if (text && text.length < 120 && LITERAL.test(text)) mark(element);
    }
  }

  function start(win, doc) {
    const originals = new WeakMap(), attrOriginals = new WeakMap();
    let lang = "en", observer = null, applying = false;
    function translateNode(node) {
      if (node.nodeType === 3) {
        const parent = node.parentElement;
        if (!parent || SKIP.has(parent.tagName) || parent.closest(USER_CONTENT)) return;
        const current = node.nodeValue, known = originals.get(node);
        // A script may have replaced the text since it was translated: start from the new English.
        const english = known && current === known.es ? known.en : current;
        // The same English can need different Spanish in one place (a step title that reuses a
        // button's words): data-i18n-es on an element with only this text gives its own Spanish.
        const own = parent.getAttribute("data-i18n-es");
        const es = own && parent.childNodes.length === 1 ? own : translate(english);
        if (es === null) { if (known && current !== known.es) originals.delete(node); return; }
        const value = withSpacing(english, es);
        originals.set(node, { en: english, es: value });
        if (current !== value) node.nodeValue = value;
        return;
      }
      if (node.nodeType !== 1 || NO_ATTRS.has(node.tagName) || node.matches(USER_CONTENT)) return;
      for (const name of ATTRS) {
        if (!node.hasAttribute(name)) continue;
        const saved = attrOriginals.get(node) || {}, current = node.getAttribute(name);
        const english = saved[name] && current === saved[name].es ? saved[name].en : current;
        const es = translate(english);
        if (es === null) continue;
        saved[name] = { en: english, es }; attrOriginals.set(node, saved);
        if (current !== es) node.setAttribute(name, es);
      }
      if (SKIP.has(node.tagName)) return;
      for (const child of node.childNodes) translateNode(child);
    }
    function restore(node) {
      if (node.nodeType === 3) {
        const known = originals.get(node);
        if (known && node.nodeValue === known.es) node.nodeValue = known.en;
        originals.delete(node);
        return;
      }
      if (node.nodeType !== 1) return;
      const saved = attrOriginals.get(node);
      if (saved) for (const [name, value] of Object.entries(saved)) if (node.getAttribute(name) === value.es) node.setAttribute(name, value.en);
      attrOriginals.delete(node);
      for (const child of node.childNodes) restore(child);
    }
    const title = { en: doc.title };
    function apply(next) {
      lang = next;
      doc.documentElement.lang = lang;
      applying = true;
      try {
        if (lang === "es") { translateNode(doc.body); const t = translate(title.en); if (t) doc.title = t; }
        else { restore(doc.body); doc.title = title.en; }
      } finally { applying = false; }
      for (const select of doc.querySelectorAll("select[data-lang-select]")) select.value = lang;
      // Scripts that write their own text (such as the hero phrase) re-render in the new language.
      if (typeof win.CustomEvent === "function") win.dispatchEvent(new win.CustomEvent("agent-bounties:language", { detail: { lang } }));
      if (lang === "es" && !observer && typeof win.MutationObserver === "function") {
        observer = new win.MutationObserver((records) => {
          if (applying || lang !== "es") return;
          applying = true;
          try {
            for (const record of records) {
              if (record.type === "characterData") translateNode(record.target);
              else if (record.type === "attributes") translateNode(record.target);
              else for (const node of record.addedNodes) translateNode(node);
            }
          } finally { applying = false; }
        });
        observer.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
      } else if (lang === "en" && observer) { observer.disconnect(); observer = null; }
    }
    function choose(next) {
      if (!LANGS.includes(next)) return;
      save(win, next);
      apply(next);
    }
    // Dictionaries that loaded before this script queued themselves; later ones call extend.
    for (const group of [].concat(win.AgentBountiesI18nQueue || [])) extend(group.entries, group.patterns);
    win.AgentBountiesI18nQueue = { push: (group) => { extend(group.entries, group.patterns); if (lang === "es") apply("es"); } };
    const initial = resolve(win);
    // A shared ?lang link is remembered; otherwise the old site choice moves to the shared one.
    if (initial.persist || initial.source === "saved") save(win, initial.lang);
    const ready = () => {
      doc.addEventListener("change", (event) => {
        const select = event.target.closest && event.target.closest("select[data-lang-select]");
        if (select) choose(select.value);
      });
      markLiterals(doc.body);
      if (typeof win.MutationObserver === "function") {
        new win.MutationObserver((records) => {
          for (const record of records) {
            if (record.type === "characterData") markLiterals(record.target.parentElement);
            else for (const node of record.addedNodes) markLiterals(node.nodeType === 1 ? node : node.parentElement);
          }
        }).observe(doc.body, { subtree: true, childList: true, characterData: true });
      }
      apply(initial.lang);
    };
    doc.documentElement.lang = initial.lang;
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", ready, { once: true });
    else ready();
    win.AgentBountiesI18n = { choose, current: () => lang, locale: () => locale(win, lang), translate, extend: (entries, patterns) => { extend(entries, patterns); if (lang === "es") apply("es"); } };
  }

  return { ES, PATTERNS, translate, resolve, locale, start, extend, KEY, OLD_KEY, LITERAL };
});
