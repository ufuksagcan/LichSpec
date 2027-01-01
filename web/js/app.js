/* LichSpec Gökyüzü — tüm gökyüzü gezgini + yıldız kartı + fotoğraftan yıldız bulma */
(function () {
  "use strict";
  const D = window.Draugr;
  const { L, EN, locale } = window.LichI18n;
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // Gökyüzü görüntüleri: HiPS (çok çözünürlüklü karo) — sunucudan akıtılır, siteye gömülmez.
  // Geniş bakışta Mellinger'in tüm gökyüzü fotoğrafı (Samanyolu gözle görüldüğü gibi); yakınlaştıkça
  // DSS2 renkli plaka taramaları yavaşça üstüne biner. DSS2 plakaları 1975–1998 arasında çekildi: sönük
  // yıldızlar plakada yok, hızlı hareket edenler (Barnard Yıldızı) eski yerinde duruyor, Gaia ise onları
  // bugünkü yerinde işaretliyor. Bu yüzden iyice yakınlaşınca daha yeni ve daha derin fotoğraflara geçilir:
  // Pan-STARRS (2009–2015, gökyüzünün dörtte üçü), onun görmediği güneyde Samanyolu boyunca DECaPS2
  // (2016–2019). İkisi de yoksa DSS2 kalır. Seçenek yok: tek, gerçekçi bir görünüm.
  const WIDE_HIPS = "https://alasky.cds.unistra.fr/MellingerRGB";
  const DETAIL_HIPS = "https://irsa.ipac.caltech.edu/data/hips/CDS/DSS2/color";
  const DETAIL_FROM = 36, DETAIL_FULL = 22;   // görüş alanı (derece): DSS2 bu aralıkta belirir
  const PS1_HIPS = "https://alasky.cds.unistra.fr/Pan-STARRS/DR1/color-z-zg-g";
  const DECAPS_HIPS = "https://alasky.cds.unistra.fr/DECaPS/DR2/CDS_P_DECaPS_DR2_color";
  const MODERN_FROM = 1.6;                    // görüş alanı (derece): bundan yakında yeni fotoğraf
  const PS1_SOUTH = -29.5;                    // Pan-STARRS'ın güney sınırı
  // Pan-STARRS arka planı küçük parçalarda çıkarıyor: bu büyük ve parlak cisimlerin ışığı siliniyor ya da
  // parçalanıyor, orada DSS2 daha doğru görünür (büyük galaksiler katalogdan: LichDeep.bigGalaxies).
  // [ra, dec, yarıçap] derece
  const PS1_SKIP = [
    [83.8, -5.4, 0.9], [10.68, 41.27, 1.4], [56.75, 24.1, 1.2], [23.46, 30.66, 0.6],   // M42, M31, Ülker, M33
    [270.92, -24.38, 0.7], [270.6, -23.0, 0.3], [274.7, -13.8, 0.4], [275.2, -16.2, 0.4],   // M8, M20, M16, M17
    [85.3, -2.1, 0.8], [86.69, 0.08, 0.3], [97.98, 4.95, 0.8], [100.2, 9.9, 0.5],   // Alev ve At Başı, M78, Rozet, Koni
    [314.5, 44.2, 1.8], [305.6, 40.3, 1.0], [60.2, 36.4, 1.2],                      // Kuzey Amerika, Sadr, Kaliforniya
    [83.63, 22.01, 0.15],                                                           // Yengeç
    [312.75, 30.7, 0.7], [314.1, 31.5, 0.7], [38.2, 61.5, 0.9], [42.8, 60.4, 0.9],  // Peçe (batı, doğu), Kalp, Ruh
  ];

  let aladin, starCat, gaiaCat, footprintLayer, sky;
  let STARS = [];          // nesne dizisi
  let CONS = null;         // takımyıldız çizgileri ve ad konumları
  let byHip = new Map();
  let lastSolve = null;
  let magLimit = 6;        // görüş alanına göre çizilen en sönük yıldız
  let nameLimit = 2.6;     // adı yazılan en sönük yıldız
  let selected = null;     // kartı açık yıldız: gökyüzünde halkayla gösterilir
  let star3d = null;       // seçili yıldızın yakından görünen 3B modeli (star3d.js)

  // -------------------------------------------------------------- katalog
  /** JSON indir; yavaş bağlantıda inen miktarı onProgress(KB) ile bildir. */
  async function fetchJson(url, onProgress) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    if (!onProgress || !r.body || !r.body.getReader) return r.json();
    const reader = r.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      onProgress(got / 1024);
    }
    const buf = new Uint8Array(got);
    let o = 0;
    for (const p of parts) { buf.set(p, o); o += p.length; }
    return JSON.parse(new TextDecoder().decode(buf));
  }

  let catalogReady;   // konum ve adlar inince çözülür (gökyüzü onu beklemeden açılır)
  let detailReady = Promise.resolve(), detailDone = false;   // kart ayrıntıları (paralaks, Gaia DR3 ...)
  const objects = (cols, rows, base) => rows.map((row) => {
    const o = { ...base };
    cols.forEach((c, i) => { if (row[i] !== null) o[c] = row[i]; });
    return o;
  });
  async function loadCatalog(onProgress) {
    const j = await fetchJson("data/stars_core.json", onProgress);
    // Hipparcos satırları + Hipparcos'ta olmayan ünlü yıldızlar (Wolf 359, TRAPPIST-1…: doğrudan Gaia DR3)
    const hipRows = objects(j.meta.cols, j.stars, {});
    const extra = objects(j.meta.extra_cols || [], j.extra || [], { _origin: "gaia" });
    extra.forEach((s) => D.cleanSpec(s));
    STARS = hipRows.concat(extra);
    STARS.forEach((s) => { if (s.hip) byHip.set(s.hip, s); });
    // Adı yazılan parlak yıldızlardan biri daha parlak bir komşusunun dibindeyse (α Cen A/B) adı yazılmaz
    const labelled = STARS.filter((s) => s.name && s.v < 2.6).sort((a, b) => a.v - b.v);
    labelled.forEach((s, i) => { if (labelled.slice(0, i).some((b) => angSep(s.ra, s.dec, b.ra, b.dec) < 0.05)) s._nolabel = true; });
    $("#star-count").textContent = STARS.length.toLocaleString(locale);
    // Kart ayrıntıları arkadan: aynı sıradaki satırların öteki sütunları
    detailReady = fetchJson("data/stars_detail.json").then((d) => {
      d.rows.forEach((row, k) => {
        const s = hipRows[k];
        d.cols.forEach((c, i) => { if (row[i] !== null) s[c] = row[i]; });
        D.cleanSpec(s);
      });
      detailDone = true;
    }).catch((e) => console.error("Yıldız ayrıntıları yüklenemedi:", e));
  }

  /**
   * Aladin katalogdaki her kaynağı her karede izdüşürür, çizilmeyecek olanı da. Bu yüzden katalogda yalnız
   * çizilebilecek yıldızlar tutulur: parlaklık sınırının üstündekiler ve yakın bakışta görünen alanın
   * çevresindekiler. Sınır değişince ya da bakış alanın kenarına yaklaşınca liste yenilenir.
   */
  let starSet = null;   // { mag, ra, dec, r, sel }: katalogdaki yıldızların seçildiği alan
  function refreshStars(force) {
    if (!starCat || !STARS.length) return;
    const [ra, dec] = aladin.getRaDec();
    const f = aladin.getFov();
    const view = 0.5 * Math.hypot(f[0], f[1]);                       // görünümün yarı köşegeni
    const all = 1.5 * view + 10 > 120;                               // bütün gökyüzü
    if (!force && starSet && starSet.mag === magLimit && starSet.sel === selected
      && (all ? starSet.r >= 180 : angSep(ra, dec, starSet.ra, starSet.dec) + view <= starSet.r && starSet.r <= 3 * view + 24)) return;
    const r = all ? 180 : 1.5 * view + 10;
    starSet = { mag: magLimit, ra, dec, r, sel: selected };
    const list = [];
    for (const s of STARS) {
      if (s !== selected) {
        if ((s.v ?? s.g ?? 6.5) > magLimit) continue;
        if (!all && (Math.abs(s.dec - dec) > r || angSep(ra, dec, s.ra, s.dec) > r)) continue;
      }
      list.push(s._src || (s._src = A.source(s.ra, s.dec, { star: s, name: D.title(s) })));
    }
    starCat.removeAll();
    starCat.addSources(list);
  }

  async function loadConstellations() {
    CONS = await fetchJson("data/constellations.json");
  }

  function starRadius(v) {
    // parlak yıldız = büyük nokta
    return Math.max(1.4, Math.min(9, 5.2 - 0.62 * v)) * dotScale;
  }
  /**
   * Yakınlaşınca altındaki fotoğraf büyür; nokta aynı kalsaydı küçülüyor görünürdü. 6°'nin altında noktalar da
   * büyür (en çok 3 kat). Basamaklı: her ara boy için ayrı ışıltı resmi saklanmasın.
   */
  let dotScale = 1, dotGrow = 1;   // dotGrow: sınırlanmamış büyüme
  function updateDotScale(fov) {
    dotGrow = Math.pow(1.08, Math.round((0.35 * Math.log(6 / fov)) / Math.log(1.08)));
    dotScale = Math.max(1, Math.min(3, dotGrow));
  }
  /**
   * Gaia yıldızı ne kadar sönükse o kadar yakında büyümeye başlar (8 kadir 6°'de, 14 kadir 1°'de, 18 kadir 0,3°'de):
   * M67 gibi kalabalık bir alanda binlerce sönük nokta büyüyüp fotoğrafı kapatmasın.
   */
  function gaiaRadius(m) {
    const late = Math.pow(10, (-0.35 * Math.log10(6) * Math.max(0, m - 8)) / 6);
    return Math.max(1.1, Math.min(5, 4.6 - 0.22 * (m - 8))) * Math.max(1, Math.min(3, dotGrow * late));
  }

  /**
   * Telefonda aynı görüş alanı çok daha az piksele sığar ve gökyüzü kalabalıklaşır. Çizim sınırları ekranın
   * uzun kenarına göre ölçeklenir: 900 pikselden kısa bir ekran, o kadar daha geniş bir bakış gibi süzülür.
   */
  function crowding() {
    const el = $("#aladin");
    return el ? Math.max(1, 900 / Math.max(el.clientWidth, el.clientHeight, 1)) : 1;
  }

  /** Geniş bakışta yalnızca gözle görülebilecek kadar parlak yıldızlar; yakınlaştıkça hepsi
   * (kataloğun sönük yıldızları adı olanlar: Proxima Centauri, Barnard Yıldızı…). */
  function updateMagLimit(fov) {
    updateDotScale(fov);
    fov *= crowding();
    magLimit = fov > 100 ? 5.0 : fov > 60 ? 5.6 : fov > 25 ? 6.3 : fov > 8 ? 9 : 99;
    nameLimit = fov > 130 ? 1.6 : 2.6;   // yalnız telefonun geniş bakışında: en parlakların adı
  }

  /**
   * Aladin bir kaynağın ekran konumunu yalnız kaynak izdüşüme sığdıkça günceller. Düz (TAN) görünümde
   * merkezden 90°'den uzaklaşan bir yıldız son çizildiği yerde "kalır": oraya tıklamak onu seçer, fare
   * üstüne gelince orada çizilirdi (Barnard Yıldızı'ndan Andromeda'ya atlayınca galaksinin ortası
   * Barnard Yıldızı'nı açıyordu). Gerçek izdüşümü kayıtlı konumla örtüşmeyen kaynak ekranda değildir.
   */
  function onScreen(source) {
    if (!source || source.ra == null || source.x == null) return true;   // konumu olmayan katman nesnesi
    const p = aladin.world2pix(source.ra, source.dec);
    return !!p && Math.hypot(p[0] - source.x, p[1] - source.y) < 10;
  }
  /** Aladin seçili ya da üstüne gelinen kaynağı ayrıca, kayıtlı konumunda çizer: eskimiş konumda çizme. */
  const stale = (source) => (source.isHovered || source.isSelected) && !onScreen(source);

  /**
   * Yıldız ışıltısı: ortası beyaza yakın parlak bir çekirdek, çevresinde yıldızın renginde sönen bir hale.
   * Her renk ve boy bir kez çizilip saklanır; karede yalnız kopyalanır (her yıldız için iki daire
   * doldurmaktan ucuz). Çekirdeği küçük olduğu için altındaki fotoğraf görünmeye devam eder.
   */
  const glows = new Map();
  let glowPixels = 0;
  function drawGlow(ctx, x, y, r, col) {
    const q = r < 10 ? Math.max(4, Math.round(r * 4)) : Math.round(r) * 4;   // çeyrek piksellik basamaklar, büyükte tam piksel
    const key = q + col;
    let g = glows.get(key);
    if (!g) {
      if (glows.size > 1500 || glowPixels > 1.2e7) { glows.clear(); glowPixels = 0; }
      const R0 = q / 4, half = Math.ceil(R0 * 2.7) + 1, k = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
      let c = document.createElement("canvas");
      c.width = c.height = Math.ceil(2 * half * k);
      glowPixels += c.width * c.height;
      const x2 = c.getContext("2d");
      x2.scale(k, k);
      const disc = (rad, stops) => {
        const gr = x2.createRadialGradient(half, half, 0, half, half, rad);
        for (const [t, st] of stops) gr.addColorStop(t, st);
        x2.fillStyle = gr;
        x2.fillRect(0, 0, 2 * half, 2 * half);
      };
      const [cr, cg, cb] = rgb(col), a = (v) => `rgba(${cr},${cg},${cb},${v})`;
      disc(R0 * 2.7, [[0, a(0.75)], [0.25, a(0.5)], [0.5, a(0.17)], [1, a(0)]]);
      disc(R0 * 1.05, [[0, "rgba(255,255,255,1)"], [0.45, "rgba(255,255,255,0.95)"], [0.8, a(0.85)], [1, a(0)]]);
      if (window.OffscreenCanvas) {                                   // hazır resim, tuvalden daha hızlı kopyalanır
        const o = new OffscreenCanvas(c.width, c.height);
        o.getContext("2d").drawImage(c, 0, 0);
        c = o.transferToImageBitmap();
      }
      g = { c, half, k, side: c.width / k };
      glows.set(key, g);
    }
    // tam piksele oturan resim ara değer hesaplanmadan kopyalanır
    ctx.drawImage(g.c, Math.round((x - g.half) * g.k) / g.k, Math.round((y - g.half) * g.k) / g.k, g.side, g.side);
  }
  function rgb(col) {
    const h = /^#([0-9a-f]{6})$/i.exec(col);
    if (h) { const n = parseInt(h[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
    const m = String(col).match(/\d+(\.\d+)?/g);
    return m && m.length >= 3 ? m.slice(0, 3).map(Number) : [255, 255, 255];
  }

  function drawStar(source, ctx) {
    const s = source.data.star;
    const mag = s.v ?? s.g ?? 6.5;   // Gaia'dan gelenlerde V yok, G var
    if (mag > magLimit && s !== selected) return;
    if (stale(source)) return;
    const r = starRadius(mag);
    // yakında noktanın yerini 3B model alır: nokta, halka ve ad solar (ad kartta yazıyor)
    const cover = s === selected && star3d ? star3d.cover(s.ra, s.dec) : 0;
    if (cover > 0.99) return;
    ctx.globalAlpha = 1 - cover;
    if (s === selected) {
      ctx.beginPath();
      ctx.arc(source.x, source.y, r + 7, 0, 2 * Math.PI);
      ctx.strokeStyle = "rgba(25, 201, 212, 0.95)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const col = s._color || (s._color = s.bv != null ? D.bvColor(s.bv) : "#ffffff");
    drawGlow(ctx, source.x, source.y, r, col);
    if (s.name && ((s.v ?? 9) < nameLimit || s === selected) && !s._nolabel) {
      ctx.font = "12px system-ui, sans-serif";
      ctx.fillStyle = "rgba(232,234,246,0.85)";
      ctx.fillText(s.name, source.x + r + 4, source.y + 4);
    }
    ctx.globalAlpha = 1;
  }

  // -------------------------------------------------------------- gökyüzü
  /**
   * En geniş görüş alanı (derece), ekranın uzun kenarı boyunca. Gnomonik izdüşümde kenarlar açı
   * büyüdükçe gerilir (120°'de kenarda 4 kat), daha genişi balık gözü gibi durur. Aladin 3.9 görüş
   * alanını genişlik boyunca tutar; LichSky.fovFor uzun kenar açısını ona çevirir.
   */
  const MAX_FOV = 120;
  const boxFov = (deg) => { const b = $("#aladin"); return LichSky.fovFor(deg, b.clientWidth, b.clientHeight); };
  /** Ekranın uzun kenarının gördüğü açı: durum satırında "görüş alanı" ve eşiklerde kullanılan. */
  const longFov = () => (sky ? sky.longFov() : aladin.getFov()[0]);

  /** Yerin örtücülüğü (0–1): kaydedilmiş tercih, yoksa %30. */
  const GROUND_DEFAULT = 0.3;
  function savedGround() {
    try {
      const v = localStorage.getItem("lichspec.ground");
      if (v != null && v !== "" && isFinite(+v)) return Math.max(0, Math.min(1, +v));
    } catch (_) { /* gizli pencere */ }
    return GROUND_DEFAULT;
  }
  function setGround(alpha, remember = true) {
    sky.setGround(alpha);
    $("#ground-alpha").value = Math.round(sky.groundAlpha * 100);
    if (remember) try { localStorage.setItem("lichspec.ground", String(sky.groundAlpha)); } catch (_) { /* gizli pencere */ }
  }

  /**
   * Aladin 3.9 gnomonik izdüşümde, köşelerinden biri bakış merkezinden 90°'den uzakta kalan bir çokgeni
   * (yüklenen fotoğrafın çerçevesi gibi) çizerken hata verip çizim döngüsünü durduruyor. Böyle bir
   * çokgen o an çizilmez, gökyüzü donmaz.
   */
  function guardPolygons() {
    try {
      const proto = Object.getPrototypeOf(A.polygon([[0, 0], [1, 0], [1, 1]]));
      if (!proto || proto.lichGuard || typeof proto.draw !== "function") return;
      const draw = proto.draw;
      proto.draw = function (ctx, ...rest) {
        try { return draw.call(this, ctx, ...rest); } catch (_) { ctx.beginPath(); return false; }
      };
      proto.lichGuard = true;
    } catch (_) { /* başka bir Aladin sürümü */ }
  }

  /**
   * Aladin çizim yüzeyini kenar yumuşatmayla (MSAA) açıyor. Ekranı kaplayan bir fotoğrafta yumuşatılacak
   * kenar yok, ama her piksel dört kez işleniyor. Yalnız Aladin kurulurken kapatılır.
   */
  function withoutAntialias(build) {
    const proto = HTMLCanvasElement.prototype, get = proto.getContext;
    proto.getContext = function (type, o) {
      return get.call(this, type, type === "webgl2" ? { antialias: false, powerPreference: "high-performance", ...o } : o);
    };
    try { return build(); } finally { proto.getContext = get; }
  }

  async function initSky() {
    await A.init;
    // Açılışta gözlemcinin yerinden güneye, ufkun 35° üstüne bakılır.
    const place = LichSky.defaultPlace();
    const start = LichSky.hor2eq(35, 180, LichSky.lst(new Date(), place.lon), place.lat);
    const box = $("#aladin");
    const long0 = box.clientHeight > box.clientWidth ? 80 : 90;   // uzun kenar boyunca; dik telefonda dikey
    const fov0 = boxFov(long0);
    aladin = withoutAntialias(() => A.aladin("#aladin", {
      survey: WIDE_HIPS,
      fov: fov0,
      target: `${start.ra.toFixed(4)} ${start.dec >= 0 ? "+" : ""}${start.dec.toFixed(4)}`,
      // Gnomonik (TAN) izdüşüm: fotoğraf makinesinin vizöründen bakar gibi, düz çizgiler düz, ufuk
      // düz bir çizgi. Küre kenarı hiç görünmez; seçenek düğmesi yok.
      projection: "TAN",
      cooFrame: "ICRSd",
      showReticle: false,
      showCooGridControl: false,
      showSimbadPointerControl: false,
      showLayersControl: false,
      showFullscreenControl: false,
      showShareControl: false,
      showContextMenu: false,
      showFrame: false,
      showCooLocation: false,
      showProjectionControl: false,
      showSettingsControl: false,
      showStatusBar: false,
      showZoomControl: false,             // yakınlaşma tekerlek ve iki parmakla; görüş alanı durum satırında
      showFov: false,
      backgroundColor: "rgb(5, 7, 16)",   // karo gelmeyen yer gri değil, gece karası
    }));
    aladin.setFoVRange(0.002, boxFov(MAX_FOV));
    updateMagLimit(long0);
    guardPolygons();
    // Aladin 3.9 tuvalini önce pencere boyunda kurar, az sonra kutuya oturturken ölçeği korur ve görüş
    // alanı daralır: ilk yeniden boyutlanmadan sonra başlangıç görüş alanı yeniden verilir. Kutunun
    // biçimi değişince (telefonu çevirmek) en geniş görüş alanı da yeniden hesaplanır.
    let firstResize = true;
    const fitBox = () => {
      const max = boxFov(MAX_FOV);
      aladin.setFoVRange(0.002, max);
      if (firstResize) { firstResize = false; aladin.setFoV(fov0); }
      else if (aladin.getFov()[0] > max + 0.01) aladin.setFoV(max);
      updateMagLimit(longFov());   // kutu küçüldü ya da büyüdü: yıldız sınırı yeni boyuta göre
      if (sky) sky.redraw();
    };
    aladin.on("resizeChanged", () => setTimeout(fitBox, 50));
    setTimeout(() => { if (firstResize) fitBox(); }, 800);
    // Mellinger CDS'den gelir; CDS'ye ulaşılamazsa geniş bakışta da DSS2 (IRSA) kullanılır.
    reachable(WIDE_HIPS + "/properties", 7000).then((ok) => {
      if (ok) return;
      wideFailed = true;
      if (detailOn) { aladin.removeImageLayer("detail"); detailOn = false; }
      aladin.setBaseImageLayer(DETAIL_HIPS);
    });

    starCat = A.catalog({ name: "LichSpec parlak yıldızlar", shape: drawStar, sourceSize: 14, color: "#ffffff", onClick: null });
    aladin.addCatalog(starCat);
    refreshStars(true);

    footprintLayer = A.graphicOverlay({ color: "#19c9d4", lineWidth: 2, name: "Yüklenen fotoğraf" });
    aladin.addOverlay(footprintLayer);

    let clickedObject = false;
    const onModel = (x, y) => star3d && star3d.hit(x, y);   // seçili yıldızın 3B modeli: tıklama arkasındaki yıldıza gitmez
    aladin.on("objectClicked", (obj) => {
      if (obj && onModel(obj.x, obj.y)) { clickedObject = true; return; }
      if (obj && !onScreen(obj)) return;   // ekrandan çıkmış bir yıldızın eski yeri: tıklama derin göğe ya da noktaya gider
      if (obj && obj.data && obj.data.star) { clickedObject = true; showStar(obj.data.star, { goto: false }); }
      else if (obj && obj.data && obj.data.gaia) { clickedObject = true; openGaiaStar(obj.data.gaia); }
      else if (obj && obj.data && (obj.data.Source || obj.data.source_id)) {   // HiPS kataloğundan gelen satır
        clickedObject = true;
        const g = LichData.fromVizier(obj.data);
        if (g.source_id) openGaiaStar(g);
      }
    });
    aladin.on("click", (e) => {
      if (!e || e.isDragging) return;
      // nesneye tıklandıysa objectClicked ilgilenir; boş gökyüzü → en yakın yıldız / Gaia
      setTimeout(() => {
        if (clickedObject) { clickedObject = false; return; }
        if (e.ra == null || e.dec == null) return;
        const at = aladin.world2pix(e.ra, e.dec);
        if (at && onModel(at[0], at[1])) return;
        if (pickDeep(e.ra, e.dec)) return;
        const det = at && LichLive.on && LichLive.hit(at[0], at[1]);
        if (det) showDetection(det); else showPoint(e.ra, e.dec);
      }, 0);
    });

    // Ufuk, yer, yönler, takımyıldızlar
    sky = LichSky.create(aladin, $("#aladin"), CONS, D.CON_NAME, { onChange: (v) => { updateStatus(v); if (star3d) star3d.wake(); }, groundAlpha: savedGround() });
    sky.addLayer((ctx, v) => LichDeep.layer(ctx, { ...v, cover: star3d ? star3d.cover : null }));                 // galaksiler, bulutsular, kümeler, kara delikler, pulsarlar
    sky.addLayer((ctx) => {                       // çizgiler ve komşu simgeler 3B modelin diskinin arkasında kalsın
      const d = star3d && star3d.disc;
      if (!d) return;
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";
      ctx.globalAlpha = d.a;
      ctx.fillStyle = "#000";
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, 2 * Math.PI);
      ctx.fill();
      ctx.restore();
    });
    moveAladinLogo();
    initLive();
    if (window.LichStar3D) star3d = LichStar3D.create($(".sky-wrap"), {
      project: (ra, dec) => aladin.world2pix(ra, dec), fov: longFov, moving: () => flying,
      onChange: () => { sky.redraw(); try { aladin.view.requestRedraw(); } catch (_) { /* bir sonraki karede çizilir */ } },
    });
    stopFlightOnTouch();

    aladin.on("positionChanged", () => { refreshStars(); updateModern(); scheduleGaia(); LichLive.poke(); });
    aladin.on("zoomChanged", () => { updateImagery(); scheduleGaia(); LichLive.poke(); });
    updateImagery();
    updatePlace();
    setInterval(updatePlace, 30000);
    initGaiaLayer();
  }

  /** Durum satırı: ufuk açıkken nereye baktığın, kapalıyken gök koordinatı. */
  let statusAt = 0, statusTimer = 0;
  function updateStatus(v) {
    // sürüklerken her karede yazıyı yenilemek sayfayı yeniden dizdiriyor: saniyede en çok 8 kez, sonuncusu mutlaka
    clearTimeout(statusTimer);
    const wait = statusAt + 125 - performance.now();
    if (wait > 0) { statusTimer = setTimeout(updateStatusNow, wait + 5); return; }
    statusAt = performance.now();
    const fovTxt = v.fov >= 1 ? D.fmt(v.fov, v.fov >= 10 ? 0 : 1) + "°" : D.fmt(v.fov * 60, 1) + "′";
    const alt = D.fmt(Math.abs(v.alt), 0);
    $("#sky-status").textContent = sky && sky.horizon
      ? L(`${cap(v.dir)} yönüne, ufkun ${alt}° ${v.alt >= 0 ? "üstüne" : "altına"} bakıyorsun · görüş alanı ${fovTxt}`,
        `Looking ${v.dir}, ${alt}° ${v.alt >= 0 ? "above" : "below"} the horizon · field of view ${fovTxt}`)
      : `RA ${D.fmt(v.ra, 2)}°  Dec ${D.fmt(v.dec, 2)}° · ${L("görüş alanı", "field of view")} ${fovTxt}`;
    if (!catalogDone) $("#sky-status").textContent += starsNote();
  }
  function updateStatusNow() { if (sky) { statusAt = 0; updateStatus(sky.view()); } }
  const cap = (t) => t.charAt(0).toLocaleUpperCase(locale) + t.slice(1);

  function updatePlace() {
    if (!sky) return;
    const p = sky.place;
    const t = new Date().toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    $("#place-name").textContent = p.name;
    $("#place-time").textContent = t;
  }

  async function reachable(url, timeoutMs) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try { return (await fetch(url, { signal: ctl.signal })).ok; } catch (_) { return false; } finally { clearTimeout(t); }
  }

  /** Yakınlaştıkça DSS2 ayrıntı katmanını görünür yap; geniş bakışta karolarını hiç indirme. */
  let detailOn = false, wideFailed = false;
  function updateImagery() {
    const fov = aladin.getFov()[0];
    updateMagLimit(longFov());
    refreshStars();
    updateModern();
    if (wideFailed) return;   // taban zaten DSS2
    const op = fov >= DETAIL_FROM ? 0 : fov <= DETAIL_FULL ? 1 : (DETAIL_FROM - fov) / (DETAIL_FROM - DETAIL_FULL);
    if (op > 0 && !detailOn) { aladin.setOverlayImageLayer(DETAIL_HIPS, "detail"); detailOn = true; }
    if (detailOn && fov > DETAIL_FROM + 5) { aladin.removeImageLayer("detail"); detailOn = false; return; }
    if (detailOn) {
      const l = aladin.getOverlayImageLayer("detail");
      if (l && l.setOpacity) l.setOpacity(op);
    }
  }

  /** Bakılan yerde DSS2'den yeni hangi fotoğraf var: "ps1", "decaps" ya da null. */
  function modernSurvey(ra, dec, fov) {
    if (dec - fov / 2 > PS1_SOUTH) {
      const old = PS1_SKIP.some(([a, d, r]) => angSep(ra, dec, a, d) < r)
        || LichDeep.bigGalaxies().some((o) => angSep(ra, dec, o.ra, o.de) < o.a / 120 + fov / 2);
      return old ? null : "ps1";
    }
    // Galaksi düzleminden uzaklık (kuzey galaktik kutbu: 192,86°, +27,13°)
    return Math.abs(90 - angSep(ra, dec, 192.8595, 27.1283)) < 10 ? "decaps" : null;
  }

  /** İyice yakınlaşınca yeni fotoğraf katmanı; geniş bakışta karoları hiç indirilmez. */
  let modernOn = null, modernFade = 0;
  const modernOk = {};      // katman -> erişilebiliyor mu (ilk gerekince bir kez sorulur)
  function updateModern() {
    const fov = longFov();
    let want = null;
    if (fov < MODERN_FROM) { const [ra, dec] = aladin.getRaDec(); want = modernSurvey(ra, dec, fov); }
    if (want && modernOk[want] !== true) {
      if (modernOk[want] === undefined) {
        const key = want;
        modernOk[key] = null;
        reachable((key === "ps1" ? PS1_HIPS : DECAPS_HIPS) + "/properties", 8000).then((ok) => { modernOk[key] = ok; if (ok) updateModern(); });
      }
      want = null;
    }
    if (want !== modernOn) {
      if (modernOn) aladin.removeImageLayer("modern");
      // DECaPS2 yalnız PNG (kapsamadığı yer saydam: altta DSS2 görünür)
      if (want) aladin.setOverlayImageLayer(A.imageHiPS(want === "ps1" ? PS1_HIPS : DECAPS_HIPS, { imgFormat: want === "ps1" ? "jpeg" : "png" }), "modern");
      modernOn = want;
      cancelAnimationFrame(modernFade);
      if (want) fadeModern();
    }
  }
  /**
   * Yeni katman önce saydam durur (ilk karoları insin), sonra yarım saniyede belirir. Yakınlaşmaya bağlı uzun
   * bir geçiş yok: tam örtünce Aladin alttaki fotoğrafları hiç çizmez, geçiş boyunca hepsini çizer.
   */
  function fadeModern() {
    const l = aladin.getOverlayImageLayer("modern"), t0 = performance.now();
    if (!l || !l.setOpacity) return;
    l.setOpacity(0.01);
    const step = () => {
      const t = Math.max(0, Math.min(1, (performance.now() - t0 - 900) / 500));
      if (t > 0) l.setOpacity(t);
      if (t < 1) modernFade = requestAnimationFrame(step);
    };
    modernFade = requestAnimationFrame(step);
  }

  /** Aladin Lite logosu gökyüzünün köşesinden kaynak notunun yanına taşınır (bağlantısıyla birlikte). */
  function moveAladinLogo() {
    const logo = document.querySelector("#aladin .aladin-logo-container");
    const slot = $("#aladin-logo-slot");
    if (!logo || !slot) return;
    slot.appendChild(logo);
    // Aladin boyut sınıfını yalnızca kendi kutusundaki logoya verir; burada büyük logo sabit kalsın.
    const l = logo.querySelector(".aladin-logo");
    if (l) { l.classList.remove("aladin-logo-small"); l.classList.add("aladin-logo-large"); }
  }

  // -------------------------------------------------------------- Gaia DR3 akışı
  // Açılışta hangi yolun çalıştığına bakılır:
  //  - "hips":  CDS'nin Gaia DR3 HiPS kataloğu. Karolar hazır sıralı geldiği için her ölçekte
  //             hızlı; yakınlaştıkça daha sönük yıldızların karoları iner.
  //  - "field": görünen alanın en parlak yıldızları tek sorguyla (sunucu varsa sunucudan, yoksa
  //             VizieR yansısından). VizieR'de geniş alan yavaş olduğu için alan sınırlı.
  const GAIA_N = 3000;            // alan sorgusunda en parlak N yıldız
  const GAIA_HIPS_MAX_FOV = 10;   // HiPS katmanı bundan geniş görünümde gizli
  let gaiaMode = null;            // "hips" | "field"; karar verilene kadar null
  let gaiaHips = null;
  let gaiaTimer = null, gaiaSeq = 0;
  const gaiaBadge = () => $("#gaia-status");

  async function initGaiaLayer() {
    let hips = false;
    try { hips = await LichData.hipsAvailable(); } catch (_) { /* yoksa alan sorgusu */ }
    if (hips) {
      gaiaHips = A.catalogHiPS(LichData.GAIA_HIPS, { name: "Gaia DR3 (1,8 milyar yıldız)", shape: drawGaiaHips, sourceSize: 8, color: "#8be9ef", onClick: null });
      aladin.addCatalog(gaiaHips);
    } else {
      gaiaCat = A.catalog({ name: "Gaia DR3 (1,8 milyar yıldız)", shape: drawGaia, sourceSize: 8, color: "#8be9ef", onClick: null });
      aladin.addCatalog(gaiaCat);
    }
    gaiaMode = hips ? "hips" : "field";
    scheduleGaia();
  }

  function scheduleGaia() {
    clearTimeout(gaiaTimer);
    if (!gaiaMode) return;   // initGaiaLayer karar verince çağırır
    gaiaTimer = setTimeout(gaiaMode === "hips" ? updateGaiaHips : loadGaiaField, 600);
  }

  function drawGaia(source, ctx) {
    if (stale(source)) return;
    const g = source.data.gaia;
    const m = g.phot_g_mean_mag ?? 18;
    const r = gaiaRadius(m);
    drawGlow(ctx, source.x, source.y, r, g._c || (g._c = g.bp_rp != null ? D.bvColor(0.85 * g.bp_rp - 0.05) : "#cfe3ff"));
  }

  function drawGaiaHips(source, ctx) {
    if (stale(source)) return;
    const d = source.data;
    if (source._g === undefined) {
      source._g = parseFloat(d.Gmag ?? d.phot_g_mean_mag);
      const c = parseFloat(d["BP-RP"] ?? d.bp_rp);
      source._c = isFinite(c) ? D.bvColor(0.85 * c - 0.05) : "#cfe3ff";
    }
    const m = isFinite(source._g) ? source._g : 18;
    const r = gaiaRadius(m);
    drawGlow(ctx, source.x, source.y, r, source._c);
  }

  function updateGaiaHips() {
    const fov = longFov();
    const badge = gaiaBadge();
    if (fov > GAIA_HIPS_MAX_FOV) {
      gaiaHips.hide();
      badge.textContent = L(`Gaia DR3'ün 1,8 milyar yıldızını görmek için ${D.fmt(GAIA_HIPS_MAX_FOV, 0)}°'nin altına yakınlaş`,
        `Zoom in below ${D.fmt(GAIA_HIPS_MAX_FOV, 0)}° to see the 1.8 billion stars of Gaia DR3`);
      badge.className = "gaia-status hint";
      return;
    }
    gaiaHips.show();
    const n = hipsSourcesInView();
    badge.textContent = n
      ? L(`Gaia DR3: bu görünümde ${n.toLocaleString(locale)} yıldız yüklü · yakınlaştıkça daha sönükleri gelir`,
        `Gaia DR3: ${n.toLocaleString(locale)} stars loaded in this view · fainter ones come as you zoom in`)
      : L("Gaia DR3 karoları yükleniyor…", "Loading Gaia DR3 tiles…");
    badge.className = n ? "gaia-status ok" : "gaia-status busy";
    if (!n) { clearTimeout(gaiaTimer); gaiaTimer = setTimeout(updateGaiaHips, 1500); }
  }

  /** HiPS katmanında şu an ekranda olan yıldız sayısı (tüm gökyüzü karoları hariç). */
  function hipsSourcesInView() {
    const src = gaiaHips && gaiaHips.getSources ? gaiaHips.getSources() : [];
    const el = $("#aladin"), w = el.clientWidth, h = el.clientHeight;
    let n = 0;
    for (const s of src) {
      const p = aladin.world2pix(s.ra, s.dec);
      if (p && p[0] >= 0 && p[1] >= 0 && p[0] <= w && p[1] <= h) n++;
    }
    return n;
  }

  // Son yüklenen alan: görünüm bu dairenin içinde kaldıkça yeniden sorgulanmaz.
  let gaiaLoaded = null;   // { ra, dec, r, complete }

  async function loadGaiaField() {
    const fov = aladin.getFov();
    const badge = gaiaBadge();
    const [ra, dec] = aladin.getRaDec();
    const view = Math.max(0.005, 0.5 * Math.hypot(fov[0], fov[1]));   // görünümün yarı köşegeni
    const maxR = LichData.maxFieldRadius(ra, dec);
    if (view * 1.15 > maxR) {
      if (gaiaLoaded) { gaiaCat.removeAll(); gaiaLoaded = null; }
      gaiaSeq++;
      const need = fov[0] * maxR / (view * 1.15);
      const needTxt = need >= 1 ? D.fmt(need, 1) + "°" : D.fmt(need * 60, 0) + "′";
      badge.textContent = L(`Gaia DR3'ün 1,8 milyar yıldızını görmek için görüş alanı ${needTxt} olana dek yakınlaş`,
        `Zoom in to a field of view of ${needTxt} to see the 1.8 billion stars of Gaia DR3`);
      badge.className = "gaia-status hint";
      return;
    }
    if (gaiaLoaded) {
      const inside = angSep(ra, dec, gaiaLoaded.ra, gaiaLoaded.dec) + view <= gaiaLoaded.r * 1.001;
      // içeride kaldıkça ve çok yakınlaşılmadıkça (ya da alanın hepsi zaten yüklüyse) yeniden sorgu yok
      if (inside && (gaiaLoaded.complete || view > gaiaLoaded.r / 2.2)) return;
    }
    const r = Math.min(maxR, view * 1.3);
    const seq = ++gaiaSeq;
    badge.textContent = L("Gaia DR3 bu alan için sorgulanıyor…", "Querying Gaia DR3 for this field…")
      + (LichData.mode === "server" ? "" : L(" (10–20 sn sürebilir)", " (this can take 10–20 s)"));
    badge.className = "gaia-status busy";
    try {
      const res = await LichData.field(ra, dec, r, GAIA_N);
      if (seq !== gaiaSeq) return;               // daha yeni bir istek var
      const src = res.sources;
      gaiaLoaded = { ra, dec, r, complete: res.complete };
      gaiaCat.removeAll();
      gaiaCat.addSources(src.map((g) => A.source(g.ra, g.dec, { gaia: g, name: `Gaia DR3 ${g.source_id}` })));
      const n = src.length, N = n.toLocaleString(locale);
      const faint = n ? src.reduce((m, g) => Math.max(m, g.phot_g_mean_mag ?? 0), 0) : null;
      badge.textContent = res.complete
        ? L(`Gaia DR3: bu alandaki ${N} yıldızın hepsi`, `Gaia DR3: all ${N} stars in this field`)
        : L(`Gaia DR3: bu alanın en parlak ${N} yıldızı (G ≤ ${D.fmt(faint, 1)}) · daha sönükler için yakınlaş`,
          `Gaia DR3: the brightest ${N} stars in this field (G ≤ ${D.fmt(faint, 1)}) · zoom in for fainter ones`);
      badge.className = "gaia-status ok";
    } catch (e) {
      if (seq !== gaiaSeq) return;
      badge.textContent = L("Gaia DR3'e şu an ulaşılamıyor: ", "Gaia DR3 cannot be reached right now: ") + e.message;
      badge.className = "gaia-status err";
    }
  }

  /** Gaia yıldızına tıklanınca: önce elimizdeki satırla kartı aç, sonra tüm parametreleri getir. */
  async function openGaiaStar(g) {
    showStar(gaiaToStar(g), { goto: false, pending: true });
    try {
      const full = await LichData.source(g.source_id, g.ra, g.dec);
      const cur = $("#panel-body").dataset.gaia;
      if (cur === String(g.source_id)) showStar(gaiaToStar({ ...g, ...full }), { goto: false, keepScroll: true });
    } catch (e) {
      const el = $("#gaia-detail-status");
      if (el) el.textContent = L("Ayrıntılı Gaia parametreleri alınamadı: ", "Could not get the detailed Gaia parameters: ") + e.message;
    }
  }

  function gotoStar(s, fov = 6) {
    const note = belowHorizon(s.ra, s.dec);
    flyTo(s.ra, s.dec, Math.min(fov, aladin.getFov()[0]));
    return note;
  }

  /**
   * Bir yerden ötekine kayarak geçiş: bakış büyük çember boyunca döner, uzak bir hedefe giderken görüş alanı
   * önce açılır, sonra hedefte daralır. Kullanıcı gökyüzüne dokunursa ya da başka bir şey bakışı değiştirirse
   * geçiş olduğu yerde biter. Hareketi azaltma ayarı açıksa doğrudan gidilir.
   */
  let flight = 0, flying = false;
  function stopFlight() {
    cancelAnimationFrame(flight);
    flying = false;
    if (star3d) star3d.wake();
  }
  function flyTo(ra, dec, fov) {
    stopFlight();
    const [ra0, dec0] = aladin.getRaDec(), f0 = aladin.getFov()[0];
    const dist = angSep(ra0, dec0, ra, dec), zoom = Math.abs(Math.log(fov / f0));
    const land = () => {
      flying = true;                                     // doğrudan gidilse de bu bir geçiştir: kullanıcının yakınlaştırması sayılmaz
      aladin.gotoRaDec(ra, dec);
      if (Math.abs(aladin.getFov()[0] - fov) > 1e-6) aladin.setFoV(fov);
      if (star3d) star3d.wake();
      stopFlight();
    };
    if (dist > 179 || (dist < 1e-5 && zoom < 1e-3) || matchMedia("(prefers-reduced-motion: reduce)").matches) { land(); return; }
    const R = Math.PI / 180, Z = dist * R;
    const vec = (a, d) => [Math.cos(d * R) * Math.cos(a * R), Math.cos(d * R) * Math.sin(a * R), Math.sin(d * R)];
    const A0 = vec(ra0, dec0), A1 = vec(ra, dec);
    const peak = Math.min(boxFov(MAX_FOV), Math.max(f0, fov, 0.7 * dist));
    const rise = Math.max(0, Math.log(peak) - (Math.log(f0) + Math.log(fov)) / 2);
    const ms = Math.min(1900, 500 + 250 * Math.min(4, zoom) + 700 * Math.min(1, dist / 60));
    let t = 0, last = 0;
    const wide = Math.min(1, rise), ease = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * t * (t * (6 * t - 15) + 10); };
    let at = [ra0, dec0, f0];
    const step = () => {
      const c = aladin.getRaDec(), f = aladin.getFov()[0];
      if (angSep(c[0], c[1], at[0], at[1]) > Math.max(1e-4, 0.01 * f) || Math.abs(f / at[2] - 1) > 0.02) { stopFlight(); return; }
      // Kart çizilirken ya da yavaş telefonda bir kare uzun sürerse geçiş atlamasın: bir karede en çok 100 ms ilerler
      const now = performance.now();
      t += (last ? Math.min(100, now - last) : 16) / ms;
      last = now;
      if (t >= 1) { land(); return; }
      // uzak hedefte önce geri çekil, geniş bakışta dön, sonra yaklaş: dar bakışta gökyüzü hızla akıp gitmesin
      const e = ease((t - 0.15 * wide) / (1 - 0.35 * wide));
      const w0 = Z < 1e-6 ? 1 - e : Math.sin((1 - e) * Z) / Math.sin(Z), w1 = Z < 1e-6 ? e : Math.sin(e * Z) / Math.sin(Z);
      const [x, y, z] = A0.map((v, i) => w0 * v + w1 * A1[i]);
      aladin.setFoV(Math.min(peak, Math.exp((1 - e) * Math.log(f0) + e * Math.log(fov) + rise * ease(t / 0.45) * (1 - ease((t - 0.55) / 0.45)))));
      aladin.gotoRaDec((Math.atan2(y, x) / R + 360) % 360, Math.atan2(z, Math.hypot(x, y)) / R);
      at = [...aladin.getRaDec(), aladin.getFov()[0]];
      flight = requestAnimationFrame(step);
    };
    flying = true;
    flight = requestAnimationFrame(step);
  }
  function stopFlightOnTouch() {
    for (const ev of ["pointerdown", "wheel", "touchstart"]) $("#aladin").addEventListener(ev, stopFlight, { capture: true, passive: true });
  }

  // -------------------------------------------------------------- 3B model
  /** Kartın başında: modelin ne zaman göründüğü ve neye göre çizildiği. */
  function modelRow(look) {
    if (!star3d || !star3d.supported || !look) return "";
    const how = look.kind === "pulsar"
      ? L("Haritayı yakınlaştırınca pulsarın 3B modeli görünür. Model temsilidir: ışınların hızı dönme döneminden, gücü manyetik alandan gelir, boyutu ölçekli değildir.", "Zoom in on the map to see the pulsar as a 3D model. It is illustrative: the beams take their speed from the spin period and their strength from the magnetic field; the size is not to scale.")
        + (look.slowed ? L(" Dönüş, izlenebilsin diye yavaşlatıldı.", " The spin is slowed down so you can follow it.") : "")
      : L("Haritayı yakınlaştırınca yıldızın 3B modeli görünür. Model temsilidir: rengi ve yüzeyi bu karttaki verilerden hesaplanır, boyutu ölçekli değildir.", "Zoom in on the map to see the star as a 3D model. It is illustrative: its colour and surface are calculated from the data on this card; the size is not to scale.");
    return `<p class="note model-row">${how}</p>`;
  }

  /**
   * Gidilen yer şu an ufkun altındaysa yer açık kalır, altındaki gökyüzü yerin içinden görünür; yer
   * neredeyse opaksa yarı saydama indirilir. Dönüş: kartta gösterilecek not (ufkun üstündeyse boş).
   */
  function belowHorizon(ra, dec) {
    if (!sky || !sky.horizon) return "";
    const alt = sky.altaz(ra, dec).alt;
    if (alt >= 0) return "";
    const lowered = sky.groundAlpha > 0.6;
    if (lowered) setGround(GROUND_DEFAULT, false);
    const lat = sky.place.lat;
    const never = 90 - Math.abs(lat - dec) < 0;                     // en yükseğe çıktığında bile ufkun altında
    const deg = D.fmt(-alt, 0), latTxt = `${D.fmt(Math.abs(lat), 0)}° ${lat >= 0 ? L("K", "N") : L("G", "S")}`;
    return `<p class="note horizon-note">`
      + L(`Şu an ufkun ${deg}° altında, onu yerin içinden görüyorsun${lowered ? " (yer yarı saydama alındı)" : ""}.`,
        `It is ${deg}° below the horizon right now; you are seeing it through the ground${lowered ? " (the ground was made see-through)" : ""}.`)
      + (never ? L(` Bulunduğun enlemden (${latTxt}) hiç doğmaz.`, ` It never rises at your latitude (${latTxt}).`) : "") + `</p>`;
  }

  // -------------------------------------------------------------- yardımcılar
  function angSep(ra1, de1, ra2, de2) {
    const r = Math.PI / 180;
    const c = Math.sin(de1 * r) * Math.sin(de2 * r) + Math.cos(de1 * r) * Math.cos(de2 * r) * Math.cos((ra1 - ra2) * r);
    return Math.acos(Math.min(1, Math.max(-1, c))) / r;
  }
  function nearestStar(ra, dec, maxDeg) {
    let best = null, bd = maxDeg;
    for (const s of STARS) {
      if (Math.abs(s.dec - dec) > bd) continue;
      const d = angSep(ra, dec, s.ra, s.dec);
      if (d < bd) { bd = d; best = s; }
    }
    return best ? { star: best, sep: bd } : null;
  }
  function hms(ra) {
    // önce 0,1 saniyeye yuvarla, sonra böl: "60.0s" gibi taşmalar olmaz
    const t = Math.round((((ra % 360) + 360) % 360) / 15 * 36000) % (24 * 36000);
    const hh = Math.floor(t / 36000), mm = Math.floor((t % 36000) / 600), ss = (t % 600) / 10;
    return `${hh}h ${String(mm).padStart(2, "0")}m ${ss.toFixed(1).padStart(4, "0")}s`;
  }
  function dms(dec) {
    const sg = dec < 0 ? "−" : "+", t = Math.round(Math.abs(dec) * 3600);
    const d = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return `${sg}${d}° ${String(m).padStart(2, "0")}′ ${String(s).padStart(2, "0")}″`;
  }

  /** Gaia RVS tayfı değerleri neden kullanılmadı (Draugr.cleanSpec). */
  function specSkipNote({ why, teff, logg }) {
    const val = `${D.fmtInt(teff)} K${logg != null ? `${L(" ve", " and")} log g ${D.fmt(logg, 2)}` : ""}`;
    return why === "fixed"
      ? L(`Gaia RVS tayfının verdiği ${val} kullanılmadı: bu, Gaia'nın soğuk K ve M yıldızlarına koyduğu ortak sabit değer, ölçüm değil.`,
        `The ${val} from the Gaia RVS spectrum was not used: it is the fixed value Gaia gives to cool K and M stars, not a measurement.`)
      : L(`Gaia RVS tayfının verdiği ${val} kullanılmadı: 3.500 K ve altında Gaia'nın tayf modeli güvenilir aralığının dışında kalıyor (kırmızı cücelerde yüzey çekimini ve metal bolluğunu çoğu zaman çok düşük buluyor).`,
        `The ${val} from the Gaia RVS spectrum was not used: at 3,500 K and below, Gaia's spectral model is outside its reliable range (for red dwarfs it often finds far too low a surface gravity and metallicity).`);
  }

  const CALC = L("hesaplandı", "calculated"), MAG = L("kadir", "mag");
  const TR_LETTERS = /[çğıİşÇĞŞ]/;                  // yalnız Türkçede olan harfler (ö, ü Almanca adlarda da var)
  /** Kartlardaki "Şu an (yer)" satırı: ufkun üstünde mi, hangi yönde. */
  const nowLabel = () => L(`Şu an (${esc(sky.place.name)})`, `Now (${esc(sky.place.name)})`);
  function nowText(h) {
    return h.alt > 0 ? L(`ufkun ${D.fmt(h.alt, 0)}° üstünde, ${sky.dirName(h.az)} yönünde`, `${D.fmt(h.alt, 0)}° above the horizon, in the ${sky.dirName(h.az)}`)
      : L("ufkun altında, şu an görünmüyor", "below the horizon, not visible right now");
  }

  // -------------------------------------------------------------- yıldız kartı
  function showStar(s, { goto = true, pending = false, keepScroll = false } = {}) {
    select(s);
    const hid = goto ? gotoStar(s) : "";
    // Yavaş bağlantıda kart ayrıntıları (paralaks, tayf türü, Gaia DR3) henüz inmemiş olabilir: yarım bilgiyle
    // (ör. tayf türü yerine renkten tahmin) kart yazılmaz; ayrıntı gelince kart açılır.
    if (!detailDone && s._origin !== "gaia") {
      const body = $("#panel-body");
      body.innerHTML = `<h2 style="margin:0 0 6px">${esc(D.title(s))}</h2><p class="note">${L("Ölçümler yükleniyor… Bağlantı yavaşsa birkaç saniye sürebilir.", "Loading the measurements… This can take a few seconds on a slow connection.")}</p>`;
      body.dataset.hip = s.hip ? String(s.hip) : "";
      detailReady.then(() => { if (detailDone && selected === s && body.dataset.hip === String(s.hip)) showStar(s, { goto: false, pending, keepScroll: true }); });
      if (!keepScroll) revealCard(goto);
      return;
    }
    const d = D.derive(s);
    const body = $("#panel-body");
    const ids = (s._origin === "gaia"
      ? [s.name && s.gaia ? `Gaia DR3 ${s.gaia}` : null]
      : [s.desig && s.name ? s.desig : null, s.hip ? `HIP ${s.hip}` : null, s.hd ? `HD ${s.hd}` : null, s.gaia ? `Gaia DR3 ${s.gaia}` : null]).filter(Boolean);
    // diğer adları: Türkçe ad (yalnız Türkçede), yaygın adlar, Gliese / değişen yıldız adları; eş adlardaki
    // Türkçe adlar (Polaris'in Demirkazık'ı, Kuzey Yıldızı'sı) İngilizce kartta çıkmaz, aramada yine bulunur
    const aka = [EN ? null : s.tr, ...(s.alias || []).filter((x) => !EN || !TR_LETTERS.test(x))]
      .filter((x) => x && x !== s.name && x !== s.desig).slice(0, 6);

    const facts = [];
    const fact = (k, v, src) => facts.push(`<dt>${k}</dt><dd>${v}${src ? `<span class="src">${esc(src)}</span>` : ""}</dd>`);
    if (sky) fact(nowLabel(), nowText(sky.altaz(s.ra, s.dec)), CALC);
    fact(L("Koordinat", "Coordinates"), `${hms(s.ra)} &nbsp; ${dms(s.dec)}`);
    if (s.v != null) fact(L("Parlaklık (V)", "Brightness (V)"), `${D.fmt(s.v, 2)} ${MAG}`, "Hipparcos");
    if (s.g != null) fact(L("Parlaklık (G)", "Brightness (G)"), `${D.fmt(s.g, 2)} ${MAG}`, "Gaia DR3");
    if (s.bprp != null) fact(L("Renk (BP−RP)", "Colour (BP−RP)"), D.fmt(s.bprp, 2), "Gaia DR3");
    if (s.bv != null) fact(L("Renk (B−V)", "Colour (B−V)"), D.fmt(s.bv, 2), "Hipparcos");
    if (d.dist_ly) fact(L("Uzaklık", "Distance"), `${D.fmtDist(d.dist_ly)} ${L("ışık yılı", "light years")}`, d.src.dist);
    if (s.sp) fact(L("Tayf türü", "Spectral type"), esc(s.sp), s._origin === "gaia" ? L("Gaia ESP-HS (yalnız sınıf)", "Gaia ESP-HS (class only)") : "Hipparcos");
    if (d.teff) fact(L("Sıcaklık", "Temperature"), `${d.teff_est ? "≈ " : ""}${D.fmtInt(d.teff)} K`, d.src.teff);
    if (s.logg_s ?? s.logg) fact(L("Yüzey çekimi", "Surface gravity"), `log g = ${D.fmt(s.logg_s ?? s.logg, 2)}`, s.logg_s != null ? "Gaia RVS" : L("Gaia fotometri", "Gaia photometry"));
    if (s.rad) fact(L("Yarıçap", "Radius"), `${D.fmt(s.rad, 2)} R☉`, "Gaia DR3");
    if (d.absmag != null) fact(L("Mutlak kadir", "Absolute magnitude"), `≈ ${D.fmt(d.absmag, 2)}`, CALC);
    if (s.lumf != null) fact(L("Işınım gücü", "Luminosity"), `${D.fmt(s.lumf, s.lumf < 10 ? 2 : 0)} L☉`, "Gaia FLAME");
    if (s.mass != null) fact(L("Kütle", "Mass"), `${D.fmt(s.mass, 2)} M☉`, "Gaia FLAME");
    if (s.age != null) fact(L("Yaş", "Age"), `${D.fmt(s.age, 1)} ${L("milyar yıl", "billion years")}`, "Gaia FLAME");
    if (s.rv != null) fact(L("Dikine hız", "Radial velocity"), `${D.fmt(s.rv, 1)} km/s ${s.rv < 0 ? L("(yaklaşıyor)", "(approaching)") : L("(uzaklaşıyor)", "(receding)")}`, "Gaia RVS");
    if (s.pmra != null && s.pmdec != null) fact(L("Öz hareket", "Proper motion"), `${D.fmt(Math.hypot(s.pmra, s.pmdec), 1)} ${L("mas/yıl", "mas/yr")}`, "Gaia DR3");
    if (s.ruwe != null && s.ruwe > 1.4) fact("RUWE", `${D.fmt(s.ruwe, 2)} ${L("(çift yıldız olabilir)", "(may be a double star)")}`, "Gaia DR3");

    // Poltergeist bölümü
    const lines = (D.LINES[d.cls] || []).map(([el, desc]) => `<li><b>${esc(el)}</b><span>${esc(desc)}</span></li>`).join("");
    let comp = "";
    if (d.X != null) {
      const pct = (x) => (x * 100).toFixed(1);
      const per = (t) => L(`%${t}`, `${t}%`);
      comp = `
        <div class="bar" title="${L("Kütlece bileşim (yaklaşık)", "Composition by mass (approximate)")}">
          <span style="width:${pct(d.X)}%;background:#7a4dff"></span>
          <span style="width:${pct(d.Y)}%;background:#19c9d4"></span>
          <span style="width:${Math.max(0.6, d.Z * 100)}%;background:#ff4f9a"></span>
        </div>
        <div class="bar-legend"><span><i style="background:#7a4dff"></i>H ${per(pct(d.X))}</span><span><i style="background:#19c9d4"></i>He ${per(pct(d.Y))}</span><span><i style="background:#ff4f9a"></i>${L("Metaller", "Metals")} ${per((d.Z * 100).toFixed(2))}</span></div>
        <p class="note">${L(`Kütlece yüzey bileşimi, ölçülen [M/H] = ${D.fmt(d.mh, 2)} değerinden hesaplandı (${esc(d.src.mh)}; Z☉ = 0,0134, ΔY/ΔZ ≈ 1,4).`,
    `Surface composition by mass, calculated from the measured [M/H] = ${D.fmt(d.mh, 2)} (${esc(d.src.mh)}; Z☉ = 0.0134, ΔY/ΔZ ≈ 1.4).`)}</p>`;
    }
    const abund = [["[Fe/M]", s.fem], ["[α/Fe]", s.alpha], ["[Mg/Fe]", s.mg], ["[Ca/Fe]", s.ca], ["[Si/Fe]", s.si], ["[Ti/Fe]", s.ti]].filter(([, v]) => v != null);
    const abundHtml = abund.length ? `<dl class="facts" style="margin-top:10px">${abund.map(([k, v]) => `<dt>${k}</dt><dd>${D.fmt(v, 2)}<span class="src">Gaia RVS</span></dd>`).join("")}</dl>` : "";

    const look = window.LichStar3D ? LichStar3D.fromStar(s, d, D.teffFromBV) : null;
    if (star3d) star3d.set({ id: s.gaia || (s.hip ? `HIP ${s.hip}` : D.title(s)), ra: s.ra, dec: s.dec, look, visible: () => $("#toggle-stars").checked });

    const glow = d.color;
    body.innerHTML = `
      <div class="star-head">
        <div class="star-dot" style="background:radial-gradient(circle at 40% 40%, #fff, ${glow} 55%, transparent 72%);--glow:${glow}88"></div>
        <div>
          <h2${D.title(s).length > 22 ? ' style="font-size:16px"' : ""}>${esc(D.title(s))}</h2>
          ${aka.length ? `<div class="aka">${aka.map(esc).join(" · ")}</div>` : ""}
          <div class="ids">${ids.map(esc).join(" · ")}</div>
        </div>
      </div>
      ${hid}
      ${modelRow(look)}
      <div class="chips">
        ${d.info ? `<span class="chip">${esc(d.info.name)}${d.cls_est ? L(" (tahmini)", " (estimated)") : ""}</span>` : ""}
        ${d.lum ? `<span class="chip">${esc(d.lum.name)}</span>` : ""}
        ${s.con && D.CON_NAME[s.con] ? `<span class="chip">${esc(D.CON_NAME[s.con])}</span>` : ""}
        ${s.var ? `<span class="chip est">${L("değişen yıldız", "variable star")}</span>` : ""}
      </div>

      <div class="section">
        <h3>${NARRATION}</h3>
        <div class="narration">${D.narrate(s, d).map((p) => `<p>${p}</p>`).join("")}</div>
      </div>

      <div class="section">
        <h3>${L("Draugr'a sor", "Ask Draugr")} <span class="tag draugr">${L("Draugr · dil modeli", "Draugr · language model")}</span></h3>
        <div id="draugr-chat"></div>
      </div>

      <div class="section">
        <h3>${L("Ölçülen veriler", "Measured data")}</h3>
        <dl class="facts">${facts.join("")}</dl>
        ${s._spec_skip ? `<p class="note">${specSkipNote(s._spec_skip)}</p>` : ""}
      </div>

      <div class="section">
        <h3>${L("Madde tahmini", "Composition estimate")} <span class="tag polter">${L("Poltergeist · model", "Poltergeist · model")}</span></h3>
        <div id="pg-box"></div>
        ${comp}
        ${abundHtml}
        ${lines ? `<p class="note" style="margin:10px 0 6px">${L(`${esc(d.info?.name || "")} bir yıldızın tayfında beklenen baskın çizgiler:`, `Dominant lines expected in the spectrum of ${esc(D.starKind(d.info))}:`)}</p><ul class="lines">${lines}</ul>
        <p class="note">${L("Çizgi listesi tayf sınıfından beklenen tipik imzalardır, bu yıldızın tayfından ölçülmedi.",
    "These lines are the typical signatures expected from the spectral class; they were not measured in this star's spectrum.")}</p>` : ""}
      </div>

      ${s.gaia ? `<div class="section">
        <h3>${L("Gaia DR4 canlı", "Gaia DR4 live")} <span class="tag phob">${L("arşiv", "archive")}</span></h3>
        <div id="gaia4-box"></div>
      </div>` : ""}

      ${s._origin === "gaia" ? "" : `<div class="section">
        <h3>${L("Gaia DR3 canlı", "Gaia DR3 live")} <span class="tag phob">${L("arşiv", "archive")}</span></h3>
        <div id="gaia-live"><button class="btn" id="btn-gaia" type="button">${L("Gaia DR3'ten güncel veriyi getir", "Fetch the latest data from Gaia DR3")}</button></div>
      </div>`}
    `;
    if ($("#btn-gaia")) $("#btn-gaia").onclick = () => loadGaia(s.ra, s.dec, 30, $("#gaia-live"), s);
    poltergeistBox($("#pg-box"), s);
    gaia4Box($("#gaia4-box"), s);
    draugrChat($("#draugr-chat"), s, d);
    body.dataset.gaia = s._origin === "gaia" ? String(s.gaia) : "";
    if (s._origin === "gaia") addScanButton(body, s.ra, s.dec, D.title(s));
    if (pending) body.insertAdjacentHTML("afterbegin", `<p class="note" id="gaia-detail-status">${L("Gaia DR3'ten bu yıldızın tüm ölçümleri getiriliyor…", "Fetching all of this star's measurements from Gaia DR3…")}</p>`);
    if (!keepScroll) revealCard(goto);
  }

  /**
   * Yeni kart panelin başından açılır. Telefonda gökyüzü üstte, kart altında ve sayfa bir bütün kayar:
   * gökyüzü yeni bir yere döndüyse (hızlı düğme, arama, karttaki bağlantı) sayfa başa kayar, dönüş ve
   * kartın başı birlikte görünür. Gökyüzüne dokunarak açılan kartta sayfa yerinde kalır.
   */
  // -------------------------------------------------------------- Poltergeist
  /**
   * Kartın "Madde tahmini" bölümünün başı: yıldızın Gaia XP tayfı GAVO'dan alınır, Poltergeist tarayıcıda çalışır.
   * Sonuç yıldızın "pg" alanına yazılır (Draugr kartı bunu okur). Tayfı olmayan yıldızlarda nedeni yazılır.
   */
  const pgSonuc = new Map();   // source_id → tahmin sonucu (aynı yıldızın kartı yeniden çizilince tekrar çalışmaz)
  let pgToken = 0;
  function poltergeistBox(box, s) {
    if (!box || !window.LichPoltergeist) return;
    const P = window.LichPoltergeist;
    const token = ++pgToken;
    const live = () => token === pgToken && box.isConnected;
    const id = s.gaia ? String(s.gaia) : "";
    if (!id) {
      box.innerHTML = `<p class="note">${L("Bu yıldızın Gaia DR3 kimliği bilinmiyor; Poltergeist'in okuyacağı Gaia XP tayfı bulunamadı.",
        "This star has no known Gaia DR3 identifier, so there is no Gaia XP spectrum for Poltergeist to read.")}</p>`;
      return;
    }
    const goster = (r) => {
      if (!live()) return;
      if (r.durum !== "tamam") {
        const g = s.g != null ? L(` Bu yıldızın G parlaklığı ${D.fmt(s.g, 1)} kadir.`, ` This star's G magnitude is ${D.fmt(s.g, 1)}.`) : "";
        box.innerHTML = `<p class="note">${L("Bu yıldızın Gaia XP tayfı yok, bu yüzden Poltergeist tahmini yapılamadı. Gaia bu tayfı yalnızca yeterince parlak yıldızlar için yayımladı: G parlaklığı 17,6 kadirden küçük olan (sayı ne kadar küçükse yıldız o kadar parlak) yaklaşık 220 milyon yıldız. Çok parlak yıldızlarda da tayf çoğu zaman yok.",
          "This star has no Gaia XP spectrum, so Poltergeist could not make an estimate. Gaia published this spectrum only for stars that are bright enough: about 220 million stars with a G magnitude below 17.6 (the smaller the number, the brighter the star). The very brightest stars often have none either.")}${g}</p>`;
        return;
      }
      if (r.pg) s.pg = r.pg; else delete s.pg;
      box.innerHTML = pgHtml(r);
    };
    if (pgSonuc.has(id)) { goster(pgSonuc.get(id)); return; }
    box.innerHTML = `<p class="note pg-wait">${L("Poltergeist bu yıldızın Gaia XP tayfını okuyor… (tayf GAVO Data Center'dan geliyor, 5–20 sn sürebilir)",
      "Poltergeist is reading this star's Gaia XP spectrum… (the spectrum comes from the GAVO Data Center; this can take 5–20 s)")}</p>`;
    P.tahmin(id).then((r) => { pgSonuc.set(id, r); goster(r); }).catch((e) => {
      if (!live()) return;
      box.innerHTML = `<p class="note">${L("Poltergeist şu an çalıştırılamadı: ", "Poltergeist could not run right now: ")}${esc(e.message || e)}
        <button class="btn" type="button" id="pg-retry" style="margin-left:6px">${L("Yeniden dene", "Try again")}</button></p>`;
      const b = $("#pg-retry");
      if (b) b.onclick = () => poltergeistBox(box, s);
    });
  }

  // -------------------------------------------------------------- Gaia DR4
  const VARI_TR = { SOLAR_LIKE: "Güneş benzeri değişen", ECL: "örten çift", RR: "RR Lyrae", CEP: "Sefeid", LPV: "uzun dönemli değişen", AGN: "etkin galaksi çekirdeği", YSO: "genç yıldız" };
  // DataLink ürünleri: her gözlem anının ölçümleri ve tayflar. Dosya ESA'dan doğrudan iner (site aracı değil).
  const DR4_FILES = [
    ["EPOCH_PHOTOMETRY", "has_epoch_photometry", "Işık eğrisi", "Light curve"],
    ["EPOCH_PHOTOMETRY_CCD", "has_epoch_photometry", "Işık eğrisi (CCD CCD)", "Light curve (per CCD)"],
    ["EPOCH_ASTROMETRY", "has_epoch_astrometry", "Her geçişin konumu", "Position at every transit"],
    ["EPOCH_IMAGE", "has_epoch_image", "Her geçişin görüntüsü", "Image at every transit"],
    ["EPOCH_SPECTRUM_XP", "has_epoch_xp", "Her geçişin BP/RP tayfı", "BP/RP spectrum at every transit"],
    ["EPOCH_SPECTRUM_XP_CROWDING", "has_epoch_xp", "BP/RP komşu ışığı", "BP/RP crowding"],
    ["EPOCH_SPECTRUM_RVS", "has_epoch_rvs", "Her geçişin RVS tayfı", "RVS spectrum at every transit"],
    ["EPOCH_PARAMETERS_RVS_SINGLE", "has_epoch_rv", "Her geçişin dikine hızı", "Radial velocity at every transit"],
    ["EPOCH_FLAGS_NSS", "non_single_star", "Çift yıldız çözümünün ölçüm bayrakları", "Flags of the non-single-star solution"],
    ["MEAN_SPECTRUM_XP", "has_xp", "Ortalama BP/RP tayfı", "Mean BP/RP spectrum"],
    ["MEAN_SPECTRUM_RVS", "has_rvs", "Ortalama RVS tayfı", "Mean RVS spectrum"],
    ["MCMC_GSP_PHOT", "has_mcmc_gspphot", "GSP-Phot olasılık örnekleri", "GSP-Phot posterior samples"],
    ["RESIDUAL_IMAGE", "has_residual_image", "Artık görüntü (FITS)", "Residual image (FITS)", "fits"],
  ];

  const dr4FileLinks = (files, id) => files.map(([t, , tr, en, fmt]) =>
    `<a href="https://gea.esac.esa.int/data-server/data?ID=Gaia+DR4+${encodeURIComponent(id)}&RETRIEVAL_TYPE=${t}&FORMAT=${fmt || "csv"}" target="_blank" rel="noopener">${L(tr, en)}</a>`).join(" · ");

  /**
   * Kartın DR4 bölümü. Hiçbir parça öbürünü beklemez: GAVO'nun kısa satırı, ESA'nın ana satırı, tablo bayrakları ve
   * element bollukları aynı anda sorulur, her biri geldiği anda yerine yazılır. DR3 kimliği DR4'te de aynı
   * yıldızsa (çoğunda öyle) eşleme tablosu hiç sorulmaz.
   */
  async function gaia4Box(box, s) {
    if (!box || !window.LichGaia4) return;
    const G4 = window.LichGaia4;
    box.innerHTML = `<dl class="facts" id="g4-sum"></dl><div id="g4-chem"></div><div id="g4-more"></div>
      <p class="note" id="g4-state">${L("Gaia DR4 soruluyor…", "Asking Gaia DR4…")}</p>`;
    const el = (id) => box.querySelector(id);
    const root = el("#g4-sum");
    const current = () => root.isConnected;          // "Yeniden dene" bölümü baştan kurar; eski sorgular ona yazmasın
    const guess = String(s.gaia);
    let id = null, lite = null, src = null, plx = null, flags = {};

    const summary = () => {
      const g = { ...lite, ...src, ...(plx || {}) };
      const rows = [];
      const f = (k, v, from) => rows.push(`<dt>${k}</dt><dd>${v}${from ? `<span class="src">${esc(from)}</span>` : ""}</dd>`);
      const pm = (v, e, nd) => D.fmt(+v, nd) + (e != null ? ` ± ${D.fmt(+e, nd)}` : "");
      f(L("Kaynak", "Source"), `Gaia DR4 ${esc(id)}`, src ? "" : "GAVO");
      if (g.phot_g_mean_mag) f(L("G kadir", "G magnitude"), D.fmt(+g.phot_g_mean_mag, 3));
      if (g.bp_rp) f("BP−RP", D.fmt(+g.bp_rp, 3));
      if (g.parallax) f(L("Paralaks", "Parallax"), `${pm(g.parallax, g.parallax_error, 3)} mas${g.unreliable_astrometry === "true" ? L(" (güvenilmez)", " (unreliable)") : ""}`, plx && src.astrometry_origin);
      if (g.pmra && g.pmdec) f(L("Öz hareket", "Proper motion"), `${D.fmt(Math.hypot(+g.pmra, +g.pmdec), 2)} ${L("mas/yıl", "mas/yr")}`);
      if (g.radial_velocity) f(L("Dikine hız", "Radial velocity"), `${pm(g.radial_velocity, g.radial_velocity_error, 2)} km/s`);
      if (g.teff) f(L("Sıcaklık", "Temperature"), `${D.fmtInt(+g.teff)} K`, g.ap_origin);
      if (g.logg) f("log g", D.fmt(+g.logg, 2), g.ap_origin);
      if (g.mh) f("[M/H]", D.fmt(+g.mh, 2), g.ap_origin);
      if (g.vbroad) f(L("Çizgi genişlemesi", "Line broadening"), `${D.fmt(+g.vbroad, 1)} km/s`);
      if (g.ruwe) f("RUWE", D.fmt(+g.ruwe, 2));
      if (g.phot_variable_flag === "VARIABLE") {
        const c = g.phot_variable_best_class;
        f(L("Değişkenlik", "Variability"), c ? esc(L(VARI_TR[c] || c, c)) : L("değişen", "variable"));
      }
      if (+flags.non_single_star > 0 || /^nss_/.test(g.astrometry_origin || "")) f(L("Çift yıldız", "Double star"), L("DR4'te çift yıldız çözümü var", "DR4 has a non-single-star solution"));
      root.innerHTML = rows.join("");
    };
    /** Bayraklar gelmeden: olabilecek bütün dosyalar. Gelince: yıldızın gerçekten bulunduğu dosyalar ve tablolar. */
    const files = (list, note) => list.length ? `<p class="note">${note}<br>${dr4FileLinks(list, id)}</p>` : "";
    const allFiles = () => files(DR4_FILES, L("Ölçüm dosyaları, doğrudan ESA'dan (her yıldızda hepsi olmaz):", "Measurement files, straight from ESA (not every star has all of them):"));

    const showLite = (g) => {
      if (!current() || !g || src) return;
      lite = g; id = g.source_id;
      summary();
      if (!el("#g4-more").innerHTML) el("#g4-more").innerHTML = allFiles();
    };
    const showSrc = (g) => {
      if (!current()) return;
      src = g; id = g.source_id;
      summary();
      // Çift yıldızlarda gaia_source paralaksı boş bırakıp değeri veren çift yıldız tablosunu yazıyor
      if (!g.parallax && /^nss_[a-z_]+$/.test(g.astrometry_origin || "")) {
        G4.table(g.astrometry_origin, id).then((r) => {
          if (!current() || !r[0] || !r[0].parallax) return;
          plx = { parallax: r[0].parallax, parallax_error: r[0].parallax_error };
          summary();
        }).catch(() => { /* tablo listeden de açılabilir */ });
      }
    };
    const showTables = (fl, list) => {
      if (!current()) return;
      flags = fl;
      summary();
      const known = list.filter((t) => G4.has(t[0], fl) === true);
      const maybe = list.filter((t) => G4.has(t[0], fl) === null);
      const item = (t) => `<details class="g4-t" data-t="${esc(t[0])}"><summary>${esc(t[0])} <span class="src">${t[2]} ${L("sütun", "columns")}</span></summary>
        <p class="note" lang="en">${esc(t[3])}</p><div class="g4-r"></div></details>`;
      el("#g4-more").innerHTML = `${files(DR4_FILES.filter(([, k]) => fl[k] && fl[k] !== "false" && fl[k] !== "0"),
        L("Her gözlem anının ölçümleri ve tayflar, ESA'dan dosya olarak:", "Measurements at every observation and spectra, as files from ESA:"))}
        <details><summary>${L(`Bu yıldızın kesin bulunduğu DR4 tabloları (${known.length})`, `DR4 tables this star is in (${known.length})`)}</summary>${known.map(item).join("")}</details>
        <details><summary>${L(`Öbür DR4 tabloları (${maybe.length}): açınca sorulur`, `Other DR4 tables (${maybe.length}): asked when opened`)}</summary>${maybe.map(item).join("")}</details>`;
      const at = id;
      box.querySelectorAll("details.g4-t").forEach((d) => d.addEventListener("toggle", () => { if (d.open && !d.dataset.ok) gaia4Table(d, at); }));
    };

    const listP = G4.index();
    listP.catch(() => { /* render() içinde ele alınır */ });
    let fail = null;
    const failed = (e) => { if (!fail || fail.code === "NO_ROUTE") fail = e; };
    /** Bir kimliğin üç ESA sorgusu birden. Kimlik doğrulanana dek hiçbiri karta yazılmaz. */
    const ask = (x) => {
      const q = { src: G4.table("gaia_source", x), flags: G4.table("all_source_flags", x), chem: G4.table("ap_chem", x) };
      Object.values(q).forEach((p) => p.catch(() => { /* render() içinde ele alınır */ }));
      return q;
    };
    /** Kimliği doğrulanmış yıldızın parçaları: her biri geldiği anda yazılır. */
    const render = (x, q) => {
      id = x;
      return Promise.all([
        q.src.then((r) => { if (r[0]) showSrc(r[0]); }).catch(failed),
        Promise.all([q.flags, listP]).then(([f, list]) => showTables(f[0] || {}, list)).catch(failed),
        q.chem.then((r) => { if (current()) gaia4Chem(el("#g4-chem"), r); }).catch(failed),
      ]);
    };

    const q = ask(guess);
    const liteP = G4.lite(s).then((g) => { showLite(g); return g ? g.source_id : null; }).catch(() => null);
    let srcErr = null;
    const srcP = q.src.then((r) => (r[0] && G4.matches(s, r[0]) ? guess : null)).catch((e) => { srcErr = e; return null; });
    // DR4 kimliğini GAVO ya da ESA'dan hangisi önce doğrularsa
    const found = await new Promise((ok) => {
      liteP.then((v) => v && ok(v));
      srcP.then((v) => v && ok(v));
      Promise.all([liteP, srcP]).then(() => ok(null));
    });
    if (!current()) return;
    if (found) await render(found, found === guess ? q : ask(found));
    else if (srcErr) failed(srcErr);               // kimlik sınanamadı; eşleme tablosu da aynı arşivde
    else {
      try {
        const real = await G4.resolve(guess);
        if (!current()) return;
        if (!real) {
          el("#g4-state").textContent = L("Bu yıldızın DR4'te güvenilir bir eşleşmesi yok.", "This star has no reliable match in DR4.");
          return;
        }
        await render(real, real === guess ? q : ask(real));
      } catch (e) { failed(e); }
    }
    if (!current()) return;
    const state = el("#g4-state");
    if (!fail) { state.remove(); return; }
    if (id && !el("#g4-more").innerHTML) el("#g4-more").innerHTML = allFiles();
    if (fail.code === "NO_ROUTE") {
      state.innerHTML = id
        ? L("Bu, DR4'ün kısa tablosu. Element bollukları ve bütün DR4 tabloları, site kendi sunucusuyla ya da Netlify'da açılınca görünür.", "This is the short DR4 table. The element abundances and all DR4 tables appear when the site runs with its own server or on Netlify.")
        : L("ESA, DR4 arşivinin doğrudan tarayıcıdan okunmasına izin vermiyor; GAVO'nun kısa DR4 tablosunda da bu yıldız kesin olarak eşleştirilemedi ya da tabloya ulaşılamadı. Bölümün tamamı, site kendi sunucusuyla (<code>python server/app.py</code>) ya da Netlify'da açılınca çalışır. Kartın geri kalanı Gaia DR3'ten geliyor.",
          "ESA does not let browsers read the DR4 archive directly, and this star could not be matched with certainty in GAVO's short DR4 table, or the table could not be reached. The full section works when the site runs with its own server (<code>python server/app.py</code>) or on Netlify. The rest of the card comes from Gaia DR3.");
      return;
    }
    state.innerHTML = `${id ? L("ESA'dan bazı DR4 bilgileri alınamadı: ", "Some DR4 data could not be read from ESA: ") : L("Gaia DR4 şu an alınamadı: ", "Gaia DR4 could not be read right now: ")}${esc(fail.message || fail)}
      <button class="btn" type="button" id="g4-retry" style="margin-left:6px">${L("Yeniden dene", "Try again")}</button>`;
    el("#g4-retry").onclick = () => gaia4Box(box, s);
  }

  /** DR4'ün RVS tayfından ölçtüğü element bollukları (DR3'te kartta 6 taneydi, DR4 tablosunda 21). */
  function gaia4Chem(el, rows) {
    const ab = rows.length ? window.LichGaia4.abundances(rows[0]) : [];
    if (!ab.length) return;
    el.innerHTML = `<dl class="facts" style="margin-top:10px">${ab.map((a) => `<dt>${esc(a.el)}</dt><dd>${D.fmt(a.v, 2)}${isFinite(a.lo) && isFinite(a.hi)
      ? ` <span class="pm">(${D.fmt(a.lo, 2)} … ${D.fmt(a.hi, 2)})</span>` : ""}<span class="src">${a.cal ? L("DR4 RVS, kalibre", "DR4 RVS, calibrated") : "DR4 RVS"}</span></dd>`).join("")}</dl>`;
  }

  /** Bir DR4 tablosunu aç: yıldızın o tablodaki bütün dolu sütunları. */
  async function gaia4Table(det, id) {
    const out = det.querySelector(".g4-r");
    det.dataset.ok = "1";
    out.innerHTML = `<p class="note">${L("Soruluyor…", "Asking…")}</p>`;
    try {
      const rows = await window.LichGaia4.table(det.dataset.t, id);
      out.innerHTML = rows.length ? rows.map((r, i) => `${rows.length > 1 ? `<p class="note">${i + 1}/${rows.length}</p>` : ""}
        <dl class="facts g4-all">${Object.entries(r).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`).join("")
        : `<p class="note">${L("Bu yıldız bu tabloda yok.", "This star is not in this table.")}</p>`;
    } catch (e) {
      delete det.dataset.ok;
      out.innerHTML = `<p class="note">${L("Alınamadı: ", "Could not be read: ")}${esc(e.message || e)}. ${L("Kapatıp yeniden aç.", "Close and open it again.")}</p>`;
    }
  }

  /** Tahmin tablosu, element oranları ve küçük tayf çizimi. */
  function pgHtml(r) {
    const by = Object.fromEntries(r.tum.map((t) => [t.ad, t]));
    const pm = (t, nd) => `${D.fmt(t.deger, nd)} <span class="pm">± ${D.fmt(t.hata, nd)}</span>`;
    const rows = [
      [L("Sıcaklık", "Temperature"), `${D.fmtInt(by.teff.deger)} K <span class="pm">± ${D.fmtInt(by.teff.hata)}</span>`],
      [L("Yüzey çekimi", "Surface gravity"), `log g = ${pm(by.logg, 2)}`],
      [L("Metal bolluğu", "Metallicity"), `[Fe/H] = ${pm(by.fe_h, 2)}`],
    ];
    const els = Object.keys(window.LichPoltergeist.PG_ELEMENT).map((e) => by[`${e}_fe`]).filter(Boolean);
    const sym = (ad) => { const e = ad.slice(0, -3); return e[0].toUpperCase() + e.slice(1); };
    const elHtml = els.map((t) => `<span class="pg-el" title="${L("Poltergeist tahmini", "Poltergeist estimate")}"><b>[${sym(t.ad)}/Fe]</b> ${D.fmt(t.deger, 2)} <i>± ${D.fmt(t.hata, 2)}</i></span>`).join("");
    const uyari = r.aralikDisi ? `<p class="note warn">${L(`Bu yıldızın tayfı Poltergeist'in eğitildiği yıldızlarınkine benzemiyor (eğitim yıldızları ${D.fmtInt(window.LichPoltergeist.TEFF_ARALIK[0])}–${D.fmtInt(window.LichPoltergeist.TEFF_ARALIK[1])} K arası, tozla az kızarmış FGK yıldızları). Değerler güvenilir değil, bu yüzden Draugr'a verilmiyor.`,
      `This star's spectrum does not look like those of the stars Poltergeist was trained on (FGK stars between ${D.fmtInt(window.LichPoltergeist.TEFF_ARALIK[0])} and ${D.fmtInt(window.LichPoltergeist.TEFF_ARALIK[1])} K with little dust reddening). The values are not reliable, so they are not passed to Draugr.`)}</p>` : "";
    return `
      ${uyari}
      ${pgSpark(r)}
      <dl class="facts pg-facts${r.aralikDisi ? " dim" : ""}">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}<span class="src">Poltergeist</span></dd>`).join("")}</dl>
      <div class="pg-els${r.aralikDisi ? " dim" : ""}">${elHtml}</div>
      <p class="note">${L("Bunlar ölçüm değil, Poltergeist'in bu yıldızın Gaia XP tayfından (400–800 nm) yaptığı tahminler; ± değerleri modelin bu yıldız için verdiği belirsizlik. Model GALAH DR4 yıldızlarıyla eğitildi; görmediği gök bölgelerinde Teff ≈ ±80 K, [Fe/H] ≈ ±0,1 dex isabetli. Toz kızartması güçlü olan uzak yıldızlarda sapabilir. Model tarayıcında çalışır.",
    "These are not measurements but Poltergeist's estimates from this star's Gaia XP spectrum (400–800 nm); the ± values are the uncertainty the model gives for this star. The model was trained on GALAH DR4 stars; on sky regions it never saw it is accurate to about ±80 K in Teff and ±0.1 dex in [Fe/H]. It can be off for distant stars reddened by dust. The model runs in your browser.")}</p>`;
  }

  /** XP tayfının küçük çizimi (göreli akı, 400–800 nm). */
  function pgSpark(r) {
    const f = r.tayf.flux, wl = r.dalgaboyu, n = f.length;
    const mx = Math.max(...f), W = 300, H = 56;
    if (!(mx > 0)) return "";
    const pts = f.map((v, i) => `${(i / (n - 1) * W).toFixed(1)},${(H - 4 - Math.max(0, v) / mx * (H - 8)).toFixed(1)}`).join(" ");
    const grad = wl.map((w, i) => `<stop offset="${(i / (n - 1)).toFixed(3)}" stop-color="${wlColor(w)}"/>`).filter((_, i) => i % 4 === 0).join("");
    return `<figure class="pg-spec"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${L("Gaia XP tayfı", "Gaia XP spectrum")}">
      <defs><linearGradient id="pg-grad">${grad}</linearGradient></defs>
      <polyline points="${pts}" fill="none" stroke="url(#pg-grad)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <figcaption><span>400 nm</span><span>${L("Gaia XP tayfı (göreli akı)", "Gaia XP spectrum (relative flux)")}</span><span>800 nm</span></figcaption></figure>`;
  }
  function wlColor(w) {
    if (w < 440) return "#7a4dff";
    if (w < 490) return "#3d7bff";
    if (w < 510) return "#19c9d4";
    if (w < 580) return "#7be36b";
    if (w < 600) return "#ffe14d";
    if (w < 645) return "#ff9a3d";
    if (w < 700) return "#ff4f4f";
    return "#a8323a";
  }

  // -------------------------------------------------------------- Draugr sohbeti
  /**
   * Kartın "Draugr'a sor" bölümü. Model yalnızca kullanıcı "indir" dediğinde iner ve tarayıcıda saklanır;
   * daha önce indirildiyse doğrudan soru kutusu açılır. Sohbet açık kartla yapılır: başka bir karta
   * geçilince yeniden başlar. Cevaplar kartla denetlenir (web/js/draugr_lm.js).
   */
  let draugrToken = 0;
  const duzMetin = (h) => h.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  // "Bu yıldızı anlat" türü istekler: kartın üstündeki şablon anlatım zaten bu (doğrulanmış, yalnızca ölçülen
  // değerler). Model çalıştırılmaz, şablon verilir; sohbet geçmişine de eğitimdeki gibi ilk tur olarak girer.
  const ANLAT = /^\W*(bu (yıldızı|cismi|galaksiyi|bulutsuyu|kümeyi) (bana )?anlat|bana bu (yıldızdan|cisimden) bahset|bu (yıldızdan|cisimden) bahset|bu (yıldız|cisim) hakkında ne biliniyor|kartı özetle|anlat|tell me about (this|the) (star|object)|describe (this|the) (star|object)|what is known about (this|the) (star|object)|summari[sz]e the card|describe it|tell me about it)\W*$/i;

  /** Yıldız kartının sohbeti. Kart ilk soruda hazırlanır: bilinen gezegenler dizini (data/gezegenler.json) o zaman
   *  bir kez iner. İnemezse kart gezegen alanı olmadan kurulur; Draugr o zaman gezegen sorusuna "kartta yok" der. */
  function draugrChat(box, s, d) {
    const M = window.LichDraugrLM;
    if (!box || !M) return;
    draugrSohbet(box, {
      kart: () => M.kart(s, d).catch((e) => { console.warn("Draugr gezegen dizini:", e); return M.kartGirdisi(M.facts(s, d)); }),
      // Eğitimdeki gibi: anlatım + (varsa) bir satırda Poltergeist cümleleri (lm/sohbet_verisi.py kart_sohbetleri)
      sablon: () => {
        const t = D.narrate(s, d).map(duzMetin).join("\n");
        const pg = s.pg && window.LichPoltergeist ? window.LichPoltergeist.cumleler(s.pg).map(([tr, en]) => (EN ? en : tr)).join(" ") : "";
        return pg ? `${t}\n${pg}` : t;
      },
      ornek: EN ? ["How far away is it?", "How hot is it?", "What kind of star is it?", "Can I see it with the naked eye?"]
        : ["Ne kadar uzak?", "Ne kadar sıcak?", "Bu nasıl bir yıldız?", "Çıplak gözle görebilir miyim?"],
      nesne: L("yıldız", "star"),
    });
  }

  /** Derin gök ve kompakt cisim kartının sohbeti. Kart, eğitimdekiyle aynı olsun diye hazır gelir
   *  (data/draugr_derin.json, Draugr reposu lm/site_derin_kartlar.py); kartı olmayan cisimde bölüm gösterilmez. */
  function draugrDeepChat(box, o, c) {
    const M = window.LichDraugrLM;
    if (!box || !M) return;
    const id = `${o.kind === "dso" ? "dso" : "cmp"}:${o.id}`;
    // Kart dizini (data/draugr_derin.json, ~6,6 MB) yavaş bağlantıda geç iner: bölüm hemen görünür, beklerken
    // bunu söyler; bu cismin kartı yoksa ya da dizin inmezse bölüm yeniden gizlenir.
    const bolum = box.closest(".section");
    bolum.hidden = false;
    box.innerHTML = `<p class="note">${L("Draugr'un bu cisim için kartı yükleniyor…", "Loading Draugr's card for this object…")}</p>`;
    M.derinKart(id).then((kart) => {
      if (!box.isConnected) return;
      if (!kart) { bolum.hidden = true; return; }
      const narr = () => (o.kind === "dso" ? D.narrateDeep(o, c) : D.narrateCompact(o, c)).map(duzMetin).join("\n");
      draugrSohbet(box, {
        kart: async () => kart,
        sablon: narr,
        ornek: EN ? ["What is this?", "How far away is it?", "How big is it?", "Can I see it with a telescope?"]
          : ["Bu ne?", "Ne kadar uzak?", "Ne kadar büyük?", "Teleskopla görebilir miyim?"],
        nesne: L("cisim", "object"),
      });
    }).catch((e) => {
      console.warn("Draugr derin gök kartları:", e);
      if (box.isConnected) box.innerHTML = `<p class="note">${L("Draugr'un derin gök kartları yüklenemedi: ", "Draugr's deep-sky cards could not be loaded: ")}${esc(e.message || String(e))}</p>`;
    });
  }

  function draugrSohbet(box, { kart: kartKur, sablon, ornek: ORNEK, nesne }) {
    const M = window.LichDraugrLM;
    const token = ++draugrToken;
    const live = () => token === draugrToken && box.isConnected;
    // Kart her soruda yeniden kurulur: Poltergeist tahmini ("pg") sohbet açıldıktan sonra gelebilir
    // (gezegen dizini M.kart içinde bir kez iner)
    const kartHazir = () => kartKur();
    const gecmis = [];

    const chatUi = () => {
      box.innerHTML = `
        <div class="dr-log" aria-live="polite"></div>
        <div class="dr-suggest">${ORNEK.map((q) => `<button type="button" class="chip dr-q">${esc(q)}</button>`).join("")}</div>
        <form class="dr-form">
          <input type="text" maxlength="200" placeholder="${L(`Bu ${nesne} hakkında bir şey sor…`, `Ask something about this ${nesne}…`)}" aria-label="${L("Draugr'a soru", "Question for Draugr")}">
          <button class="btn primary" type="submit">${L("Sor", "Ask")}</button>
        </form>
        <p class="note">${L("Draugr yalnızca bu kartın ölçümleriyle konuşur. Her cevap kartla denetlenir: kartta olmayan bir sayı ya da konu içeren cevap gösterilmez. Model tarayıcında çalışır, sorular hiçbir yere gönderilmez.",
    "Draugr only talks about this card's measurements. Every answer is checked against the card: an answer with a number or topic the card doesn't hold is never shown. The model runs in your browser; questions are not sent anywhere.")}</p>`;
      const log = box.querySelector(".dr-log"), form = box.querySelector(".dr-form"), input = form.querySelector("input"), send = form.querySelector("button");
      const add = (cls, text) => {
        const p = document.createElement("div");
        p.className = `dr-msg ${cls}`;
        p.innerHTML = esc(text).replace(/\n/g, "<br>");
        log.appendChild(p);
        log.scrollTop = log.scrollHeight;
        return p;
      };
      let busy = false;
      const ask = async (q) => {
        q = q.trim();
        if (!q || busy) return;
        busy = true; send.disabled = true; input.value = "";
        add("q", q);
        if (ANLAT.test(q)) {
          const t = sablon();
          add("a", `${t}\n${L("(Kartın şablon anlatımı: yalnızca ölçülen değerler.)", "(The card's template narration: measured values only.)")}`);
          gecmis.push([q, t]);
          busy = false; send.disabled = false;
          return;
        }
        const wait = add("a wait", M.yuklendi ? L("Düşünüyor…", "Thinking…") : L("Draugr hazırlanıyor…", "Getting Draugr ready…"));
        try {
          const kart = await kartHazir();
          const r = await M.cevapla(kart, q, gecmis, {
            iptal: () => !live(),
            siteDili: EN ? "en" : "tr",
            anlatim: sablon(),   // niyeti açık soruda cevap bu doğrulanmış anlatımın ilgili cümlesi olabilir
            onDeneme: (i) => {
              if (i > 1) wait.textContent = L(`İlk cevap kartla denetimden geçmedi, yeniden yazıyor (${i}. deneme)…`, `The first answer didn't pass the check against the card; rewriting (attempt ${i})…`);
            },
          });
          if (!live() || !r) return;
          wait.remove();
          add(r.dogrulandi ? "a" : "a unverified", r.dogrulandi ? r.cevap
            : `${r.cevap} ${L("Kartın üstündeki Anlatım bölümü aynı bilgileri şablonla, yalnızca ölçülen değerlerle anlatıyor.", `The Narration section at the top of the card describes this ${nesne} with the template, from measured values only.`)}`);
          if (r.dogrulandi && (r.deneme > 0 || r.kod)) gecmis.push([q, r.cevap]);
        } catch (e) {
          console.error("Draugr:", e);
          if (live()) { wait.className = "dr-msg a unverified"; wait.textContent = L("Draugr çalıştırılamadı: ", "Draugr could not run: ") + (e.message || e); }
        } finally {
          busy = false; send.disabled = false;
        }
      };
      form.onsubmit = (e) => { e.preventDefault(); ask(input.value); };
      box.querySelectorAll(".dr-q").forEach((b) => { b.onclick = () => ask(b.textContent); });
    };

    const downloadUi = () => {
      box.innerHTML = `
        <button class="btn primary" type="button" id="dr-get">${L(`Draugr'u indir (${M.BOYUT_MB} MB)`, `Download Draugr (${M.BOYUT_MB} MB)`)}</button>
        <p class="note">${L("Draugr, bu kart hakkındaki sorularını kartın ölçümleriyle cevaplayan küçük bir dil modeli (42 milyon parametre). Yalnızca bir kez iner, sonra tarayıcında saklanır. Model kendi bilgisayarında (ya da telefonunda) çalışır; soruların hiçbir sunucuya gönderilmez.",
    `Draugr is a small language model (42 million parameters) that answers your questions about this ${nesne} from the card's measurements. It downloads once and is then kept in your browser. The model runs on your own computer (or phone); your questions are not sent to any server.`)}</p>`;
      const btn = box.querySelector("#dr-get");
      btn.onclick = async () => {
        btn.disabled = true;
        const mb = (x) => (x / 1e6).toFixed(1);
        try {
          await M.yukle((got, total) => {
            if (!live()) return;
            btn.textContent = total ? `${L("İndiriliyor…", "Downloading…")} ${Math.round((100 * got) / total)}% (${mb(got)} / ${mb(total)} MB)` : `${L("İndiriliyor…", "Downloading…")} ${mb(got)} MB`;
          });
          if (live()) chatUi();
        } catch (err) {
          console.error("Draugr:", err);
          if (!live()) return;
          btn.disabled = false;
          btn.textContent = L("Yeniden dene", "Try again");
          box.querySelector(".note").textContent = L("Draugr indirilemedi: ", "Draugr could not be downloaded: ") + (err.message || err);
        }
      };
    };

    if (M.yuklendi) { chatUi(); return; }
    M.indirildi().then((ok) => {
      if (!live()) return;
      if (ok) { chatUi(); M.yukle().catch(() => {}); } else downloadUi();
    });
  }

  const NARRATION = `${L("Anlatım", "Narration")} <span class="tag draugr">${L("Draugr · şablon", "Draugr · template")}</span>`;
  function revealCard(moved) {
    $("#panel").scrollTop = 0;
    if (!moved || scrollY <= 0 || getComputedStyle($(".layout")).flexDirection !== "column") return;
    const from = scrollY;
    window.scrollTo({ top: 0, behavior: "smooth" });
    // Yavaş telefonda gökyüzü çizilirken yumuşak kaydırma saniyelerce başlamayabiliyor: yerinden oynamadıysa doğrudan git
    setTimeout(() => { if (scrollY === from) window.scrollTo({ top: 0, behavior: "instant" }); }, 500);
  }

  // -------------------------------------------------------------- derin gök kartı
  /**
   * Tıklanan yerde bir derin gök simgesi varsa kartını aç. Simgenin tam üstüne (10 piksel) tıklanmadıysa ve
   * yakında görünen parlak bir yıldız varsa yıldız öncelikli: büyük bir kümenin ya da bulutsunun içindeki
   * yıldızlar seçilebilsin.
   */
  function pickDeep(ra, dec) {
    if (!LichDeep.ready || !LichDeep.on) return false;
    const p = aladin.world2pix(ra, dec);
    if (!p) return false;
    const h = LichDeep.hit(p[0], p[1]);
    if (!h) return false;
    if (h.dist > 10) {
      const near = nearestStar(ra, dec, Math.max(0.05, aladin.getFov()[0] / 60));
      if (near && (near.star.v ?? near.star.g ?? 99) <= magLimit) return false;
    }
    showDeep(h.obj, { goto: false });
    return true;
  }

  function gotoDeep(o) {
    const note = belowHorizon(o.ra, o.dec);
    // galaksi ya da bulutsu ekranın ~üçte birini kaplasın; noktasal cisimlerde 3°
    const want = o.kind === "dso" ? (o.a ? Math.max(0.25, Math.min(90, (o.a / 60) * 3)) : 1.5) : 3;
    const now = longFov();
    flyTo(o.ra, o.dec, now > want * 1.05 || now < want / 4 ? boxFov(want) : aladin.getFov()[0]);
    return note;
  }

  function showDeep(o, { goto = true } = {}) {
    select(null);
    LichDeep.select(o);
    if (sky) sky.redraw();
    const hid = goto ? gotoDeep(o) : "";
    const look = window.LichStar3D && ["psr", "mag", "ns"].includes(o.k) ? LichStar3D.fromPulsar(o) : null;
    if (star3d && look) star3d.set({ id: o.id, ra: o.ra, dec: o.dec, look, visible: () => LichDeep.on });
    const c = LichDeep.card(o);
    const facts = [];
    const fact = (k, v, src) => facts.push(`<dt>${k}</dt><dd>${v}${src ? `<span class="src">${esc(src)}</span>` : ""}</dd>`);
    if (sky) fact(nowLabel(), nowText(sky.altaz(o.ra, o.dec)), CALC);
    fact(L("Koordinat", "Coordinates"), `${hms(o.ra)} &nbsp; ${dms(o.dec)}`);
    for (const [k, v, src] of c.facts) fact(esc(k), v, src);
    const narr = o.kind === "dso" ? D.narrateDeep(o, c) : D.narrateCompact(o, c);
    const body = $("#panel-body");
    body.innerHTML = `
      <div class="star-head">
        <canvas class="deep-icon" width="92" height="92" aria-hidden="true"></canvas>
        <div>
          <h2${c.title.length > 22 ? ' style="font-size:16px"' : ""}>${esc(c.title)}</h2>
          ${c.aka.length ? `<div class="aka">${c.aka.map(esc).join(" · ")}</div>` : ""}
          ${c.ids.length ? `<div class="ids">${c.ids.slice(0, 8).map(esc).join(" · ")}</div>` : ""}
        </div>
      </div>
      ${hid}
      ${modelRow(look)}
      <div class="chips">
        ${c.chips.map((x) => `<span class="chip${x === L("aday", "candidate") ? " est" : ""}">${esc(x)}</span>`).join("")}
        ${o.con && D.CON_NAME[o.con] ? `<span class="chip">${esc(D.CON_NAME[o.con])}</span>` : ""}
      </div>
      <div class="section">
        <h3>${NARRATION}</h3>
        <div class="narration">${narr.map((p) => `<p>${p}</p>`).join("")}</div>
      </div>
      <div class="section">
        <h3>${L("Ölçülen veriler", "Measured data")}</h3>
        <dl class="facts">${facts.join("")}</dl>
      </div>
      <div class="section">
        <h3>${L("Kaynaklar", "Sources")}</h3>
        <ul class="sources">${LichDeep.sources(o).map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
      </div>
      <div class="section" hidden>
        <h3>${L("Draugr'a sor", "Ask Draugr")} <span class="tag draugr">${L("Draugr · dil modeli", "Draugr · language model")}</span></h3>
        <div id="draugr-chat"></div>
      </div>
      ${o.kind === "dso" && window.LichArchive ? `<div class="deep-actions" hidden><button id="btn-archive" class="btn" type="button" title="${esc(L("DSS2 plak taramasını IRSA'dan indirir ve Phobetor geniş alan modelini tarayıcında çalıştırır", "Downloads the DSS2 plate scan from IRSA and runs the Phobetor wide-field model in your browser"))}">${L(`Çevresini arşiv görüntüsünde tara (${D.fmt(LichArchive.fieldFov(o), 0)}′)`, `Scan its field in the archive image (${D.fmt(LichArchive.fieldFov(o), 0)}′)`)}</button></div>` : ""}`;
    LichDeep.drawIcon($(".deep-icon", body), o);
    draugrDeepChat($("#draugr-chat", body), o, c);
    const ab = $("#btn-archive", body);
    if (ab) {
      ab.onclick = () => openArchive(o);
      LichArchive.available().then((ok) => { if (ok) ab.parentElement.hidden = false; });
    }
    body.querySelectorAll("[data-deep]").forEach((a) => a.onclick = (e) => { e.preventDefault(); const h = LichDeep.byId(a.dataset.deep); if (h) showDeep(h); });
    revealCard(goto);
  }

  // -------------------------------------------------------------- gezerken tarama (canli.js)
  const LIVE_OK = "lichspec-canli-onay";
  function initLive() {
    const box = $("#live-status"), tgl = $("#toggle-live");
    const show = (t, cls) => { box.className = `gaia-status live-status ${cls}`; box.textContent = t; };
    LichLive.init({
      view() {
        const el = $("#aladin"), w = el.clientWidth, h = el.clientHeight, points = [aladin.getRaDec()];
        for (let j = 0; j <= 6; j++) for (let i = 0; i <= 6; i++) { const p = aladin.pix2world((w * i) / 6, (h * j) / 6); if (p) points.push(p); }
        return { fov: longFov(), points: points.map((p) => [p[0], p[1]]) };
      },
      onStatus: show,
      onChange: () => sky.redraw(),
    });
    sky.addLayer((ctx, v) => LichLive.layer(ctx, { ...v, disc: star3d ? star3d.disc : null }));
    const allowed = () => { try { return localStorage.getItem(LIVE_OK) === "1"; } catch (_) { return false; } };
    tgl.onchange = () => {
      if (!tgl.checked) { LichLive.setOn(false); return; }
      if (!navigator.gpu && !window.LICH_FORCE_WASM) {
        tgl.checked = false;
        show(L("Bu tarayıcıda WebGPU yok, gezerken tarama çok yavaş olur. Bir noktaya tıklayıp karttaki tarama düğmesini kullan.", "This browser has no WebGPU, so scanning as you explore would be very slow. Click a point and use the scan button on its card."), "err");
        return;
      }
      if (allowed()) { LichLive.setOn(true); return; }
      box.className = "gaia-status live-status";
      box.innerHTML = `${L("Phobetor yakınlaştığın yerleri kendiliğinden tarar. İlk seferde modeller için 26 MB, sonra her yeni bölge için yaklaşık 0,3 MB iner. Taranan bölgeler tarayıcında saklanır.",
        "Phobetor scans the places you zoom into by itself. The models take 26 MB the first time, then each new region takes about 0.3 MB. Scanned regions are kept in your browser.")}
        <div class="solve-actions"><button class="btn primary" type="button" data-live="1">${L("Başlat", "Start")}</button><button class="btn" type="button" data-live="0">${L("Vazgeç", "Cancel")}</button></div>`;
      box.querySelectorAll("[data-live]").forEach((b) => b.onclick = () => {
        show("", "hint");
        if (b.dataset.live !== "1") { tgl.checked = false; return; }
        try { localStorage.setItem(LIVE_OK, "1"); } catch (_) { /* gizli pencere: her seferinde sorulur */ }
        LichLive.setOn(true);
      });
    };
  }

  /** Gezerken bulunan galaksi, küme ya da bulutsunun kartı. */
  function showDetection(d) {
    select(null);
    if (LichDeep.selected) { LichDeep.select(null); sky.redraw(); }
    const body = $("#panel-body"), name = LichArchive.CLASS_NAME[d.cls] || d.cls;
    const unsure = LichLive.doubtful(d);
    body.innerHTML = `
      <h2 style="margin:0 0 4px">${esc(cap(name))}${unsure ? "?" : ""} <span class="tag phob">Phobetor</span></h2>
      <div class="muted">${hms(d.ra)} &nbsp; ${dms(d.dec)}</div>
      <dl class="facts"><dt>${L("Modelin güveni", "Model confidence")}</dt><dd>${L(`%${Math.round(d.s * 100)}`, `${Math.round(d.s * 100)}%`)}</dd>
        ${d.a ? `<dt>${L("Tahmini boyut", "Estimated size")}</dt><dd>${D.fmt(d.a, 1)}′</dd>` : ""}</dl>
      <p class="note">${unsure ? L("Büyük olasılıkla yanlış tespit: kataloğumuzda burada bulutsu ya da küme yok ve denemede böyle tespitlerin hiçbiri doğrulanamadı.", "Most likely a false detection: our catalogue has no nebula or cluster here, and in our test no detection like this could be confirmed.")
    : L("Bu bir model tahminidir, katalog ölçümü değildir.", "This is a model estimate, not a catalogue measurement.")}</p>
      <div id="gaia-live"></div>`;
    addScanButton(body, d.ra, d.dec, `${hms(d.ra)} ${dms(d.dec)}`);
    revealCard(false);
    loadGaia(d.ra, d.dec, 10, $("#gaia-live"), null);
  }

  // -------------------------------------------------------------- arşiv görüntüsünde tarama
  let archiveRun = 0;
  const archiveTitle = (o) => o.title || LichDeep.title(o);

  /**
   * Bilgi kartı olmayan yer için tarama düğmesi: seçilen noktanın çevresinde, haritada o an görünen alan
   * (8′–60′ sınırında) taranır. Nokta kartına ve Gaia noktasından açılan yıldız kartına eklenir (sönük bir
   * galaksinin çekirdeği de haritada Gaia noktası olarak görünür).
   */
  function addScanButton(body, ra, dec, title) {
    if (!window.LichArchive) return;
    const box = document.createElement("div");
    box.className = "deep-actions";
    box.hidden = true;
    box.innerHTML = `<button id="btn-archive" class="btn" type="button"></button>
      <p class="note">${L("Phobetor burada galaksi, küme ve bulutsu arar. Haritadaki resmi değil, aynı yerin DSS2 arşiv görüntüsünü tarar.",
    "Phobetor looks for galaxies, clusters and nebulae here. It scans the DSS2 archive image of this place, not the picture on the map.")}</p>`;
    const btn = box.firstElementChild;
    const target = () => ({ ra, dec, title, fov: Math.min(...aladin.getFov()) * 60 });
    const label = () => {
      const f = D.fmt(LichArchive.fieldFov(target()), 0);
      btn.textContent = L(`Çevresini Phobetor'la tara (${f}′)`, `Scan around it with Phobetor (${f}′)`);
    };
    label();
    btn.onpointerenter = btn.onfocus = label;      // kart açıkken yakınlaşılmış olabilir
    btn.onclick = () => { label(); openArchive(target()); };
    body.append(box);
    LichArchive.available().then((ok) => { box.hidden = !ok; });
  }

  async function openArchive(o) {
    const dlg = $("#archive-dialog"), status = $("#archive-status"), result = $("#archive-result");
    const run = ++archiveRun;
    $("#archive-title").textContent = L(`${archiveTitle(o)}: arşiv görüntüsünde tarama`, `${archiveTitle(o)}: archive image scan`);
    result.hidden = true;
    status.hidden = false;
    status.textContent = L("Hazırlanıyor…", "Preparing…");
    dlg.dataset.state = "busy";
    if (!dlg.open) dlg.showModal();
    try {
      const j = await LichArchive.analyze(o, (t) => { if (run === archiveRun) status.textContent = t; });
      if (run !== archiveRun) return;
      status.hidden = true;
      renderArchive(o, j);
      result.hidden = false;
      dlg.dataset.state = "done";
    } catch (e) {
      if (run !== archiveRun) return;
      dlg.dataset.state = "error";
      console.error(e);
      status.textContent = e.message || String(e);
    }
  }

  function renderArchive(o, j) {
    const n = j.n, yv = (y) => n - 1 - y;   // satır 0 güneyde, ekranda kuzey yukarı
    const color = (cls) => `rgb(${LichDeep.COLOR[LichArchive.GROUP[cls]] || "255,255,255"})`;
    const pct = (v) => L(`%${Math.round(v * 100)}`, `${Math.round(v * 100)}%`);
    const mins = (v) => `${D.fmt(v, v < 10 ? 1 : 0)}′`;
    const nm = j.det.filter((d) => d.match).length;
    $("#archive-meta").innerHTML = [
      `<span>${L("Alan", "Field")} <b>${mins(j.fov)}</b> · ${D.fmt(j.scale, 2)}″/px · ${n}×${n}</span>`,
      `<span>${L("Bulunan", "Found")} <b>${j.det.length}</b> · ${L("katalogla eşleşen", "matched to the catalogue")} <b>${nm}</b></span>`,
      `<span>${j.backend === "webgpu" ? "WebGPU" : "WebAssembly"} · ${D.fmt(j.ms / 1000, 1)} s</span>`,
    ].join("");
    const img = $("#archive-img");
    img.src = j.image;
    img.alt = L(`${archiveTitle(o)} çevresinin DSS2 görüntüsü`, `DSS2 image around ${archiveTitle(o)}`);
    const svg = $("#archive-marks");
    svg.setAttribute("viewBox", `0 0 ${n} ${n}`);
    const catMarks = j.cat.map((c) => {
      const r = Math.max(5, c.rpx);
      return `<circle cx="${c.x.toFixed(1)}" cy="${yv(c.y).toFixed(1)}" r="${r.toFixed(1)}"/>` +
        `<text x="${(c.x + r * 0.75 + 3).toFixed(1)}" y="${(yv(c.y) + r * 0.75 + 12).toFixed(1)}">${esc(LichDeep.label(c.obj))}</text>`;
    }).join("");
    const detMarks = j.det.map((d, i) => {
      const r = Math.max(8, d.boyut_px ? d.boyut_px / 2 : 8);
      return `<circle data-i="${i}" cx="${d.x.toFixed(1)}" cy="${yv(d.y).toFixed(1)}" r="${r.toFixed(1)}" stroke="${color(d.cls)}"><title>${i + 1}. ${esc(LichArchive.CLASS_NAME[d.cls] || d.cls)}</title></circle>` +
        `<text x="${(d.x - r * 0.7 - 4).toFixed(1)}" y="${(yv(d.y) - r * 0.7 - 2).toFixed(1)}" text-anchor="end">${i + 1}</text>`;
    }).join("");
    svg.innerHTML = `<g class="cat">${catMarks}</g><g class="arc">${detMarks}</g>`;

    const items = j.det.map((d, i) => {
      const cname = LichArchive.CLASS_NAME[d.cls] || d.cls;
      const size = d.sizeArcmin ? ` · ${L("boyut", "size")} ≈ ${mins(d.sizeArcmin)}${d.ratio ? `, ${L("basıklık", "axis ratio")} ${D.fmt(d.ratio, 2)}` : ""}` : "";
      let cat;
      if (d.match) {
        const mo = d.match.obj, ccls = LichArchive.CAT_CLASS[mo.t];
        const kind = LichDeep.shortKind(mo);
        cat = d.sameClass
          ? L(`Katalogda: <a href="#" data-deep="${esc(mo.id)}">${esc(LichDeep.title(mo))}</a> (${esc(kind)}), türü de doğru`, `Catalogue: <a href="#" data-deep="${esc(mo.id)}">${esc(LichDeep.title(mo))}</a> (${esc(kind)}), type also right`)
          : L(`Katalogda: <a href="#" data-deep="${esc(mo.id)}">${esc(LichDeep.title(mo))}</a>, katalog türü ${esc(ccls ? LichArchive.CLASS_NAME[ccls] : kind)}`, `Catalogue: <a href="#" data-deep="${esc(mo.id)}">${esc(LichDeep.title(mo))}</a>, catalogue type ${esc(ccls ? LichArchive.CLASS_NAME[ccls] : kind)}`);
      } else {
        // rastgele gökyüzünde ölçüldü (web/README.md): karşılıksız galaksilerin neredeyse hepsi gerçek, bulutsuların hiçbiri değil
        const nebula = d.cls === "gezegenimsi_bulutsu" || d.cls === "bulutsu";
        cat = `${nebula ? L("Sitede kartı yok, büyük olasılıkla yanlış tespit (çoğu parlak bir yıldızın halesi)", "No card on this site, most likely a false detection (usually the halo of a bright star)")
          : L("Sitede kartı yok: aday ya da yanlış tespit", "No card on this site: a candidate or a false detection")} · <a href="#" data-goto-det="${i}">${L("haritada göster", "show on the map")}</a>`;
      }
      return `<li data-i="${i}"><span><b style="color:${color(d.cls)}">${i + 1}.</b> ${esc(cname)}</span><span class="muted">${pct(d.score)}</span><small>${cat}${size}</small></li>`;
    });
    const missed = j.missed.slice(0, 25).map((c) => `<a href="#" data-deep="${esc(c.obj.id)}">${esc(LichDeep.title(c.obj))}</a>`);
    $("#archive-list").innerHTML =
      `<li class="head">${L("Modelin bulduğu", "Found by the model")}</li>` +
      (items.length ? items.join("") : `<li><small>${L("Model bu alanda eşiği geçen bir cisim bulmadı.", "The model found nothing above its thresholds in this field.")}</small></li>`) +
      (missed.length ? `<li class="head">${L("Katalogda olup modelin bulamadığı", "In the catalogue but missed by the model")}</li><li><small>${missed.join(" · ")}${j.missed.length > 25 ? " …" : ""}</small></li>` : "");
    const step = j.meta.step ? L(`eğitim adımı ${j.meta.step.toLocaleString(locale)}`, `training step ${j.meta.step.toLocaleString(locale)}`) : "";
    $("#archive-note").innerHTML = L(
      `Görüntü: DSS2 plak taramaları (IRSA Finder Chart; ${j.plates.map(esc).join("; ")}). Model: Phobetor geniş alan${step ? `, ${step}` : ""}, OpenNGC etiketleriyle eğitildi. Renkli halkalar modelin tespitleri, kesikli halkalar katalogdaki cisimler. Model sonuçları tahmindir, kataloğa yazılmaz.`,
      `Image: DSS2 plate scans (IRSA Finder Chart; ${j.plates.map(esc).join("; ")}). Model: Phobetor wide-field${step ? `, ${step}` : ""}, trained on OpenNGC labels. Coloured rings are the model's detections, dashed rings are catalogue objects. Model results are estimates and are never written into the catalogue.`);
    const list = $("#archive-list");
    const activate = (i) => {
      svg.querySelectorAll(".arc circle").forEach((c) => c.classList.toggle("active", c.dataset.i === String(i)));
      list.querySelectorAll("li[data-i]").forEach((li) => li.classList.toggle("active", li.dataset.i === String(i)));
    };
    svg.querySelectorAll(".arc circle").forEach((c) => c.onclick = () => { activate(c.dataset.i); const li = list.querySelector(`li[data-i="${c.dataset.i}"]`); if (li) li.scrollIntoView({ block: "nearest" }); });
    list.querySelectorAll("li[data-i]").forEach((li) => li.onclick = () => activate(li.dataset.i));
    list.querySelectorAll("[data-goto-det]").forEach((a) => a.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      const d = j.det[+a.dataset.gotoDet];
      $("#archive-dialog").close();
      aladin.gotoRaDec(d.ra, d.dec);
      aladin.setFoV(Math.max(0.1, Math.min(1, (4 * (d.sizeArcmin || 0)) / 60)));
      showPoint(d.ra, d.dec);
    });
    $("#archive-dialog").querySelectorAll("[data-deep]").forEach((a) => a.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      const h = LichDeep.byId(a.dataset.deep);
      if (h) { $("#archive-dialog").close(); showDeep(h); }
    });
  }

  function showPoint(ra, dec) {
    if (LichDeep.selected) { LichDeep.select(null); if (star3d) star3d.set(null); if (sky) sky.redraw(); }
    const fov = aladin.getFov()[0];
    const near = nearestStar(ra, dec, Math.max(0.05, fov / 60)); // ekranın ~1/60'ı tolerans
    if (near) { showStar(near.star, { goto: false }); return; }
    const r = Math.min(120, Math.max(3, (fov * 3600) / 150)); // tıklama toleransı (yay saniyesi)
    const body = $("#panel-body");
    body.innerHTML = `
      <h2 style="margin:0 0 4px">${L("Seçilen nokta", "Selected point")}</h2>
      <div class="muted">${hms(ra)} &nbsp; ${dms(dec)}</div>
      <p class="muted">${L(`Burada modellenmiş parlak yıldız yok. Gaia DR3'te ${D.fmt(r, 0)}″ yarıçap içinde aranıyor…`, `There is no modelled bright star here. Searching Gaia DR3 within ${D.fmt(r, 0)}″…`)}</p>
      <div id="gaia-live"></div>`;
    addScanButton(body, ra, dec, `${hms(ra)} ${dms(dec)}`);
    revealCard(false);
    loadGaia(ra, dec, r, $("#gaia-live"), null);
  }

  async function loadGaia(ra, dec, rArcsec, el, star) {
    el.innerHTML = `<p class="loading">${L("Gaia DR3 sorgulanıyor…", "Querying Gaia DR3…")}</p>`;
    try {
      let g = null;
      if (star && star.gaia) {
        // Hipparcos–Gaia DR3 eşleşmesi katalogda var: kaynak doğrudan kimliğiyle alınır. Kimliğin taşıdığı
        // konumun (~2000) çevresinde aranır; yarıçap hücre payı (60″) artı yıldızın 1991'den o konuma
        // kaymasının iki katı, çünkü öz hareketi büyük yıldızlar 2016'ya kadar yine kayar (Barnard Yıldızı:
        // 1991'den 2016'ya 4,3′). 10′'lik sabit bir daire VizieR'de yarım dakikayı aşabiliyordu.
        try {
          const [ira, idec] = LichData.idPosition(star.gaia);
          const r = Math.min(600, 60 + 2 * angSep(ra, dec, ira, idec) * 3600);
          g = await LichData.source(star.gaia, ira, idec, Math.round(r));
          g.sep_arcsec = angSep(ra, dec, g.ra, g.dec) * 3600;
          g.matched = true;
        } catch (e) {
          // Ağ hatasında yanındaki başka bir yıldızı göstermektense hata yazılır; kimlik orada yoksa en parlak komşuya bakılır.
          if (e.code !== "NOT_FOUND" && !/bulunamadı|not found/i.test(e.message)) throw e;
          g = null;
        }
      }
      if (!g) {
        const src = await LichData.cone(ra, dec, rArcsec);
        if (!src.length) { el.innerHTML = `<p class="muted">${L("Bu noktada Gaia DR3 kaynağı bulunamadı.", "No Gaia DR3 source was found at this point.")}</p>`; return; }
        if (!star) { renderGaiaList(src, el); return; }
        // eşleşme yoksa 30″ içindeki en parlak kaynak
        g = src.slice().sort((a, b) => (a.phot_g_mean_mag ?? 99) - (b.phot_g_mean_mag ?? 99))[0];
        try {
          g = { ...g, ...(await LichData.source(g.source_id, g.ra, g.dec)), sep_arcsec: g.sep_arcsec };
        } catch (_) { /* alan satırıyla devam */ }
      }
      const rows = [];
      const f = (k, v) => rows.push(`<dt>${k}</dt><dd>${v}</dd>`);
      const moved = g.sep_arcsec >= 120 ? D.fmt(g.sep_arcsec / 60, 1) + "′" : D.fmt(g.sep_arcsec, 0) + "″";
      f(L("Kaynak", "Source"), `Gaia DR3 ${esc(g.source_id)} <span class="src">${g.matched
        ? L("Hipparcos eşleşmesi", "Hipparcos match") + (g.sep_arcsec > 3 ? L(`, 1991'den 2016'ya ${moved} kaymış`, `, moved ${moved} from 1991 to 2016`) : "")
        : L(`${D.fmt(g.sep_arcsec, 2)}″ uzakta`, `${D.fmt(g.sep_arcsec, 2)}″ away`)}</span>`);
      if (g.phot_g_mean_mag != null) f(L("G kadir", "G magnitude"), D.fmt(g.phot_g_mean_mag, 3));
      if (g.bp_rp != null) f("BP−RP", D.fmt(g.bp_rp, 3));
      if (g.parallax != null) f(L("Paralaks", "Parallax"), `${D.fmt(g.parallax, 3)} ± ${D.fmt(g.parallax_error, 3)} mas`);
      if (g.radial_velocity != null) f(L("Dikine hız", "Radial velocity"), `${D.fmt(g.radial_velocity, 1)} km/s`);
      if (g.teff_gspphot != null) f("Teff (GSP-Phot)", `${D.fmtInt(g.teff_gspphot)} K`);
      if (g.spectraltype_esphs) f(L("Tayf (ESP-HS)", "Spectral type (ESP-HS)"), esc(g.spectraltype_esphs));
      el.innerHTML = `<dl class="facts">${rows.join("")}</dl>
        <p class="note">${L("Çok parlak yıldızlar (V &lt; 3) Gaia dedektörlerini doyurur; bu yüzden bazılarında Gaia parametreleri eksik ya da güvenilmezdir.",
    "Very bright stars (V &lt; 3) saturate Gaia's detectors, so for some of them the Gaia parameters are missing or unreliable.")}</p>`;
    } catch (e) {
      el.innerHTML = `<p class="error">${L("Gaia sorgusu başarısız: ", "The Gaia query failed: ")}${esc(e.message)}</p>`;
    }
  }

  /** Bir noktanın çevresindeki Gaia kaynakları: tıklanabilir tablo. */
  function renderGaiaList(src, el) {
    el.innerHTML = `
      <table class="gaia"><thead><tr><th>Gaia DR3</th><th>G</th><th>BP−RP</th><th>Teff</th><th>${L("uzaklık", "separation")}</th></tr></thead>
      <tbody>${src.slice(0, 12).map((g, i) => `<tr class="pick" data-i="${i}">
        <td>…${esc(String(g.source_id).slice(-7))}</td><td>${D.fmt(g.phot_g_mean_mag, 2)}</td><td>${D.fmt(g.bp_rp, 2)}</td>
        <td>${g.teff_gspphot ? D.fmtInt(g.teff_gspphot) : "—"}</td><td>${D.fmt(g.sep_arcsec, 1)}″</td></tr>`).join("")}</tbody></table>
      <p class="note">${L("Bir satıra tıkla: o Gaia kaynağı için yıldız kartı açılır.", "Click a row to open the star card for that Gaia source.")}</p>`;
    el.querySelectorAll("tr.pick").forEach((tr) => tr.onclick = () => openGaiaStar(src[+tr.dataset.i]));
  }

  /** Gaia satırını yıldız kartı alan adlarına çevir (yalnızca var olanlar). */
  function gaiaToStar(g) {
    // Dışarıdan gelen metin alanları sayfaya HTML olarak girer: yalnızca beklenen karakterler kalsın.
    const s = { ra: g.ra, dec: g.dec, gaia: String(g.source_id ?? "").replace(/\D/g, ""), _origin: "gaia" };
    const map = {
      bp_rp: "bprp", teff_gspphot: "teff", logg_gspphot: "logg", mh_gspphot: "mh", radius_gspphot: "rad",
      teff_gspspec: "teff_s", logg_gspspec: "logg_s", mh_gspspec: "mh_s", fem_gspspec: "fem", alphafe_gspspec: "alpha",
      cafe_gspspec: "ca", mgfe_gspspec: "mg", sife_gspspec: "si", tife_gspspec: "ti", radial_velocity: "rv",
      pmra: "pmra", pmdec: "pmdec", ruwe: "ruwe", lum_flame: "lumf", mass_flame: "mass", age_flame: "age",
      phot_g_mean_mag: "g",
    };
    for (const [k, v] of Object.entries(map)) if (g[k] != null && g[k] !== "") s[v] = g[k];
    if (g.parallax != null && g.parallax_error) { s.plx = g.parallax; s.eplx = g.parallax_error; }
    if (g.spectraltype_esphs) s.sp = String(g.spectraltype_esphs).replace(/[^A-Za-z0-9 +\-./]/g, "").trim();
    if (g.phot_variable_flag === "VARIABLE") s.var = "1";
    // Gaia G kadiri V ile aynı değil; V alanı boş bırakılır, kart G'yi ayrıca gösterir.
    return D.cleanSpec(s);
  }

  // -------------------------------------------------------------- arama
  /**
   * Aranabilen her şey: adı ya da Bayer/Flamsteed adı olan yıldızlar (Türkçe ad, eş adlar,
   * "α Cen" → "Alpha Centauri" / "Alfa Erboğa") ve takımyıldızlar (Türkçe, Latince, tamlayan, kısaltma).
   */
  function searchItems() {
    const CN = (CONS && CONS.names) || {};
    // "Proxima Centauri" → "Proxima Erboğa", "VY Canis Majoris" → "VY Büyük Köpek"
    const gens = Object.entries(CN).filter(([abbr]) => D.CON_TR[abbr]).map(([abbr, n]) => [" " + n[1], D.CON_TR[abbr]]);
    const turkish = (k) => { for (const [g, tr] of gens) if (k.endsWith(g)) return k.slice(0, -g.length) + " " + tr; return null; };
    const items = [];
    for (const s of STARS) {
      const keys = [s.name, s.tr, ...(s.alias || [])];
      keys.push(...keys.filter(Boolean).map(turkish));
      const m = s.desig && s.desig.match(/^(.+?)\s+([A-Za-z]{2,3})$/);
      if (s.desig) keys.push(s.desig);
      if (m && CN[m[2]]) keys.push(`${m[1]} ${CN[m[2]][1]}`);
      if (m && D.CON_TR[m[2]]) keys.push(`${m[1]} ${D.CON_TR[m[2]]}`);
      if (!keys.some(Boolean)) continue;
      // eşit eşleşmede önce adı olan, sonra parlak yıldız
      items.push({ kind: "star", star: s, keys: keys.filter(Boolean), rank: (s.name ? 12 : 0) - Math.min(14, s.v ?? s.g ?? 14) });
    }
    const seen = new Set();
    for (const [abbr, ra, dec] of (CONS && CONS.labels) || []) {
      if (seen.has(abbr)) continue;
      seen.add(abbr);
      const n = CN[abbr] || [];
      items.push({ kind: "con", abbr, ra, dec, keys: [D.CON_TR[abbr], n[0], n[1], abbr].filter(Boolean), rank: 20 });
    }
    // galaksiler, bulutsular, kümeler (M31, NGC 224, Andromeda Galaksisi…), kara delikler ve pulsarlar
    for (const it of LichDeep.searchItems()) items.push(it);
    return items;
  }

  /** Kartı açık yıldızı işaretle (gökyüzünde halka) ve yeniden çizdir. */
  function select(s) {
    selected = s;
    if (!s && star3d) star3d.set(null);
    if (s && LichDeep.selected) { LichDeep.select(null); if (sky) sky.redraw(); }
    refreshStars();
    try { aladin.view.requestRedraw(); } catch (_) { /* bir sonraki karede çizilir */ }
  }

  /** Takımyıldızı ortala ve kartında en parlak yıldızlarını listele. */
  function showConstellation(c) {
    select(null);
    const n = ((CONS && CONS.names) || {})[c.abbr] || [];
    const members = STARS.filter((s) => s.con === c.abbr && s.v != null).sort((a, b) => a.v - b.v);
    // görüş alanı: ad noktasından en uzak parlak yıldızına göre
    const far = members.filter((s) => s.v < 4.5).reduce((m, s) => Math.max(m, angSep(c.ra, c.dec, s.ra, s.dec)), 0);
    const hid = belowHorizon(c.ra, c.dec);
    flyTo(c.ra, c.dec, Math.max(25, Math.min(100, 2.6 * far || 45)));
    const h = sky ? sky.altaz(c.ra, c.dec) : null;
    const top = members.slice(0, 8);
    const body = $("#panel-body");
    body.innerHTML = `
      <h2 style="margin:0 0 2px">${esc(D.CON_NAME[c.abbr] || n[0] || c.abbr)}</h2>
      <div class="ids">${esc([EN ? null : n[0], c.abbr, L("takımyıldız", "constellation")].filter(Boolean).join(" · "))}</div>
      ${hid}
      ${h ? `<p class="muted">${nowLabel()}: ${nowText(h)}.</p>` : ""}
      ${top.length ? `<div class="section"><h3>${L("En parlak yıldızları", "Brightest stars")}</h3><ul class="pick-list">${top.map((s, i) => `<li data-i="${i}">${esc(D.title(s))}<small>${esc([s.name ? s.desig : null, "V " + D.fmt(s.v, 2)].filter(Boolean).join(" · "))}</small></li>`).join("")}</ul></div>` : ""}`;
    body.querySelectorAll("li[data-i]").forEach((li) => li.onclick = () => showStar(top[+li.dataset.i]));
    revealCard(true);
  }

  /**
   * Arama sonuçları. Sorguda sayı yoksa derin gök cisimlerinin yalnızca "Barnard 33", "Sharpless 276" gibi
   * katalog adlarıyla eşleşmesi geriye düşer: "barnard" Barnard Yıldızı'nı, "barnard 33" Atbaşı Bulutsusu'nu bulur.
   */
  function searchIndex(index, q, limit = 10) {
    const digit = /\d/.test(q);
    return LichSearch.find(index, q, 40)
      .map((r) => (!digit && r.item.kind === "deep" && /\d/.test(r.key) ? { ...r, score: r.score - 60 } : r))
      .sort((x, y) => y.score - x.score).slice(0, limit);
  }

  function initSearch() {
    const input = $("#search-input"), list = $("#search-results");
    const touch = matchMedia("(pointer: coarse)");
    // dar çubukta uzun örnek listesi yarıda kesilmesin
    const narrow = matchMedia("(max-width: 520px)"), full = input.placeholder;
    const fit = () => (input.placeholder = narrow.matches ? L("Ara: Vega, Andromeda, M42…", "Search: Vega, Andromeda, M42…") : full);
    fit();
    narrow.addEventListener ? narrow.addEventListener("change", fit) : narrow.addListener(fit);
    let hits = [], sel = 0, index = null;
    const getIndex = () => index || (index = LichSearch.build(searchItems()));
    const starHit = (s) => ({ kind: "star", star: s });

    function find(q) {
      q = q.trim();
      if (!q) return [];
      const coord = q.match(/^(-?\d+(?:\.\d+)?)[,\s]+([+-]?\d+(?:\.\d+)?)$/);
      if (coord) return [{ coord: [+coord[1], +coord[2]] }];
      const hip = q.match(/^hip\s*(\d+)$/i);
      if (hip) { const s = byHip.get(+hip[1]); return s ? [starHit(s)] : []; }
      const hd = q.match(/^hd\s*(\d+)$/i);
      if (hd) return STARS.filter((s) => s.hd === +hd[1]).map(starHit);
      const gaia = q.match(/^gaia\s*(?:dr3)?\s*(\d{6,})$/i);
      if (gaia) return STARS.filter((s) => s.gaia === gaia[1]).map(starHit);
      return searchIndex(getIndex(), q, 10).map((r) => r.item);
    }
    function label(h) {
      if (h.coord) return `${L("Koordinata git", "Go to coordinates")} <small>${h.coord[0]}°, ${h.coord[1]}°</small>`;
      if (h.kind === "con") {
        const n = ((CONS && CONS.names) || {})[h.abbr] || [];
        return `${esc(D.CON_NAME[h.abbr] || n[0] || h.abbr)}<small>${esc([EN ? null : n[0], L("takımyıldız", "constellation")].filter(Boolean).join(" · "))}</small>`;
      }
      if (h.kind === "deep") {
        const o = h.obj, t = LichDeep.title(o);
        const kind = o.kind === "dso" ? LichDeep.TYPE[o.t] || o.t : LichDeep.KIND[o.k] || o.k;
        const id = o.kind === "dso" ? [o.M ? `M${o.M}` : null, LichDeep.shortId(o.id)].find((x) => x && x !== t) : o.tr ? o.id : null;
        return `${esc(t)}<small>${esc([id, kind].filter(Boolean).join(" · "))}</small>`;
      }
      const s = h.star;
      const sub = [!EN && s.tr && s.tr !== s.name ? s.tr : null, s.name ? s.desig : null,
        s.v != null ? "V " + D.fmt(s.v, 2) : s.g != null ? "G " + D.fmt(s.g, 1) : null];
      return `${esc(D.title(s))}<small>${esc(sub.filter(Boolean).join(" · "))}</small>`;
    }
    function render() {
      if (!hits.length) { list.hidden = true; return; }
      list.innerHTML = hits.map((h, i) => `<li data-i="${i}" role="option"${i === sel ? ' aria-selected="true"' : ""}>${label(h)}</li>`).join("");
      list.hidden = false;
    }
    function pick(h) {
      list.hidden = true;
      if (!h) return;
      if (touch.matches) input.blur();               // telefonda klavye kapansın, gökyüzü görünsün
      if (h.coord) {
        belowHorizon(h.coord[0], h.coord[1]);
        aladin.gotoRaDec(h.coord[0], h.coord[1]); aladin.setFoV(2); showPoint(h.coord[0], h.coord[1]);
        revealCard(true);
      } else if (h.kind === "con") showConstellation(h);
      else if (h.kind === "deep") showDeep(h.obj);
      else showStar(h.star);
    }
    input.addEventListener("focus", () => setTimeout(getIndex, 0), { once: true });   // dizin ilk odakta kurulur
    LichDeep.onReady(() => {                       // derin gök verisi gelince dizin yeniden kurulur
      index = null;
      if (input.value.trim() && document.activeElement === input) { hits = find(input.value); sel = 0; render(); }
    });
    input.addEventListener("input", () => { hits = find(input.value); sel = 0; render(); });
    input.addEventListener("keydown", (e) => {
      if (list.hidden || !hits.length || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      render();
    });
    list.addEventListener("mousedown", (e) => { const li = e.target.closest("li"); if (li) pick(hits[+li.dataset.i]); });
    $("#search").addEventListener("submit", (e) => { e.preventDefault(); pick(hits[sel] || find(input.value)[0]); });
    input.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 150));
    document.querySelectorAll("[data-goto]").forEach((b) => b.onclick = () => { const s = STARS.find((x) => x.name === b.dataset.goto); if (s) showStar(s); });
  }

  // -------------------------------------------------------------- fotoğraf yükleme
  function initUpload() {
    // Phobetor modeli ilk kez inmeden önce açık penceredeki durum satırında onay iste (boyutuyla).
    LichPhobetor.onay = (url, mb) => new Promise((resolve) => {
      const yer = document.querySelector("dialog[open] .upload-status");
      if (!yer) { resolve(true); return; }
      const boyut = mb ? ` (${mb} MB)` : "";
      yer.hidden = false;
      yer.className = "upload-status";
      yer.innerHTML = `<p>${L(`Bu tarama için Phobetor modelinin tarayıcına inmesi gerekiyor${boyut}. Yalnızca ilk seferde iner, sonra tarayıcında saklanır. Model kendi bilgisayarında (ya da telefonunda) çalışır; görüntü hiçbir sunucuya gönderilmez.`,
        `This scan needs the Phobetor model to be downloaded to your browser${boyut}. It downloads only the first time and is then kept in your browser. The model runs on your own computer (or phone); the image is not sent to any server.`)}</p>
        <div class="solve-actions"><button class="btn primary" type="button" data-onay="1">${L(`İndir${boyut}`, `Download${boyut}`)}</button>
        <button class="btn" type="button" data-onay="0">${L("Vazgeç", "Cancel")}</button></div>`;
      yer.querySelectorAll("[data-onay]").forEach((b) => b.onclick = () => resolve(b.dataset.onay === "1"));
    });
    const dlg = $("#upload-dialog"), drop = $("#drop"), file = $("#file"), status = $("#upload-status");
    $("#btn-upload").onclick = () => dlg.showModal();
    ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
    drop.addEventListener("drop", (e) => { if (e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]); });
    file.addEventListener("change", () => { if (file.files[0]) upload(file.files[0]); });
    $("#btn-show-on-sky").onclick = () => { dlg.close(); if (lastSolve) showSolveOnSky(lastSolve); };

    async function upload(f) {
      $("#solve-result").hidden = true;
      await LichDeep.load().catch(() => null);      // fotoğrafa düşen galaksi, bulutsu… için
      status.hidden = false;
      status.className = "upload-status";
      status.textContent = L(`"${f.name}" okunuyor ve koordinatları çözülüyor…`, `Reading "${f.name}" and solving its coordinates…`);
      try {
        const head = new Uint8Array(await f.slice(0, 6).arrayBuffer());
        const gz = head[0] === 0x1f && head[1] === 0x8b;
        const headTxt = String.fromCharCode(...head);
        if (gz || LichFits.isFits(f.name, headTxt)) {
          try {
            const j = await LichFits.solve(f, {
              stars: STARS, fieldBright: LichData.fieldBright, deep: (q) => LichDeep.inField(q),
              maxRadius: (ra, dec) => 1.3 * LichData.maxFieldRadius(ra, dec),
            });
            status.hidden = true;
            renderSolve(j);
            return;
          } catch (e) {
            if (e.code !== "NO_WCS") throw e;
            if (LichData.mode !== "server") { showNeedsSolver(true); return; }
          }
        }
        await solvePhoto(f);
      } catch (e) {
        console.error(e);
        status.hidden = false;
        status.className = "upload-status error";
        status.textContent = e.message;
      }
    }

    // JPG/PNG gece fotoğrafı: Phobetor yıldızları tarayıcıda bulur, LichSolve deseni kataloğla eşleştirir.
    async function solvePhoto(f) {
      await catalogReady;
      const say = (t) => { status.hidden = false; status.className = "upload-status"; status.textContent = t; };
      say(L("Fotoğraf açılıyor…", "Opening the photo…"));
      const exifP = LichPhobetor.readExif(f);
      await LichPhobetor.init(say);
      const maxSide = LichPhobetor.backend === "webgpu" ? 1280 : 800;
      say(L("Fotoğraf hazırlanıyor…", "Preparing the photo…"));
      const img = await LichPhobetor.loadImage(f, maxSide);
      const ph = await LichPhobetor.detect(img, { onStatus: say });
      const exif = await exifP;
      let sol = { ok: false, reason: "few_stars", nDet: ph.det.length };
      if (ph.det.length >= 5) {
        const n = ph.det.length.toLocaleString(locale);
        say(L(`Phobetor ${n} yıldız buldu. Yıldız deseni gökyüzü kataloğuyla eşleştiriliyor…`, `Phobetor found ${n} stars. Matching the star pattern to the sky catalogue…`));
        const progress = (a, b) =>
          say(L(`Phobetor ${n} yıldız buldu. Yıldız deseni kataloğla eşleştiriliyor… (olası görüş açılarının ${a}/${b} kadarı denendi)`,
            `Phobetor found ${n} stars. Matching the star pattern to the catalogue… (${a}/${b} of the possible fields of view tried)`));
        const base = { focal35: exif.focal35, focal35From: exif.focal35From };
        const zenith = horizonPrior(exif);
        // Çekim saati ve yeri biliniyorsa önce yalnızca o an ufkun üstündeki gökyüzünde ara (şehir
        // fotoğraflarındaki birkaç yıldızla da çözülebilsin); bulunamazsa bütün gökyüzünde.
        if (zenith) sol = await solveInWorker(ph.det, img.W, img.H, Object.assign({ zenith, timeLimitMs: 30000 }, base), progress);
        if (!sol.ok) sol = await solveInWorker(ph.det, img.W, img.H, base, progress);
      }
      if (!sol.ok && LichData.mode === "server") { await solveOnServer(f); return; }
      status.hidden = true;
      const res = photoResult(f, img, ph, sol, exif);
      // birkaç yıldızlı (şehir) fotoğraf: kullanıcı yıldızı kendisi gösterebilsin
      res._pin = { f, img, ph, exif, zenith: horizonPrior(exif), pins: [], sel: null };
      renderSolve(res);
    }

    /** Fotoğrafın çekildiği an başucunun gökyüzündeki yeri (ra = yerel yıldız zamanı, dec = enlem).
     *  Saat EXIF'ten; UTC farkı yazılmamışsa ziyaretçinin saat dilimi varsayılır. Yer EXIF GPS'ten, yoksa
     *  sitede seçili yer. Belirsizlik arttıkça ufuk payı (tolDeg) büyür. */
    function horizonPrior(exif) {
      const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(exif.date || "");
      if (!m) return null;
      const off = /^[+-]\d\d:\d\d$/.test(exif.offset || "") ? exif.offset : null;
      const t = off ? Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${off}`)
        : new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
      const place = exif.gps || (sky && sky.place);
      if (!isFinite(t) || !place || !isFinite(place.lat) || !isFinite(place.lon)) return null;
      const tolDeg = (exif.gps ? 5 : 15) + (off ? 0 : 15);
      return { ra: LichSky.lst(new Date(t), place.lon), dec: place.lat, tolDeg };
    }

    const NOVA_UPLOAD = `<a href="https://nova.astrometry.net/upload" target="_blank" rel="noopener">nova.astrometry.net/upload</a>`;
    // Statik barındırmada JPG/PNG için koordinat çözücü yok: kullanıcıyı ücretsiz
    // Astrometry.net sitesine yönlendir; oradan inen WCS'li FITS burada anında çözülür.
    function showNeedsSolver(isFitsWithoutWcs) {
      status.className = "upload-status";
      status.innerHTML = `
        <p style="margin:0 0 6px"><b>${isFitsWithoutWcs ? L("Bu FITS dosyasında gökyüzü koordinatı yok.", "This FITS file has no sky coordinates.")
    : L("JPG/PNG fotoğrafların koordinatını bulmak için yıldız deseni çözücüsü gerekiyor.", "Finding the coordinates of a JPG/PNG photo needs a star pattern solver.")}</b></p>
        <ol style="margin:0;padding-left:20px">
          <li>${L(`Fotoğrafını ücretsiz ${NOVA_UPLOAD} sayfasına yükle (üyelik gerekmez).`, `Upload your photo to the free ${NOVA_UPLOAD} page (no account needed).`)}</li>
          <li>${L("Çözüm bitince sonuç sayfasındaki <b>new-image.fits</b> dosyasını indir.", "When it is solved, download <b>new-image.fits</b> from the results page.")}</li>
          <li>${L("O dosyayı buraya bırak: yıldızlar anında tanınır ve işaretlenir.", "Drop that file here: the stars are recognised and marked at once.")}</li>
        </ol>`;
    }

    async function solveOnServer(f) {
      const fd = new FormData();
      fd.append("file", f);
      let j = await (await fetch("api/solve", { method: "POST", body: fd })).json();
      const t0 = Date.now(), lid = j.id;
      while (j.status === "queued" || j.status === "solving") {
        const sec = Math.round((Date.now() - t0) / 1000);
        status.textContent = L(`Astrometry.net yıldız desenini eşleştiriyor… (${sec} sn) — genelde 1–5 dk sürer.`, `Astrometry.net is matching the star pattern… (${sec} s) — this usually takes 1–5 min.`);
        await new Promise((r) => setTimeout(r, 5000));
        j = await (await fetch(`api/solve/${lid}`)).json();
      }
      if (j.status !== "solved") throw new Error(j.error || L("çözülemedi", "could not be solved"));
      status.hidden = true;
      renderSolve(j);
    }
  }

  // -------------------------------------------------------------- fotoğraf çözümü (Phobetor + LichSolve)
  let solveWorker = null;
  function solveInWorker(det, W, H, opts, onProgress) {
    const plain = det.map((d) => ({ x: d.x, y: d.y, flux: d.flux }));
    return new Promise((resolve, reject) => {
      let w;
      try {
        if (!solveWorker) {
          solveWorker = new Worker("js/solve.js");
          solveWorker.postMessage({ type: "catalog", stars: STARS.filter((s) => s.v != null && s.v <= 6.5).map((s) => [s.hip, s.ra, s.dec, s.v]) });
        }
        w = solveWorker;
      } catch (e) {
        // Worker açılamadı (ör. dosyadan açılan sayfa): ana iş parçacığında çöz
        const cat = new LichSolve.Catalog(STARS, 6.5);
        const r = LichSolve.solve(cat, plain, W, H, opts);
        if (r.ok) { const c = r.cam; r.cam = { R: c.R, f: c.f, cx: c.cx, cy: c.cy, k1: c.k1, k2: c.k2, rpix: c.rpix }; r.pairs = r.pairs.map(([d, , dx, dy], t) => [d, r.hips[t], dx, dy]); }
        resolve(r);
        return;
      }
      const done = () => { w.removeEventListener("message", onMsg); w.removeEventListener("error", onErr); };
      const onMsg = (e) => {
        const m = e.data;
        if (m.type === "progress") onProgress && onProgress(m.tried, m.total);
        else if (m.type === "result") { done(); resolve(m.result); }
        else if (m.type === "error") { done(); reject(new Error(L("Eşleştirme hatası: ", "Matching error: ") + m.message)); }
      };
      const onErr = (e) => { done(); solveWorker = null; reject(new Error(L("Eşleştirici başlatılamadı: ", "The matcher could not start: ") + (e.message || L("bilinmeyen hata", "unknown error")))); };
      w.addEventListener("message", onMsg);
      w.addEventListener("error", onErr);
      w.postMessage({ type: "solve", det: plain, W, H, opts });
    });
  }

  /** Phobetor tespitleri + eşleştirme sonucunu sonuç penceresinin beklediği biçime getir. */
  function photoResult(f, img, ph, sol, exif) {
    const W = img.W, H = img.H;
    const j = {
      status: sol.ok ? "solved" : "failed", source: "phobetor", file: f.name,
      width: W, height: H, preview: { url: img.canvas.toDataURL("image/jpeg", 0.9), scale: 1, y_flipped: false },
      phobetor: { n: ph.det.length, backend: ph.backend, ms: ph.ms, threshold: ph.threshold },
      solver: { ms: sol.ms, focalsTried: sol.focalsTried, reason: sol.reason },
      exif, detections: ph.det, stars: [], gaia: [],
    };
    if (!sol.ok) return j;
    const c = sol.cam;
    const cam = new LichSolve.Camera(c.R, c.f, c.cx, c.cy, c.k1, c.k2, c.rpix || 0.6 * Math.hypot(W, H));
    const [ra0, dec0] = cam.pix2world((W - 1) / 2, (H - 1) / 2);
    const border = [], n = 10;
    for (let i = 0; i < n; i++) border.push([(i / n) * (W - 1), 0]);
    for (let i = 0; i < n; i++) border.push([W - 1, (i / n) * (H - 1)]);
    for (let i = 0; i < n; i++) border.push([(1 - i / n) * (W - 1), H - 1]);
    for (let i = 0; i < n; i++) border.push([0, (1 - i / n) * (H - 1)]);
    const corners = border.map(([x, y]) => cam.pix2world(x, y));
    const radius = Math.max(...corners.map(([a, b]) => angSep(ra0, dec0, a, b)));
    const matched = new Set();
    for (const [d, hip] of sol.pairs) {
      const s = byHip.get(hip), p = sol.det[d];
      if (!s || !p) continue;
      matched.add(Math.round(p.x * 8) + "," + Math.round(p.y * 8));
      j.stars.push({ ...s, src: "bright", x: p.x, y: p.y });
    }
    // En parlak yıldızların çekirdeği doyunca Phobetor onları bazen kaçırır ya da halesinde bulur. Çözüm
    // belli olduğu için fotoğrafa düşen en parlak yıldızlar (V ≤ 1,5) eşleşmemişse hesaplanan yerinde
    // gösterilir (kesik çizgili halka). Daha sönükler gösterilmez: ağaç ya da bina arkasında kalmış olabilirler.
    const have = new Set(j.stars.map((s) => s.hip));
    for (const s of STARS) {
      if (!(s.v <= 1.5) || have.has(s.hip)) continue;
      const p = cam.world2pix(s.ra, s.dec);
      if (p && p[0] >= 0 && p[1] >= 0 && p[0] <= W - 1 && p[1] <= H - 1) j.stars.push({ ...s, src: "bright", x: p[0], y: p[1], predicted: true });
    }
    j.stars.sort((a, b) => (a.v ?? 99) - (b.v ?? 99));
    j.detections = ph.det.map((d) => ({ ...d, matched: matched.has(Math.round(d.x * 8) + "," + Math.round(d.y * 8)) }));
    // takımyıldız çizgileri ve adları (düzlemsel izdüşümde büyük daireler doğru çizgidir)
    const lim = 4 * Math.max(W, H), ok = (p) => p && Math.abs(p[0]) < lim && Math.abs(p[1]) < lim;
    const segs = [];
    for (const line of CONS ? CONS.lines : []) {
      let prev = null;
      for (let i = 0; i < line.length; i += 2) {
        const p = cam.world2pix(line[i], line[i + 1]);
        if (ok(p) && ok(prev)) segs.push([prev[0], prev[1], p[0], p[1]]);
        prev = p;
      }
    }
    const labels = [], shown = new Set();
    for (const [abbr, ra, dec] of CONS ? CONS.labels : []) {
      const p = cam.world2pix(ra, dec);
      if (p && p[0] > W * 0.03 && p[1] > H * 0.04 && p[0] < W * 0.97 && p[1] < H * 0.97) {
        labels.push([D.CON_NAME[abbr] || abbr, p[0], p[1]]);
        shown.add(abbr);
      }
    }
    // Dar açılı fotoğrafta takımyıldızın ad konumu çoğu zaman çerçevenin dışında kalır: tanınan
    // yıldızların en az %15'i bir takımyıldızdansa adı o yıldızların ortasına, yıldız adlarından uzağa yazılır.
    const byCon = new Map();
    for (const s of j.stars) if (s.con) byCon.set(s.con, (byCon.get(s.con) || []).concat([s]));
    const named = j.stars.slice(0, 15);
    const fsz = Math.max(12, W / 62);
    [...byCon.entries()].filter(([abbr, list]) => !shown.has(abbr) && list.length >= Math.max(4, 0.15 * j.stars.length))
      .sort((a, b) => b[1].length - a[1].length).slice(0, 3).forEach(([abbr, list]) => {
        const med = (v) => v.slice().sort((a, b) => a - b)[v.length >> 1];
        const mx = med(list.map((s) => s.x)), my = med(list.map((s) => s.y));
        for (const dy of [0, -0.07, 0.07, -0.14, 0.14, -0.21, 0.21]) {
          const y = Math.min(H * 0.95, Math.max(H * 0.05, my + dy * H));
          if (named.every((s) => Math.abs(s.y - y) > 1.6 * fsz || Math.abs(s.x - mx) > 5 * fsz)) {
            labels.push([D.CON_NAME[abbr] || abbr, mx, y]);
            break;
          }
        }
      });
    j.deep = LichDeep.inField({
      ra0, dec0, radius, W, H, world2pix: (a, b) => cam.world2pix(a, b), pixscale: (3600 * 180) / Math.PI / cam.f,
      fovDeg: Math.max(sol.hfov || 0, sol.vfov || 0) || 2 * radius,
    });
    Object.assign(j, {
      center: { ra: ra0, dec: dec0 }, radius_deg: radius, pixscale_arcsec: (3600 * 180) / Math.PI / cam.f,
      corners, cons: { segs, labels },
      cam: { R: c.R, f: c.f, cx: c.cx, cy: c.cy, k1: c.k1, k2: c.k2, rpix: cam.rpix },
      fov: { h: sol.hfov, v: sol.vfov }, solver: { ...j.solver, rms: sol.rms, logp: sol.logp, matched: sol.pairs.length },
    });
    return j;
  }

  function solvedStarTitle(x) {
    if (x.src === "bright") return D.title(x);
    return `Gaia DR3 …${String(x.source_id).slice(-7)}`;
  }

  function renderSolve(j) {
    lastSolve = j;
    const photo = j.source === "phobetor", solved = j.status === "solved";
    const pv = j.preview;
    const img = $("#photo"), svg = $("#photo-marks"), list = $("#solve-list");
    img.src = pv.url || `data:${pv.mime};base64,${pv.data}`;
    const W = Math.round(j.width * pv.scale), H = Math.round(j.height * pv.scale);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const toPng = (x, y) => [x * pv.scale, (pv.y_flipped ? j.height - 1 - y : y) * pv.scale];
    const k = Math.max(0.6, W / 900);          // işaret boyu, görüntü genişliğine göre
    const fs = Math.max(12, W / 62);            // yazı boyu (görüntü birimiyle)

    // Parlak katalog yıldızları + Gaia'nın en parlak 40 kaynağı (parlak yıldızla çakışanlar hariç).
    // Geniş açılı fotoğrafta yüzlerce yıldız tanınır: listede en parlak 150'si, halkayla en parlak 60'ı.
    const items = (j.stars || []).slice(0, photo ? 150 : Infinity).map((s) => ({ ...s }));
    const gaia = (j.gaia || []).filter((g) => !items.some((s) => Math.hypot(s.x - g.x, s.y - g.y) * j.pixscale_arcsec < 3)).slice(0, 40);
    gaia.forEach((g) => items.push(g));

    let marks = "";
    if (photo && j.cons) {
      // fotoğrafın üstüne takımyıldız çizgileri ve adları
      marks += `<g class="cons">${j.cons.segs.map(([x1, y1, x2, y2]) => `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"></line>`).join("")}`
        + `${j.cons.labels.map(([t, x, y]) => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${(fs * 0.9).toFixed(1)}" text-anchor="middle">${esc(t.toLocaleUpperCase(locale))}</text>`).join("")}</g>`;
    }
    if (photo) {
      // Phobetor'un bulup kataloğa oturtulamayan noktaları: sönük yıldız, gezegen, uçak, lamba…
      marks += `<g class="det">${(j.detections || []).filter((d) => !d.matched).map((d) => `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${(2.6 * k).toFixed(1)}"></circle>`).join("")}</g>`;
    }
    marks += items.map((it, i) => {
      const [px, py] = toPng(it.x, it.y);
      const mag = it.src === "bright" ? it.v : it.phot_g_mean_mag;
      const r = photo
        ? (i < 60 ? (mag < 1 ? 13 : mag < 2 ? 10.5 : mag < 3 ? 8.5 : mag < 4 ? 7 : 5.5) : 3.2) * Math.max(0.5, W / 1000)
        : Math.max(5, Math.min(22, 18 - 1.1 * (mag ?? 14))) * k;
      const label = it.src === "bright" && i < 15 ? `<text x="${(px + r + 3).toFixed(1)}" y="${(py + fs * 0.35).toFixed(1)}" font-size="${fs.toFixed(1)}">${esc(D.title(it))}</text>` : "";
      return `<circle class="${it.src}${photo && i >= 60 ? " minor" : ""}${it.predicted ? " predicted" : ""}" data-i="${i}" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${r.toFixed(1)}"></circle>${label}`;
    }).join("");
    // derin gök: galaksi, bulutsu, küme, pulsar, kara delik… (yıldız halkalarının altında, tıklanabilir).
    // Gerçek boyuyla çizilir; fotoğraftan büyükler soluk, ortalarında küçük bir artı. Adlar yıldız adlarının
    // ve birbirlerinin üstüne binmez.
    const deep = solved ? (j.deep || []).slice(0, 40) : [];
    const boxes = [];
    const tw = (t, size) => 0.56 * size * t.length;
    items.forEach((it, i) => {
      if (it.src !== "bright" || i >= 15) return;
      const [px, py] = toPng(it.x, it.y), t = D.title(it);
      boxes.push([px, py - fs * 0.7, px + 14 * k + tw(t, fs), py + fs * 0.6]);
    });
    const free = (b) => !boxes.some((q) => q[0] < b[2] && b[0] < q[2] && q[1] < b[3] && b[1] < q[3]);
    let deepMarks = "";
    deep.forEach((d, i) => {
      const o = d.obj, [px, py] = toPng(d.x, d.y), col = LichDeep.COLOR[o._g];
      const point = o.kind === "compact" || !d.rpx;
      const r = point ? 7 * k : Math.max(9 * k, d.rpx * pv.scale), huge = r > 0.35 * Math.min(W, H);
      const attrs = `class="g-${o._g}${huge ? " huge" : ""}" data-d="${i}" style="stroke:rgb(${col})"`;
      const P = (v) => v.toFixed(1);
      if (d.maj) {
        const ang = (Math.atan2(pv.y_flipped ? -d.maj[1] : d.maj[1], d.maj[0]) * 180) / Math.PI;
        deepMarks += `<ellipse ${attrs} cx="${P(px)}" cy="${P(py)}" rx="${P(r)}" ry="${P(Math.max(3 * k, r * d.ratio))}" transform="rotate(${P(ang)} ${P(px)} ${P(py)})"></ellipse>`;
      } else {
        deepMarks += `<circle ${attrs} cx="${P(px)}" cy="${P(py)}" r="${P(r)}"></circle>`;
        if (o._g === "bh" || o._g === "smbh") deepMarks += `<circle class="core" cx="${P(px)}" cy="${P(py)}" r="${P(r * 0.55)}"></circle>`;
      }
      const big = r > 14 * k;
      if (big) {                                 // büyük cismin ortası: küçük artı, adı onun yanında
        const c = 5 * k;
        deepMarks += `<path class="mid" style="stroke:rgb(${col})" d="M${P(px - c)} ${P(py)}H${P(px + c)}M${P(px)} ${P(py - c)}V${P(py + c)}"></path>`;
      }
      if (i >= 18) return;
      const t = LichDeep.label(o), size = fs * 0.9;
      const lx = px + (big ? 7 * k : r + 4), ly = py + size * 0.35;
      const box = [lx, ly - size * 0.85, lx + tw(t, size), ly + size * 0.25];
      if (!free(box)) return;
      boxes.push(box);
      deepMarks += `<text x="${P(lx)}" y="${P(ly)}" font-size="${P(size)}" style="fill:rgb(${col})">${esc(t)}</text>`;
    });
    svg.innerHTML = (deepMarks ? `<g class="deep">${deepMarks}</g>` : "") + marks;

    if (photo && !solved && j._pin && j._pin.ph.det.length) {
      renderPinning(j, svg, list, k, fs);
    } else if (photo && !solved) {
      const nova = `<a href="https://nova.astrometry.net/upload" target="_blank" rel="noopener">nova.astrometry.net</a>`;
      list.innerHTML = `
        <li><small>${L(`<b>Neden olabilir?</b> Fotoğrafta belirgin yıldız az olabilir (en az 8–10 iyi olur), görüntü kırpılmış,
        bükülmüş ya da çok işlenmiş olabilir; ay, bulut, sokak lambası ve uçak ışıkları da deseni bozar.`,
    `<b>Why might this be?</b> The photo may have too few clear stars (8–10 or more is good), or the image may be cropped,
        warped or heavily processed; the Moon, clouds, street lights and aircraft lights also spoil the pattern.`)}</small></li>
        <li><small>${L(`Orijinal dosyayı yüklemek en iyisi: içindeki odak bilgisi eşleştirmeyi kolaylaştırır. Ön planda yıldızlardan parlak
        ışıklar (ev, sokak lambası) varsa yalnızca o kısmı kırpıp yeniden denemek işe yarayabilir.`,
    `Uploading the original file is best: the focal length stored in it makes matching easier. If there are lights brighter than the stars
        in the foreground (houses, street lights), cropping them out and trying again may help.`)}</small></li>
        <li><small>${L(`Başka bir yol: fotoğrafı ücretsiz ${nova}'e yükle, oradan inen <b>new-image.fits</b> dosyasını buraya bırak.`,
    `Another way: upload the photo to the free ${nova} site and drop the <b>new-image.fits</b> file you get from there here.`)}</small></li>`;
    } else {
      const deepLis = deep.map((d, i) => `<li data-d="${i}"><span>${esc(LichDeep.title(d.obj))}</span>`
        + `<span class="kind deep" style="--c:${LichDeep.COLOR[d.obj._g]}">${esc(LichDeep.shortKind(d.obj))}</span>`
        + `<small>${esc(LichDeep.brief(d.obj))}</small></li>`).join("");
      list.innerHTML = (deep.length ? `<li class="head">${L("Derin gök", "Deep sky")}</li>${deepLis}<li class="head">${L("Yıldızlar", "Stars")}</li>` : "") + items.map((it, i) => {
        const mag = it.src === "bright" ? `V ${D.fmt(it.v, 2)}` : `G ${D.fmt(it.phot_g_mean_mag, 2)}`;
        const extra = it.src === "bright" ? [it.sp, it.desig && it.name ? it.desig : null].filter(Boolean).join(" · ") : [it.teff_gspphot ? `${D.fmtInt(it.teff_gspphot)} K` : null, it.spectraltype_esphs].filter(Boolean).join(" · ");
        return `<li data-i="${i}"><span>${esc(solvedStarTitle(it))}</span><span class="kind ${it.src}">${it.src === "bright" ? "LichSpec" : "Gaia"}</span><small>${mag}${extra ? " · " + esc(extra) : ""}${it.predicted ? L(" · yeri hesaplandı (Phobetor bulamadı)", " · position calculated (Phobetor did not find it)") : ""}</small></li>`;
      }).join("") || `<li><small>${L("Görüntü alanında tanınan yıldız yok.", "No stars were recognised in the image.")}</small></li>`;
    }

    const select = (i) => {
      svg.querySelectorAll("circle[data-i]").forEach((c) => c.classList.toggle("active", +c.dataset.i === i));
      list.querySelectorAll("li").forEach((l) => l.classList.toggle("active", +l.dataset.i === i));
      const it = items[i];
      $("#upload-dialog").close();
      showSolveOnSky(j, false);
      if (it.src === "bright") showStar(byHip.get(it.hip) || it);
      else { gotoStar(it, Math.max(0.05, j.radius_deg * 1.2)); openGaiaStar(it); }
    };
    svg.querySelectorAll("circle[data-i]").forEach((c) => c.onclick = () => select(+c.dataset.i));
    list.querySelectorAll("li[data-i]").forEach((l) => l.onclick = () => select(+l.dataset.i));
    const selectDeep = (i) => {
      $("#upload-dialog").close();
      showSolveOnSky(j, false);
      showDeep(deep[i].obj);
    };
    svg.querySelectorAll("[data-d]").forEach((c) => c.onclick = () => selectDeep(+c.dataset.d));
    list.querySelectorAll("li[data-d]").forEach((l) => l.onclick = () => selectDeep(+l.dataset.d));

    const meta = [];
    if (photo) {
      const ph = j.phobetor;
      const n = ph.n.toLocaleString(locale), how = `${ph.backend === "webgpu" ? "WebGPU" : "WebAssembly"}, ${D.fmt(ph.ms / 1000, 1)} ${L("sn", "s")}`;
      meta.push(L(`<span>Phobetor: <b>${n} yıldız</b> buldu (${how})</span>`, `<span>Phobetor found <b>${n} stars</b> (${how})</span>`));
    }
    if (solved) {
      const fovTxt = photo ? `${D.fmt(j.fov.h, 1)}° × ${D.fmt(j.fov.v, 1)}°`
        : j.radius_deg * 2 >= 1 ? `${D.fmt(j.radius_deg * 2, 2)}°` : `${D.fmt(j.radius_deg * 120, 1)}′`;
      meta.push(`<span>${L("Merkez", "Centre")} <b>${hms(j.center.ra)} ${dms(j.center.dec)}</b></span>`);
      meta.push(`<span>${photo ? L("Görüş alanı", "Field of view") : L("Alan çapı", "Field diameter")} <b>${fovTxt}</b></span>`);
      const nPred = photo ? j.stars.filter((s) => s.predicted).length : 0, nRec = j.stars.length - nPred;
      const more = j.stars.length > items.length, nr = nRec.toLocaleString(locale);
      meta.push(photo ? L(`<span>Tanınan: <b>${nr}</b> yıldız${more ? ` (listede en parlak ${items.length} tanesi)` : ""}${nPred ? ` · ${nPred} parlak yıldız hesaplanan yerinde` : ""}</span>`,
        `<span>Recognised: <b>${nr}</b> stars${more ? ` (the brightest ${items.length} are listed)` : ""}${nPred ? ` · ${nPred} bright stars at their calculated positions` : ""}</span>`)
        : `<span>${L("Ölçek", "Scale")} <b>${D.fmt(j.pixscale_arcsec, 3)}″/${L("piksel", "pixel")}</b></span>`);
      if (!photo) {
        const gr = j.gaia_radius_deg ? D.fmt(j.gaia_radius_deg * 2, 2) : null;
        meta.push(L(`<span>Tanınan: <b>${j.stars.length}</b> parlak yıldız, <b>${j.gaia.length}</b> Gaia kaynağı${gr ? ` (Gaia: görüntünün ortasındaki ${gr}° çaplı alan)` : ""}</span>`,
          `<span>Recognised: <b>${j.stars.length}</b> bright stars, <b>${j.gaia.length}</b> Gaia sources${gr ? ` (Gaia: a ${gr}° wide area in the middle of the image)` : ""}</span>`));
      }
      if (deep.length) {
        const kinds = [...new Set(deep.map((d) => LichDeep.shortKind(d.obj)))];
        const kt = `${esc(kinds.slice(0, 5).join(", "))}${kinds.length > 5 ? "…" : ""}`;
        meta.push(L(`<span>Derin gök: <b>${deep.length}</b> cisim (${kt})</span>`, `<span>Deep sky: <b>${deep.length}</b> objects (${kt})</span>`));
      }
      const how = j.source === "fits-wcs" ? L("FITS başlığındaki WCS", "the WCS in the FITS header") : photo ? L("yıldız deseni eşleştirme (tarayıcında)", "star pattern matching (in your browser)") : "Astrometry.net";
      if (j.approx) {
        meta.push(`<span>${L("Çözüm", "Solution")}: <b>${j.approx.level
          ? L("işaretlediğin yıldız ve telefonun dik tutulduğu varsayımı (yaklaşık)", "the star you marked, assuming the phone was held level (approximate)")
          : L(`işaretlediğin ${j.approx.n} yıldız (yaklaşık)`, `the ${j.approx.n} stars you marked (approximate)`)}</b>
          · ${j.approx.level ? `<a href="#" id="pin-more">${L("bir yıldız daha işaretle (daha doğru)", "mark one more star (more accurate)")}</a> · ` : ""}<a href="#" id="pin-again">${L("yeniden işaretle", "mark again")}</a></span>`);
      } else meta.push(`<span>${L("Çözüm", "Solution")}: <b>${how}</b>${photo ? L(` · ortalama sapma ${D.fmt(j.solver.rms, 1)} piksel`, ` · mean error ${D.fmt(j.solver.rms, 1)} pixels`) : ""}</span>`);
    } else if (photo) {
      meta.push(`<span class="error">${j.solver.reason === "few_stars"
        ? L(`Deseni eşleştirmek için en az 5 yıldız gerekiyor; bu fotoğrafta ${j.phobetor.n} tane bulundu.`, `Matching the pattern needs at least 5 stars; ${j.phobetor.n} were found in this photo.`)
        : L("Yıldız deseni gökyüzü kataloğuyla eşleşmedi.", "The star pattern did not match the sky catalogue.")}</span>`);
    }
    if (j.gaia_error) meta.push(`<span class="error">${esc(j.gaia_error)}</span>`);
    $("#solve-meta").innerHTML = meta.join("");
    const again = $("#pin-again"), more = $("#pin-more");
    const repin = (e) => {
      e.preventDefault();
      const p = j._pin;
      if (e.currentTarget.id === "pin-again") p.pins = [];
      p.sel = null;
      const r = photoResult(p.f, p.img, p.ph, { ok: false, reason: "manual" }, p.exif);
      r._pin = p;
      renderSolve(r);
    };
    if (again) again.onclick = repin;
    if (more) more.onclick = repin;
    $("#btn-show-on-sky").hidden = !solved;
    $("#solve-result").hidden = false;
  }

  /**
   * Desen eşleşmediğinde (ışık kirliliğinde 1–5 yıldız): fotoğraftaki en parlak noktalar numaralanır,
   * kullanıcı birine dokunup hangi yıldız olduğunu seçer. Çekim saati ve yeri biliniyorsa listede yalnızca
   * o an ufkun üstündeki parlak yıldızlar vardır ve tek yıldız yeter (telefon dik tutulmuş sayılır);
   * bilinmiyorsa iki yıldız gerekir. Kamera yönü LichSolve.pointing ile kurulur, sonuç yaklaşık diye yazılır.
   */
  function renderPinning(j, svg, list, k, fs) {
    const P = j._pin, det = P.ph.det, W = j.width, H = j.height;
    const cand = det.slice(0, 8);                             // en parlak 8 nokta (ışığa göre sıralı)
    const pinned = new Map(P.pins.map((p) => [p.d, p.hip]));
    const r = 11 * k;
    svg.innerHTML += `<g class="pick">${cand.map((d, i) => {
      const cls = pinned.has(i) ? "pinned" : P.sel === i ? "active" : "";
      const lab = pinned.has(i) ? D.title(byHip.get(pinned.get(i))) : String(i + 1);
      return `<circle data-p="${i}" class="${cls}" cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${r.toFixed(1)}"></circle>`
        + `<text x="${(d.x + r + 3).toFixed(1)}" y="${(d.y + fs * 0.35).toFixed(1)}" font-size="${fs.toFixed(1)}">${esc(lab)}</text>`;
    }).join("")}</g>`;
    const z = P.zenith;
    const lst = z ? z.ra : null, lat = z ? z.dec : null;
    const needTwo = !z;
    let html = `<li class="head">${L("Yıldızı sen göster", "Point out a star yourself")}</li>
      <li><small>${L(
        `Şehir ışığında fotoğrafta birkaç yıldız kalınca desen eşleştirilemez. Fotoğraftaki numaralı noktalardan tanıdığın birine dokun, sonra hangi yıldız olduğunu seç${needTwo ? "; çekim saati ve yeri dosyada olmadığı için <b>iki yıldız</b> gerekiyor" : ""}. Parlak bir nokta gezegen (Jüpiter, Venüs…) ya da uydu da olabilir: listede yoksa başka bir nokta seç.`,
        `With city lights only a few stars are left and the pattern cannot be matched. Tap a numbered point you recognise in the photo, then choose which star it is${needTwo ? "; the time and place are not in the file, so <b>two stars</b> are needed" : ""}. A bright point may also be a planet (Jupiter, Venus…) or a satellite: if it is not listed, pick another point.`)}</small></li>`;
    if (P.sel !== null) {
      // aday yıldızlar: adı olan parlak yıldızlar; saat ve yer biliniyorsa ufkun üstündekiler
      const stars = STARS.filter((s) => s.name && s.v != null && s.v <= 2.6 && ![...pinned.values()].includes(s.hip))
        .map((s) => ({ s, h: z ? LichSky.eq2hor(s.ra, s.dec, lst, lat) : null }))
        .filter((o) => !o.h || o.h.alt > 3)
        .sort((a, b) => a.s.v - b.s.v).slice(0, 30);
      html += `<li class="head">${L(`${P.sel + 1} numaralı nokta hangi yıldız?`, `Which star is point ${P.sel + 1}?`)}</li>` + stars.map(({ s, h }) =>
        `<li data-hip="${s.hip}"><span>${esc(D.title(s))}</span><span class="muted">V ${D.fmt(s.v, 1)}</span>${h ? `<small>${L(`çekim anında ${LichSky.dirName(h.az)} yönünde, ufkun ${D.fmt(h.alt, 0)}° üstünde`, `at the time: ${LichSky.dirName(h.az)}, ${D.fmt(h.alt, 0)}° above the horizon`)}</small>` : ""}</li>`).join("");
    }
    list.innerHTML = html;
    const rerender = () => {
      const r2 = photoResult(P.f, P.img, P.ph, { ok: false, reason: "manual" }, P.exif);
      r2._pin = P;
      renderSolve(r2);
    };
    svg.querySelectorAll("circle[data-p]").forEach((c) => c.onclick = () => { P.sel = +c.dataset.p; rerender(); });
    list.querySelectorAll("li[data-hip]").forEach((li) => li.onclick = () => {
      P.pins = P.pins.filter((p) => p.d !== P.sel).concat([{ d: P.sel, hip: +li.dataset.hip }]);
      P.sel = null;
      if (!solvePinned(P, W, H)) rerender();
    });
  }

  /** İşaretlenen yıldızlardan kamera yönünü kur ve sonucu çöz olmuş gibi göster; yetmiyorsa false. */
  function solvePinned(P, W, H) {
    const det = P.ph.det;
    const pins = P.pins.map((p) => ({ x: det[p.d].x, y: det[p.d].y, ra: byHip.get(p.hip).ra, dec: byHip.get(p.hip).dec }));
    if (pins.length < (P.zenith ? 1 : 2)) return false;
    const diag = Math.hypot(W, H);
    let f = P.exif.focal35 ? (P.exif.focal35 * diag) / 43.27 : null;
    if (!f && pins.length < 2) f = Math.max(W, H) / 2 / Math.tan(33.5 * Math.PI / 180);   // telefon ana kamerası
    const r = LichSolve.pointing(pins.slice(-2), W, H, pins.length >= 2 ? (P.exif.focal35From === "exif" ? f : null) : f, P.zenith);
    if (!r) {
      P.pins = P.pins.slice(-1);
      return false;
    }
    const hfov = 2 * Math.atan(W / 2 / r.f) * 180 / Math.PI, vfov = 2 * Math.atan(H / 2 / r.f) * 180 / Math.PI;
    const sol = {
      ok: true, cam: { R: r.R, f: r.f, cx: (W - 1) / 2, cy: (H - 1) / 2, k1: 0, k2: 0 }, det,
      pairs: P.pins.map((p) => [p.d, p.hip, 0, 0]), hfov, vfov, rms: NaN, ms: 0,
    };
    const j = photoResult(P.f, P.img, P.ph, sol, P.exif);
    j._pin = P;
    j.approx = { level: r.assumedLevel, n: P.pins.length };
    renderSolve(j);
    return true;
  }

  function showSolveOnSky(j, setView = true) {
    footprintLayer.removeAll();
    footprintLayer.add(A.polygon(j.corners.map(([a, b]) => [a, b])));
    // fotoğraftaki bölge şu an ufkun altındaysa yerin içinden görünür (yer opaksa yarı saydama iner)
    belowHorizon(j.center.ra, j.center.dec);
    if (setView) {
      aladin.gotoRaDec(j.center.ra, j.center.dec);
      aladin.setFoV(Math.min(boxFov(MAX_FOV), Math.max(0.05, j.radius_deg * (j.source === "phobetor" ? 2.4 : 3))));
      const near = j.stars[0];
      if (near) showStar(byHip.get(near.hip) || near, { goto: false });
      revealCard(true);   // telefonda sayfa aşağıdaysa gökyüzüne dön
    }
  }

  // -------------------------------------------------------------- başlat
  /**
   * Katman düğmeleri (Ufuk, Yer, Takımyıldızlar, Yıldızlar, Derin gök): masaüstünde üst çubukta, telefonda
   * Katmanlar düğmesinin açtığı menüde. Menü dışına dokununca ya da Esc ile kapanır; içinde birkaç ayar
   * art arda değiştirilebilir.
   */
  function initLayersMenu() {
    const btn = $("#btn-layers"), box = $(".top-actions");
    const set = (open) => { box.classList.toggle("open", open); btn.setAttribute("aria-expanded", String(open)); };
    btn.onclick = () => set(!box.classList.contains("open"));
    // yakalama aşamasında: gökyüzü dokunuşu kendi içinde durdursa da menü kapanır
    document.addEventListener("pointerdown", (e) => {
      if (box.classList.contains("open") && !e.target.closest("#layers, #btn-layers")) set(false);
    }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && box.classList.contains("open")) { set(false); btn.focus(); }
    });
    $("#ground-alpha").value = Math.round(savedGround() * 100);
  }

  /**
   * Açılış adımları durum satırında yazılır. Bir adım takılırsa ya da hata verirse "Gökyüzü yükleniyor…"
   * yazısında sonsuza kadar beklemek yerine hangi adımda kalındığı ve hata metni gösterilir.
   */
  const BOOT = {
    aladin: L("Gökyüzü görüntüleyicisi (Aladin Lite) yükleniyor…", "Loading the sky viewer (Aladin Lite)…"),
    sky: L("Gökyüzü başlatılıyor…", "Starting the sky…"),
  };
  let bootStep = null, booted = false, bootStart = Date.now();
  let catalogKB = 0, catalogStarted = false, catalogDone = false, catalogError = "";
  const RELOAD = L(" Sayfayı yenilemeyi dene (F5).", " Try reloading the page (F5).");
  /** Yıldız kataloğu daha inmediyse durum satırının sonuna eklenen not. */
  function starsNote() {
    if (catalogDone || !catalogStarted) return "";
    if (catalogError) return L(` · yıldız kataloğu yüklenemedi: ${catalogError}`, ` · the star catalogue could not be loaded: ${catalogError}`);
    return L(` · yıldızlar yükleniyor (${fmtKB(catalogKB)})`, ` · loading stars (${fmtKB(catalogKB)})`);
  }
  const fmtKB = (kb) => (kb >= 1024 ? `${D.fmt(kb / 1024, 1)} MB` : `${Math.round(kb)} KB`);
  const slowNote = () => (Date.now() - bootStart > 20000
    ? L(" İnternet bağlantısı çok yavaş görünüyor, bekliyorum.", " The connection looks very slow; still waiting.") : "");
  function bootStatus(step) {
    if (step) bootStep = step;
    if (booted || !bootStep) return;
    $("#sky-status").textContent = BOOT[bootStep] + starsNote() + slowNote();
  }
  function bootFail(msg) {
    if (booted) return;
    booted = true;   // ilk hata ekranda kalır
    $("#sky-status").textContent = msg + RELOAD;
    console.error("LichSpec açılışı:", bootStep, msg);
  }
  function bootErrorText(e) {
    return (e && (e.message || e.reason && e.reason.message)) || String(e && (e.reason || e) || "");
  }

  async function main() {
    document.querySelectorAll(".deep-legend canvas[data-g]").forEach((c) => LichDeep.legendIcon(c, c.dataset.g));
    initLayersMenu();
    initUpload();
    // Yavaş bağlantıda hiçbir şey zaman aşımıyla kesilmez: inen miktar durum satırında görünür, gökyüzü
    // yıldız kataloğunu beklemeden açılır, yıldızlar inince eklenir.
    bootStatus("aladin");
    const tick = setInterval(() => (booted ? updateStatusNow() : bootStatus()), 1000);
    // Yıldız kataloğu Aladin Lite indikten sonra istenir: yavaş bağlantıda ikisi bant genişliğini paylaşınca
    // gökyüzü ikisinin toplamı kadar gecikiyordu. Hızlı bağlantıda bu bekleme bir iki saniyedir.
    const aladinSettled = new Promise((res) => {
      if (window.A || window.LICH_ALADIN_ERRORS) return res();
      window.addEventListener("aladin-ready", res, { once: true });
      window.addEventListener("aladin-failed", res, { once: true });
    });
    catalogReady = aladinSettled.then(() => { catalogStarted = true; return loadCatalog((kb) => { catalogKB = kb; }); }).then(() => {
      catalogDone = true;
      initSearch();
      if (starCat) { refreshStars(true); if (sky) sky.redraw(); }
      updateStatusNow();
    }, (e) => {
      catalogError = bootErrorText(e);
      console.error("Yıldız kataloğu yüklenemedi:", e);
      updateStatusNow();
    });
    const detect = LichData.detect();
    try {
      await loadConstellations();
    } catch (e) {
      clearInterval(tick);
      bootFail(L("Takımyıldız çizgileri yüklenemedi: ", "The constellation lines could not be loaded: ") + bootErrorText(e));
      return;
    }
    await detect;

    const ready = await new Promise((res) => {
      if (window.A) return res(true);
      if (window.LICH_ALADIN_ERRORS) return res(false);   // iki kaynak da denenip bitti
      window.addEventListener("aladin-ready", () => res(true), { once: true });
      window.addEventListener("aladin-failed", () => res(false), { once: true });
    });
    if (!ready) {
      clearInterval(tick);
      const why = (window.LICH_ALADIN_ERRORS || []).join("; ");
      bootFail(L("Aladin Lite yüklenemedi (internet bağlantısını kontrol et).", "Aladin Lite could not be loaded (check your internet connection).") + (why ? ` [${why}]` : ""));
      return;
    }
    bootStatus("sky");
    try {
      await initSky();
    } catch (e) {
      clearInterval(tick);
      bootFail(L("Gökyüzü başlatılamadı: ", "The sky could not be started: ") + bootErrorText(e));
      return;
    }
    booted = true;
    updateStatusNow();
    catalogReady.then(() => clearInterval(tick));
    $("#toggle-stars").onchange = (e) => { if (e.target.checked) starCat.show(); else starCat.hide(); if (star3d) star3d.wake(); };
    $("#toggle-lines").onchange = (e) => sky.setLines(e.target.checked);
    $("#toggle-deep").onchange = (e) => { LichDeep.setOn(e.target.checked); sky.redraw(); };
    catalogReady.then(() => LichDeep.load()).then((n) => {
      sky.redraw();
      const el = $("#deep-count");
      if (el) el.textContent = (n.dso + n.compact).toLocaleString(locale);
    }).catch((e) => console.error("Derin gök kataloğu yüklenemedi:", e));
    document.querySelectorAll("[data-deep-goto]").forEach((b) => b.onclick = () => LichDeep.load().then(() => {
      const o = LichDeep.byId(b.dataset.deepGoto);
      if (o) showDeep(o);
    }));
    const groundCtl = $("#ground-alpha");
    groundCtl.oninput = () => setGround(groundCtl.value / 100);
    $("#toggle-horizon").onchange = (e) => {
      sky.setHorizon(e.target.checked);
      groundCtl.disabled = !e.target.checked;
      groundCtl.closest("label").classList.toggle("off", !e.target.checked);
    };
    $("#btn-locate").onclick = locate;
    window.lichspec = {
      aladin, get STARS() { return STARS; }, showStar, renderSolve, sky, data: LichData,
      search: (q) => searchIndex(LichSearch.build(searchItems()), q, 10).map((r) => (r.item.kind === "con" ? r.item.abbr : r.item.kind === "deep" ? LichDeep.title(r.item.obj) : D.title(r.item.star))),
      deep: LichDeep, showDeep,
      get star3d() { return star3d; }, get flying() { return flying; }, get dotScale() { return dotScale; },
      get gaiaMode() { return gaiaMode; },
      get imagery() { return { wide: wideFailed ? "DSS2 (Mellinger unreachable)" : "Mellinger", detail: detailOn, modern: modernOn }; },
      get lastSolve() { return lastSolve; },
    };
  }

  /** Tarayıcıdan gerçek konumu iste (yalnızca düğmeye basınca). */
  function locate() {
    const btn = $("#btn-locate");
    const MINE = L("Konumum", "My location");
    if (!navigator.geolocation) { btn.textContent = L("Konum yok", "No location"); return; }
    btn.disabled = true;
    btn.textContent = L("Konum alınıyor…", "Getting your location…");
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      sky.setPlace({ name: LichSky.MY_PLACE, lat: +lat.toFixed(2), lon: +lon.toFixed(2) });
      updatePlace();
      btn.disabled = false;
      btn.textContent = MINE;
    }, () => {
      btn.disabled = false;
      btn.textContent = L("Konum izni yok", "No permission for location");
      setTimeout(() => (btn.textContent = MINE), 3000);
    }, { timeout: 15000, maximumAge: 600000 });
  }
  main();
})();
