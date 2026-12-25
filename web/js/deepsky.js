/*
 * LichSpec derin gök — galaksiler, bulutsular, yıldız kümeleri, kara delikler ve nötron yıldızları.
 *
 * data/deep_sky.json: OpenNGC'nin bütün NGC/IC cisimleri ve eki (Messier'ler, Macellan Bulutları…),
 * Samanyolu süpernova kalıntıları (Green 2019), Barnard karanlık bulutsuları ve Sharpless HII bölgeleri;
 * uzaklık, yaş, kütle gibi değerler yayımlanmış kataloglardan (kaynakları kartta yazar).
 * data/compact.json: ATNF Pulsar Kataloğu, McGill magnetarları, BlackCAT ve WATCHDOG kara delik
 * çiftleri ve kaynaklarıyla elle yazılmış ünlüler (Sgr A*, M87*, Kuğu X-1, Gaia BH1–3…).
 * İkisini de tools/build_sky_objects.py üretir.
 *
 * Bu dosya simgeleri gökyüzü tuvaline çizer (sky.js katmanı), tıklanan simgeyi bulur, arama kayıtlarını
 * ve kart bilgilerini hazırlar, çözülen fotoğrafa düşen cisimleri listeler. Hiçbir değer uydurulmaz:
 * kartta yalnızca katalogda olan alanlar yazılır; hesaplananlar "hesaplandı" diye işaretlenir.
 */
