/*
 * LichArchive — bir derin gök cisminin ya da haritada seçilen herhangi bir noktanın çevresini DSS2 arşiv
 * görüntüsünde Phobetor geniş alan modeliyle tarar.
 *
 * Görüntü: DSS2 kırmızı, mavi ve yakın kızılötesi plak taramaları, IRSA Finder Chart servisinden doğrudan
 * tarayıcıya (FITS, CORS açık). Modelin eğitim verisi (phobetor/data/genis_alan_dataset.py) nasıl
 * hazırlandıysa aynısı yapılır:
 *   alan = clip(3,5 × büyük eksen, 8′, 60′) (kartı olmayan noktada: haritada görünen alan, aynı sınırlarla); hedef ızgara kuzey yukarı TAN, ölçek max(1″, alan/768),
 *   her bant bu ızgaraya iki doğrusal (bilinear) yeniden örneklenir, kapsanmayan piksel geçersiz;
 *   normalizasyon (phobetor/model/common.py normalize): her bant için geçerli piksellerin ortancası ve
 *   MAD'i ile z = (s − ortanca) / (1,4826·MAD), [−50, 1e6] aralığına kırpılır, girdi = asinh(z / 3).
 * Çıktı: sınıf başına olasılık haritası (galaksi, açık küme, küresel küme, bulutsular…), merkez kayması,
 * boyut (büyük eksen) ve basıklık. Tepe = sınıf olasılıklarının en büyüğünde 3×3 yerel en büyük, sınıf
 * eşikleri doğrulama bölümünde seçilenler (models/phobetor_genis.json).
 *
 * Bulunanlar OpenNGC'deki cisimlerle karşılaştırılır; katalogda karşılığı olmayan tespit "aday" diye
 * gösterilir, hiçbir şey kataloğa yazılmaz. Her şey tarayıcıda çalışır.
 */
