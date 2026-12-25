/*
 * LichData — Gaia DR3 erişim katmanı.
 *
 * İki çalışma biçimi var:
 *  - "server": site `python server/app.py` ile açıldıysa Gaia sorguları kendi sunucumuz
 *    üzerinden gider (ESA -> Heidelberg yansısı geçişi orada).
 *  - "static": site GitHub Pages / Netlify gibi statik bir yerde açıldıysa sorgular doğrudan
 *    tarayıcıdan CDS VizieR'e (ya da yansısına) gider. VizieR tarayıcı isteklerine izin
 *    veriyor (CORS); ESA ve diğer Gaia arşivleri vermiyor.
 *
 * Her iki yolda da dönen satırlar aynı alan adlarını kullanır (Gaia arşivindeki adlar:
 * source_id, ra, dec, phot_g_mean_mag, bp_rp, parallax, teff_gspphot, ...), böylece
 * uygulamanın geri kalanı veri nereden gelirse gelsin aynı kalır.
 */
(function (global) {
  "use strict";
  const { L } = global.LichI18n;

  let mode = "static";

  // VizieR'in birbirinin aynısı yansıları (CDS Strasbourg, Harvard CfA, IDIA Güney Afrika).
  // Hepsi tarayıcı isteklerine (CORS) izin veriyor. Açılışta hepsine küçük bir istek atılır,
  // ilk cevap veren öne alınır; biri düşerse sıradakine geçilir.
  const VIZIER = [
    "https://vizier.cds.unistra.fr/viz-bin/asu-tsv",
    "https://vizier.cfa.harvard.edu/viz-bin/asu-tsv",
    "https://vizier.idia.ac.za/viz-bin/asu-tsv",
  ];

  // Gaia DR3'ün tamamı, CDS'nin "HiPS katalog" karoları olarak: her karoda en parlak
  // yıldızlar, yakınlaştıkça daha sönükleri. Erişilebiliyorsa geniş alanlar için en hızlı yol.
  const GAIA_HIPS = "https://hipscat.cds.unistra.fr/HiPSCatService/I/355/gaiadr3";
  const T_MAIN = "I/355/gaiadr3";   // Gaia DR3 ana kaynak tablosu (1,8 milyar)
  const T_PARAM = "I/355/paramp";   // Gaia DR3 astrofiziksel parametreler (FLAME, GSP-Spec…)

  // VizieR sütun adı -> Gaia arşivi sütun adı. Bir alan için birden çok aday ad olabilir;
  // ilk bulunan kullanılır.
  const MAP = {
    // (Gaia arşivi adları da aday: HiPS kataloğunun sütun adları VizieR'inkinden farklıysa)
    source_id: ["Source", "source_id", "DR3Name"],
    ra: ["RA_ICRS", "ra", "RAdeg"],
    dec: ["DE_ICRS", "dec", "DEdeg"],
    phot_g_mean_mag: ["Gmag", "phot_g_mean_mag"],
    phot_bp_mean_mag: ["BPmag", "phot_bp_mean_mag"],
    phot_rp_mean_mag: ["RPmag", "phot_rp_mean_mag"],
    bp_rp: ["BP-RP", "bp_rp"],
    parallax: ["Plx", "parallax"],
    parallax_error: ["e_Plx", "parallax_error"],
    pmra: ["pmRA"],
    pmdec: ["pmDE"],
    radial_velocity: ["RV"],
    ruwe: ["RUWE"],
    teff_gspphot: ["Teff"],
    logg_gspphot: ["logg"],
    mh_gspphot: ["[Fe/H]", "[M/H]"],
    distance_gspphot: ["Dist"],
    radius_gspphot: ["Rad"],
    lum_flame: ["Lum-Flame", "LumFlame", "Lum"],
    mass_flame: ["Mass-Flame", "MassFlame", "Mass"],
    age_flame: ["Age-Flame", "AgeFlame", "Age"],
    teff_gspspec: ["Teff-S", "TeffS"],
    logg_gspspec: ["logg-S", "loggS"],
    mh_gspspec: ["[M/H]-S", "[M/H]S"],
    fem_gspspec: ["[Fe/M]-S", "[Fe/H]-S"],   // VizieR fem_gspspec'i "[Fe/H]-S" adıyla veriyor
    alphafe_gspspec: ["[alpha/Fe]-S", "[alpha/Fe]S"],
    cafe_gspspec: ["[Ca/Fe]-S", "[Ca/Fe]S"],
    mgfe_gspspec: ["[Mg/Fe]-S", "[Mg/Fe]S"],
    sife_gspspec: ["[Si/Fe]-S", "[Si/Fe]S"],
    tife_gspspec: ["[Ti/Fe]-S", "[Ti/Fe]S"],
    spectraltype_esphs: ["SpType-ELS", "SpTypeELS", "SpType"],
    phot_variable_flag: ["VarFlag"],
  };
  const NUMERIC_KEEP_STRING = new Set(["source_id", "spectraltype_esphs", "phot_variable_flag"]);

  /** VizieR/HiPS satırını Gaia arşivi alan adlarına çevir. */
  function fromVizier(row) {
    const out = {};
    for (const [key, names] of Object.entries(MAP)) {
      for (const n of names) {
        if (row[n] === undefined) continue;
        const raw = String(row[n]).trim();
        if (raw === "" || raw === "NaN") break;
        if (key === "source_id") out[key] = raw.replace(/\D/g, "");
        else if (NUMERIC_KEEP_STRING.has(key)) out[key] = raw;
        else {
          const f = parseFloat(raw);
          if (isFinite(f)) out[key] = f;
        }
        break;
      }
    }
    return out;
  }

  /** VizieR asu-tsv çıktısını [{sütun: değer}] dizisine çevir. */
  function parseTsv(text) {
    const lines = text.split(/\r?\n/);
    let i = 0;
    const skip = () => { while (i < lines.length && (lines[i].startsWith("#") || lines[i].trim() === "")) i++; };
    skip();
    if (i >= lines.length) return [];
    const header = lines[i++].split("\t").map((h) => h.trim());
    // birimler ve "-----" satırını atla
    while (i < lines.length && !/^[-\t ]+$/.test(lines[i])) {
      if (lines[i].startsWith("#") || lines[i].trim() === "") return [];
      i++;
    }
    i++;
    const rows = [];
    for (; i < lines.length; i++) {
      const ln = lines[i];
      if (ln.trim() === "" || ln.startsWith("#")) break;
      const cells = ln.split("\t");
      const o = {};
      header.forEach((h, k) => { o[h] = cells[k] !== undefined ? cells[k].trim() : ""; });
      rows.push(o);
    }
    return rows;
  }

  const PING = new URLSearchParams({
    "-source": T_MAIN, "-c": "0 +0", "-c.rs": "120", "-out": "Source", "-out.max": "1",
  }).toString();
  let mirrorsP = null;

  /**
   * Yansıları sırala: ilk cevap veren başa geçer, hiç cevap vermeyenler sona.
   * (Bir yansıya bağlanılamadığında tarayıcı uzun süre bekleyebiliyor; bu yüzden ölçmeden
   * hiçbirine güvenmiyoruz.)
   */
  function mirrors() {
    if (mirrorsP) return mirrorsP;
    mirrorsP = new Promise((resolve) => {
      const ok = [], bad = [];
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        const rest = VIZIER.filter((b) => !ok.includes(b) && !bad.includes(b));
        resolve([...ok, ...rest, ...bad]);
      };
      setTimeout(finish, 20000);
      for (const base of VIZIER) {
        fetch(`${base}?${PING}`)
          .then((r) => (r.ok ? r.text() : ""))
          .then((t) => { if (/^\s*\d{8,}/m.test(t)) { ok.push(base); finish(); } else bad.push(base); })
          .catch(() => bad.push(base))
          .finally(() => { if (ok.length + bad.length === VIZIER.length) finish(); });
      }
    });
    return mirrorsP;
  }

  let hipsP = null;
  /** CDS'nin Gaia DR3 HiPS kataloğuna ulaşılabiliyor mu? (birkaç saniyede karar verir) */
  function hipsAvailable(timeoutMs = 6000) {
    if (hipsP) return hipsP;
    hipsP = (async () => {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const r = await fetch(`${GAIA_HIPS}/properties`, { signal: ctl.signal });
        return r.ok && /hips_/.test(await r.text());
      } catch (_) {
        return false;
      } finally {
        clearTimeout(t);
      }
    })();
    return hipsP;
  }

  /** emptyIsError: boş cevap da hata sayılır ve sıradaki yansı denenir. */
  async function vizier(params, timeoutMs = 30000, emptyIsError = false) {
    const qs = new URLSearchParams(params).toString();
    const order = await mirrors();
    let lastErr;
    for (const base of order.slice()) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const r = await fetch(`${base}?${qs}`, { signal: ctl.signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const txt = await r.text();
        clearTimeout(t);
        const rows = parseTsv(txt);
        if (emptyIsError && !rows.length) throw new Error(L("boş cevap", "empty answer"));
        if (order[0] !== base) { order.splice(order.indexOf(base), 1); order.unshift(base); }
        return rows;
      } catch (e) {
        clearTimeout(t);
        lastErr = e.name === "AbortError" ? new Error(L("zaman aşımı", "timed out")) : e;
      }
    }
    throw new Error(L("VizieR'e ulaşılamadı (", "VizieR could not be reached (") + (lastErr && lastErr.message) + ")");
  }

  function sepArcsec(ra1, de1, ra2, de2) {
    const r = Math.PI / 180;
    const c = Math.sin(de1 * r) * Math.sin(de2 * r) + Math.cos(de1 * r) * Math.cos(de2 * r) * Math.cos((ra1 - ra2) * r);
    return (Math.acos(Math.min(1, Math.max(-1, c))) / r) * 3600;
  }

  const coo = (ra, dec) => `${(+ra).toFixed(6)} ${dec >= 0 ? "+" : ""}${(+dec).toFixed(6)}`;
  const CONE_COLS = "Source,RA_ICRS,DE_ICRS,Gmag,BP-RP,Plx,e_Plx,Teff,logg,[Fe/H],RV";

  async function getJson(url) {
    const r = await fetch(url);
    const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
    if (!j.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  }

  /** Bir noktanın çevresindeki Gaia kaynakları (yakından uzağa). r: yay saniyesi. */
  async function cone(ra, dec, rArcsec, top = 25) {
    if (mode === "server") {
      const j = await getJson(`api/gaia/cone?ra=${ra}&dec=${dec}&r=${rArcsec}`);
      return j.sources;
    }
    const rows = await vizier({
      "-source": T_MAIN, "-c": coo(ra, dec), "-c.rs": String(rArcsec),
      "-out": CONE_COLS, "-out.max": String(top), "-sort": "Gmag",
    });
    return rows.map(fromVizier)
      .filter((g) => g.ra != null && g.dec != null)
      .map((g) => ({ ...g, sep_arcsec: sepArcsec(ra, dec, g.ra, g.dec) }))
      .sort((a, b) => a.sep_arcsec - b.sep_arcsec);
  }

  const FIELD_COLS = "Source,RA_ICRS,DE_ICRS,Gmag,BP-RP,Plx,e_Plx";

  /** Ekvator koordinatlarından galaktik enlem (derece). */
  function galacticLat(ra, dec) {
    const r = Math.PI / 180, aG = 192.85948 * r, dG = 27.12825 * r;
    const d = dec * r;
    return Math.asin(Math.sin(d) * Math.sin(dG) + Math.cos(d) * Math.cos(dG) * Math.cos(ra * r - aG)) / r;
  }

  /**
   * Tek bir alan sorgusunun en büyük yarıçapı (derece). VizieR'de "alandaki en parlak N
   * yıldız" sorgusu dairedeki bütün yıldızları taradığı için süresi dairedeki yıldız sayısıyla
   * büyür; Samanyolu düzleminde daire küçük tutulur. CfA yansısında ölçülen (≈9 sn taban
   * gecikme dahil): b=32° r=0,35° 9–17 sn, r=0,75° 45 sn; b=18° r=0,5° 45 sn; b=1,5° r=0,32°
   * 60 sn'yi aşıyor. Sınırlar ≈15–20 sn hedefler.
   */
  function maxFieldRadius(ra, dec) {
    if (mode === "server") return 2.0;
    const b = Math.abs(galacticLat(ra, dec));
    return b < 5 ? 0.14 : b < 12 ? 0.2 : b < 25 ? 0.3 : b < 50 ? 0.42 : 0.6;
  }

  /**
   * Görünen alandaki en parlak `n` Gaia DR3 yıldızı (VizieR sıralamayı tüm dairede yapıyor;
   * CI'da doğrulandı). Dönen: { sources, complete (dairedeki her yıldız geldi mi) }
   */
  async function field(ra, dec, rDeg, n = 3000) {
    if (mode === "server") {
      const j = await getJson(`api/gaia/field?ra=${(+ra).toFixed(5)}&dec=${(+dec).toFixed(5)}&r=${(+rDeg).toFixed(4)}&n=${n}`);
      return { sources: j.sources, complete: j.complete !== false && j.sources.length < n };
    }
    // Yoğun yansı bazen hata yerine satırsız tablo döndürüyor. Gökyüzünün en boş yerinde bile derece kareye
    // binden çok Gaia yıldızı düşer: 0,1°'den geniş bir alanda "hiç yıldız yok" doğru cevap olamaz.
    const rows = await vizier({
      "-source": T_MAIN, "-c": coo(ra, dec), "-c.rd": (+rDeg).toFixed(4),
      "-out": FIELD_COLS, "-out.max": String(n), "-sort": "Gmag",
    }, 50000, rDeg > 0.1);
    const sources = rows.map(fromVizier).filter((g) => g.ra != null && g.dec != null && g.source_id);
    return { sources, complete: sources.length < n };
  }

  /** Bir alandaki en parlak `top` Gaia kaynağı (fotoğraf eşleştirmesi için). r: derece. */
  async function fieldBright(ra, dec, rDeg, top = 150) {
    if (mode === "server") {
      const j = await getJson(`api/gaia/field?ra=${ra}&dec=${dec}&r=${rDeg}&n=${Math.max(100, top)}`);
      return j.sources.slice(0, top);
    }
    const rows = await vizier({
      "-source": T_MAIN, "-c": coo(ra, dec), "-c.rd": (+rDeg).toFixed(4),
      "-out": CONE_COLS, "-out.max": String(top), "-sort": "Gmag",
    }, 45000);
    return rows.map(fromVizier).filter((g) => g.ra != null && g.dec != null);
  }

  /**
   * Gaia DR3 kimliğinin taşıdığı yaklaşık konum: kimlik / 2^35, kaynağın HEALPix hücresidir (düzey 12,
   * iç içe sıra, ICRS). Hücre merkezi gerçek 2016 konumundan en çok ~50″ uzakta (20.000 rastgele Gaia
   * kaynağıyla denendi). Hücre, kimliğin verildiği çağdaki (~2000) konumdur: öz hareketi büyük
   * yıldızlar 2016'ya kadar yine kayar (Barnard Yıldızı 2,6′).
   */
  const JRLL = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4], JPLL = [1, 3, 5, 7, 0, 2, 4, 6, 1, 3, 5, 7];
  function idPosition(id) {
    const NSIDE = 4096, NPFACE = NSIDE * NSIDE;
    const pix = Number(BigInt(String(id)) >> 35n);
    const face = Math.floor(pix / NPFACE), ipf = pix % NPFACE;
    let ix = 0, iy = 0;
    for (let b = 0; b < 12; b++) {                       // çift bitler → x, tek bitler → y
      ix |= (Math.floor(ipf / 2 ** (2 * b)) % 2) << b;
      iy |= (Math.floor(ipf / 2 ** (2 * b + 1)) % 2) << b;
    }
    const jr = JRLL[face] * NSIDE - ix - iy - 1;
    let nr, z, kshift = 0;
    if (jr < NSIDE) { nr = jr; z = 1 - (nr * nr) / (3 * NPFACE); }
    else if (jr > 3 * NSIDE) { nr = 4 * NSIDE - jr; z = (nr * nr) / (3 * NPFACE) - 1; }
    else { nr = NSIDE; z = ((2 * NSIDE - jr) * 2) / (3 * NSIDE); kshift = (jr - NSIDE) & 1; }
    let jp = (JPLL[face] * nr + ix - iy + 1 + kshift) / 2;
    if (jp > 4 * NSIDE) jp -= 4 * NSIDE;
    if (jp < 1) jp += 4 * NSIDE;
    return [(jp - (kshift + 1) * 0.5) * (90 / nr), 90 - (Math.acos(z) * 180) / Math.PI];
  }

  /**
   * Tek bir Gaia kaynağının tüm ölçülmüş parametreleri. ra/dec biliniyorsa sorgu hızlanır;
   * rArcsec: kaynağın o noktadan en fazla ne kadar uzakta olabileceği.
   */
  async function source(id, ra, dec, rArcsec = 5) {
    if (mode === "server") return (await getJson(`api/gaia/source/${id}`)).source;
    const pos = ra != null && dec != null ? { "-c": coo(ra, dec), "-c.rs": String(rArcsec) } : {};
    const q = (table) => vizier({ "-source": table, ...pos, "Source": String(id), "-out.all": "1", "-out.max": "1" });
    const [main, par] = await Promise.all([q(T_MAIN), q(T_PARAM).catch(() => [])]);
    if (!main.length) { const e = new Error(L("kaynak bulunamadı", "source not found")); e.code = "NOT_FOUND"; throw e; }
    // Ana tablo ve parametre tablosunda aynı adlı sütunlar (Teff, logg…) farklı şeyler
    // olabilir; ana tablonun GSP-Phot değerleri önce gelsin, parametre tablosu eksikleri doldursun.
    const a = fromVizier(main[0]);
    const b = par.length ? fromVizier(par[0]) : {};
    for (const [k, v] of Object.entries(b)) if (a[k] === undefined) a[k] = v;
    return a;
  }

  async function detect() {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 2500);
      const r = await fetch("api/health", { cache: "no-store", signal: ctl.signal });
      clearTimeout(t);
      if (r.ok) {
        const j = await r.json();
        if (j && j.ok) mode = "server";
      }
    } catch (_) { /* statik barındırma */ }
    return mode;
  }

  global.LichData = {
    detect, cone, field, fieldBright, source, idPosition, fromVizier, parseTsv, mirrors, hipsAvailable,
    maxFieldRadius, galacticLat, GAIA_HIPS,
    get mode() { return mode; },
  };
})(window);