(function (global) {
  "use strict";
  const { L, EN, locale } = global.LichI18n;
  const R = Math.PI / 180;
  const LY_PER_PC = 3.26156;
  const L_SUN = 3.828e33;          // erg/s
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------------------------------------------------------------- türler
  const TYPE = {
    G: L("Galaksi", "Galaxy"), GPair: L("Galaksi çifti", "Galaxy pair"), GTrpl: L("Galaksi üçlüsü", "Galaxy triplet"), GGroup: L("Galaksi grubu", "Galaxy group"),
    OCl: L("Açık yıldız kümesi", "Open star cluster"), GCl: L("Küresel yıldız kümesi", "Globular star cluster"), "Cl+N": L("Bulutsulu yıldız kümesi", "Star cluster with nebula"), "*Ass": L("Yıldız birliği", "Stellar association"),
    PN: L("Gezegenimsi bulutsu", "Planetary nebula"), HII: L("HII bölgesi (salma bulutsusu)", "HII region (emission nebula)"), EmN: L("Salma bulutsusu", "Emission nebula"), RfN: L("Yansıma bulutsusu", "Reflection nebula"),
    Neb: L("Bulutsu", "Nebula"), SNR: L("Süpernova kalıntısı", "Supernova remnant"), DrkN: L("Karanlık bulutsu", "Dark nebula"), "*": L("Yıldız", "Star"), "**": L("Çift yıldız", "Double star"),
    Ast: L("Yıldız öbeği (asterizm)", "Asterism"),
  };
  const KIND = {
    bh: L("Kara delik", "Black hole"), smbh: L("Süper kütleli kara delik", "Supermassive black hole"), psr: L("Pulsar (nötron yıldızı)", "Pulsar (neutron star)"),
    mag: L("Magnetar (nötron yıldızı)", "Magnetar (neutron star)"), ns: L("Nötron yıldızı", "Neutron star"), merger: L("Nötron yıldızı birleşmesi", "Neutron star merger"),
  };
  /** Simge ve renk grubu. */
  function group(o) {
    if (o.kind === "compact") return o.k === "ns" ? "psr" : o.k;
    switch (o.t) {
      case "G": case "GPair": case "GTrpl": case "GGroup": return "gal";
      case "OCl": case "*Ass": case "Ast": case "*": case "**": return "ocl";
      case "GCl": return "gcl";
      case "PN": return "pn";
      case "RfN": return "rfn";
      case "SNR": return "snr";
      case "DrkN": return "drk";
      default: return "neb";                                    // HII, EmN, Neb, Cl+N
    }
  }
  const COLOR = {
    gal: "255,165,125", ocl: "255,226,120", gcl: "255,196,80", pn: "110,230,170", neb: "255,112,160", rfn: "130,180,255",
    snr: "200,145,255", drk: "175,180,200", bh: "255,150,60", smbh: "255,205,90", psr: "90,220,255", mag: "255,95,220",
    merger: "255,215,90",
  };
  const GROUP_NAME = {
    gal: L("galaksi", "galaxy"), ocl: L("açık küme", "open cluster"), gcl: L("küresel küme", "globular cluster"), pn: L("gezegenimsi bulutsu", "planetary nebula"),
    neb: L("salma bulutsusu / HII bölgesi", "emission nebula / HII region"), rfn: L("yansıma bulutsusu", "reflection nebula"), snr: L("süpernova kalıntısı", "supernova remnant"),
    drk: L("karanlık bulutsu", "dark nebula"), bh: L("kara delik", "black hole"), smbh: L("süper kütleli kara delik", "supermassive black hole"),
    psr: L("pulsar / nötron yıldızı", "pulsar / neutron star"), mag: "magnetar", merger: L("nötron yıldızı birleşmesi", "neutron star merger"),
  };

  const SHORT = {
    gal: L("galaksi", "galaxy"), ocl: L("açık küme", "open cluster"), gcl: L("küresel küme", "globular cluster"), pn: L("gezegenimsi bulutsu", "planetary nebula"),
    neb: L("bulutsu", "nebula"), rfn: L("yansıma bulutsusu", "reflection nebula"), snr: L("süpernova kalıntısı", "supernova remnant"), drk: L("karanlık bulutsu", "dark nebula"),
    bh: L("kara delik", "black hole"), smbh: L("kara delik", "black hole"), psr: "pulsar", mag: "magnetar", ns: L("nötron yıldızı", "neutron star"), merger: L("birleşme", "merger"),
  };
  /** Listelerdeki kısa tür adı. */
  const shortKind = (o) => SHORT[o.kind === "compact" ? o.k : o._g] || o._g;

  // ---------------------------------------------------------------- veri
  let DSO = [], COMPACT = [], ALL = [], SOURCES = {}, META = {};
  let ready = false, loading = null;
  const listeners = [];

  /** OpenNGC adı → okunur ad: NGC0224 → NGC 224, IC0434 → IC 434, Mel022 → Mel 22 (build_sky_objects.short). */
  function shortId(n) {
    const m = /^(NGC|IC|Mel|HCG|PGC|UGC|ESO|MWSC|Cl|C|B|H)(0*)(\d.*)$/.exec(n || "");
    if (!m) return n;
    if (m[1] === "ESO") return "ESO " + n.slice(3);
    return `${m[1]} ${m[3]}`;
  }
  function unit(ra, dec) {
    const a = ra * R, d = dec * R;
    return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  }

  /** Görüş alanına göre hangi cisimlerin çizileceği: küçük puan = önemli. */
  function score(o) {
    if (o.kind === "compact") {
      if (o.note || o.k === "smbh" || o.k === "merger") return 1;
      if (o.k === "bh") return o.cand ? 10 : 7.5;
      if (o.k === "mag") return 9;
      if (o.k === "ns") return 9;
      return 11.8;                                              // pulsarlar
    }
    if (o.M) return 0;
    if (o.tr) return 1;
    if (o.C) return 2.5;
    const mag = o.v ?? o.b, a = o.a || 0;
    if (mag != null) return Math.max(3, mag - 1.5 * Math.log10(Math.max(1, a)));
    return Math.max(4, 14.5 - 2.5 * Math.log10(Math.max(1, a)));   // parlaklığı yok: boyuna göre
  }
  const maxScore = (fov) => (fov > 100 ? 2.6 : fov > 60 ? 4 : fov > 35 ? 7 : fov > 18 ? 9 : fov > 9 ? 11 : fov > 4 ? 13 : fov > 1.5 ? 15 : 99);

  /**
   * Cismin seçili dildeki adı: Türkçede Türkçe adı, İngilizcede elle seçilmiş başlığı (ent; "" ise yok) ya da
   * OpenNGC'nin ilk yaygın adı; yoksa null.
   */
  function nameOf(o) {
    if (o.kind === "compact") return (EN ? o.en : o.tr) || null;
    if (!EN) return o.tr || null;
    return (o.ent !== undefined ? o.ent : o.en && o.en[0]) || null;
  }
  function title(o) {
    if (o.kind === "compact") return nameOf(o) || o.id;
    return nameOf(o) || (o.M ? `M${o.M}` : shortId(o.id));
  }
  /** Gökyüzünde yazılan kısa ad. İngilizcede de yalnızca Türkçe adı olan ünlüler ve Messier'ler adıyla yazılır. */
  function label(o) {
    if (o.kind === "compact") { const n = nameOf(o); return n && n.length <= 22 ? n : o.id.replace(/^PSR /, ""); }
    const n = EN ? (o.tr || o.M ? nameOf(o) : null) : o.tr;
    if (o.M) return n && n.length <= 18 ? (n.startsWith(`M${o.M}`) ? n : `M${o.M} ${n}`) : `M${o.M}`;
    if (n && n.length <= 24) return n;
    return shortId(o.id);
  }
  /** Kartın başlığı dışındaki katalog adları. */
  function catalogIds(o) {
    if (o.kind === "compact") return [title(o) !== o.id ? o.id : null].filter(Boolean);
    const ids = [o.M ? `M${o.M}` : null, shortId(o.id), ...(o.ngc || []), ...(o.ic || []), o.C ? `C ${o.C}` : null, ...(o.ids || [])];
    const t = title(o), seen = new Set();
    return ids.filter((x) => x && x !== t && !seen.has(x) && seen.add(x));
  }

  function prepare(o) {
    o.dec = o.de;
    o._u = unit(o.ra, o.de);
    o._g = group(o);
    o._s = score(o);
    o._title = title(o);
    o._label = label(o);
    return o;
  }

  function load() {
    if (loading) return loading;
    loading = Promise.all([fetch("data/deep_sky.json").then((r) => r.json()), fetch("data/compact.json").then((r) => r.json())])
      .then(([a, b]) => {
        const cols = a.columns;
        DSO = a.objects.map((row) => {
          const o = { kind: "dso" };
          cols.forEach((c, i) => { if (row[i] != null) o[c] = row[i]; });
          const ext = row[cols.length];
          if (ext && typeof ext === "object") Object.assign(o, ext);
          return prepare(o);
        });
        COMPACT = b.objects.map((x) => prepare({ ...x, kind: "compact" }));
        SOURCES = Object.assign({}, a.meta && a.meta.sources, b.meta && b.meta.sources);
        META = { atnf: b.meta && b.meta.atnf_version };
        ALL = DSO.concat(COMPACT).sort((x, y) => x._s - y._s);
        const hosts = new Map(DSO.map((o) => [o.id, o]));
        for (const c of COMPACT) if (c.host && hosts.has(c.host)) c._host = hosts.get(c.host);
        ready = true;
        listeners.splice(0).forEach((f) => { try { f(); } catch (_) { /* dinleyici hatası */ } });
        return { dso: DSO.length, compact: COMPACT.length };
      });
    return loading;
  }
  function onReady(f) { if (ready) f(); else listeners.push(f); }

  // ---------------------------------------------------------------- çizim
  let drawn = [];                  // son karede çizilenler: tıklama için
  let selected = null;
  const state = { on: true };

  /** Bir noktanın ekrandaki kuzey ve doğu birim vektörleri (gökyüzü ekranda aynalı olabilir). */
  function axes(v, o, p) {
    const k = 0.02;
    const n = v.project(o.ra, Math.min(89.999, o.de + k)), e = v.project(o.ra + k / Math.max(0.02, Math.cos(o.de * R)), o.de);
    if (!n || !e) return null;
    const nx = n[0] - p[0], ny = n[1] - p[1], ex = e[0] - p[0], ey = e[1] - p[1];
    const ln = Math.hypot(nx, ny) || 1, le = Math.hypot(ex, ey) || 1;
    return { n: [nx / ln, ny / ln], e: [ex / le, ey / le], pxPerDeg: ln / k };
  }

  function strokeStyle(ctx, g, alpha) { ctx.strokeStyle = `rgba(${COLOR[g]},${alpha})`; }

  /** Simge: x, y merkez; r piksel yarıçap (gerçek boyut ya da en küçük simge boyu). */
  function drawSymbol(ctx, o, x, y, r, ax) {
    const g = o._g;
    ctx.save();
    ctx.lineWidth = 1.4;
    strokeStyle(ctx, g, 0.92);
    ctx.fillStyle = `rgba(${COLOR[g]},0.95)`;
    ctx.beginPath();
    switch (g) {
      case "gal": {
        let rx = r, ry = Math.max(2.5, r * Math.min(1, (o.bx || o.a || 1) / (o.a || 1)));
        if (!o.a) ry = rx * 0.55;
        let rot = 0;
        if (ax && o.pa != null) {
          const pa = o.pa * R;
          const ux = ax.n[0] * Math.cos(pa) + ax.e[0] * Math.sin(pa), uy = ax.n[1] * Math.cos(pa) + ax.e[1] * Math.sin(pa);
          rot = Math.atan2(uy, ux);
        } else if (ax) rot = Math.atan2(ax.n[1], ax.n[0]);
        ctx.ellipse(x, y, rx, ry, rot, 0, 2 * Math.PI);
        ctx.stroke();
        break;
      }
      case "ocl":
        ctx.setLineDash([3, 3]);
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.stroke();
        break;
      case "gcl":
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.moveTo(x - r, y); ctx.lineTo(x + r, y);
        ctx.moveTo(x, y - r); ctx.lineTo(x, y + r);
        ctx.stroke();
        break;
      case "pn":
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + dx * r, y + dy * r); ctx.lineTo(x + dx * (r + 4), y + dy * (r + 4)); }
        ctx.stroke();
        break;
      case "neb": case "rfn": case "drk": {
        if (g === "drk") ctx.setLineDash([4, 3]);
        let q = r;
        if (r > 12) {                                           // büyük bulutsu: gerçek boyu soluk bir halka, ortada küçük simge
          strokeStyle(ctx, g, 0.38);
          ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.stroke();
          ctx.beginPath();
          strokeStyle(ctx, g, 0.92);
          q = 5;
        }
        ctx.rect(x - q, y - q, 2 * q, 2 * q);
        ctx.stroke();
        break;
      }
      case "snr":
        ctx.setLineDash([6, 3]);
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(x, y, 1.6, 0, 2 * Math.PI);
        ctx.fill();
        break;
      case "bh": case "smbh": {
        const ring = g === "smbh" ? 9 : 7;
        ctx.arc(x, y, ring + 3, 0, 2 * Math.PI);
        ctx.fillStyle = `rgba(${COLOR[g]},0.16)`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, ring - 2, 0, 2 * Math.PI);
        ctx.fillStyle = "rgba(0,0,0,0.92)";
        ctx.fill();
        ctx.beginPath();
        if (o.cand) ctx.setLineDash([3, 2]);
        ctx.lineWidth = 2;
        ctx.arc(x, y, ring, 0, 2 * Math.PI);
        ctx.stroke();
        break;
      }
      case "psr": case "mag": {
        ctx.arc(x, y, g === "mag" ? 2.8 : 2.3, 0, 2 * Math.PI);
        ctx.fill();
        ctx.beginPath();
        ctx.lineWidth = 1.2;
        const rays = g === "mag" ? [0, 45, 90, 135, 180, 225, 270, 315] : [30, 210];
        for (const d of rays) {
          const c = Math.cos(d * R), s = Math.sin(d * R), l = g === "mag" ? (d % 90 ? 4.5 : 7) : 8;
          ctx.moveTo(x + c * 3.5, y - s * 3.5);
          ctx.lineTo(x + c * l, y - s * l);
        }
        ctx.stroke();
        if (o.k === "ns") { ctx.beginPath(); ctx.arc(x, y, 5, 0, 2 * Math.PI); ctx.stroke(); }
        break;
      }
      case "merger": {
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4, l = i % 2 ? 3 : 8;
          ctx[i ? "lineTo" : "moveTo"](x + Math.cos(a) * l, y + Math.sin(a) * l);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
      default:
        ctx.arc(x, y, r, 0, 2 * Math.PI);
        ctx.stroke();
    }
    ctx.restore();
    return g === "pn" ? r + 4 : g === "bh" || g === "smbh" ? 10 : g === "merger" ? 8 : g === "psr" || g === "mag" ? 7 : r;
  }

  const MIN_R = { gal: 5, ocl: 6, gcl: 5.5, pn: 4, neb: 5.5, rfn: 5.5, snr: 6, drk: 5.5 };

  const LABEL_FONT = "11px system-ui, sans-serif";

  /** Yakın bakışta 13.000 cismin hepsine her karede bakmamak için: görünen alanın çevresindekiler (sıra korunur). */
  let near = null;                 // { c, r, list, all }
  function nearby(v) {
    if (v.radius > 25) return ALL;
    const c = v.c;
    if (near && near.all === ALL && near.r <= 4 * v.radius + 12) {
      const d = Math.acos(Math.max(-1, Math.min(1, c[0] * near.c[0] + c[1] * near.c[1] + c[2] * near.c[2]))) / R;
      if (d + v.radius + 0.5 <= near.r) return near.list;
    }
    const r = 2 * v.radius + 5, cr = Math.cos(r * R);
    near = { c: c.slice(), r, all: ALL, list: ALL.filter((o) => c[0] * o._u[0] + c[1] * o._u[1] + c[2] * o._u[2] >= cr) };
    return near.list;
  }

  /**
   * sky.js katmanı. v: { w, h, c (bakış merkezi birim vektörü), radius (merkezden köşeye açı, derece),
   * fov (uzun kenar açısı), project(ra, dec), altaz(ra, dec), horizon, groundAlpha,
   * cover(ra, dec): 3B model cismin yerini ne kadar aldı (0–1) }
   */
  function layer(ctx, v) {
    drawn = [];
    if (!ready || !state.on) return;
    // Telefonda aynı görüş alanı çok daha az piksele sığar: sınır, ekranın uzun kenarı 900 pikselden ne kadar
    // kısaysa o kadar geniş bir bakışınki gibi seçilir; ad sayısı da ekranın alanıyla küçülür.
    const crowd = Math.max(1, 900 / Math.max(v.w, v.h));
    const lim = maxScore(v.fov * crowd), labLim = Math.min(lim - 2, lim > 14 ? 13 : lim);
    const cosR = Math.cos(Math.min(89, v.radius + 0.5) * R);
    const maxDraw = 700, maxLabels = v.w * v.h > 9e5 ? 140 : Math.round(Math.min(80, Math.max(16, (v.w * v.h) / 6500)));
    const boxes = [];
    let nLab = 0;
    ctx.save();
    ctx.setLineDash([]);
    ctx.lineJoin = "round";

    function drawOne(o) {
      const c = v.c, u = o._u;
      if (c[0] * u[0] + c[1] * u[1] + c[2] * u[2] < cosR) return;
      if (v.horizon && v.groundAlpha > 0.85 && v.altaz(o.ra, o.de).alt < -0.5) return;   // opak yerin altında
      const p = v.project(o.ra, o.de);
      if (!p || p[0] < -60 || p[1] < -60 || p[0] > v.w + 60 || p[1] > v.h + 60) return;
      if (o === selected && v.cover && v.cover(o.ra, o.de) > 0.5) return;       // yakında pulsarın simgesi yerine modeli görünür
      const g = o._g;
      let r = MIN_R[g] || 6, ax = null;
      if (o.kind === "dso") {
        ax = g === "gal" || (o.a && o.a > 3) ? axes(v, o, p) : null;
        if (ax && o.a) r = Math.min(4000, Math.max(r, ((o.a / 2) / 60) * ax.pxPerDeg));
      }
      const hr = drawSymbol(ctx, o, p[0], p[1], r, ax);
      drawn.push({ o, x: p[0], y: p[1], r: hr });
      if (o === selected) {
        ctx.beginPath();
        if (hr <= 30) ctx.arc(p[0], p[1], hr + 6, 0, 2 * Math.PI);
        else for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {   // büyük cisim: ortasına nişangâh
          ctx.moveTo(p[0] + dx * 9, p[1] + dy * 9);
          ctx.lineTo(p[0] + dx * 20, p[1] + dy * 20);
        }
        ctx.strokeStyle = "rgba(25, 201, 212, 0.95)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      // ad: önemli olanlar, birbirinin üstüne binmeden
      if ((o._s > labLim && o !== selected) || nLab >= maxLabels) return;
      const st = global.LichSky.textStamp(o._label, LABEL_FONT, `rgba(${COLOR[g]},0.95)`, "rgba(4, 6, 14, 0.8)"), tw = st.w;
      // küçük simgenin sağına; büyük cismin (halkası 30 pikselden büyük) adı ortasının hemen sağ üstüne
      const big = hr > 30, lx = p[0] + (big ? 10 : hr + 4), ly = p[1] - (big ? 14 : 0);
      const box = [lx - 2, ly - 7, lx + tw + 2, ly + 7];
      if (box[2] < 0 || box[0] > v.w || box[3] < 0 || box[1] > v.h) return;
      if (o !== selected && boxes.some((b) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3])) return;
      boxes.push(box);
      nLab++;
      global.LichSky.drawStamp(ctx, st, lx, ly, "left");
    }

    if (selected) drawOne(selected);                            // seçili cisim her zaman (adıyla)
    for (const o of nearby(v)) {
      if (o._s > lim || drawn.length >= maxDraw) break;
      if (o !== selected) drawOne(o);
    }
    ctx.restore();
  }

  /** Gökte 12 yay dakikasından büyük galaksiler. */
  let bigGal = null;
  function bigGalaxies() {
    if (!ready) return [];
    return bigGal || (bigGal = DSO.filter((o) => o._g === "gal" && o.a >= 12));
  }

  /** Ekran noktasındaki cisim (son karede çizilenlerden). */
  function hit(x, y) {
    let best = null, bd = Infinity;
    for (const d of drawn) {
      const dist = Math.hypot(d.x - x, d.y - y);
      if (dist > Math.max(9, Math.min(d.r, 45))) continue;
      const w = dist - (d.o.kind === "compact" ? 3 : 0);       // üst üste binince küçük/kompakt olan
      if (w < bd) { bd = w; best = d; }
    }
    return best ? { obj: best.o, dist: Math.hypot(best.x - x, best.y - y) } : null;
  }

  // ---------------------------------------------------------------- arama
  const TYPE_WORDS = {
    gal: ["galaksi", "gökada", "galaxy"], ocl: ["açık küme", "yıldız kümesi", "open cluster", "star cluster"],
    gcl: ["küresel küme", "yıldız kümesi", "globular cluster", "star cluster"],
    pn: ["gezegenimsi bulutsu", "bulutsu", "planetary nebula", "nebula"], neb: ["bulutsu", "nebula"], rfn: ["bulutsu", "reflection nebula", "nebula"],
    snr: ["süpernova kalıntısı", "süpernova", "bulutsu", "supernova remnant", "supernova", "nebula"], drk: ["karanlık bulutsu", "bulutsu", "dark nebula", "nebula"],
    bh: ["kara delik", "black hole"], smbh: ["kara delik", "süper kütleli kara delik", "black hole", "supermassive black hole"],
    psr: ["pulsar", "nötron yıldızı", "neutron star"], ns: ["nötron yıldızı", "neutron star"], mag: ["magnetar", "nötron yıldızı", "neutron star"],
    merger: ["nötron yıldızı", "kilonova", "neutron star merger"],
  };
  function searchItems() {
    if (!ready) return [];
    const items = [];
    for (const o of DSO) {
      const keys = [o.tr, o.ent, ...(o.en || []), shortId(o.id), ...(o.ngc || []), ...(o.ic || [])];
      if (o.M) keys.push(`M${o.M}`, `Messier ${o.M}`);
      if (o.C) keys.push(`C ${o.C}`, `Caldwell ${o.C}`);
      for (const x of o.ids || []) {
        keys.push(x);
        const sh = /^Sh2-(\d+)$/.exec(x) || /^Sh2-(\d+)$/.exec(o.id);
        if (sh) keys.push(`Sharpless ${sh[1]}`);
        const b = /^B (\d+\w*)$/.exec(x);
        if (b) keys.push(`Barnard ${b[1]}`);
      }
      const sh = /^Sh2-(\d+)$/.exec(o.id), b = /^B (\d+\w*)$/.exec(o.id);
      if (sh) keys.push(`Sharpless ${sh[1]}`);
      if (b) keys.push(`Barnard ${b[1]}`);
      const famous = o.M || o.tr;
      if (famous) keys.push(...TYPE_WORDS[o._g]);
      // yıldızlarla aynı ölçek (adı olan yıldız 12 − kadir): eşit eşleşmede ünlü yıldız ve Messier'ler önce
      const rank = o.M ? 8 : o.tr ? 2 : o.C ? 1 : (o.en && o.en.length) ? 0 : -2 - Math.min(16, o.v ?? o.b ?? 15);
      items.push({ kind: "deep", obj: o, keys: keys.filter(Boolean), rank });
    }
    for (const o of COMPACT) {
      const keys = [o.id, o.tr, o.en, ...(o.alias || []), ...(o.tr_alias || [])];
      if (o.note || o.k === "smbh") keys.push(...TYPE_WORDS[o.k === "ns" ? "ns" : o._g]);
      if (o.id.startsWith("PSR ")) keys.push(o.id.slice(4));
      const rank = o.note || o.k === "smbh" ? 8 : o.k === "bh" ? (o.cand ? -4 : 1) : o.k === "mag" ? 0 : -9;
      items.push({ kind: "deep", obj: o, keys: keys.filter(Boolean), rank });
    }
    return items;
  }

  // ---------------------------------------------------------------- biçim
  const fmt = (x, nd = 1) => (x == null || !isFinite(x) ? "—" : Number(x).toLocaleString(locale, { minimumFractionDigits: nd, maximumFractionDigits: nd }));
  /** n anlamlı basamağa yuvarla. */
  const sig = (x, n = 3) => (x === 0 || !isFinite(x) ? x : +x.toPrecision(n));
  const fmtSig = (x, n = 3) => sig(x, n).toLocaleString(locale, { maximumFractionDigits: 6 });
  const SUPS = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
  function sci(x, n = 2) {
    if (x == null || !isFinite(x)) return "—";
    if (x === 0) return "0";
    const e = Math.floor(Math.log10(Math.abs(x)));
    if (e >= -2 && e <= 5) return fmtSig(x, n);
    const m = x / 10 ** e;
    return `${fmt(m, n - 1)} × 10${String(e).replace(/./g, (c) => SUPS[c])}`;
  }
  const LY = L(" ışık yılı", " light years");
  function fmtLy(ly) {
    if (ly >= 1e9) return `${fmtSig(ly / 1e9, 3)} ${L("milyar", "billion")}${LY}`;
    if (ly >= 1e6) return `${fmtSig(ly / 1e6, 3)} ${L("milyon", "million")}${LY}`;
    if (ly >= 1e4) return `${fmtSig(ly, 3)}${LY}`;
    return `${fmtSig(ly, ly < 100 ? 2 : 3)}${LY}`;
  }
  /** Artı-eksi payı için birimsiz uzaklık: "± 30". */
  const lyBare = (ly) => fmtLy(ly).replace(LY, "");
  function fmtYears(y) {
    if (y >= 1e9) return `${fmtSig(y / 1e9, 3)} ${L("milyar yıl", "billion years")}`;
    if (y >= 1e6) return `${fmtSig(y / 1e6, 3)} ${L("milyon yıl", "million years")}`;
    if (y >= 1e3) return `${fmtSig(y / 1e3, 3)} ${L("bin yıl", "thousand years")}`;
    return `${fmtSig(y, 3)} ${L("yıl", "years")}`;
  }
  function fmtMass(m) {
    if (m >= 1e9) return `${fmtSig(m / 1e9, 3)} ${L("milyar", "billion")}`;
    if (m >= 1e6) return `${fmtSig(m / 1e6, 3)} ${L("milyon", "million")}`;
    return fmtSig(m, m >= 100 ? 3 : 3);
  }
  /** Schwarzschild yarıçapı: "≈ 63 km", "≈ 12,7 milyon km (0,085 AU)", "≈ 130 AU (Güneş–Dünya uzaklığının 130 katı)". */
  function fmtHorizon(d) {
    if (d.rs_au >= 0.5) return `≈ ${fmtSig(d.rs_au, 2)} AU (${L(`Güneş–Dünya uzaklığının ${fmtSig(d.rs_au, 2)} katı`, `${fmtSig(d.rs_au, 2)} times the Sun–Earth distance`)})`;
    if (d.rs_km >= 1e6) return `≈ ${fmtSig(d.rs_km / 1e6, 3)} ${L("milyon", "million")} km (${fmtSig(d.rs_au, 2)} AU)`;
    return `≈ ${fmtSig(d.rs_km, 2)} km`;
  }
  function fmtAngle(arcmin) {
    if (arcmin >= 60) return `${fmtSig(arcmin / 60, 3)}°`;
    if (arcmin >= 1) return `${fmtSig(arcmin, 3)}′`;
    return `${fmtSig(arcmin * 60, 3)}″`;
  }
  /** Künyelerdeki Türkçe açıklamaların İngilizcesi (katalog künyeleri Türkçe açıklamalı yazılı). */
  const SRC_EN = [
    [/ vd\./g, " et al."], [/İşbirliği/g, "Collaboration"], [/Pulsar Kataloğu/g, "Pulsar Catalogue"], [/Magnetar Kataloğu/g, "Magnetar Catalog"],
    [/\(2010 baskısı\)/g, "(2010 edition)"], [/Gaia DR3 açık kümeleri/g, "Gaia DR3 open clusters"], [/Gaia DR2 açık kümeleri/g, "Gaia DR2 open clusters"],
    [/küresel küme uzaklık ve kütleleri/g, "globular cluster distances and masses"], [/\(küresel kümeler\)/g, "(globular clusters)"],
    [/Gaia EDR3 merkez yıldız paralaksı/g, "Gaia EDR3 parallaxes of the central stars"], [/yakın galaksiler kataloğu/g, "catalogue of nearby galaxies"],
    [/Samanyolu süpernova kalıntıları/g, "Milky Way supernova remnants"], [/karanlık bulutsular/g, "dark nebulae"], [/HII bölgeleri/g, "HII regions"],
    [/takımyıldız sınırları/g, "constellation boundaries"], [/kırmızıya kaymadan Hubble yasasıyla/g, "from the redshift with Hubble's law"], [/, tahmini/g, ", estimated"],
    [/Büyük Macellan Bulutu: 49,59 kpc/g, "Large Magellanic Cloud: 49.59 kpc"], [/Küçük Macellan Bulutu: 62,44 kpc/g, "Small Magellanic Cloud: 62.44 kpc"],
    [/Orion Bulutsusu, VLBA paralaksı/g, "Orion Nebula, VLBA parallax"], [/Orion B molekül bulutu/g, "Orion B molecular cloud"],
    [/\(Yengeç Bulutsusu\)/g, "(Crab Nebula)"], [/Kuğu Halkası \/ Peçe Bulutsusu/g, "Cygnus Loop / Veil Nebula"],
    [/Kuzey Amerika ve Pelikan bulutsuları/g, "North America and Pelican nebulae"], [/\(Karina Bulutsusu\)/g, "(Carina Nebula)"],
    [/Kaliforniya molekül bulutu/g, "California molecular cloud"], [/\(uzaklık\)/g, "(distance)"],
    [/\(kütle Hβ çizgi genişliğinden, belirsizliği büyük\)/g, "(mass from the Hβ line width, large uncertainty)"],
  ];
  /** Künye metni seçili dilde. */
  const cite = (t) => (EN && t ? SRC_EN.reduce((x, [re, to]) => x.replace(re, to), String(t)) : t);

  /** Kaynak anahtarı → kısa ad ve tam künye. */
  function source(key) {
    const full = cite(SOURCES[key] || key || "");
    if (key === "hubble") return { short: L("Hubble yasasıyla tahmin", "estimated with Hubble's law"), full };
    if (key === "lit") return { short: L("yayın", "publication"), full };
    const short = full.split(/,| \(/)[0];
    return { short, full };
  }

  // [Hubble türü, anahtar (Draugr'un galaksi türü açıklaması için), ad]
  const HUBBLE = [
    [/^dE|^dSph|^dS0/, "dwarf", L("cüce eliptik / küresel galaksi", "dwarf elliptical / spheroidal galaxy")], [/^E/, "elliptical", L("eliptik galaksi", "elliptical galaxy")],
    [/^S0|^SA0|^SB0|^SAB0/, "lenticular", L("mercimek (lentiküler) galaksi", "lenticular galaxy")], [/^SB[abcd]|^SBm/, "barred", L("çubuklu sarmal galaksi", "barred spiral galaxy")],
    [/^SAB/, "weakbar", L("zayıf çubuklu sarmal galaksi", "weakly barred spiral galaxy")], [/^S[abcd]|^SA[abcd]/, "spiral", L("sarmal galaksi", "spiral galaxy")],
    [/^Sm|^SAm/, "magellanic", L("Macellan türü sarmal galaksi", "Magellanic spiral galaxy")], [/^I|^Im|^IB|^IAB|^dIrr/, "irregular", L("düzensiz galaksi", "irregular galaxy")],
  ];
  function hubbleType(h) {
    if (!h) return null;
    for (const [re, key, name] of HUBBLE) if (re.test(h)) return { key, name };
    return null;
  }
  const UNSURE = L(" (belirsiz)", " (uncertain)");
  const BINCOMP = {
    MS: L("anakol yıldızı", "main-sequence star"), NS: L("nötron yıldızı", "neutron star"), CO: L("karbon-oksijen beyaz cüce", "carbon-oxygen white dwarf"),
    ONeMg: L("oksijen-neon-magnezyum beyaz cüce", "oxygen-neon-magnesium white dwarf"), He: L("helyum beyaz cüce", "helium white dwarf"),
    UL: L("çok hafif bir yoldaş (≲ 0,08 Güneş kütlesi) ya da gezegen", "a very light companion (≲ 0.08 solar masses) or a planet"),
    HeT: L("helyum beyaz cüce (üçlü sistem)", "helium white dwarf (triple system)"), ULT: L("çok hafif yoldaş (üçlü sistem)", "very light companion (triple system)"),
  };
  function companion(c) {
    if (!c) return null;
    const parts = c.split(",").map((x) => {
      const unsure = /\(\?\)/.test(x), k = x.replace(/\(\?\)/, "").trim();
      return BINCOMP[k] ? BINCOMP[k] + (unsure ? UNSURE : "") : null;
    }).filter(Boolean);
    return parts.length ? parts.join(L(" ya da ", " or ")) : c;            // ATNF kodu değilse tayf türü / açıklama
  }
  const PSR_TYPE = {
    HE: L("radyo dışında X ya da gama ışınında da atım veriyor", "also pulses in X-rays or gamma rays, not only in radio"), NRAD: L("radyoda atım görülmüyor", "no radio pulses seen"),
    AXP: L("anormal X-ışını pulsarı (magnetar)", "anomalous X-ray pulsar (magnetar)"), RRAT: L("ara sıra tek tek atım veriyor (RRAT)", "sends single pulses now and then (RRAT)"),
    XINS: L("yalnızca yüzeyinin ısıl X-ışınıyla parlayan yalnız nötron yıldızı", "isolated neutron star that shines only with the thermal X-rays of its surface"),
  };
  function psrTypes(t) {
    return (t || "").split(",").map((x) => { const k = x.replace(/\(\?\)/, ""); return PSR_TYPE[k] ? PSR_TYPE[k] + (x.includes("(?)") ? UNSURE : "") : null; }).filter(Boolean);
  }
  const ASSOC = {
    SNR: L("süpernova kalıntısı", "supernova remnant"), PWN: L("pulsar rüzgârı bulutsusu", "pulsar wind nebula"), GC: L("küresel küme", "globular cluster"),
    OC: L("açık küme", "open cluster"), EXGAL: L("başka galaksi", "another galaxy"), GRS: L("gama ışını kaynağı", "gamma-ray source"),
    XRS: L("X-ışını kaynağı", "X-ray source"), OPT: L("görünür ışıkta karşılığı", "optical counterpart"),
  };
  function associations(a) {
    const out = [];
    for (const x of (a || "").split(",")) {
      const m = /^([A-Z]+):(.+)$/.exec(x.trim());
      if (!m || !ASSOC[m[1]]) continue;
      const name = m[2].replace(/_/g, " ").replace(/\(\?\)$/, " (?)");
      const nm = m[1] === "EXGAL" ? ({ LMC: L("Büyük Macellan Bulutu", "Large Magellanic Cloud"), SMC: L("Küçük Macellan Bulutu", "Small Magellanic Cloud") }[name] || name) : name;
      out.push({ kind: m[1], text: `${ASSOC[m[1]]}: ${nm}` });
    }
    return out;
  }
  const SNR_TYPE = {
    S: L("kabuk (genişleyen bir halka)", "shell (an expanding ring)"), F: L("dolu (ortadaki pulsarın rüzgârıyla dolu bulutsu)", "filled (a nebula filled by the wind of the central pulsar)"),
    C: L("bileşik (kabuk ve ortada pulsar rüzgârı)", "composite (a shell with a pulsar wind in the middle)"),
  };
  const DMETH = {
    TRGB: L("kırmızı dev kolunun ucu", "tip of the red giant branch"), Cep: L("Sefeid değişenleri", "Cepheid variables"), TF: L("Tully–Fisher bağıntısı", "Tully–Fisher relation"),
    SN: L("süpernova", "supernova"), SBF: L("yüzey parlaklığı dalgalanması", "surface brightness fluctuations"), mem: L("grup üyeliği", "group membership"),
    h: L("Hubble yasası", "Hubble's law"), RR: L("RR Lyrae yıldızları", "RR Lyrae stars"), PNLF: L("gezegenimsi bulutsu ışınım işlevi", "planetary nebula luminosity function"),
    txt: L("yayın", "publication"), BS: L("en parlak yıldızlar", "brightest stars"), FP: L("temel düzlem", "fundamental plane"), maser: L("su maseri", "water maser"),
    GCLF: L("küresel kümeler", "globular clusters"), sbf: L("yüzey parlaklığı dalgalanması", "surface brightness fluctuations"),
  };
  const DIST_KIND = {
    px: L("radyo / optik paralaks", "radio / optical parallax"), ind: L("bağımsız ölçüm (ATNF)", "independent measurement (ATNF)"),
    dm: L("dağılma ölçüsünden, YMW16 elektron modeli (kaba)", "from the dispersion measure, YMW16 electron model (rough)"), atnf: "ATNF",
  };

  /** Türetilmiş değerler (kart ve anlatım için). */
  function derive(o) {
    const d = {};
    if (o.d) {
      d.pc = o.d;
      d.ly = o.d * LY_PER_PC;
      if (o.d_e) d.ly_e = o.d_e * LY_PER_PC;
    }
    if (o.kind === "dso") {
      d.type = TYPE[o.t] || o.t;
      const hub = hubbleType(o.hub);
      d.hub = hub && hub.name;
      d.hubKey = hub && hub.key;
      if (d.ly && o.a) d.size_ly = d.ly * (o.a / 60) * R;
      if (o.rv != null && Math.abs(o.rv) > 600) d.z = o.rv / 299792.458;
      d.src = o.ds ? source(o.ds) : null;
    } else {
      d.type = KIND[o.k] || o.k;
      if (o.k === "psr" && o.P && o.P < 0.03) d.type = L("Milisaniye pulsarı (nötron yıldızı)", "Millisecond pulsar (neutron star)");
      if (o.m) {
        d.rs_km = 2.953 * o.m;                                   // Schwarzschild yarıçapı
        d.rs_au = d.rs_km / 1.496e8;
      }
      if (o.P) d.rate = 1 / o.P;
      if (o.edot) d.edot_sun = o.edot / L_SUN;
      if (o.bs) d.b_earth = o.bs / 0.5;
      d.types = psrTypes(o.ty);
      d.assoc = associations(o.as);
      d.comp = EN && o.comp_en ? o.comp_en : companion(o.comp);
      d.src = o.ds && o.ds !== "lit" ? source(o.ds) : null;
      // dönme değerleri: ATNF'den mi (elle yazılmış kayda eklenmiş olabilir), McGill'den mi, yayından mı
      const also = o.also || [];
      d.spinSrc = o.ds === "atnf" || also.includes("atnf") ? "ATNF" : o.ds === "mcgill" ? "McGill" : o.src ? source(o.src).short : "";
      if (o.d && !o.dk && !o.src) d.distSrc = o.ds === "atnf" && also.includes("mcgill") ? "McGill" : d.src && d.src.short;
    }
    return d;
  }

  const MSUN = L("Güneş kütlesi", "solar masses");
  const MAG = L("kadir", "mag");
  const CALC = L("hesaplandı", "calculated");
  /** Macellan Bulutları'ndaki cisimlerin "Bulunduğu yer" alanı veride Türkçe yazılı. */
  const HOST_EN = { "Büyük Macellan Bulutu": "Large Magellanic Cloud", "Küçük Macellan Bulutu": "Small Magellanic Cloud" };
  /** Kartın "Ölçülen veriler" satırları: [başlık, değer (HTML), kaynak]. */
  function facts(o, d) {
    const f = [];
    const add = (k, v, s) => { if (v != null && v !== "") f.push([k, v, s || ""]); };
    if (o.kind === "dso") {
      add(L("Tür", "Type"), esc(d.type + (d.hub ? ` · ${d.hub} (${o.hub})` : o.hub ? ` · ${o.hub}` : "")), o.src ? source(o.src).short : "OpenNGC");
      if (o.v != null) add(L("Parlaklık (V)", "Brightness (V)"), `${fmt(o.v, 1)} ${MAG}`, "OpenNGC");
      else if (o.b != null) add(L("Parlaklık (B)", "Brightness (B)"), `${fmt(o.b, 1)} ${MAG}`, "OpenNGC");
      if (o.a) add(L("Görünen boyut", "Apparent size"), o.bx && Math.abs(o.bx - o.a) > 0.01 ? `${fmtAngle(o.a)} × ${fmtAngle(o.bx)}` : fmtAngle(o.a), o.src ? source(o.src).short : "OpenNGC");
      if (o.sb != null) add(L("Yüzey parlaklığı", "Surface brightness"), `${fmt(o.sb, 1)} ${L("kadir/yay saniyesi²", "mag/arcsec²")}`, "OpenNGC");
      if (d.ly) add(L("Uzaklık", "Distance"), `${o.ds === "hubble" ? "≈ " : ""}${fmtLy(d.ly)}${d.ly_e ? ` (± ${lyBare(d.ly_e)})` : ""}`, d.src && d.src.short + (o.dmt ? `, ${DMETH[o.dmt] || o.dmt}` : ""));
      if (d.size_ly) add(L("Gerçek boyu", "True size"), L(`≈ ${fmtLy(d.size_ly)} çapında`, `≈ ${fmtLy(d.size_ly)} across`), CALC);
      if (o.rv != null) add(L("Dikine hız", "Radial velocity"), `${fmt(o.rv, 0)} km/s ${o.rv < 0 ? L("(yaklaşıyor)", "(approaching)") : L("(uzaklaşıyor)", "(receding)")}${d.z ? ` · z ≈ ${fmtSig(d.z, 3)}` : ""}`, "OpenNGC");
      if (o.age != null) add(L("Yaş", "Age"), fmtYears(o.age * 1e6), source(o.ags || "hr23").short);
      if (o.n) add(L("Üye yıldız", "Member stars"), `${o.n.toLocaleString(locale)} ${L("(Gaia'da belirlenen)", "(identified in Gaia)")}`, source(o.ags || o.ds || "hr23").short);
      if (o.mass) add(L("Kütle", "Mass"), `${fmtMass(o.mass)} ${MSUN}`, source("bh18").short);
      if (o.feh != null) add(L("Metal bolluğu", "Metallicity"), `[Fe/H] = ${fmt(o.feh, 2)} (${L(`Güneş'in ~${fmtSig(10 ** o.feh, 2)} katı`, `~${fmtSig(10 ** o.feh, 2)} times the Sun's`)})`, source("harris").short);
      if (o.lm != null) add(L("Toplam kütle", "Total mass"), `≈ ${fmtMass(10 ** o.lm)} ${MSUN} ${L("(Holmberg yarıçapı içinde)", "(within the Holmberg radius)")}`, source("ungc").short);
      if (o.lhi != null) add(L("Nötr hidrojen", "Neutral hydrogen"), `≈ ${fmtMass(10 ** o.lhi)} ${MSUN}`, source("ungc").short);
      if (o.cs) add(L("Merkez yıldızı", "Central star"), `${esc(o.cs)}${o.csv != null ? ` (V ${fmt(o.csv, 1)})` : ""}`, "OpenNGC");
      if (o.bh) add(L("Merkezdeki kara delik", "Central black hole"), `${fmtMass(o.bh[0])} ${MSUN}`, cite(o.bh[1]));
      if (o.host) add(L("Bulunduğu yer", "Located in"), esc(EN ? HOST_EN[o.host] || o.host : o.host), "OpenNGC");
      if (o.lit) add(L("Aydınlatan küme", "Illuminating cluster"), esc(o.lit), "");
      if (o.snr) add(L("Kalıntı türü", "Remnant type"), esc(SNR_TYPE[o.snr] || o.snr), source("green19").short);
      if (o.s1 != null) add(L("Radyo akısı (1 GHz)", "Radio flux (1 GHz)"), `${fmtSig(o.s1, 3)} Jy`, source("green19").short);
      if (o.shb) add(L("Parlaklık sınıfı", "Brightness class"), `${o.shb} ${L("(1 sönük – 3 parlak)", "(1 faint – 3 bright)")}`, source("sharpless59").short);
    } else {
      const ref = o.src ? source(o.src).short : d.src ? d.src.short : "";
      const calc = o.ds === "mcgill" ? "McGill" : CALC;                 // McGill bu değerleri kendisi veriyor
      const lim = (k) => (o.lim && o.lim[k] ? o.lim[k] + " " : "");
      add(L("Tür", "Type"), esc(d.type + (o.cand ? L(" adayı", " candidate") : "")), d.src && d.src.short);
      if (o.m) {
        const ml = o.m_lim === ">" || o.m_lim === ">=" || o.m_lim === ">~" ? "> " : o.m_lim === "<" || o.m_lim === "<=" ? "< " : "";
        add(L("Kütle", "Mass"), `${ml}${fmtMass(o.m)}${o.me ? ` ± ${fmtMass(o.me)}` : ""}${o.m_hi ? `–${fmtMass(o.m_hi)}` : ""} ${MSUN}`, ref);
        add(L("Olay ufku yarıçapı", "Event horizon radius"), fmtHorizon(d), CALC);
      }
      if (d.ly) add(L("Uzaklık", "Distance"), `${o.d_lim === ">" ? "> " : o.d_lim === "<" ? "< " : ""}${fmtLy(d.ly)}${d.ly_e ? ` (± ${lyBare(d.ly_e)})` : ""}${o.d_hi ? ` – ${fmtLy(o.d_hi * LY_PER_PC)}` : ""}`,
        o.dk ? DIST_KIND[o.dk] : o.src ? source(o.src).short : d.distSrc);
      if (o.z != null) add(L("Kırmızıya kayma", "Redshift"), `z = ${fmtSig(o.z, 4)}`, o.src && source(o.src).short);
      if (o.lb != null) add(L("Işığın yolculuğu", "Light travel time"), `${fmtSig(o.lb, 3)} ${L("milyar yıl (geriye bakış zamanı)", "billion years (lookback time)")}`, `${CALC} (ΛCDM)`);
      if (o.P) add(L("Dönme dönemi", "Spin period"), o.P < 1 ? `${fmtSig(o.P * 1000, 4)} ms (${L(`saniyede ${fmtSig(d.rate, 3)} tur`, `${fmtSig(d.rate, 3)} turns a second`)})` : `${fmtSig(o.P, 4)} s`, d.spinSrc);
      if (o.Pd != null) add(L("Yavaşlama (Ṗ)", "Spin-down (Ṗ)"), `${lim("Pd")}${sci(o.Pd, 3)} s/s`, d.spinSrc);
      if (o.age && o.k !== "bh") add(L("Karakteristik yaş", "Characteristic age"), `${lim("age")}${fmtYears(o.age)}`, calc === "McGill" ? calc : `${CALC} (P / 2Ṗ)`);
      if (o.bs) add(L("Yüzey manyetik alanı", "Surface magnetic field"), `${lim("bs")}${sci(o.bs, 2)} gauss (${L(`Dünya'nınkinin ~${sci(d.b_earth, 1)} katı`, `~${sci(d.b_earth, 1)} times the Earth's`)})`, calc);
      if (o.edot) add(L("Dönme gücü kaybı (Ė)", "Spin-down power (Ė)"), `${lim("edot")}${sci(o.edot, 2)} erg/s (${L(`Güneş ışığının ~${sci(d.edot_sun, 2)} katı`, `~${sci(d.edot_sun, 2)} times the Sun's light`)})`, calc);
      if (o.dm != null) add(L("Dağılma ölçüsü (DM)", "Dispersion measure (DM)"), `${fmtSig(o.dm, 4)} pc/cm³`, "ATNF");
      if (o.pb) add(L("Yörünge dönemi", "Orbital period"), `${o.pb_lim ? o.pb_lim + " " : ""}${o.pb < 1 ? `${fmtSig(o.pb * 24, 3)} ${L("saat", "hours")}` : `${fmtSig(o.pb, 4)} ${L("gün", "days")}`}`, ref);
      if (d.comp) add(L("Yoldaş", "Companion"), esc(d.comp), ref);
      if (o.mc) add(L("Yoldaş kütlesi", "Companion mass"), `≈ ${fmtSig(o.mc, 2)} ${MSUN} ${L("(medyan, i = 60°)", "(median, i = 60°)")}`, CALC);
      if (o.ngl) add(L("Ani hızlanma (glitch)", "Glitches (sudden spin-ups)"), L(`${o.ngl} kez`, String(o.ngl)), "ATNF");
      if (o.s14 != null) add(L("Radyo akısı (1400 MHz)", "Radio flux (1400 MHz)"), `${fmtSig(o.s14, 3)} mJy`, "ATNF");
      for (const t of d.types) add(L("Özellik", "Feature"), esc(t), "ATNF");
      for (const a of d.assoc) add(L("İlişkili", "Associated with"), esc(a.text), "ATNF");
      if (o.yr && o.ds === "atnf") add(L("Keşif yayını", "Discovery paper"), String(o.yr), "ATNF");
      if (o.host && o._host) add(L("Barındığı galaksi", "Host galaxy"), `<a href="#" data-deep="${esc(o.host)}">${esc(title(o._host))}</a>`, "");
    }
    return f;
  }

  // OpenNGC adlarındaki Bayer kısaltmaları kartta Yunan harfiyle: "eta Car Nebula" → "η Car Nebula" (aramada ikisi de olur)
  const GREEK = { alf: "α", bet: "β", gam: "γ", del: "δ", eps: "ε", zet: "ζ", eta: "η", tet: "θ", iot: "ι", kap: "κ", lam: "λ", mu: "μ",
    nu: "ν", xi: "ξ", omi: "ο", pi: "π", rho: "ρ", sig: "σ", tau: "τ", ups: "υ", phi: "φ", chi: "χ", psi: "ψ", ome: "ω" };
  const greek = (x) => x.replace(/^([a-z]{2,3}) (?=\p{Lu})/u, (m, g) => (GREEK[g] ? GREEK[g] + " " : m));

  /** Kartın başlık kısmı ve kaynak notu için. */
  function card(o) {
    const d = derive(o);
    // Başka adları: Türkçede İngilizce / Latince adlar da gösterilir; İngilizcede Türkçe adlar gösterilmez.
    const aka = o.kind === "dso" ? (o.en || []).filter((x) => x !== o._title && x !== o.tr).map(greek).slice(0, 4)
      : (EN ? o.alias || [] : [...(o.alias || []), ...(o.tr_alias || [])]).filter((x) => x !== o._title).slice(0, 6);
    const chips = [d.type];
    if (o.kind === "dso" && d.hub) chips.push(d.hub);
    if (o.cand) chips.push(L("aday", "candidate"));
    return { title: o._title, aka, ids: catalogIds(o), chips, facts: facts(o, d), d, color: `rgb(${COLOR[o._g]})`, group: o._g };
  }

  const cap = (t) => (t ? t.charAt(0).toLocaleUpperCase(locale) + t.slice(1) : t);
  /** Listelerde bir satırlık özet: "M31 · Sarmal galaksi · 2,51 milyon ışık yılı · V 3,4". */
  function brief(o) {
    const d = derive(o), parts = [];
    const id = catalogIds(o)[0];
    if (id && o.kind === "dso") parts.push(id);
    if (o.kind === "dso") {
      parts.push(cap(d.hub || d.type));
      if (d.ly) parts.push((o.ds === "hubble" ? "≈ " : "") + fmtLy(d.ly));
      const mag = o.v ?? o.b;
      if (mag != null) parts.push(`${o.v != null ? "V" : "B"} ${fmt(mag, 1)}`);
      if (o.a) parts.push(fmtAngle(o.a));
    } else {
      parts.push(d.type + (o.cand ? L(" adayı", " candidate") : ""));
      if (o.m) parts.push(`${o.m_lim && o.m_lim.startsWith(">") ? "> " : o.m_lim && o.m_lim.startsWith("<") ? "< " : ""}${fmtMass(o.m)} ${MSUN}`);
      if (o.P) parts.push(o.P < 1 ? `${fmtSig(o.P * 1000, 3)} ms` : `${fmtSig(o.P, 3)} s`);
      if (d.ly) parts.push(fmtLy(d.ly));
    }
    return parts.join(" · ");
  }

  /** Bir cismi kimliğiyle bul ("NGC0224", "PSR J0534+2200", "Sgr A*"). */
  function byId(id) {
    return DSO.find((o) => o.id === id) || COMPACT.find((o) => o.id === id) || null;
  }

  // ---------------------------------------------------------------- fotoğraf
  /**
   * Çözülmüş bir fotoğrafa düşen cisimler. world2pix(ra, dec) → [x, y] (görüntü pikseli); W, H görüntü
   * boyu; fovDeg fotoğrafın uzun kenarının gördüğü açı (hangi cisimlerin listeleneceği buna göre).
   */
  function inField({ ra0, dec0, radius, world2pix, W, H, pixscale, fovDeg }) {
    if (!ready) return [];
    const lim = Math.min(99, maxScore(fovDeg) + 1);
    const c = unit(ra0, dec0), cosR = Math.cos(Math.min(89, radius + 0.2) * R);
    const out = [];
    for (const o of ALL) {
      if (o._s > lim) break;
      const u = o._u;
      if (c[0] * u[0] + c[1] * u[1] + c[2] * u[2] < cosR) continue;
      const p = world2pix(o.ra, o.de);
      if (!p || !isFinite(p[0]) || !isFinite(p[1]) || p[0] < 0 || p[1] < 0 || p[0] > W - 1 || p[1] > H - 1) continue;
      const rpx = o.kind === "dso" && o.a ? ((o.a / 2) * 60) / pixscale : 0;
      // uzun eksenin görüntüdeki yönü (yalnızca belirgin basık galaksi ve bulutsular için)
      let maj = null;
      if (o.kind === "dso" && o.a && o.bx && o.pa != null && o.bx < 0.85 * o.a && rpx > 4) {
        const k = 0.02, pn = world2pix(o.ra, Math.min(89.999, o.de + k)), pe = world2pix(o.ra + k / Math.max(0.02, Math.cos(o.de * R)), o.de);
        if (pn && pe && isFinite(pn[0] + pn[1] + pe[0] + pe[1])) {
          const nx = pn[0] - p[0], ny = pn[1] - p[1], ex = pe[0] - p[0], ey = pe[1] - p[1];
          const ln = Math.hypot(nx, ny) || 1, le = Math.hypot(ex, ey) || 1, pa = o.pa * R;
          maj = [(nx / ln) * Math.cos(pa) + (ex / le) * Math.sin(pa), (ny / ln) * Math.cos(pa) + (ey / le) * Math.sin(pa)];
        }
      }
      out.push({ obj: o, x: p[0], y: p[1], rpx, maj, ratio: maj ? o.bx / o.a : 1 });
      if (out.length >= 60) break;
    }
    return out;
  }

  // ---------------------------------------------------------------- kart: kaynaklar ve simge
  /** Kartın "Kaynaklar" listesi: değerleri veren katalog ve yayınların tam künyesi (düz metin). */
  function sources(o) {
    const out = [];
    const add = (t) => { if (t && !out.includes(t)) out.push(t); };
    const ref = (k) => (k === "atnf" && META.atnf ? `${cite(SOURCES.atnf)}${L(", sürüm ", ", version ")}${META.atnf}` : SOURCES[k] ? cite(SOURCES[k]) : null);
    if (o.kind === "dso") {
      add(ref(o.src || "openngc"));                             // cismin kendisi: OpenNGC ya da eklendiği katalog
      if (o.ds && o.ds !== "hubble") add(ref(o.ds) || o.ds);    // uzaklık
      if (o.age != null || o.n) add(ref(o.ags || (o.ds === "cg20" ? "cg20" : "hr23")));
      if (o.mass) add(ref("bh18"));
      if (o.feh != null) add(ref("harris"));
      if (o.lm != null || o.lhi != null) add(ref("ungc"));
      if (o.snr || o.s1 != null) add(ref("green19"));
      if (o.shb) add(ref("sharpless59"));
      if (o.bh) add(cite(o.bh[1]));
      if (o.src) add(ref("openngc"));                           // NGC/IC adları ve türü yine OpenNGC'den
    } else {
      if (o.src) add(cite(o.src));
      if (o.ds && o.ds !== "lit") add(ref(o.ds));
      for (const k of o.also || []) add(ref(k));
    }
    if (o.con && (o.kind === "compact" || o.src)) add(ref("roman87"));   // takımyıldızı IAU sınırlarından bulundu
    return out;
  }

  /** Kartın başındaki simge (gökyüzündekiyle aynı; kuzey yukarıda, doğu solda). */
  function drawIcon(canvas, o) {
    if (!canvas || !canvas.getContext || !o) return;
    const ctx = canvas.getContext("2d"), k = canvas.width / 46, big = o.kind === "compact" ? 1.7 : 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(k, k);
    const glow = ctx.createRadialGradient(23, 23, 1, 23, 23, 23);
    glow.addColorStop(0, `rgba(${COLOR[o._g]},0.30)`);
    glow.addColorStop(1, `rgba(${COLOR[o._g]},0)`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 46, 46);
    ctx.scale(big, big);
    const r = { gal: 16, ocl: 13, gcl: 12, pn: 9, neb: 11, rfn: 11, drk: 11, snr: 13 }[o._g] || 12;
    drawSymbol(ctx, o, 23 / big, 23 / big, r, { n: [0, -1], e: [-1, 0], pxPerDeg: 0 });
    ctx.restore();
  }

  /** Simge açıklaması için bir grubun örnek simgesi. */
  const SAMPLE = {
    gal: { a: 10, bx: 4.2, pa: 55 }, psr: { kind: "compact", k: "psr" }, mag: { kind: "compact", k: "mag" },
    bh: { kind: "compact", k: "bh" }, smbh: { kind: "compact", k: "smbh" }, merger: { kind: "compact", k: "merger" },
  };
  function legendIcon(canvas, g) {
    drawIcon(canvas, Object.assign({ kind: "dso", _g: g }, SAMPLE[g] || {}));
  }

  global.LichDeep = {
    load, onReady, get ready() { return ready; }, get count() { return { dso: DSO.length, compact: COMPACT.length }; },
    layer, hit, bigGalaxies, searchItems, card, brief, shortKind, sources, drawIcon, legendIcon, title, label, derive, byId, inField, shortId, group, TYPE, KIND, COLOR, GROUP_NAME,
    fmtLy, fmtYears, fmtMass, fmtAngle, fmtHorizon, sci, fmtSig, source, cite,
    /** "Bulunduğu yer" (Macellan Bulutları) seçili dilde. */
    hostName: (h) => (EN ? HOST_EN[h] || h : h),
    get selected() { return selected; }, select(o) { selected = o || null; },
    get on() { return state.on; }, setOn(v) { state.on = !!v; },
    get atnfVersion() { return META.atnf; },
  };
})(window);
