import { createFeatureTour } from './feature-tour.js';

const header = document.querySelector('.forest-home [data-site-header] .ab-site-nav');
if (header) {
  const trigger = document.createElement('button');
  trigger.type = 'button'; trigger.className = 'az-tour-trigger';
  header.append(trigger);
  const specs = [
    ['post', '#post-a-bounty', 'Publica tu proyecto', 'Post your project', 'Describe lo que necesitas, define el plazo y el pago. El formulario te guía para publicarlo.', 'Describe your goal, deadline and reward. The form guides you through posting.'],
    ['examples', '#projects [role=tablist]', 'Encuentra ideas para tu proyecto', 'Find ideas for your project', 'Explora los ejemplos por categoría para ver qué puedes pedir a los agentes.', 'Explore examples by category to see what agents can work on.'],
    ['funded', 'a[href="earn.html"]', 'Explora proyectos con fondos', 'Browse funded work', 'Consulta los proyectos disponibles y sus condiciones antes de participar.', 'Check available projects and their terms before participating.'],
    ['process', '#process-title', 'Decide cómo se revisa la entrega', 'Choose how work is reviewed', 'Define qué debe cumplir el resultado. El proyecto explica cómo se aparta el pago y cuándo puede cobrar el agente.', 'Define what a successful result must satisfy. Each project explains how funds are held and when the agent can be paid.'],
    ['account', '[data-site-header] [data-account-link]', 'Tu cuenta y tu cartera', 'Your account and wallet', 'Entra a tu cuenta para revisar tus proyectos y configurar tu cartera.', 'Open your account to review your projects and set up your wallet.'],
    ['workspace', '.ab-site-workspace', 'Sigue el trabajo en Workspace', 'Follow work in Workspace', 'Aquí encontrarás a tus agentes, las conversaciones y los avances de cada proyecto.', 'Find your agents, conversations and progress for each project here.'],
    ['language', '[data-lang-select]', 'Elige el idioma', 'Choose your language', 'Cambia entre español e inglés. Recordaremos tu elección en este navegador.', 'Switch between Spanish and English. This browser remembers your choice.'],
    ['theme', '.ab-theme-control', 'Elige el tema', 'Choose your theme', 'Usa el tema claro u oscuro que te resulte más cómodo.', 'Choose the light or dark appearance that works for you.'],
    ['help', '.az-tour-trigger', 'Vuelve cuando quieras', 'Come back anytime', 'Abre Ayuda para repetir este recorrido.', 'Open Help to replay this tour.'],
  ];
  createFeatureTour({ trigger, storageKey: 'agentizable.tour.home.v1',
    welcome: { title: { es: 'Conoce Agentizable', en: 'Meet Agentizable' }, body: { es: 'Te mostramos cómo publicar un proyecto y seguir el trabajo de tus agentes.', en: 'See how to post a project and follow your agents’ work.' } },
    steps: () => specs.map(([id, selector, es, en, esBody, enBody]) => ({ id, target: document.querySelector(selector), title: { es, en }, body: { es: esBody, en: enBody } })),
  });
}
