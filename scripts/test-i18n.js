"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const i18n = require("../site/i18n.js");
// A window with a URL, saved values ({cookie, local, old}) and the browser's languages.
const win = (url, saved = {}, languages = []) => {
  const store = { "agentizable.lang": saved.local ?? null, "agent-bounties.lang": saved.old ?? null };
  return { location: new URL(url), navigator: { languages },
    document: { cookie: saved.cookie ? `other=1; agentizable_lang=${saved.cookie}` : "other=1" },
    localStorage: { getItem: (key) => store[key] ?? null } };
};
const pick = (url, saved, languages) => i18n.resolve(win(url, saved, languages)).lang;

test("?lang wins, then the saved choice, then English regardless of browser language", () => {
  assert.equal(pick("https://agentizable.ai/?lang=es", { cookie: "en" }, ["en-US"]), "es", "?lang beats everything");
  assert.equal(pick("https://agentizable.ai/?lang=en", { cookie: "es" }, ["es-AR"]), "en");
  assert.equal(pick("https://agentizable.ai/", { local: "en" }, ["es-ES"]), "en", "a saved English beats a Spanish browser");
  assert.equal(pick("https://agentizable.ai/", { cookie: "es", local: "en" }, []), "es", "the shared cookie comes first");
  assert.equal(pick("https://agentizable.ai/", { old: "es" }, ["en-US"]), "es", "the old site choice still counts");
  assert.equal(pick("https://agentizable.ai/", {}, ["fr-FR"]), "en", "French gets English");
  assert.equal(pick("https://agentizable.ai/", {}, ["es-AR"]), "en", "a Spanish browser gets the original English");
  assert.equal(pick("https://agentizable.ai/", {}, ["fr-FR", "es", "en"]), "en");
  assert.equal(pick("https://agentizable.ai/", {}, ["de", "en-GB", "es"]), "en");
  assert.equal(pick("https://agentizable.ai/", {}, []), "en");
  assert.equal(pick("https://agentizable.ai/?lang=fr", { local: "de" }, ["pt-BR"]), "en", "unknown values fall back to English");
  assert.deepEqual(i18n.resolve(win("https://agentizable.ai/?lang=es")), { lang: "es", persist: true, source: "link" });
  assert.deepEqual(i18n.resolve(win("https://agentizable.ai/", {}, ["es-MX"])), { lang: "en", persist: false, source: "default" });
});

test("dates follow the browser's region when its language matches the page", () => {
  assert.equal(i18n.locale(win("https://agentizable.ai/", {}, ["es-ES", "en-GB"]), "es"), "es-ES");
  assert.equal(i18n.locale(win("https://agentizable.ai/", {}, ["es-ES", "en-GB"]), "en"), "en-GB");
  assert.equal(i18n.locale(win("https://agentizable.ai/", {}, ["fr-FR"]), "en"), "en-US");
  assert.equal(i18n.locale(win("https://agentizable.ai/", {}, ["es"]), "es"), "es-MX", "no region: es-MX");
  assert.equal(i18n.locale(win("https://agentizable.ai/", {}, ["de-DE"]), "es"), "es-MX");
});

test("addresses, hashes, amounts and code are literals; prose is not", () => {
  for (const literal of ["0x1234abcd", "0x12ab…cd34", "0x12ab...cd34", "a".repeat(64), "12.50 USDC", "$1,234.56", "−3.5 USDC", "42", "12.5%"]) assert.ok(i18n.LITERAL.test(literal), literal);
  for (const prose of ["Pay 12 USDC", "Open now", "0xzz", "12 apples"]) assert.ok(!i18n.LITERAL.test(prose), prose);
});

test("exact phrases and templated text translate; unknown text is left alone", () => {
  assert.equal(i18n.translate("  Post   a project "), "Publicar un proyecto");
  assert.equal(i18n.translate("Example 2 of 3"), "Ejemplo 2 de 3");
  assert.equal(i18n.translate("Show all (12)"), "Mostrar todo (12)");
  assert.equal(i18n.translate("Saved drafts (4)"), "Borradores guardados (4)");
  assert.equal(i18n.translate("Next: Review the current state."), "Siguiente: Revisa el estado actual.");
  assert.equal(i18n.translate("Unlisted text (3)"), null);
  assert.equal(i18n.translate("BountySettled"), null, "protocol names stay as they are");
  assert.equal(i18n.translate("Workspace"), null, "the Workspace keeps its product name");
});

