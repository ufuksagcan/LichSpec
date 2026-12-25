/*
 * LichI18n — sitenin dili: Türkçe ya da English.
 *
 * Seçim sırası: adresteki ?lang=tr|en, sonra bu tarayıcıda daha önce seçilen dil, sonra tarayıcının dili
 * (Türkçe değilse İngilizce). Dil değişince sayfa o dille yeniden açılır: kartlar, gökyüzündeki adlar ve
 * Draugr'un anlatımları baştan o dilde kurulur.
 *
 * Kodda metinler yerinde iki dilli yazılır: L("Türkçe", "English"). index.html'deki sabit metinler Türkçe
 * durur; İngilizceleri aşağıda (EN), öğedeki data-i18n anahtarıyla eşleşir:
 *   data-i18n="k"        → textContent
 *   data-i18n-html="k"   → innerHTML (içinde <b> gibi biçim olan paragraflar)
 *   data-i18n-attr="placeholder:k1;aria-label:k2;title:k3"
 */
(function (global) {
  "use strict";

  const KEY = "lichspec.lang";

  function choose() {
    let q = null;
    try { q = new URLSearchParams(global.location.search).get("lang"); } catch (_) { /* eski tarayıcı */ }
    if (q === "tr" || q === "en") {
      try { localStorage.setItem(KEY, q); } catch (_) { /* gizli pencere */ }
      return q;
    }
    try {
      const saved = localStorage.getItem(KEY);
      if (saved === "tr" || saved === "en") return saved;
    } catch (_) { /* gizli pencere */ }
    const first = (navigator.languages && navigator.languages[0]) || navigator.language || "tr";
    return /^tr\b/i.test(first) ? "tr" : "en";
  }

  const lang = choose();
  const EN = lang === "en";
  /** İki dilli metin: L("Türkçe", "English"). */
  const L = (tr, en) => (EN ? en : tr);
  const locale = EN ? "en-US" : "tr-TR";

  /** Dili değiştir: seçim saklanır ve sayfa o dille yeniden açılır (adres paylaşılınca da dil korunur). */
  function setLang(next) {
    if (next !== "tr" && next !== "en") return;
    try { localStorage.setItem(KEY, next); } catch (_) { /* adres yeterli */ }
    const u = new URL(global.location.href);
    u.searchParams.set("lang", next);
    global.location.replace(u.toString());
  }

  // ------------------------------------------------------------------ index.html'in İngilizcesi
  const EN_STATIC = {
    "title": "LichSpec Sky",
    "brand.sub": "Sky",
    "search.ph": "Search: Polaris, Andromeda, M42, Crab Pulsar, black hole, Orion",
    "search.aria": "Search for a star, constellation, galaxy, nebula or black hole",
    "layers.aria": "Layers",
    "layers.title": "Layers: horizon, ground, constellations, stars, deep sky, language",
    "horizon": "Horizon",
    "ground": "Ground",
    "ground.title": "How much the ground covers: see-through on the left (the sky below the horizon shows), opaque on the right",
    "ground.aria": "Ground opacity, percent",
    "lines": "Constellations",
    "stars": "Stars",
    "deep": "Deep sky",
    "live": "Phobetor",
    "live.title": "As you explore the map, Phobetor scans the places you zoom into by itself",
    "deep.title": "Galaxies, nebulae, star clusters, pulsars and black holes",
    "upload": "Upload photo",
    "place.title": "The sky is drawn as seen from this place at this time",
    "locate": "My location",
    "status.loading": "Loading the sky…",
    "intro.title": "Touch the sky",
    "intro.p1": "Click a star on the map. LichSpec recognises it, fetches its measured data and Draugr tells you what you are looking at.",
    "intro.p2": "You see the sky from where you are, as it looks right now: the ground below, the directions on the horizon (N, E, S, W). Drag to look around; zoom with the mouse wheel or two fingers. The ground is see-through, so the sky below the horizon shows too; choose how much it covers with the <b>Ground</b> slider at the top (in the <b>Layers</b> menu on a phone).",
    "intro.p3": "Drop a photo you took at night on <b>Upload photo</b> (the camera button on a phone): Phobetor finds the stars in it and writes on the photo which stars and constellations they are.",
    "intro.p4": "<b id=\"star-count\">…</b> stars are modelled on the map with Gaia DR3 parameters: every Hipparcos star brighter than V&nbsp;7, named faint ones (Proxima Centauri, Barnard's Star…) and famous stars Hipparcos does not have (Wolf 359, TRAPPIST-1, UY Scuti…). Search for any of them by name, by Turkish name or by a Bayer name like “Alpha Centauri”; typos are fine. As you zoom in, the 1.8 billion stars recorded by Gaia DR3 load field by field; click one and its card is built from its measured data.",
    "intro.p5": "<b id=\"deep-count\">…</b> deep-sky objects are marked on the sky too: every NGC and IC object in OpenNGC (galaxies, nebulae, star clusters), the Milky Way's supernova remnants, dark nebulae and HII regions, every pulsar and magnetar in the ATNF catalogue and the known black holes. From afar the best known ones show; zoom in and fainter ones appear. Click a symbol to open its measured data, such as distance, size, age or mass, with sources; you can also search for “Andromeda”, “M42”, “black hole” or “Crab Pulsar”.",
    "legend.aria": "Deep-sky symbols",
    "g.gal": "galaxy", "g.neb": "emission nebula", "g.ocl": "open cluster", "g.rfn": "reflection nebula",
    "g.gcl": "globular cluster", "g.drk": "dark nebula", "g.pn": "planetary nebula", "g.snr": "supernova remnant",
    "g.psr": "pulsar", "g.mag": "magnetar", "g.bh": "black hole", "g.smbh": "supermassive black hole",
    "q.m31": "Andromeda Galaxy", "q.m42": "Orion Nebula", "q.m45": "Pleiades", "q.m1": "Crab Nebula",
    "q.sgra": "Sgr A*", "q.cygx1": "Cygnus X-1",
    "credits": "Data: <a href=\"https://www.cosmos.esa.int/gaia\" target=\"_blank\" rel=\"noopener\">ESA/Gaia/DPAC</a> (Gaia DR3, CC BY-SA 3.0 IGO), ESA Hipparcos. Sky and catalogue access: <a href=\"https://aladin.cds.unistra.fr/AladinLite/\" target=\"_blank\" rel=\"noopener\">Aladin Lite</a> and VizieR (CDS, Strasbourg); images by A. Mellinger, DSS2 (STScI/NASA), Pan-STARRS1 (PS1 Science Consortium) and DECaPS2 (NOIRLab). Star names, constellation lines and names: d3-celestial (BSD-3), lines after the IAU and Sky &amp; Telescope charts. Deep sky: <a href=\"https://github.com/mattiaverga/OpenNGC\" target=\"_blank\" rel=\"noopener\">OpenNGC</a> (M. Verga, CC BY-SA 4.0), <a href=\"https://www.atnf.csiro.au/research/pulsar/psrcat/\" target=\"_blank\" rel=\"noopener\">ATNF Pulsar Catalogue</a>, McGill Magnetar Catalog, BlackCAT, WATCHDOG, Green 2019 (supernova remnants), Sharpless 1959, Barnard 1927; distances, ages and masses from Hunt &amp; Reffert 2023, Cantat-Gaudin et al. 2020, Baumgardt &amp; Hilker 2018, Harris 2010, González-Santamaría et al. 2021, Karachentsev et al. 2013 and Cosmicflows-4 (VizieR); every card lists its own sources.",
    "upload.title": "Find stars in a photo",
    "close": "Close",
    "drop.title": "Drop a night photo here or choose one",
    "drop.hint": "A JPG/PNG taken with a phone or a camera: Phobetor finds the stars, LichSpec matches their pattern to the sky and writes the names of the stars and constellations. FITS with a WCS header works too. Everything runs in your browser; the photo is not sent anywhere.",
    "photo.alt": "Uploaded image",
    "show.on.sky": "Show on the sky",
  };

  /** Sayfadaki sabit metinleri seçili dile çevir (Türkçe zaten sayfada). */
  function apply(root) {
    const doc = global.document;
    doc.documentElement.lang = lang;
    if (!EN) return;
    root = root || doc;
    const get = (k) => (Object.prototype.hasOwnProperty.call(EN_STATIC, k) ? EN_STATIC[k] : null);
    if (get("title")) doc.title = get("title");
    root.querySelectorAll("[data-i18n]").forEach((el) => { const t = get(el.dataset.i18n); if (t != null) el.textContent = t; });
    root.querySelectorAll("[data-i18n-html]").forEach((el) => { const t = get(el.dataset.i18nHtml); if (t != null) el.innerHTML = t; });
    root.querySelectorAll("[data-i18n-attr]").forEach((el) => {
      for (const pair of el.dataset.i18nAttr.split(";")) {
        const [attr, k] = pair.split(":").map((x) => x.trim());
        const t = get(k);
        if (attr && t != null) el.setAttribute(attr, t);
      }
    });
  }

  /** Dil düğmesi: masaüstünde üst çubukta "EN" / "TR", telefonda Katmanlar menüsünde "English" / "Türkçe". */
  function initButton() {
    const b = global.document.getElementById("btn-lang");
    if (!b) return;
    const other = EN ? "tr" : "en";
    b.innerHTML = '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>'
      + `<span class="lang-short">${EN ? "TR" : "EN"}</span><span class="lang-long">${EN ? "Türkçe" : "English"}</span>`;
    b.lang = other;                                   // düğmenin yazısı geçilecek dilde
    b.title = EN ? "Türkçeye geç" : "Switch to English";
    b.onclick = () => setLang(other);
  }

  global.LichI18n = { lang, EN, L, locale, setLang, apply, EN_STATIC };
  apply();
  initButton();
})(window);
