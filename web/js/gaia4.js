/*
 * LichGaia4 — Gaia DR4'e canlı bağlantı. Veri kopyalanmaz: kart açılınca o yıldızın ölçümleri Gaia
 * arşivinden (TAP) o anda sorulur.
 *
 * ESA'nın arşivi tarayıcıdan doğrudan okunamıyor (CORS başlığı yok). Bu yüzden sorgu önce sitenin kendi
 * adresindeki "gaia-tap" yoluna gider: server/app.py ve netlify.toml bu yolu ESA'ya aktarır. GitHub Pages
 * aktarma yapamaz; orada ve ESA cevap vermeyince GAVO'nun tarayıcıya açık kısa DR4 tablosu
 * (gaia.dr4lite: konum, paralaks, öz hareket, parlaklık, dikine hız, RUWE) kullanılır.
 *
 * DR4 kaynak kimlikleri DR3'tekilerden farklı olabilir; eşleme gaiadr4.dr3_neighbourhood tablosundan gelir.
 */
(function (global) {
  "use strict";
  const { L } = global.LichI18n;
  const PROXY = "gaia-tap";
  const GAVO = "https://dc.g-vo.org/tap/sync";
  const TIMEOUT = 60000;

  /** CSV (tırnaklı alanlar dahil) → [{sütun: metin}]; boş alanlar yazılmaz. */
  function parseCsv(text) {
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') cell += c;
        else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else if (c !== "\r") cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    const head = rows.shift() || [];
    return rows.filter((r) => r.length === head.length).map((r) => {
      const o = {};
      head.forEach((h, k) => { if (r[k] !== "" && r[k] !== "NaN" && r[k] !== "null") o[h] = r[k]; });
      return o;
    });
  }

  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const dead = new Set();   // bu sayfada DR4 vermediği anlaşılan adresler

  async function ask(base, adql) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), TIMEOUT);
    try {
      const r = await fetch(`${base}?${new URLSearchParams({ REQUEST: "doQuery", LANG: "ADQL", FORMAT: "csv", QUERY: adql })}`, { signal: ctl.signal });
      const text = await r.text();
      if (r.status === 404 || r.status === 405) { dead.add(base); throw new Error("no-route"); }
      if (r.status >= 500 || r.status === 429) { const e = new Error(L("arşiv şu an çok yoğun", "the archive is very busy right now")); e.busy = true; throw e; }
      if (!r.ok || /^\s*</.test(text)) throw new Error(`HTTP ${r.status}`);
      return parseCsv(text);
    } catch (e) {
      if (e.name === "AbortError") throw new Error(L("zaman aşımı", "timed out"));
      throw e;
    } finally { clearTimeout(t); }
  }

  /** ADQL sorgusu. Arşiv "dolu" derse (503) kısa aralıklarla iki kez daha denenir. */
  async function query(adql) {
    let last = null;
    for (let k = 0; k < 3 && !dead.has(PROXY); k++) {
      try { return await ask(PROXY, adql); } catch (e) {
        if (e.message !== "no-route") last = e;
        if (!e.busy) break;
        if (k < 2) await wait(1000 * (k + 1));
      }
    }
    if (last) throw last;
    const e = new Error(L("bu adreste DR4 bağlantısı yok", "there is no DR4 connection at this address"));
    e.code = "NO_ROUTE";
    throw e;
  }

  const digits = (id) => {
    const s = String(id ?? "").replace(/\D/g, "");
    if (!s) throw new Error(L("Gaia kimliği yok", "no Gaia identifier"));
    return s;
  };
  const inFlight = new Map();
  /** Süren bir sorgu ikinci kez gönderilmez. Sonuç saklanmaz: kart her açılışta arşivdeki güncel değeri sorar. */
  function once(key, fn) {
    if (!inFlight.has(key)) {
      const p = fn();
      const done = () => { if (inFlight.get(key) === p) inFlight.delete(key); };
      inFlight.set(key, p);
      p.then(done, done);
    }
    return inFlight.get(key);
  }

  /** DR3 kimliği → DR4 kimliği ("aynı cisim" işaretli en yakın eşleşme). Eşleşme yoksa null. */
  function resolve(dr3) {
    const id = digits(dr3);
    return once(`r${id}`, async () => {
      const rows = (await query(`SELECT source_id, angular_distance, probable_match FROM gaiadr4.dr3_neighbourhood WHERE dr3_source_id = ${id}`))
        .filter((r) => r.probable_match === "true")
        .sort((a, b) => a.angular_distance - b.angular_distance);
      return rows.length ? rows[0].source_id : null;
    });
  }

  /** Bir DR4 tablosunda bu kaynağın bütün satırları, bütün sütunlarıyla. */
  function table(name, dr4) {
    const id = digits(dr4);
    if (!/^[a-z0-9_]+$/.test(name)) return Promise.reject(new Error(name));
    return once(`${name}/${id}`, () => query(`SELECT TOP 200 * FROM gaiadr4.${name} WHERE source_id = ${id}`));
  }

  /**
   * DR4 satırı bu yıldız mı: konumu (öz hareket payıyla) ve biliniyorsa G parlaklığı tutuyor mu? Yıldızların
   * ~%95'inin DR4 kimliği DR3'tekiyle aynı (LichSpec'in 220 bin yıldızında ölçüldü); bu denetim sayesinde
   * yavaş eşleme tablosu (dr3_neighbourhood) yalnızca kalanlar için sorulur.
   */
  function matches(star, g) {
    const rad = Math.PI / 180, dd = (g.dec - star.dec) * 3600;
    const da = ((((g.ra - star.ra) % 360) + 540) % 360 - 180) * Math.cos(star.dec * rad) * 3600;
    const pm = Math.hypot(+g.pmra || star.pmra || 0, +g.pmdec || star.pmdec || 0) / 1000;   // yay saniyesi/yıl
    if (!(Math.hypot(da, dd) < 5 + 35 * pm)) return false;
    return star.g == null || !g.phot_g_mean_mag || Math.abs(g.phot_g_mean_mag - star.g) <= 0.5;
  }

  /**
   * GAVO'nun kısa DR4 satırı. Önce aynı kimlik sorulur. Yoksa (kimliği değişen ~%5) Gaia'dan gelen kartlarda
   * yıldızın yerine bakılır; orada parlaklığı tutan tek bir kaynak varsa odur. Emin olunamazsa null.
   */
  function lite(star) {
    const id = digits(star.gaia);
    return once(`l${id}`, async () => {
      let g = (await ask(GAVO, `SELECT * FROM gaia.dr4lite WHERE source_id = ${id}`))[0];
      if (!g || !matches(star, g)) {
        if (star._origin !== "gaia" || star.g == null) return null;
        const pm = Math.hypot(star.pmra || 0, star.pmdec || 0) / 1000;
        const r = (1 + 2 * pm) / 3600;             // DR3 2016,0 → DR4 2017,5 kayması ve pay
        const near = (await ask(GAVO, `SELECT TOP 50 * FROM gaia.dr4lite WHERE 1 = CONTAINS(POINT('ICRS', ra, dec), CIRCLE('ICRS', ${+star.ra}, ${+star.dec}, ${r.toFixed(7)}))`))
          .filter((x) => x.phot_g_mean_mag && Math.abs(x.phot_g_mean_mag - star.g) <= 0.1);
        if (near.length !== 1) return null;
        g = near[0];
      }
      if (g.phot_bp_mean_mag && g.phot_rp_mean_mag) g.bp_rp = String(g.phot_bp_mean_mag - g.phot_rp_mean_mag);
      return g;
    });
  }

  let indexP = null;
  /** source_id ile sorulabilen DR4 tablolarının listesi: [ad, satır, sütun sayısı, açıklama]. */
  function index() {
    if (!indexP) {
      indexP = fetch("data/gaia_dr4.json").then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then((j) => j.tables);
      indexP.catch(() => { indexP = null; });
    }
    return indexP;
  }

  /**
   * all_source_flags satırı bir tablo için ne diyor: true (yıldız orada), false (yok), null (bayrak yok).
   * Bayrağı olmayan tablolar gizlenmez, sorulunca anlaşılır.
   */
  function has(name, flags) {
    const f = { gaia_source: "in_gaia_source", qso_candidates: "in_qso_candidates", galaxy_candidates: "in_galaxy_candidates",
      xp_summary: "has_xp", all_source_rvs: "has_all_source_rvs_rv" }[name] || (name.startsWith("ap_") ? `in_${name}` : null);
    if (!f || flags[f] === undefined) return null;
    return flags[f] === "true";
  }

  const SYMBOL = { feiim: "Fe II" };
  /** ap_chem satırından ölçülmüş bolluklar: [{el, v, lo, hi, cal}]. Kalibre değer varsa o. */
  function abundances(row) {
    const out = [];
    for (const k of Object.keys(row)) {
      const m = k.match(/^([a-z]+)_gspspec$/);
      if (!m) continue;
      const cal = row[`${k}_calib`] !== undefined;
      const b = cal ? `${k}_calib` : k;
      const el = m[1] === "fem" ? "[Fe/M]" : SYMBOL[m[1]] ? `[${SYMBOL[m[1]]}/M]`
        : `[${m[1][0].toUpperCase()}${m[1].slice(1, -2)}/Fe]`;
      out.push({ el, v: +row[b], lo: +row[`${b}_lower`], hi: +row[`${b}_upper`], cal });
    }
    return out.filter((x) => isFinite(x.v));
  }

  global.LichGaia4 = { query, resolve, table, lite, matches, index, has, abundances, parseCsv };
})(window);
