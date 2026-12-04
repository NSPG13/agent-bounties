/* Local budget entry and indicative totals. The immutable server quote owns the card price. */
(() => {
  "use strict";
  const country = document.querySelector("#budget-country");
  const field = document.querySelector("[data-brief-budget]");
  const label = document.querySelector("label[for=brief-budget]");
  const note = document.querySelector("#budget-currency-note");
  // Primary legal tender by territory, from Unicode CLDR supplemental currencyData (December 2026).
  const territories = {
    aed: "AE",
    afn: "AF",
    all: "AL",
    amd: "AM",
    aoa: "AO",
    ars: "AR",
    aud: "AU CC CX HM KI NF NR TV",
    awg: "AW",
    azn: "AZ",
    bam: "BA",
    bbd: "BB",
    bdt: "BD",
    bhd: "BH",
    bif: "BI",
    bmd: "BM",
    bnd: "BN",
    bob: "BO",
    brl: "BR",
    bsd: "BS",
    btn: "BT",
    bwp: "BW",
    byn: "BY",
    bzd: "BZ",
    cad: "CA",
    cdf: "CD",
    chf: "CH LI",
    clp: "CL",
    cny: "CN",
    cop: "CO",
    crc: "CR",
    cup: "CU",
    cve: "CV",
    czk: "CZ",
    djf: "DJ",
    dkk: "DK FO GL",
    dop: "DO",
    dzd: "DZ",
    egp: "EG",
    ern: "ER",
    etb: "ET",
    eur: "AD AT AX BE BG BL CY DE EA EE ES EU FI FR GF GP GR HR IC IE IT LT LU LV MC ME MF MQ MT NL PM PT RE SI SK SM TF VA XK YT",
    fjd: "FJ",
    fkp: "FK",
    gbp: "GB GG GS IM JE TA",
    gel: "GE",
    ghs: "GH",
    gip: "GI",
    gmd: "GM",
    gnf: "GN",
    gtq: "GT",
    gyd: "GY",
    hkd: "HK",
    hnl: "HN",
    htg: "HT",
    huf: "HU",
    idr: "ID",
    ils: "IL PS",
    inr: "IN",
    iqd: "IQ",
    irr: "IR",
    isk: "IS",
    jmd: "JM",
    jod: "JO",
    jpy: "JP",
    kes: "KE",
    kgs: "KG",
    khr: "KH",
    kmf: "KM",
    kpw: "KP",
    krw: "KR",
    kwd: "KW",
    kyd: "KY",
    kzt: "KZ",
    lak: "LA",
    lbp: "LB",
    lkr: "LK",
    lrd: "LR",
    lyd: "LY",
    mad: "EH MA",
    mdl: "MD",
    mga: "MG",
    mkd: "MK",
    mmk: "MM",
    mnt: "MN",
    mop: "MO",
    mru: "MR",
    mur: "MU",
    mvr: "MV",
    mwk: "MW",
    mxn: "MX",
    myr: "MY",
    mzn: "MZ",
    nad: "NA",
    ngn: "NG",
    nio: "NI",
    nok: "BV NO SJ",
    npr: "NP",
    nzd: "CK NU NZ PN TK",
    omr: "OM",
    pab: "PA",
    pen: "PE",
    pgk: "PG",
    php: "PH",
    pkr: "PK",
    pln: "PL",
    pyg: "PY",
    qar: "QA",
    ron: "RO",
    rsd: "RS",
    rub: "RU",
    rwf: "RW",
    sar: "SA",
    sbd: "SB",
    scr: "SC",
    sdg: "SD",
    sek: "SE",
    sgd: "SG",
    shp: "AC SH",
    sle: "SL",
    sos: "SO",
    srd: "SR",
    ssp: "SS",
    stn: "ST",
    syp: "SY",
    szl: "SZ",
    thb: "TH",
    tjs: "TJ",
    tmt: "TM",
    tnd: "TN",
    top: "TO",
    try: "TR",
    ttd: "TT",
    twd: "TW",
    tzs: "TZ",
    uah: "UA",
    ugx: "UG",
    usd: "AS BQ DG EC FM GU IO MH MP PR PW SV TC TL UM US VG VI",
    uyu: "UY",
    uzs: "UZ",
    ves: "VE",
    vnd: "VN",
    vuv: "VU",
    wst: "WS",
    xaf: "CF CG CM GA GQ TD",
    xcd: "AG AI DM GD KN LC MS VC",
    xcg: "CW SX",
    xof: "BF BJ CI GW ML NE SN TG",
    xpf: "NC PF WF",
    yer: "YE",
    zar: "LS ZA",
    zmw: "ZM",
    zwg: "ZW",
  };
  const currencies = new Map();
  for (const [code, regions] of Object.entries(territories)) {
    for (const region of regions.split(" ")) currencies.set(region, code);
  }
  const names = new Intl.DisplayNames([window.AgentBountiesI18n?.locale?.() || navigator.language], { type: "region" });
  for (const region of [...currencies.keys()].sort((a,b) => names.of(a).localeCompare(names.of(b)))) {
    country.add(new Option(names.of(region) + " (" + currencies.get(region).toUpperCase() + ")", region));
  }
  const retry = document.querySelector("#retry-budget-rate");
  const attribution = document.querySelector("#budget-rate-source");
  const canonicalField = document.querySelector("[name=total_budget_usdc]");
  let generation = 0, currency = null, basis = null, restored = null, expiryTimer;

  function parse(value, digits) {
    const parts = /^(\d{1,16})(?:\.(\d+))?$/.exec(String(value));
    if (!parts || (parts[2] || "").length > digits) return null;
    return BigInt(parts[1] + (parts[2] || "").padEnd(digits, "0"));
  }
  function decimal(minor, digits) {
    const scale = 10n ** BigInt(digits);
    return String(minor / scale) + (digits ? "." + (minor % scale).toString().padStart(digits, "0") : "");
  }
  const round = (n, d) => (n + d / 2n) / d;
  function localMicro(micro) {
    if (!basis) return "";
    const amount = round(BigInt(micro) * basis.n, basis.d * 1000000n * basis.increment);
    return decimal(amount * basis.increment, basis.digits);
  }
  function canonical(value) {
    if (!basis || value === "") return "";
    if (restored && restored.local === value) return restored.canonical;
    const minor = parse(value, basis.digits);
    return minor === null || minor % basis.increment ? "" : decimal(round(minor * basis.d * 100n, basis.n), 2);
  }
  function restore(value, saved) {
    if (!basis) return;
    const micro = parse(value, 6);
    const previous = saved?.budget_currency === currency ? parse(saved.budget_local, basis.digits) : null;
    const keep = previous !== null && previous % basis.increment === 0n && round(previous * basis.d * 100n, basis.n) * 10000n === micro;
    field.value = keep ? saved.budget_local : micro === null ? "" : localMicro(micro);
    canonicalField.value = micro === null ? "" : String(value);
    restored = { local: field.value, canonical: canonicalField.value };
  }
  field.addEventListener("input", () => { canonicalField.value = canonical(field.value); });
  function change() { window.dispatchEvent(new Event("posting-currency-change")); }

  async function select(region) {
    const version = ++generation;
    clearTimeout(expiryTimer);
    currency = currencies.get(region) || null;
    basis = restored = null;
    country.value = currency ? region : "";
    field.disabled = true;
    field.value = canonicalField.value = field.placeholder = "";
    retry.hidden = attribution.hidden = true;
    label.textContent = currency ? "Reward budget (" + currency.toUpperCase() + ")" : "Reward budget";
    note.textContent = currency ? "Loading budget currency…" : "Select a country to enter your budget.";
    change();
    if (!currency) return;
    try {
      let n = 100, d = 1, digits = 2, increment = 1;
      if (currency !== "usd") {
        const response = await fetch("https://api.agentizable.ai/v1/managed-service/budget-rate/" + currency, { cache: "no-store", signal: AbortSignal.timeout(10000) });
        if (version !== generation) return;
        if (response.status === 406) {
          note.textContent = "Local pricing is unavailable for this currency.";
          return;
        }
        if (!response.ok) throw Error();
        const rate = await response.json();
        if (version !== generation) return;
        const ttl = rate.basis?.valid_until * 1000 - Date.now();
        if (rate.currency !== currency || !(ttl > 0 && ttl <= 3600000)) throw Error();
        n = rate.basis.minor_units_per_usdc_numerator;
        d = rate.basis.minor_units_per_usdc_denominator;
        digits = rate.digits;
        increment = rate.increment;
        expiryTimer = setTimeout(() => select(region), ttl);
      }
      if (![n,d,increment].every(x => Number.isSafeInteger(x) && x > 0) || ![0,2,3].includes(digits)) throw Error();
      basis = { n: BigInt(n), d: BigInt(d), digits, increment: BigInt(increment) };
      field.disabled = false;
      field.step = decimal(basis.increment, digits);
      const divisor = 100n * basis.d * basis.increment;
      field.min = decimal(((222n * basis.n + divisor - 1n) / divisor) * basis.increment, digits);
      field.placeholder = localMicro(20000000n);
      note.textContent = "Your card quote shows fees and the final total in " + currency.toUpperCase() + ".";
      attribution.hidden = ["usd","mxn"].includes(currency);
    } catch (_) {
      if (version !== generation) return;
      note.textContent = "The exchange rate is unavailable. Retry to enter your budget.";
      retry.hidden = false;
    }
    change();
  }
  let detectedRegion = "";
  const preferenceKey = "agentizable:pricing-country";
  country.addEventListener("change", () => {
    try { sessionStorage.setItem(preferenceKey, JSON.stringify({location: detectedRegion, country: country.value})); } catch (_) {}
    select(country.value);
  });
  document.querySelector("#retry-budget-rate").addEventListener("click", () => select(country.value));
  async function detect() {
    const version = generation;
    let region = "";
    try {
      const response = await fetch("/cdn-cgi/trace", { cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(3000) });
      if (response.ok) region = /^loc=([A-Z]{2})$/m.exec(await response.text())?.[1] || "";
    } catch (_) { /* The country selector also works without edge geolocation. */ }
    detectedRegion = region;
    if (version !== generation) return;
    try {
      const choice = JSON.parse(sessionStorage.getItem(preferenceKey));
      if (choice?.location === region && currencies.has(choice.country)) region = choice.country;
    } catch (_) { /* Storage is optional. */ }
    await select(region);
  }
  window.AgentizablePostingCurrency = {
    get currency() { return basis ? currency : null; }, canonical, restore, localMicro,
    get ready() { return Boolean(basis); }
  };
  window.AgentizablePostingCurrency.initialized = detect();
})();
