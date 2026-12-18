import { createFeatureTour } from './feature-tour.js?v=3';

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
  // Owner review (Dec 17): the welcome appears the first time the "If it's definable" section scrolls into view,
  // and the button there starts the tour at any time.
  const manifesto = document.querySelector('.ab-manifesto');
  const startWhen = manifesto && 'IntersectionObserver' in window ? start => {
    const seen = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { seen.disconnect(); start(); }
    }, { threshold: 0.6 });
    seen.observe(manifesto);
  } : undefined;
  const tour = createFeatureTour({ trigger, storageKey: 'agentizable.tour.home.v2', startWhen,
    welcome: { title: { es: 'Conoce la plataforma', en: 'Get to know the platform' } },
    steps: () => specs.map(([id, selector, es, en, esBody, enBody]) => ({ id, target: document.querySelector(selector), title: pair(es, en), body: pair(esBody, enBody) })),
  });
  document.querySelector('[data-home-tour-start]')?.addEventListener('click', () => tour.open());
}
