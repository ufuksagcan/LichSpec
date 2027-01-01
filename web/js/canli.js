/*
 * LichLive — haritada gezerken Phobetor'un kendiliğinden taraması.
 *
 * Harita durunca ve yeterince yakınken (MAX_FOV) ekrandaki yerler sırayla taranır. Gökyüzü sabit bölgelere
 * bölünür (20′ yüksekliğinde sıralar); her bölgenin sonucu tarayıcıda saklanır, aynı yer yeniden inmez.
 *
 * Görüntü: DSS2 kırmızı, mavi ve kızılötesi HiPS taramaları, CDS hips2fits servisinden 768×768 gri JPEG olarak
 * (bölge başına toplam ~0,3 MB; IRSA'nın FITS'i aynı alanda ~9 MB). asinh gerdirme burada geri alınır. Üst kesim
 * %99,99: %99,9'da seyrek alanlarda galaksilerin ortası doyuyor ve model onları kaçırıyor (web/README.md).
 *   geniş alan modeli (üç bant) → galaksi, küme, bulutsu
 *   yıldız modeli (kırmızı bant) → ışık kaynakları. Yıldızla küçük galaksiyi ayırmaz; öyle de adlandırılır.
 */
(function (global) {
  "use strict";
  const { L, locale } = global.LichI18n;
  const API = "https://alasky.cds.unistra.fr/hips-image-services/hips2fits";
  const HIPS = ["CDS/P/DSS2/red", "CDS/P/DSS2/blue", "CDS/P/DSS2/NIR"];
  const N = 768, CELL = 1 / 3, FIELD = 21;          // piksel; bölge (derece); indirilen alan (yay dakikası, kenar payıyla)
  const MAX_FOV = 0.8, MAX_CELLS = 4, IDLE_MS = 1500;
  const SOURCE_THR = 0.2;                           // ölçümde bu eşikte kaynakların %99'u gerçek
  const STORE = "lichspec-phobetor-canli-1", STORE_MAX = 1500, KEY = "https://phobetor.invalid/";
  const R = Math.PI / 180, STRETCH = Math.asinh(10);

  const cells = new Map();                          // kimlik → { det, src } ya da { bad: true }
  let on = false, running = false, timer = 0, moved = 0, bytes = 0;
  let opt = null;                                   // { view(), onStatus(), onChange() }

  // ---------------------------------------------------------------- bölgeler
  function rowCells(j) {
    const lo = -90 + j * CELL, hi = lo + CELL;
    const near = lo <= 0 && hi >= 0 ? 0 : Math.min(Math.abs(lo), Math.abs(hi));
    return Math.max(1, Math.ceil((360 * Math.cos(near * R)) / CELL - 1e-9));
  }
  function cellAt(ra, dec) {
    const j = Math.min(Math.round(180 / CELL) - 1, Math.max(0, Math.floor((dec + 90) / CELL)));
    const n = rowCells(j), i = Math.min(n - 1, Math.floor(((((ra % 360) + 360) % 360) / 360) * n));
    return { id: `${j}_${i}`, ra: ((i + 0.5) * 360) / n, dec: -90 + (j + 0.5) * CELL };
  }
  /** Ekrandaki bölgeler, ortaya yakın olan önce. points: ekrana yayılmış [ra, dec] örnekleri, ilki ekranın ortası. */
  function cellsIn(points) {
    const seen = new Map();
    for (const [ra, dec] of points) { const c = cellAt(ra, dec); if (!seen.has(c.id)) seen.set(c.id, c); }
    const [r0, d0] = points[0];
    const dist = (c) => Math.hypot((((c.ra - r0 + 540) % 360) - 180) * Math.cos(d0 * R), c.dec - d0);
    return [...seen.values()].sort((a, b) => dist(a) - dist(b)).slice(0, MAX_CELLS);
  }

  // ---------------------------------------------------------------- saklama
  const store = () => (global.caches ? global.caches.open(STORE).catch(() => null) : Promise.resolve(null));
  async function recall(id) {
    try {
      const c = await store(), r = c && (await c.match(KEY + id));
      return r ? await r.json() : null;
    } catch (e) { return null; }
  }
  async function keep(id, res) {
    try {
      const c = await store();
      if (!c) return;
      await c.put(KEY + id, new Response(JSON.stringify(res), { headers: { "content-type": "application/json" } }));
      const keys = await c.keys();
      for (const k of keys.slice(0, Math.max(0, keys.length - STORE_MAX))) await c.delete(k);
    } catch (e) { /* gizli pencere ya da yer yok: yalnızca bu oturumda kalır */ }
  }

  // ---------------------------------------------------------------- görüntü
  async function fetchImage(cell, hips) {
    const p = new URLSearchParams({
      hips, width: N, height: N, fov: (FIELD / 60).toFixed(4), projection: "TAN", coordsys: "icrs", ra: cell.ra.toFixed(6), dec: cell.dec.toFixed(6),
      format: "jpg", stretch: "asinh", min_cut: "0.5%", max_cut: "99.99%",
    });
    for (let k = 1; ; k++) {
      try {
        const r = await fetch(`${API}?${p}`);
        if (r.ok) {
          const b = await r.blob();
          bytes += b.size;
          return b;
        }
        if (r.status !== 429 && r.status < 500) return null;
      } catch (e) { /* bağlantı koptu */ }
      if (k >= 3) throw new Error(L("görüntü sunucusuna (CDS) ulaşılamadı", "the image server (CDS) could not be reached"));
      await new Promise((r) => setTimeout(r, 1500 * k));
    }
  }

  /** JPEG → RGBA pikselleri; bant bu bölgede yoksa ya da plağın bir parçası eksikse null. */
  async function pixels(blob) {
    if (!blob) return null;
    const bmp = await createImageBitmap(blob);
    const cv = document.createElement("canvas");
    cv.width = cv.height = N;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, N, N);
    if (bmp.close) bmp.close();
    const px = ctx.getImageData(0, 0, N, N).data, hist = new Uint32Array(256);
    for (let i = 0; i < px.length; i += 4) hist[px[i]]++;
    // Plak boşluğu en düşük değer sayılıp gerçek gökyüzünü en üste sıkıştırıyor: ortanca aşırı yüksek ya da çok sıfır
    let med = 0;
    for (let s = hist[0]; s < (N * N) / 2; s += hist[++med]);
    return med === 0 || med > 200 || hist[0] > 0.05 * N * N ? null : px;
  }

  /** Gerdirmeyi geri al, satır 0'ı güneye çevir (modelin düzeni). */
  function linear(px) {
    const lut = Float32Array.from({ length: 256 }, (_, v) => 1 + Math.sinh((v / 255) * STRETCH));   // 0 "geçersiz piksel" demek
    const out = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) out[(N - 1 - y) * N + x] = lut[px[(y * N + x) * 4]];
    return out;
  }

  async function scan(cell) {
    const say = (t) => status(t.replace(/^Phobetor /, ""));
    status(L("bu bölgenin görüntüsü iniyor…", "downloading this region…"));
    const px = await Promise.all((await Promise.all(HIPS.map((h) => fetchImage(cell, h)))).map(pixels));
    if (!px[0]) return { bad: true };
    const { wcs, scale } = global.LichArchive.targetGrid(cell.ra, cell.dec, FIELD);
    const mine = (d) => cellAt(d.ra, d.dec).id === cell.id;    // kenar payındakiler komşu bölgenin
    const wide = (await global.LichArchive.scanBands(px.map((p) => p && linear(p)), N, scale, say)).map((d) => {
      const [ra, dec] = wcs.pix2world(d.x, d.y);
      return { ra, dec, cls: d.cls, s: +d.score.toFixed(3), a: d.sizeArcmin ? +d.sizeArcmin.toFixed(2) : null };
    });
    status(L("yıldızlar aranıyor…", "looking for stars…"));
    const ph = await global.LichPhobetor.detect({ pixels: px[0], W: N, H: N }, { threshold: SOURCE_THR, onStatus: say });
    const src = [];
    for (const d of ph.det) {
      const [ra, dec] = wcs.pix2world(d.x, N - 1 - d.y);
      // geniş alan modelinin tür verdiği cismin ortası ayrıca "ışık kaynağı" diye işaretlenmez
      if (wide.some((w) => Math.hypot((w.ra - ra) * Math.cos(dec * R), w.dec - dec) * 3600 < 6)) continue;
      const o = { ra: +ra.toFixed(6), dec: +dec.toFixed(6) };
      if (mine(o)) src.push([o.ra, o.dec]);
    }
    return { det: wide.filter(mine), src };
  }

  // ---------------------------------------------------------------- döngü
  const mb = (b) => (b / 1e6).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function status(t, cls = "busy") {
    if (on && opt) opt.onStatus(`Phobetor: ${t}${bytes ? L(` · ${mb(bytes)} MB görüntü indi`, ` · ${mb(bytes)} MB of images downloaded`) : ""}`, cls);
  }
  function summary(list) {
    const done = list.map((c) => cells.get(c.id)).filter((r) => r && !r.bad);
    if (!done.length) { status(L("bu bölgenin görüntüsü eksik, taranamadı", "the image of this region is incomplete, it could not be scanned"), "err"); return; }
    const n = done.reduce((s, r) => s + r.src.length, 0), m = done.reduce((s, r) => s + r.det.length, 0);
    status(L(`${n.toLocaleString(locale)} ışık kaynağı, ${m} galaksi, küme ya da bulutsu adayı`, `${n.toLocaleString(locale)} light sources, ${m} candidate galaxies, clusters or nebulae`), "ok");
  }

  async function run() {
    if (!on || running || !opt) return;
    const v = opt.view();
    if (v.fov > MAX_FOV) { status(L(`taramak için yakınlaş (görüş alanı ${Math.round(MAX_FOV * 60)}′ ya da daha dar)`, `zoom in to scan (field of view ${Math.round(MAX_FOV * 60)}′ or less)`), "hint"); return; }
    running = true;
    const at = moved, list = cellsIn(v.points);
    try {
      for (const c of list) {
        if (!on || at !== moved) break;             // harita oynadı: kalanlar indirilmez
        if (cells.has(c.id)) continue;
        let r = await recall(c.id);
        if (!r) { r = await scan(c); await keep(c.id, r); }
        cells.set(c.id, r);
        opt.onChange();
      }
      if (at === moved) summary(list);
    } catch (e) {
      console.error("Phobetor canlı tarama:", e);
      status(`${L("taranamadı: ", "could not scan: ")}${e.message}`, "err");
    } finally {
      running = false;
      if (on && at !== moved) { clearTimeout(timer); timer = setTimeout(run, IDLE_MS); }
    }
  }

  /** Harita oynadı: bir süre durunca tara. */
  function poke() {
    if (!on) return;
    moved++;
    clearTimeout(timer);
    timer = setTimeout(run, IDLE_MS);
  }
  function setOn(v) {
    on = !!v;
    clearTimeout(timer);
    if (on) { moved++; run(); } else if (opt) opt.onStatus("", "hint");
    if (opt) opt.onChange();
  }

  // ---------------------------------------------------------------- çizim
  let drawn = [];
  const doubt = new WeakMap();
  /** Kataloğumuzda yeri olmayan bulutsu ya da küme: rastgele alan ölçümünde hiçbiri doğrulanamadı (web/README.md). */
  function doubtful(d) {
    if (d.cls === "galaksi" || !global.LichDeep.ready) return false;
    if (!doubt.has(d)) {
      const at = (ra, dec) => [500 + (((ra - d.ra + 540) % 360) - 180) * Math.cos(d.dec * R) * 3600, 500 + (dec - d.dec) * 3600];
      const near = global.LichDeep.inField({ ra0: d.ra, dec0: d.dec, radius: 0.2, W: 1001, H: 1001, pixscale: 1, fovDeg: CELL, world2pix: at });
      doubt.set(d, !near.some((c) => c.obj.kind === "dso" && Math.hypot(c.x - 500, c.y - 500) < Math.max(20, 0.25 * c.rpx)));
    }
    return doubt.get(d);
  }
  function layer(ctx, v) {
    drawn = [];
    if (!on || v.fov > 2.5 * MAX_FOV) return;
    const o = v.disc && v.disc.a > 0.5 ? v.disc : null;           // 3B modelin üstüne işaret konmaz
    const inside = (p, m) => p && p[0] > -m && p[1] > -m && p[0] < v.w + m && p[1] < v.h + m && !(o && Math.hypot(p[0] - o.x, p[1] - o.y) < o.r);
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(139, 233, 239, 0.7)";
    ctx.beginPath();
    const big = [];
    for (const r of cells.values()) {
      if (r.bad) continue;
      for (const [ra, dec] of r.src) {
        const p = v.project(ra, dec);
        if (!inside(p, 5)) continue;
        ctx.moveTo(p[0] + 5, p[1]);
        ctx.arc(p[0], p[1], 5, 0, 2 * Math.PI);
      }
      for (const d of r.det) { const p = v.project(d.ra, d.dec); if (inside(p, 60)) big.push([d, p]); }
    }
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.font = "600 12px Inter, system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const pxPerDeg = Math.max(v.w, v.h) / v.fov;
    for (const [d, p] of big) {
      const rad = Math.min(400, Math.max(12, ((d.a || 0) / 120) * pxPerDeg)), col = global.LichDeep.COLOR[global.LichArchive.GROUP[d.cls]] || "255,255,255", unsure = doubtful(d);
      ctx.setLineDash(unsure ? [4, 4] : []);
      ctx.strokeStyle = `rgba(${col}, 0.95)`;
      ctx.beginPath();
      ctx.arc(p[0], p[1], rad, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([]);
      const t = `${global.LichArchive.CLASS_NAME[d.cls] || d.cls}${unsure ? "?" : ""} ${L(`%${Math.round(d.s * 100)}`, `${Math.round(d.s * 100)}%`)}`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(4, 6, 14, 0.85)";
      ctx.strokeText(t, p[0] + rad + 5, p[1]);
      ctx.lineWidth = 2;
      ctx.fillStyle = `rgba(${col}, 0.95)`;
      ctx.fillText(t, p[0] + rad + 5, p[1]);
      drawn.push({ d, x: p[0], y: p[1], r: rad });
    }
    ctx.restore();
  }
  /** Ekranın (x, y) noktasındaki galaksi, küme ya da bulutsu tespiti. */
  function hit(x, y) {
    let best = null, bd = Infinity;
    for (const q of drawn) {
      const dist = Math.hypot(q.x - x, q.y - y);
      if (dist <= Math.max(12, Math.min(q.r, 45)) && dist < bd) { bd = dist; best = q.d; }
    }
    return best;
  }

  global.LichLive = {
    init(o) { opt = o; }, setOn, poke, layer, hit, doubtful, cellAt, cellsIn, MAX_FOV,
    get on() { return on; }, get running() { return running; }, get bytes() { return bytes; }, get cells() { return cells; },
  };
})(window);
