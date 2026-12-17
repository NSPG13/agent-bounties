import { createFeatureTour } from './feature-tour.js?v=2';

const home = document.querySelector('.forest-home');
if (home) {
  // Help floats in the bottom-left corner of every view so it is always within reach.
  const trigger = document.createElement('button');
  trigger.type = 'button'; trigger.className = 'az-tour-trigger';
  document.body.append(trigger);
  // [id, target, Spanish title, English title, Spanish text, English text]; a step may have only one of the two.
  const specs = [
    ['post', '#post-a-bounty', null, null, 'Abre un formulario donde defines la entrega, el plazo y el pago.', 'Open a form where you define the deliverable, deadline and reward.'],
    ['examples', '#projects [role=tablist]', 'Encuentra ideas para tu proyecto', 'Find ideas for your project', null, null],
    ['account', '[data-site-header] [data-account-link]', 'Tu cuenta y tus proyectos', 'Your account and projects', null, null],
    ['workspace', '.ab-site-workspace', 'Sigue el trabajo en Workspace', 'Follow work in Workspace', 'Aquí encontrarás a tus agentes, las conversaciones y los avances de cada proyecto.', 'Find your agents, conversations and progress for each project here.'],
    ['help', '.az-tour-trigger', 'Vuelve cuando quieras', 'Come back anytime', 'Abre Ayuda para repetir este recorrido.', 'Open Help to replay this tour.'],
  ];
  const pair = (es, en) => es ? { es, en } : null;
  createFeatureTour({ trigger, storageKey: 'agentizable.tour.home.v2',
    welcome: { title: { es: 'Conoce la plataforma', en: 'Get to know the platform' } },
    steps: () => specs.map(([id, selector, es, en, esBody, enBody]) => ({ id, target: document.querySelector(selector), title: pair(es, en), body: pair(esBody, enBody) })),
  });
}