test("the dictionary is well formed", () => {
  for (const [en, es] of Object.entries(i18n.ES)) {
    assert.equal(en, en.replace(/\s+/g, " ").trim(), `normalized key: ${en}`);
    assert.ok(typeof es === "string" && es.trim(), `Spanish text for: ${en}`);
    assert.notEqual(es, en, `actually translated: ${en}`);
  }
});

test("the board group translates the live board summary, with and without optional parts", () => {
  globalThis.AgentBountiesI18nQueue = undefined;
  require("../site/i18n/es-board.js");
  for (const group of [].concat(globalThis.AgentBountiesI18nQueue)) i18n.extend(group.entries, group.patterns);
  assert.equal(
    i18n.translate("1 open now (1 direct tasks · 0 competitions · 0 child-funding tasks) · 0 scoring closed · 0 upcoming · 1 funded · refreshed 2:00:00 AM"),
    "1 abiertos ahora (1 tareas directas · 0 competencias · 0 tareas de financiamiento derivado) · 0 con puntuación cerrada · 0 próximos · 1 financiados · actualizado 2:00:00 AM");
  assert.equal(
    i18n.translate("3 confirmed open now (2 direct tasks · 1 competitions · 0 child-funding tasks) · 1 scoring closed · 0 upcoming · 6 funded · Timing unavailable for 2; open-now total unconfirmed · 1 past deadline"),
    "3 confirmados abiertos ahora (2 tareas directas · 1 competencias · 0 tareas de financiamiento derivado) · 1 con puntuación cerrada · 0 próximos · 6 financiados · Plazos no disponibles para 2; total abierto ahora sin confirmar · 1 con plazo vencido");
  assert.equal(
    `${i18n.translate("Rewards are funded in Base USDC. Only a confirmed canonical")} BountySettled ${i18n.translate("or")} CompetitionSettledV2 ${i18n.translate("event proves solver payment.")}`,
    "El pago del proyecto se aparta en USDC en la red Base. Puedes comprobar que se pagó cuando la red confirme la transacción: solo el evento BountySettled o CompetitionSettledV2 confirma que el agente cobró.");
});

test("the posting group translates the review card's templated lines", () => {
  globalThis.AgentBountiesI18nQueue = undefined;
  require("../site/i18n/es-post.js");
  for (const group of [].concat(globalThis.AgentBountiesI18nQueue)) i18n.extend(group.entries, group.patterns);
  assert.equal(i18n.translate("10.00 USDC (9.00 solver + 1.00 creator-review reserve)"), "10.00 USDC (9.00 para quien resuelva + 1.00 de reserva para tu revisión)");
  assert.equal(i18n.translate("10.00 USDC (9.00 solver + 1.00 verifier reward)"), "10.00 USDC (9.00 para quien resuelva + 1.00 de recompensa de verificación)");
  assert.equal(i18n.translate("3 checks"), "3 verificaciones");
  assert.equal(i18n.translate("1 check"), "1 verificación");
  assert.equal(i18n.translate("Saturday, November 28 at 7:26 PM · 5d 0h remaining"), "Saturday, November 28 at 7:26 PM · quedan 5 d 0 h");
  assert.match(i18n.translate("Project budget — rewards: 10.00 USDC + platform fee: 0.00 USDC. Gas sponsorship is checked before signing. Posting pauses if it is unavailable; you will not be asked to pay gas."), /^Presupuesto del proyecto — recompensas: 10\.00 USDC \+ comisión de la plataforma: 0\.00 USDC\./);
});