(function (global) {
  "use strict";
  const { L, locale } = global.LichI18n;
  const API = "https://irsa.ipac.caltech.edu/applications/finderchart/servlet/api";
  const MODEL = "models/phobetor_genis";
  const SURVEY_BAND = { DSS_KIRMIZI: "poss2ukstu_red", DSS_MAVI: "poss2ukstu_blue", DSS_KIZILOTESI: "poss2ukstu_ir" };
  const MAX_PIX = 768, MIN_SCALE = 1.0;
  const R = Math.PI / 180;
  /** Modelin sınıfı → derin gök renk grubu (deepsky.js group). */
  const GROUP = {
    galaksi: "gal", acik_kume: "ocl", kuresel_kume: "gcl", gezegenimsi_bulutsu: "pn", salma_bulutsusu: "neb",
    yansima_bulutsusu: "rfn", supernova_kalintisi: "snr", bulutsu: "neb", kume_ve_bulutsu: "neb",
  };
  const CLASS_NAME = {
    galaksi: L("galaksi", "galaxy"), acik_kume: L("açık küme", "open cluster"), kuresel_kume: L("küresel küme", "globular cluster"),
    gezegenimsi_bulutsu: L("gezegenimsi bulutsu", "planetary nebula"), salma_bulutsusu: L("salma bulutsusu", "emission nebula"),
    yansima_bulutsusu: L("yansıma bulutsusu", "reflection nebula"), supernova_kalintisi: L("süpernova kalıntısı", "supernova remnant"),
    bulutsu: L("bulutsu", "nebula"), kume_ve_bulutsu: L("küme ve bulutsu", "cluster with nebula"),
  };
  /** Katalog türü (OpenNGC Type) → modelin sınıfı; eğitim etiketleriyle aynı eşleme. */
  const CAT_CLASS = {
    G: "galaksi", GPair: "galaksi", GTrpl: "galaksi", GGroup: "galaksi", OCl: "acik_kume", GCl: "kuresel_kume",
    // v2'den beri bulutsu türleri tek "bulutsu" sınıfı (phobetor/data/genis_v2.py, SINIF_V2)
    PN: "gezegenimsi_bulutsu", HII: "bulutsu", EmN: "bulutsu", RfN: "bulutsu",
    SNR: "bulutsu", Neb: "bulutsu", "Cl+N": "bulutsu",
  };

  let model = null;   // { session, meta, backend }

  const fmt = (v, d = 1) => Number(v).toLocaleString(locale, { minimumFractionDigits: d, maximumFractionDigits: d });

  /** Taranacak alan (yay dakikası): cisimde eğitimdeki gibi, haritadaki bir noktada (o.fov) istenen alan. */
  function fieldFov(o) {
    return Math.max(8, Math.min(60, o && o.fov ? o.fov : 3.5 * (o && o.a ? o.a : 0)));
  }

  function targetGrid(ra, dec, fov) {
    const scale = Math.max(MIN_SCALE, (fov * 60) / MAX_PIX);
    const n = Math.round((fov * 60) / scale);
    const wcs = global.LichFits.makeWcs({
      CTYPE1: "RA---TAN", CTYPE2: "DEC--TAN", CRVAL1: ra, CRVAL2: dec,
      CRPIX1: (n + 1) / 2, CRPIX2: (n + 1) / 2, CDELT1: -scale / 3600, CDELT2: scale / 3600,
    });
    return { n, scale, wcs };
  }

  let metaPromise = null;
  /** Model sitede var mı (meta dosyası bir kez okunur). */
  function available() {
    if (!metaPromise) metaPromise = fetch(MODEL + ".json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
    return metaPromise.then((m) => !!m);
  }

  async function loadModel(onStatus) {
    if (model) return model;
    if (!(await available())) throw new Error(L("Geniş alan modeli sitede henüz yok.", "The wide-field model is not on the site yet."));
    const meta = await metaPromise;
    const { session, backend } = await global.LichPhobetor.openModel(MODEL + ".onnx", onStatus);
    model = { session, meta, backend };
    return model;
  }

  const TRIES = 6;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * IRSA'dan bir dosya indir. Sunucu bağlantıların bir kısmını koparabiliyor (Aralık 2026'da üçte birini):
   * kopan ya da 429/5xx dönen istek artan aralıkla yeniden denenir. Dönüş: ArrayBuffer; sunucu "yok" derse
   * (diğer 4xx) null; denemeler biterse hata.
   */
  async function download(url, onRetry) {
    for (let k = 1; ; k++) {
      try {
        const r = await fetch(url);
        if (r.ok) return await r.arrayBuffer();      // gövde inerken kopma da yeniden denenir
        if (r.status !== 429 && r.status < 500) return null;
      } catch (e) { /* bağlantı koptu */ }
      if (k >= TRIES) throw new Error(L("IRSA'ya (DSS görüntü arşivi) bağlanılamadı; sunucu bağlantıyı koparıyor. Birkaç dakika sonra yeniden dene.", "Could not reach IRSA (the DSS image archive); the server keeps dropping the connection. Try again in a few minutes."));
      if (onRetry) onRetry(k + 1);
      await wait(700 * k);
    }
  }

  /** Tek bir DSS bandını FITS olarak indir; bu bölgede bant yoksa null. */
  async function fetchBand(ra, dec, sizeArcmin, band, onRetry) {
    const p = new URLSearchParams({
      locstr: `${ra.toFixed(6)} ${dec >= 0 ? "+" : ""}${dec.toFixed(6)}`, survey: "DSS", subsetsize: sizeArcmin.toFixed(2),
      mode: "getImage", file_type: "fits", dss_bands: band,
    });
    const buf = await download(`${API}?${p}`, onRetry);
    if (!buf) return null;
    if (buf.byteLength < 2880 || new TextDecoder().decode(new Uint8Array(buf, 0, 6)) !== "SIMPLE") return null;
    const img = global.LichFits.findImage(buf);
    const wcs = dssWcs(img.h) || global.LichFits.makeWcs(img.h);
    if (!wcs) return null;
    return { px: global.LichFits.readPixels(buf, img), w: img.w, h: img.hgt, wcs, header: img.h };
  }

  /**
   * DSS plak çözümü (AMDX/AMDY katsayıları, 3. dereceden polinom; WCSTools dsspos/dsspix). Eğitim görüntüleri
   * astropy ile hizalandı ve astropy (wcslib) DSS başlığında bu çözümü kullanır; FITS başlığındaki CD
   * matrisi IRSA'nın doğrusal yaklaşımı, ondan 0,3 piksele kadar sapar. Dönüş makeWcs ile aynı arayüz
   * (0 tabanlı pikseller) ya da başlıkta plak çözümü yoksa null.
   */
  function dssWcs(h) {
    const need = ["PPO3", "PPO6", "XPIXELSZ", "YPIXELSZ", "CNPIX1", "CNPIX2", "PLTRAH", "PLTRAM", "PLTRAS", "PLTDECD", "PLTDECM", "PLTDECS", "AMDX1", "AMDY1"];
    if (!need.every((k) => typeof h[k] === "number")) return null;
    const A = [], B = [];
    for (let i = 1; i <= 13; i++) { A.push(+h["AMDX" + i] || 0); B.push(+h["AMDY" + i] || 0); }
    const AS = 206264.8062470964;
    const ra0 = 15 * (h.PLTRAH + h.PLTRAM / 60 + h.PLTRAS / 3600) * R;
    const de0 = (String(h.PLTDECSN || "+").trim().startsWith("-") ? -1 : 1) * (h.PLTDECD + h.PLTDECM / 60 + h.PLTDECS / 3600) * R;
    const XP = h.XPIXELSZ, YP = h.YPIXELSZ, ox = h.CNPIX1 - 0.5, oy = h.CNPIX2 - 0.5;
    const sd0 = Math.sin(de0), cd0 = Math.cos(de0), td0 = Math.tan(de0);
    // plak mm → standart koordinatlar (ξ, η yay saniyesi) ve türevleri
    function std(X, Y) {
      const X2 = X * X, Y2 = Y * Y, r2 = X2 + Y2, a = A, b = B;
      return [
        a[0] * X + a[1] * Y + a[2] + a[3] * X2 + a[4] * X * Y + a[5] * Y2 + a[6] * r2 + a[7] * X2 * X + a[8] * X2 * Y + a[9] * X * Y2 + a[10] * Y2 * Y + a[11] * X * r2 + a[12] * X * r2 * r2,
        b[0] * Y + b[1] * X + b[2] + b[3] * Y2 + b[4] * X * Y + b[5] * X2 + b[6] * r2 + b[7] * Y2 * Y + b[8] * X * Y2 + b[9] * X2 * Y + b[10] * X2 * X + b[11] * Y * r2 + b[12] * Y * r2 * r2,
        a[0] + 2 * a[3] * X + a[4] * Y + 2 * a[6] * X + 3 * a[7] * X2 + 2 * a[8] * X * Y + a[9] * Y2 + a[11] * (r2 + 2 * X2) + a[12] * (r2 * r2 + 4 * X2 * r2),
        a[1] + a[4] * X + 2 * a[5] * Y + 2 * a[6] * Y + a[8] * X2 + 2 * a[9] * X * Y + 3 * a[10] * Y2 + 2 * a[11] * X * Y + 4 * a[12] * X * Y * r2,
        b[1] + b[4] * Y + 2 * b[5] * X + 2 * b[6] * X + b[8] * Y2 + 2 * b[9] * X * Y + 3 * b[10] * X2 + 2 * b[11] * X * Y + 4 * b[12] * X * Y * r2,
        b[0] + 2 * b[3] * Y + b[4] * X + 2 * b[6] * Y + 3 * b[7] * Y2 + 2 * b[8] * X * Y + b[9] * X2 + b[11] * (r2 + 2 * Y2) + b[12] * (r2 * r2 + 4 * Y2 * r2),
      ];
    }
    function pix2world(px, py) {
      const X = (h.PPO3 - (px + 1 + ox) * XP) / 1000, Y = ((py + 1 + oy) * YP - h.PPO6) / 1000;
      const s = std(X, Y), xi = s[0] / AS, eta = s[1] / AS;
      const raoff = Math.atan2(xi / cd0, 1 - eta * td0);
      const dec = Math.atan(Math.cos(raoff) * ((eta + td0) / (1 - eta * td0)));
      return [(((raoff + ra0) / R) % 360 + 360) % 360, dec / R];
    }
    function world2pix(ra, dec) {
      const d = dec * R, sd = Math.sin(d), cdd = Math.cos(d), da = ra * R - ra0;
      const div = sd * sd0 + cdd * cd0 * Math.cos(da);
      if (div <= 0) return [NaN, NaN];
      const xi = (cdd * Math.sin(da) * AS) / div, eta = ((sd * cd0 - cdd * sd0 * Math.cos(da)) * AS) / div;
      let X = xi / A[0], Y = eta / B[0];
      for (let it = 0; it < 20; it++) {
        const s = std(X, Y), f = s[0] - xi, g = s[1] - eta, det = s[2] * s[5] - s[3] * s[4];
        if (!det) break;
        const dx = (f * s[5] - g * s[3]) / det, dy = (g * s[2] - f * s[4]) / det;
        X -= dx; Y -= dy;
        if (Math.abs(dx) + Math.abs(dy) < 1e-10) break;
      }
      return [(h.PPO3 - X * 1000) / XP - ox - 1, (h.PPO6 + Y * 1000) / YP - oy - 1];
    }
    return { pix2world, world2pix };
  }

  /** Bandı hedef ızgaraya iki doğrusal yeniden örnekle (astropy reproject_interp, order=1). */
  async function reproject(src, world, n) {
    const out = new Float32Array(n * n);
    const { px, w, h, wcs } = src;
    for (let i = 0; i < n * n; i++) {
      if (i % (64 * n) === 0 && i) await new Promise((r) => setTimeout(r, 0));   // sayfa donmasın
      const p = wcs.world2pix(world[2 * i], world[2 * i + 1]);
      const x = p[0], y = p[1];
      if (!(x >= -0.5 && y >= -0.5 && x <= w - 0.5 && y <= h - 0.5)) { out[i] = NaN; continue; }
      const xc = Math.min(Math.max(x, 0), w - 1), yc = Math.min(Math.max(y, 0), h - 1);
      const x0 = Math.min(Math.floor(xc), w - 2), y0 = Math.min(Math.floor(yc), h - 2);
      const fx = xc - x0, fy = yc - y0, k = y0 * w + x0;
      out[i] = (px[k] * (1 - fx) + px[k + 1] * fx) * (1 - fy) + (px[k + w] * (1 - fx) + px[k + w + 1] * fx) * fy;
    }
    return out;
  }

  function median(a) {
    if (!a.length) return 0;
    const s = Float32Array.from(a).sort();
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]);
  }

  /** common.py normalize (gürültü katmanı yok): bantlar (C, n, n) → asinh girdisi ve geçerli piksel maskesi. */
  function normalize(bands, n, stretch) {
    const N = n * n;
    const present = bands.map((b) => !!b && b.some(Number.isFinite));
    const valid = new Uint8Array(N).fill(1);
    bands.forEach((b, c) => { if (present[c]) for (let i = 0; i < N; i++) if (!Number.isFinite(b[i])) valid[i] = 0; });
    if (present[0]) for (let i = 0; i < N; i++) if (bands[0][i] === 0) valid[i] = 0;
    let nv = 0;
    for (let i = 0; i < N; i++) nv += valid[i];
    const x = bands.map((b, c) => {
      const out = new Float32Array(N);
      if (!present[c]) return out;
      const s = new Float32Array(N);
      for (let i = 0; i < N; i++) s[i] = Number.isFinite(b[i]) ? b[i] : 0;
      const v = new Float32Array(nv || N);
      let k = 0;
      for (let i = 0; i < N; i++) if (valid[i] || !nv) v[k++] = s[i];
      const med = median(v);
      for (let i = 0; i < v.length; i++) v[i] = Math.abs(v[i] - med);
      const mad = Math.max(median(v) * 1.4826, 1e-12);
      for (let i = 0; i < N; i++) {
        const z = Math.min(1e6, Math.max(-50, (s[i] - med) / mad));
        out[i] = valid[i] ? Math.asinh(z / stretch) : 0;
      }
      return out;
    });
    return { x, valid, present };
  }

  /** Modeli çalıştır: girdi sağdan ve alttan kenar tekrarıyla 16'nın katına tamamlanır (net.py gibi). */
  async function infer(m, x, n) {
    const ort = global.ort;
    const C = x.length, P = Math.ceil(n / 16) * 16;
    const buf = new Float32Array(C * P * P);
    for (let c = 0; c < C; c++) for (let r = 0; r < P; r++) {
      const sr = Math.min(r, n - 1);
      for (let q = 0; q < P; q++) buf[(c * P + r) * P + q] = x[c][sr * n + Math.min(q, n - 1)];
    }
    const out = await m.session.run({ x: new ort.Tensor("float32", buf, [1, C, P, P]) });
    return { heat: out.heat.data, off: out.offset.data, props: out.props ? out.props.data : null, P };
  }

  /** common.py decode + sınıf eşikleri. */
  function decode(m, res, n, valid, scale) {
    const { heat, off, props, P } = res;
    const meta = m.meta, K = meta.classes.length, PP = P * P;
    const thr = meta.classes.map((c) => (meta.thresholds && meta.thresholds[c] != null ? meta.thresholds[c] : meta.threshold));
    const lo = Math.min(...thr);
    const mx = new Float32Array(n * n), cls = new Uint8Array(n * n);
    for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) {
      const i = r * n + q;
      if (!valid[i]) continue;
      let best = 0, bk = 0;
      for (let k = 0; k < K; k++) { const v = heat[k * PP + r * P + q]; if (v > best) { best = v; bk = k; } }
      mx[i] = best; cls[i] = bk;
    }
    const det = [];
    for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) {
      const i = r * n + q, v = mx[i];
      if (v < lo || v < thr[cls[i]]) continue;
      let peak = true;
      for (let dr = -1; dr <= 1 && peak; dr++) for (let dq = -1; dq <= 1; dq++) {
        const rr = r + dr, qq = q + dq;
        if (rr < 0 || qq < 0 || rr >= n || qq >= n || (!dr && !dq)) continue;
        if (mx[rr * n + qq] > v) { peak = false; break; }
      }
      if (!peak) continue;
      const k = cls[i], j = r * P + q;
      const d = {
        x: q + off[j], y: r + off[PP + j], score: v, cls: meta.classes[k],
        probs: meta.classes.map((c, kk) => heat[kk * PP + j]),
      };
      (meta.props || []).forEach((pr, t) => {
        if (!props) return;
        let z = props[t * PP + j];
        if (pr.kind === "frac") z = 1 / (1 + Math.exp(-z));
        else {
          z = z * pr.std + pr.mean;
          z = pr.tf === "log10" ? Math.pow(10, z) : pr.tf === "log1p" ? Math.expm1(z) : z;
          z /= pr.scale || 1;
        }
        d[pr.ad] = z;
      });
      if (d.boyut_px != null) d.sizeArcmin = (d.boyut_px * scale) / 60;
      if (d.eksen_orani != null) d.ratio = Math.min(1, Math.max(0.03, d.eksen_orani));
      det.push(d);
    }
    det.sort((a, b) => b.score - a.score);
    // Büyük bir bulutsu ya da galaksinin içinde birkaç tepe çıkabiliyor (M27'de 5): daha güçlü bir tespitin
    // tahmin edilen yarıçapı içine düşen aynı sınıftan tespitler gösterilmez (yalnızca ekranda; ölçümde değil).
    const kept = [];
    for (const d of det) {
      if (kept.some((k) => k.cls === d.cls && Math.hypot(k.x - d.x, k.y - d.y) < Math.max(6, 0.5 * (k.boyut_px || 0)))) continue;
      kept.push(d);
    }
    return kept.slice(0, 80);
  }

  /** Katalogdaki cisimlerle eşle: her tespit, yarıçap içindeki en yakın boş cisme (skor sırasıyla). */
  function compare(det, cat, scale) {
    const used = new Set();
    for (const d of det) {
      let best = null, bd = Infinity;
      cat.forEach((c, i) => {
        if (used.has(i)) return;
        const rad = Math.max(6, Math.min(40, 0.25 * c.rpx));   // eğitimdeki eşleme: 3 piksel ya da boyutun ¼'ü
        const dist = Math.hypot(c.x - d.x, c.y - d.y);
        if (dist <= rad && dist < bd) { bd = dist; best = i; }
      });
      if (best !== null) { used.add(best); d.match = cat[best]; d.sameClass = CAT_CLASS[cat[best].obj.t] === d.cls; }
    }
    return cat.filter((c, i) => !used.has(i) && CAT_CLASS[c.obj.t]);
  }

  /** Bantlardan renkli önizleme (kırmızı / ortalama / mavi), kuzey yukarı. */
  function preview(x, present, n) {
    const cv = document.createElement("canvas");
    cv.width = cv.height = n;
    const ctx = cv.getContext("2d");
    const im = ctx.createImageData(n, n);
    const lim = x.map((b, c) => {
      if (!present[c]) return [0, 1];
      const s = Float32Array.from(b.filter((_, i) => i % 7 === 0)).sort();
      return [s[Math.floor(s.length * 0.25)], s[Math.floor(s.length * 0.998)]];
    });
    const val = (c, i) => (present[c] ? Math.min(1, Math.max(0, (x[c][i] - lim[c][0]) / (lim[c][1] - lim[c][0] || 1))) : null);
    for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) {
      const i = r * n + q, o = ((n - 1 - r) * n + q) * 4;   // satır 0 güneyde: ekranda çevir
      const red = val(0, i), blue = val(1, i) ?? red, ir = val(2, i);
      const R0 = ir != null ? 0.5 * (red + ir) : red;
      im.data[o] = 255 * R0; im.data[o + 1] = 255 * 0.5 * (red + blue); im.data[o + 2] = 255 * blue; im.data[o + 3] = 255;
    }
    ctx.putImageData(im, 0, 0);
    return cv.toDataURL("image/jpeg", 0.9);
  }

  /**
   * Alanı tara. Dönüş: { image (dataURL), n, scale, fov, det[], cat[], missed[], meta, backend, bands, ms }.
   * onStatus(metin) ilerlemeyi bildirir.
   */
  async function analyze(o, onStatus = () => {}) {
    const t0 = performance.now();
    const fov = fieldFov(o);
    const m = await loadModel(onStatus);
    const { n, scale, wcs } = targetGrid(o.ra, o.dec, fov);
    const size = Math.min(fov * 1.1, 60);
    const bands = m.meta.bands;
    const say = L(`DSS2 arşiv görüntüsü indiriliyor (${bands.length} bant, ${fmt(size, 0)}′ alan)…`, `Downloading the DSS2 archive image (${bands.length} bands, ${fmt(size, 0)}′ field)…`);
    onStatus(say);
    const failed = new Set();
    const srcs = await Promise.all(bands.map((b, c) => fetchBand(o.ra, o.dec, size, SURVEY_BAND[b] || b,
      (k) => onStatus(say + " " + L(`Sunucu bağlantıyı kopardı, yeniden deneniyor (${k}/${TRIES}).`, `The server dropped the connection, trying again (${k}/${TRIES}).`)))
      // kırmızı bant şart; mavi ya da kızılötesi inmezse model eldekilerle çalışır
      .catch((e) => { if (!c) throw e; failed.add(c); return null; })));
    if (!srcs[0]) throw new Error(L("Bu bölge için DSS2 kırmızı görüntüsü alınamadı.", "No DSS2 red image is available for this region."));
    onStatus(L("Görüntü hizalanıyor ve modelin girdisine çevriliyor…", "Aligning the image and preparing the model input…"));
    await new Promise((r) => setTimeout(r, 0));
    const world = new Float64Array(2 * n * n);
    for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) {
      const p = wcs.pix2world(q, r);
      world[2 * (r * n + q)] = p[0]; world[2 * (r * n + q) + 1] = p[1];
    }
    const grid = [];
    for (const s of srcs) grid.push(s ? await reproject(s, world, n) : null);
    const { x, valid, present } = normalize(grid.map((g) => g || new Float32Array(n * n).fill(NaN)), n, m.meta.stretch || 3);
    onStatus(L(`Phobetor geniş alan modeli çalışıyor (${m.backend === "webgpu" ? "WebGPU" : "WebAssembly"})…`, `Running the Phobetor wide-field model (${m.backend === "webgpu" ? "WebGPU" : "WebAssembly"})…`));
    await new Promise((r) => setTimeout(r, 0));
    const res = await infer(m, x, n);
    const det = decode(m, res, n, valid, scale);
    const cat = global.LichDeep.inField({
      ra0: o.ra, dec0: o.dec, radius: (fov / 60) * 0.75, W: n, H: n, pixscale: scale, fovDeg: fov / 60,
      world2pix: (ra, dec) => wcs.world2pix(ra, dec),
    }).filter((c) => c.obj.kind === "dso");
    const missed = compare(det, cat, scale);
    for (const d of det) [d.ra, d.dec] = wcs.pix2world(d.x, d.y);
    const plates = srcs.map((s, c) => (s ? `${bands[c]}: ${s.header.PLATEID || "?"} (${String(s.header["DATE-OBS"] || "").slice(0, 10)})` : `${bands[c]}: ${failed.has(c) ? L("indirilemedi", "download failed") : L("yok", "none")}`));
    return {
      image: preview(x, present, n), n, scale, fov, det, cat, missed, meta: m.meta, backend: m.backend, plates,
      ms: Math.round(performance.now() - t0),
      // tools/archive_check.js girdiyi Python'daki eğitim hazırlığıyla karşılaştırır
      debug: global.LICH_ARCHIVE_DEBUG ? { x, valid, center: [o.ra, o.dec] } : undefined,
    };
  }

  /** Hazır bantları (kırmızı, mavi, kızılötesi; n×n, satır 0 güneyde, yoksa null) tara: canli.js kullanır. */
  async function scanBands(bands, n, scale, onStatus) {
    const m = await loadModel(onStatus);
    const { x, valid } = normalize(bands.map((b) => b || new Float32Array(n * n).fill(NaN)), n, m.meta.stretch || 3);
    return decode(m, await infer(m, x, n), n, valid, scale);
  }

  global.LichArchive = { analyze, scanBands, targetGrid, available, dssWcs, fieldFov, GROUP, CLASS_NAME, CAT_CLASS };
})(window);