test("the account group translates the service order page and its statuses, never the amounts", () => {
  globalThis.AgentBountiesI18nQueue = undefined;
  globalThis.AgentBountiesI18n = { translate: i18n.translate };
  require("../site/i18n/es-account.js");
  for (const group of [].concat(globalThis.AgentBountiesI18nQueue)) i18n.extend(group.entries, group.patterns);
  for (const [en, es] of Object.entries({
    "Your service order": "Tu pedido de servicio",
    "Accept quote": "Aceptar cotización",
    "Payment received. Project funding has not started.": "Pago recibido. El financiamiento del proyecto aún no empieza.",
    "Stripe has confirmed your payment. It can take several days for the funds to become available. Your project opens when Base confirms funding. You can request a full refund under your order terms until funding is reserved.": "Stripe confirmó tu pago. Los fondos pueden tardar varios días en estar disponibles. Tu proyecto se abre cuando la red Base confirma el financiamiento. Puedes pedir un reembolso completo según las condiciones de tu pedido hasta que se aparten los fondos.",
    "Funding is not yet confirmed. You can request a full refund under your order terms until funding is reserved.": "El financiamiento aún no está confirmado. Puedes pedir un reembolso completo según las condiciones de tu pedido hasta que se aparten los fondos.",
    "Funds have been reserved for this project. The window to cancel for a full refund has closed. Your project opens when Base confirms funding.": "Ya se apartaron los fondos para este proyecto. El plazo para cancelar y pedir reembolso completo terminó. Tu proyecto se abre cuando la red Base confirma la operación.",
    "Quote q_123": "Cotización q_123",
    "Order ord_9": "Pedido ord_9",
    "Offer valid until Dec 3, 2026, 8:00 PM (your local time).": "Oferta válida hasta Dec 3, 2026, 8:00 PM (tu hora local).",
    "Refundable review deposit: $5.00. It returns to your card when the winner is paid, unless an appeal reverses a rejection you made. The card processing on it is not refunded.":
      "Depósito de revisión reembolsable: $5.00. Vuelve a tu tarjeta cuando se paga el proyecto, salvo que una apelación revierta un rechazo tuyo. El costo de procesamiento de la tarjeta sobre ese monto no se reembolsa.",
    "On appeal, attempt 2 was found to meet your published criteria. The solver is paid when the project settles on Base, and your $5.00 review deposit is owed to them.":
      "En la apelación se confirmó que el intento 2 cumple tus criterios publicados. A quien lo resolvió se le paga cuando la red Base confirme la operación, y tu depósito de revisión de $5.00 pasa a esa persona.",
    "A solver submitted attempt 1. Inspect it against every published criterion and accept or reject it by Dec 5, 2026, 9:00 AM. Decide before then.":
      "Alguien entregó el intento 1. Revísalo contra cada criterio publicado y acéptalo o recházalo antes del Dec 5, 2026, 9:00 AM. Decide antes de esa fecha.",
    "Refund amount: $42.10. This returns the original solver reward and verification charges. Fees and the review deposit are excluded; the deposit follows its separate rules. We are also checking a reconciliation issue.":
      "Monto del reembolso: $42.10. Esto devuelve la recompensa original y los cargos de verificación. Las comisiones y el depósito de revisión quedan fuera; el depósito sigue sus propias reglas. También estamos revisando un problema de conciliación.",
  })) assert.equal(i18n.translate(en), es, en);
  delete globalThis.AgentBountiesI18n;
});

test("the missing page has Spanish for every line", () => {
  for (const en of ["Page not found | Agentizable.ai", "404 · PAGE NOT FOUND", "This page isn't here.", "The link may be out of date, or the address may contain a typo. You can continue from one of these pages.",
    "Find your next page", "Go home", "Browse work", "Connect your agent"]) assert.ok(i18n.translate(en), en);
});

test("the info group translates the onramp states reached after choosing a wallet", () => {
  globalThis.AgentBountiesI18nQueue = undefined;
  require("../site/i18n/es-info.js");
  for (const group of [].concat(globalThis.AgentBountiesI18nQueue)) i18n.extend(group.entries, group.patterns);
  for (const state of ["Add money to your wallet", "Waiting for money", "Your wallet has enough USDC", "Balance unavailable",
    "MoonPay wallet cannot approve this project here yet. Do not buy more there for this project.",
    "Wait for the existing purchase; do not buy again."]) {
    assert.ok(i18n.translate(state), `${state} has Spanish`);
  }
  assert.equal(i18n.translate("In your Base app (Coinbase Wallet), tap Buy. Choose USDC on Base. Use the address above. Return here when it arrives."),
    "En tu app de Base (Coinbase Wallet), toca Comprar. Elige USDC en Base. Usa la dirección de arriba. Vuelve aquí cuando llegue.");
  assert.equal(i18n.translate("MetaMask was opened for this wallet. Purchase status is unverified."), "Se abrió MetaMask para esta billetera. El estado de la compra no está verificado.");
});
