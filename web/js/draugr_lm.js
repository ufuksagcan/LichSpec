/*
 * LichDraugrLM — Draugr dil modeliyle yıldız kartı sohbeti, tarayıcıda (onnxruntime-web).
 *
 * Model: Draugr v0.1 (42 milyon parametre, sıfırdan eğitildi; Draugr reposu, lm/). lm/onnx_aktar.py ile
 * önbellekli (KV cache) ONNX'e çevrildi, ağırlıklar int8. Sözlük: SentencePiece BPE (32 bin parça), burada
 * JavaScript ile yeniden yazıldı; Python'daki sentencepiece ile aynı parçaları verdiği denendi.
 *
 * Kurallar Python sürümüyle (lm/sohbet.py) aynı:
 *   - selam ya da yıldızla ilgisiz soru → model çalıştırılmaz, hazır cevap (lm/denetim.py konu_disi);
 *   - her cevap data/verify.py (kartta olmayan sayı) ve lm/denetim.py (dil, parantez, kartta olmayan konu)
 *     denetiminden geçer; geçmezse yeniden üretilir, 4 denemede de geçmezse cevap gösterilmez.
 *
 * Model yalnızca kullanıcı "indir" dediğinde iner ve tarayıcının önbelleğinde (Cache Storage) saklanır.
 * Hiçbir soru ya da kart bir sunucuya gönderilmez.
 */
(function (global) {
  "use strict";

  const MODEL_URL = "models/draugr.onnx";
  const VOCAB_URL = "models/draugr_sozluk.json";
  const GEZEGEN_URL = "data/gezegenler.json";
  const DERIN_URL = "data/draugr_derin.json";
  const CACHE = "lichspec-draugr-v3"; // model değişince sürüm artırılır, eski kopya kullanılmaz (sohbet_v3: 1536 bağlam)
  const BOYUT_MB = 43;
  const KART = "<|kart|>", SORU = "<|soru|>", CEVAP = "<|cevap|>", SON = "<|son|>";
  // YENI: soruya ayrılan en az yer (geçmiş bunu bırakacak kadar kısaltılır); SINIR: cevap en çok bu kadar parça,
  // bağlam dolarsa daha az. <|son|> gelmeden kesilen cevap yarımdır, yeniden üretilir (Draugr lm/sohbet.py, #15).
  const YENI = 500, SINIR = 900, DENEME = 4, TOP_K = 40;
  const KATMAN = 8, BAS = 8, BAS_BOYU = 64;

  // ------------------------------------------------------------------ Python düzenli ifade yardımcıları
  // Python'un \b'si Unicode harfleri de sözcük sayar; JavaScript'inki yalnız ASCII. Aynısı:
  const W = "[\\p{L}\\p{N}_]";
  const B = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
  const re = (src, flags = "") => new RegExp(src.replace(/\\b/g, B), flags + "u");
  const KELIME = /[\p{L}\p{Nl}\p{No}]+(?:'[a-z]+)?/gu; // Python: [^\W\d_]+(?:'[a-z]+)?
  const kelimeler = (t) => t.match(KELIME) || [];

  // ------------------------------------------------------------------ parçalayıcı (SentencePiece BPE)
  /**
   * SentencePiece BPE kodlaması (bpe_model.cc): metin "▁"lı karakterlere bölünür, sohbet işaretleri ve "\n" tek
   * parça olarak ayrılır; sonra sözlükte bulunan komşu çiftlerden puanı en yüksek olanı (eşitlikte soldaki)
   * birleştirilir. Sözlükte olmayan karakter UTF-8 baytlarına (<0xNN>) düşer. Puan = sözlükteki sıra.
   */
  class Parcalayici {
    constructor(sozluk) {
      this.parca = sozluk.parcalar;
      this.tur = sozluk.turler; // 1 normal, 2 bilinmeyen, 3 denetim, 4 kullanıcı, 6 bayt
      this.id = new Map();
      this.ozel = [];
      this.bayt = new Array(256);
      this.parca.forEach((p, i) => {
        const t = this.tur[i];
        if (t === 1) this.id.set(p, i);
        else if (t === 4) this.ozel.push([p, i]);
        else if (t === 6) this.bayt[parseInt(p.slice(3, 5), 16)] = i;
      });
      this.ozel.sort((a, b) => b[0].length - a[0].length);
      this.unk = this.tur.indexOf(2);
    }

    encode(metin) {
      const s = metin.replace(/ /g, "\u2581");
      // ilk semboller: [metin, donuk_mu (kullanıcı işareti), kimlik]
      const sem = [];
      for (let i = 0; i < s.length;) {
        const oz = this.ozel.find(([p]) => s.startsWith(p, i));
        if (oz) { sem.push({ p: oz[0], f: true, id: oz[1] }); i += oz[0].length; continue; }
        const c = String.fromCodePoint(s.codePointAt(i));
        sem.push({ p: c, f: false });
        i += c.length;
      }
      // birleştirme: her adımda en iyi çift (küçük kimlik = yüksek puan; eşitlikte soldaki)
      for (;;) {
        let en = -1, enId = Infinity;
        for (let i = 0; i + 1 < sem.length; i++) {
          if (sem[i].f || sem[i + 1].f) continue;
          const id = this.id.get(sem[i].p + sem[i + 1].p);
          if (id !== undefined && id < enId) { enId = id; en = i; }
        }
        if (en < 0) break;
        sem.splice(en, 2, { p: sem[en].p + sem[en + 1].p, f: false });
      }
      const out = [];
      for (const x of sem) {
        if (x.f) { out.push(x.id); continue; }
        const id = this.id.get(x.p);
        if (id !== undefined) { out.push(id); continue; }
        for (const b of new TextEncoder().encode(x.p)) out.push(this.bayt[b] ?? this.unk);
      }
      return out;
    }

    decode(ids) {
      const parcalar = [];
      let baytlar = [];
      const bosalt = () => {
        if (baytlar.length) parcalar.push(new TextDecoder().decode(new Uint8Array(baytlar)));
        baytlar = [];
      };
      for (const i of ids) {
        const t = this.tur[i], p = this.parca[i];
        if (t === 6) { baytlar.push(parseInt(p.slice(3, 5), 16)); continue; }
        bosalt();
        if (t === 3) continue;
        parcalar.push(t === 2 ? " \u2047 " : p);
      }
      bosalt();
      return parcalar.join("").replace(/\u2581/g, " ");
    }
  }

  // ------------------------------------------------------------------ data/verify.py
  // Kalıplar ve SABIT metni draugr_kurallar.js'ten gelir (Draugr reposu lm/site_kurallari.py üretir).
  const K = global.DraugrKurallar;
  const NUM = /[-−]?\d{1,3}(?:[.,]\d{3})+(?!\d)(?:[.,]\d+)?|[-−]?\d+(?:[.,]\d+)?/g;
  const OLCEKLER = { bin: 1e3, thousand: 1e3, milyon: 1e6, million: 1e6, milyar: 1e9, billion: 1e9, trilyon: 1e12, trillion: 1e12 };
  const OLCEK = re("^\\s+(bin|thousand|milyon|million|milyar|billion|trilyon|trillion)\\b", "i");
  const UST = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-", "⁺": "+" };
  const BILIMSEL = /([-−]?\d+(?:[.,]\d+)?)\s*[×x]\s*10([⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g;

  function parseNum(tok) {
    const t = tok.replace(/−/g, "-");
    if (/^-?0[.,]\d+$/.test(t)) return [parseFloat(t.replace(",", "."))]; // 0,015: baştaki 0 binlik olamaz
    if (/^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(t)) return [parseFloat(t.replace(/\./g, "").replace(",", "."))];
    if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t)) return [parseFloat(t.replace(/,/g, ""))];
    if (t.includes(",")) return [parseFloat(t.replace(/,/g, ".")), parseFloat(t.replace(/,/g, ""))];
    if (/^-?\d{1,3}\.\d{3}$/.test(t)) return [parseFloat(t), parseFloat(t.replace(/\./g, ""))];
    return [parseFloat(t)];
  }

  /** [[yazılış, olası değerler, başladığı yer]]: data/verify.py numbers(konum=True) ile aynı. */
  function numbers(text) {
    const out = [], dolu = [];
    for (const m of text.matchAll(BILIMSEL)) { // "8,8 × 10⁻⁴"
      const us = +[...m[2]].map((c) => UST[c]).join("");
      out.push([m[0], [parseFloat(m[1].replace(/−/g, "-").replace(",", ".")) * 10 ** us], m.index]);
      dolu.push([m.index, m.index + m[0].length]);
    }
    for (const m of text.matchAll(NUM)) {
      if (dolu.some(([a, b]) => a <= m.index && m.index < b)) continue;
      let vals = parseNum(m[0]);
      if (vals.some((v) => !isFinite(v))) continue;
      const a = m.index, e = a + m[0].length;
      // "%46" / "46%" yalnızca oran olarak (0,46) okunur: "~%5" çıplak 5 gibi sayılmaz (Draugr #9)
      if ((text.slice(Math.max(0, a - 2), a) + text.slice(e, e + 2)).includes("%")) vals = vals.map((x) => x / 100);
      // "2,51 milyon", "162 bin": ölçek sözcüğüyle çarpılmış değer de aday; yalın değer de kalır
      const o = text.slice(e).match(OLCEK);
      if (o) vals = vals.concat(vals.map((x) => x * OLCEKLER[o[1].toLowerCase()]));
      out.push([m[0], vals, a]);
    }
    return out;
  }

  function* walk(x) {
    if (x === null || x === undefined || typeof x === "boolean") return;
    if (typeof x === "number") { yield x; return; }
    if (typeof x === "string") { for (const [, vals] of numbers(x)) yield* vals; return; }
    if (Array.isArray(x)) { for (const v of x) yield* walk(v); return; }
    if (typeof x === "object") {
      for (const [k, v] of Object.entries(x)) {
        if (k.endsWith("_pct") && typeof v === "number") yield v / 100; // *_pct alanları oran olarak da
        yield* walk(v);
      }
    }
  }

  /** Metinde olup kartta ya da şablon sabitlerinde (SABIT) olmayan sayılar (boş = geçti). verify.py check_numbers. */
  function checkNumbers(text, facts, template = K.SABIT) {
    const known = new Set([...walk(facts), ...walk(template)]);
    // Eksi işaretli değerler işaretsiz yazılabilir; ancak ondalıksız küçük bir sayı ("5 kat") mutlak kadir
    // -5,1 gibi bir değerle işaretsiz eşleşmez.
    const isaretsiz = new Set([...known].filter((v) => v < 0).map((v) => Math.abs(v)));
    const hepsi = new Set([...known, ...isaretsiz]);
    const bad = [];
    for (const [tok, cands, bas] of numbers(text)) {
      const b = tok.match(/^([-−]?\d+(?:[.,]\d+)?)\s*[×x]\s*10[⁻⁺]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/);
      if (b) { // bilimsel yazım: payı mantisin son basamağından
        const md = b[1].match(/[.,](\d+)$/);
        const tol = (Math.abs(cands[0]) * 0.5 * 10 ** -(md ? md[1].length : 0)) / Math.abs(parseFloat(b[1].replace(/−/g, "-").replace(",", ".")));
        if (![...hepsi].some((k) => Math.abs(cands[0] - k) <= Math.max(tol, Math.abs(k) * 0.006) * 1.001)) bad.push(tok);
        continue;
      }
      let ok = false;
      // Ad parçası olan küçük sayılar ("Gaia DR3", "M2") serbest. Tek başına duran küçük sayılar
      // ("~%5", "3 kat", "0.00") ölçüm gibi okunur, kartta olmalıdır (Draugr #8).
      const adParcasi = bas > 0 && /\p{L}/u.test(text[bas - 1]);
      const son = bas + tok.length;
      const yuzde = (text.slice(Math.max(0, bas - 2), bas) + text.slice(son, son + 2)).includes("%");
      for (const v of cands) {
        if (adParcasi && v < 10 && v === Math.trunc(v)) ok = true;
        // yazılan basamak sayısına göre yuvarlama payı: "22" → ±0,5, "0,45" → ±0,005
        const m = tok.match(/[.,](\d+)$/);
        const binlik = /\d[.,]\d{3}$/.test(tok) && !/^[-−]?0[.,]\d+$/.test(tok);
        const dec = m && !binlik ? m[1].length : 0;
        const aday = dec === 0 && Math.abs(v) < 10 ? known : hepsi;
        for (const k of aday) {
          const tol = Math.max((0.5 * 10 ** -dec) / (yuzde ? 100 : 1), Math.abs(k) * 0.006) * 1.001;
          if (Math.abs(v - k) <= tol || (v < 1 && Math.abs(v - k) <= 0.005 * 1.001)) { ok = true; break; }
        }
        if (ok) break;
      }
      if (!ok) bad.push(tok);
    }
    return bad;
  }

  // ------------------------------------------------------------------ lm/denetim.py
  const KATLA = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", Ç: "C", Ğ: "G", İ: "I", Ö: "O", Ş: "S", Ü: "U", â: "a", î: "i", û: "u" };
  /** Türkçe harfleri ASCII'ye indirir: "yaricapi" yazan da "yarıçapı" yazan gibi anlaşılsın. */
  const katla = (t) => t.replace(/[çğıöşüÇĞİÖŞÜâîû]/g, (c) => KATLA[c]);
  const kalip = (k, katli = false) => re(katli ? katla(k.src) : k.src, k.i ? "i" : "");
  const KIMYA = K.KIMYA;
  const KONULAR = K.KONULAR.map(([ad, p, gerek]) => [ad, re(p), gerek]);
  const YOKLAR = K.YOKLAR.map(([p, gerek]) => [re(p), gerek]);
  const GENEL = kalip(K.GENEL);
  const EN_K = new Set(K.EN);
  const TR_K = new Set(K.TR);
  const TR_HARF = /[çğıöşüÇĞİÖŞÜ]/g;
  const TR_OZEL = /[ğışĞİŞ]/; // ö, ü, ç yabancı yıldız adlarında da geçer (Boötes)

  function anahtarlar(facts, out = new Set()) {
    if (facts && typeof facts === "object" && !Array.isArray(facts)) {
      for (const [k, v] of Object.entries(facts)) {
        if (v !== null && v !== undefined && v !== "") out.add(k);
        anahtarlar(v, out);
      }
    }
    return out;
  }

  function* metinler(facts) {
    if (typeof facts === "string") { yield facts; return; }
    if (facts && typeof facts === "object" && !Array.isArray(facts)) for (const v of Object.values(facts)) yield* metinler(v);
  }

  /** Metnin dili. İpucu yoksa (ör. "Hello") esitte: site kendi dilini verir. */
  function dil(metin, esitte = "tr") {
    const kel = kelimeler(metin.toLowerCase());
    const tr = kel.filter((k) => TR_K.has(k)).length + 2 * (metin.match(TR_HARF) || []).length;
    const en = kel.filter((k) => EN_K.has(k)).length;
    return tr === en ? esitte : tr > en ? "tr" : "en";
  }

  function sorunlar(cevap, soru, facts, esitte = "tr") {
    const vr = anahtarlar(facts);
    if (!/^[A-Z][A-Za-z]{2}$/.test(String(facts.con ?? ""))) vr.delete("con");
    const s = [];
    let temiz = cevap;
    for (const m of metinler(facts)) if (m.length > 1) temiz = temiz.split(m).join(" ");
    const hedef = dil(soru, esitte);
    const kel = kelimeler(temiz.toLowerCase());
    if (hedef === "tr" && kel.filter((k) => EN_K.has(k)).length >= 3) s.push("dil: Türkçe cevapta İngilizce");
    if (hedef === "en" && (TR_OZEL.test(temiz) || kel.filter((k) => TR_K.has(k)).length >= 2)) s.push("dil: İngilizce cevapta Türkçe");
    for (const [a, b] of ["()", "[]"]) {
      if (cevap.split(a).length !== cevap.split(b).length) { s.push("parantez kapanmamış"); break; }
    }
    const var_ = (gerek) => gerek.some((k) => vr.has(k));
    for (const cumle of cevap.split(/(?<=[.!?])\s+|\n/u)) {
      if (YOKLAR.some(([p]) => p.test(cumle)) || GENEL.test(cumle)) continue;
      for (const [ad, p, gerek] of KONULAR) if (p.test(cumle) && !var_(gerek)) s.push(`kartta olmayan konu: ${ad}`);
    }
    for (const [p, gerek] of YOKLAR) if (p.test(cevap) && var_(gerek)) s.push("kartta olan bir şeye 'yok' dedi");
    return s.concat(elementSorunlari(cevap));
  }

  // lm/denetim.py ozet_duzelt: model "hangi element belirgin farklı" karşılaştırmasını güvenilir yapamıyor; cevaptaki
  // Poltergeist element özeti karttaki değerlerden kuralla yeniden yazılır (sayılar yine karttan).
  const OZET_TR = /(?:çoğu Güneş'teki oranda; en belirgin fark \p{L}+ \([^)]*\)(?: ve \p{L}+ \([^)]*\))*|hepsinin oranı Güneş'tekine çok yakın)/gu;
  const OZET_EN = /(?:most are in the Sun's proportions; the clearest difference is \p{L}+ \([^)]*\)(?: and \p{L}+ \([^)]*\))*|all of them are in proportions very close to the Sun's)/gu;
  const sayi2 = (x, d) => (d === 0 ? x.toFixed(2).replace(".", ",") : x.toFixed(2));
  function elementOzetMetni(pg, d) {
    const els = Object.keys(pg).filter((k) => k.endsWith("_fe") && k !== "feh").map((k) => k.slice(0, -3));
    if (els.length < 5) return null;
    const oran = [];
    for (const x of els) {
      const sem = x[0].toUpperCase() + x.slice(1);
      if (!K.ELEMENT[sem]) continue;
      const v = pg[`${x}_fe`];
      const e = pg[`${x}_fe_e`];
      oran.push([sem, v, `[${sem}/Fe] = ${sayi2(v, d)}` + (e != null ? ` ± ${sayi2(e, d)}` : "")]);
    }
    const farkli = oran.filter((o) => Math.abs(o[1]) >= K.ELEMENT_ESIK).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 2);
    if (!farkli.length) return d === 0 ? "hepsinin oranı Güneş'tekine çok yakın" : "all of them are in proportions very close to the Sun's";
    const parca = farkli.map(([e, v, ham]) => {
      const yon = d === 0 ? (v > 0 ? "Güneş'tekinden fazla" : "Güneş'tekinden az") : (v > 0 ? "more than in the Sun" : "less than in the Sun");
      return `${K.ELEMENT[e][d]} (${yon}, ${ham})`;
    });
    return d === 0 ? `çoğu Güneş'teki oranda; en belirgin fark ${parca.join(" ve ")}`
      : `most are in the Sun's proportions; the clearest difference is ${parca.join(" and ")}`;
  }
  function ozetDuzelt(cevap, facts) {
    const pg = facts && facts.pg;
    if (!cevap || !pg) return cevap;
    [[0, OZET_TR], [1, OZET_EN]].forEach(([d, r]) => {
      const dogru = elementOzetMetni(pg, d);
      if (dogru) cevap = cevap.replace(r, () => dogru);
    });
    return cevap;
  }

  // lm/denetim.py element_sorunlari: element özetinde ad, yön ve "belirgin fark" eşiği kartla uyuşmalı
  const ELEMENT_YON = /(\p{L}+) \((Güneş'tekinden fazla|Güneş'tekinden az|more than in the Sun|less than in the Sun), \[([A-Z][a-z]?)\/Fe\] = (-?\d+[.,]\d+)/gu;
  function elementSorunlari(cevap) {
    const s = [];
    for (const [, ad, yon, e, ham] of cevap.matchAll(ELEMENT_YON)) {
      const v = parseFloat(ham.replace(",", "."));
      const fazla = yon === "Güneş'tekinden fazla" || yon === "more than in the Sun";
      if (K.ELEMENT[e] && !K.ELEMENT[e].includes(ad.toLocaleLowerCase("tr"))) s.push("element adı yanlış");
      if ((fazla && v <= 0) || (!fazla && v >= 0)) s.push("element yönü yanlış");
      if (Math.abs(v) < K.ELEMENT_ESIK) s.push("belirgin olmayan farkı belirgin dedi");
    }
    return s;
  }

  const SELAM = kalip(K.SELAM);
  const YILDIZ = kalip(K.YILDIZ);
  const YILDIZ_K = kalip(K.YILDIZ, true);
  const TAKIP_K = kalip(K.TAKIP, true);
  const KESIN_DISI_K = kalip(K.KESIN_DISI, true);
  const SELAM_K = kalip(K.SELAM, true);

  /** null: kartla ilgili soru (model çalışır). Yoksa gösterilecek hazır cevap. gecmis: bu kartla önceden konuşuldu mu
   *  ("Neden?", "Bu çok mu?" gibi ara sorular ancak o zaman kartla ilgili sayılır). lm/denetim.py konu_disi. */
  // ---- Konu uyumu ve eğitimdeki soru biçimi (lm/denetim.py soru_konusu, konu_sorunlari, kanonik_soru)
  // "uzaklığını söyle" gibi eğitimde görülmemiş biçimlerde model konuyu karıştırabiliyor: soru tek bir konuyu
  // açıkça soruyorsa modele o konunun eğitimdeki sorusu gider, cevabın da o konuda olması denetlenir.
  const SORU_KONU = K.SORU_KONU.map(([k, p]) => [k, re(p, "i")]);
  const CEVAP_KONU = Object.entries(K.CEVAP_KONU).map(([k, p]) => [k, re(p)]);
  const CEVAP_KONU_ADI = new Set(Object.keys(K.CEVAP_KONU));

  /** Sorunun tek konusu (kuralla), açık değilse null. "anlat" önceliklidir. */
  function soruKonusu(soru) {
    const s = katla(soru.replace(/İ/g, "i").replace(/I/g, "ı").toLowerCase());
    const bulunan = SORU_KONU.filter(([, r]) => r.test(s)).map(([k]) => k);
    if (bulunan.includes("anlat")) return "anlat";
    return bulunan.length === 1 ? bulunan[0] : null;
  }

  const cevapKonulari = (cevap) => new Set(CEVAP_KONU.filter(([, r]) => r.test(cevap)).map(([k]) => k));

  /** Soru tek bir konuyu soruyorsa: cevapta o konu olmalı, en çok iki başka konuya taşabilir. */
  function konuSorunlari(cevap, soru) {
    const k = soruKonusu(soru);
    if (!CEVAP_KONU_ADI.has(k)) return [];
    const v = cevapKonulari(cevap), s = [];
    if (!v.has(k)) s.push(`soru ${k}, cevap başka konuda`);
    if ([...v].filter((x) => x !== k).length >= 3) s.push(`soru ${k}, cevap kartın tamamını anlatıyor`);
    return s;
  }

  /** Modele gidecek soru: konusu açık ve yıldız kartıysa eğitimdeki biçim, yoksa sorunun kendisi. */
  function kanonikSoru(soru, esitte = "tr", yildiz = true) {
    const k = soruKonusu(soru);
    if (!yildiz || !K.KANONIK[k]) return soru;
    return K.KANONIK[k][dil(soru, esitte) === "tr" ? 0 : 1];
  }

  // ---- Soru eşleştirme ve kodla cevap (Draugr lm/soru_eslestir.py, #17) ---------------------------------
  // Niyeti açık soruda ("uzaklığı ne kadar", "ışık hızında kaç yılda varırım") cevabı model değil kod verir:
  // kartın ilgili alanı tek cümleyle, yoksa "kartta yok"; sayısal olmayan konuda şablon anlatımın o konudaki
  // en az fazladan bilgi taşıyan cümlesi. Model yalnızca niyet bulunamazsa ya da bu yollar boş kalırsa çalışır.
  const SE = K.SE;
  // Python'un re.I'sı i, I, ı ve İ'yi eşit sayar ("IŞIK" ~ "ışık"); JavaScript'in /i'si saymaz. İkisi de i'ye indirilir.
  const iKatla = (t) => t.replace(/[ıİ]/g, "i");
  const seRe = (p) => { const r = re(iKatla(p), "i"); return { test: (t) => r.test(iKatla(t)) }; };
  const SE_NIYET = SE.NIYETLER.map(([ad, p]) => [ad, seRe(p)]);
  const SE_CEVAP = Object.fromEntries(Object.entries(SE.CEVAP).map(([k, p]) => [k, seRe(p)]));
  const SE_ATLA = seRe(SE.ATLA), SE_ANLAT = seRe(SE.ANLAT), SE_KIYAS = seRe(SE.KIYAS);
  const SE_OZEL = new Set(["gezegen", "poltergeist", "degisken", "hiz", "isik_yolu", "yolculuk"]);

  /** Sorunun tek ve açık niyeti (yoksa ya da birden çoksa null). */
  function niyet(soru) {
    if (SE_ATLA.test(soru)) return null;
    const bulunan = SE_NIYET.filter(([, r]) => r.test(soru)).map(([ad]) => ad);
    if (!bulunan.length) return null;
    // bu niyetler başka kalıpları da tutar ("uzaklaşıyor" uzaklığı, "ışık hızında" yolculuğu): özel olan kazanır
    if (SE_OZEL.has(bulunan[0])) return bulunan[0];
    return bulunan.length === 1 ? bulunan[0] : null;
  }
  const kalipSoru = (ad, d) => SE.KALIP[ad][d === "tr" ? 0 : 1];
  const konuyaUygun = (ad, cevap) => ad === null || SE_CEVAP[ad].test(cevap);
  /** Soru tek bir şey sorarken cevap kartın anlatımını mı döküyor? */
  function dokumMu(cevap, soru) {
    if (SE_ANLAT.test(soru)) return false;
    if ((cevap.match(/\n/g) || []).length >= 2) return true;
    return /^(Şu an baktığın|You are looking at)/.test(cevap) && niyet(soru) !== null;
  }

  function alanKonulari(kart) {
    const out = [];
    const gez = (x, ad = "") => {
      if (Array.isArray(x)) { for (const v of x) gez(v, ad); return; }
      if (x && typeof x === "object") { for (const [k, v] of Object.entries(x)) gez(v, k); return; }
      if (typeof x === "number") {
        const konu = SE.ALAN_KONU[ad] || (ad.endsWith("_fe") || ad.endsWith("_fe_e") ? "kimya" : null);
        if (konu) {
          out.push([x, konu]);
          if (ad.endsWith("_pct")) out.push([x / 100, konu]);
        }
      }
    };
    gez(kart);
    return out;
  }
  /** Cevapta sorulmayan kaç ayrı konunun kart değeri var? */
  function fazladan(ad, cevap, kart) {
    if (ad === null) return 0;
    const alanlar = alanKonulari(kart);
    const izinli = new Set([ad, ...(SE.KOMSU[ad] || [])]);
    const fazla = new Set();
    for (const [tok, vals, bas] of numbers(cevap)) {
      if (bas > 0 && /\p{L}/u.test(cevap[bas - 1])) continue;                  // ad parçası ("B0.5V", "M31")
      if (vals.every((v) => Math.abs(v) < 10 && v === Math.trunc(v))) continue; // ondalıksız küçük sayılar belirsiz
      const konular = new Set();
      const m = tok.match(/[.,](\d{1,2})$/);
      const dec = m && !/\d[.,]\d{3}$/.test(tok) ? m[1].length : 0;            // yazılan basamağa göre yuvarlama payı
      for (const v of vals) for (const [k, konu] of alanlar) {
        if (Math.abs(Math.abs(v) - Math.abs(k)) <= Math.max(Math.abs(k) * 0.006, 0.5 * 10 ** -dec * 1.001)) konular.add(konu);
      }
      if (konular.size && ![...konular].some((k) => izinli.has(k))) konular.forEach((k) => fazla.add(k));
    }
    return fazla.size;
  }
  /** Şablon anlatımdan bu konunun cümleleri; kart verilirse sorulmayan bilgiyi en az taşıyanlar. */
  function ilgiliCumleler(ad, anlatim, kart = null) {
    if (!ad || !anlatim) return "";
    let c = anlatim.split(/(?<=[.)])\s+(?=[A-ZÇĞİÖŞÜ\[])|\n/u).map((x) => x.trim()).filter((x) => x && SE_CEVAP[ad].test(x));
    if (kart !== null && c.length) {
      const f = c.map((x) => fazladan(ad, x, kart)), en = Math.min(...f);
      c = c.filter((x, i) => f[i] === en);
    }
    return c.join(" ");
  }

  function seSayi(x, d, ondalik = null) {
    if (ondalik === null) ondalik = Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2;
    // Python biçimlemesi tam ortadaki değeri çifte yuvarlar (274,5 → 274); toFixed yukarı. Sayının tam ondalık
    // açılımı (toFixed(60) kesin) tam ortayı gösteriyorsa ve son basamak çiftse kesilmiş hali alınır.
    const ax = Math.abs(x), tamAcilim = ax.toFixed(60), nokta = tamAcilim.indexOf(".");
    const kesik = tamAcilim.slice(0, nokta + (ondalik ? ondalik + 1 : 0)), geri = tamAcilim.slice(nokta + 1 + ondalik);
    const ortada = /^50*$/.test(geri) && "02468".includes(kesik[kesik.length - 1]);
    const [tam, kes] = (ortada ? kesik : ax.toFixed(ondalik)).split(".");
    const t = tam.replace(/\B(?=(\d{3})+(?!\d))/g, d === "tr" ? "." : ",");
    const isaret = x < 0 ? "-" : "";
    return isaret + t + (kes ? (d === "tr" ? "," : ".") + kes : "");
  }
  function seAl(kart, ...adlar) {
    const d = kart.derived && typeof kart.derived === "object" && !Array.isArray(kart.derived) ? kart.derived : {};
    for (const a of adlar) for (const k of [d, kart]) if (typeof k[a] === "number") return k[a];
    return null;
  }
  /** Güneş'le kıyas cümlesi (Güneş değerleri sayı olarak yazılmaz: kartta yoklar). */
  function gunesKiyas(ad, x, tr) {
    const ref = { sicaklik: 5772, kutle: 1.0, yaricap: 1.0, yas: 4.6 }[ad];
    const k = {
      sicaklik: [["Güneş'ten daha sıcak", "Güneş'ten daha soğuk", "Güneş'e yakın sıcaklıkta"], ["hotter than the Sun", "cooler than the Sun", "about as hot as the Sun"]],
      kutle: [["Güneş'ten daha ağır", "Güneş'ten daha hafif", "Güneş'le hemen hemen aynı kütlede"], ["more massive than the Sun", "less massive than the Sun", "about as massive as the Sun"]],
      yaricap: [["Güneş'ten daha büyük", "Güneş'ten daha küçük", "Güneş'le hemen hemen aynı büyüklükte"], ["bigger than the Sun", "smaller than the Sun", "about the size of the Sun"]],
      yas: [["Güneş'ten daha yaşlı", "Güneş'ten daha genç", "Güneş'le yaşıt sayılır"], ["older than the Sun", "younger than the Sun", "about the same age as the Sun"]],
    }[ad][tr ? 0 : 1];
    return x > ref * 1.05 ? k[0] : x < ref * 0.95 ? k[1] : k[2];
  }
  /** Sayısal ve kalıp konularda kartın ilgili alanından cevap; soru Güneş'le kıyas istiyorsa önüne kıyas cümlesi. */
  function kodCevap(ad, kart, d, soru = "") {
    let c = kodCevapAlan(ad, kart, d);
    if (c && ["sicaklik", "kutle", "yaricap", "yas"].includes(ad) && SE_KIYAS.test(soru) && !c.includes("yok") && !c.includes("no ")) {
      const x = seAl(kart, { sicaklik: "teff", kutle: "mass", yaricap: "rad", yas: "age" }[ad]);
      if (x !== null) {
        const k = gunesKiyas(ad, x, d === "tr");
        c = (d === "tr" ? `${k[0].toUpperCase() + k.slice(1)}. ` : `It is ${k}. `) + c;
      }
    }
    return c;
  }
  function kodCevapAlan(ad, kart, d) {
    const tr = d === "tr";
    const YOK = {
      uzaklik: ["Kartta güvenilir bir uzaklık ölçümü yok.", "The card has no reliable distance measurement."],
      sicaklik: ["Kartta sıcaklık ölçümü yok.", "The card has no temperature measurement."],
      kutle: ["Kartta kütle tahmini yok.", "The card has no mass estimate."],
      yas: ["Kartta yaş tahmini yok.", "The card has no age estimate."],
      yaricap: ["Kartta yarıçap ölçümü yok.", "The card has no radius measurement."],
      hiz: ["Kartta dikine hız ölçümü yok.", "The card has no radial velocity measurement."],
    };
    const yok = (k) => YOK[k][tr ? 0 : 1];
    if (String(kart.tip ?? "").includes("dso") || "boyut_yaydk" in kart || "kutle_milyar" in kart || "kind" in kart || "kaynak" in kart) return null;
    if (ad === "uzaklik" || ad === "isik_yolu" || ad === "yolculuk") {
      const ly = seAl(kart, "dist_ly"), pc = seAl(kart, "dist_pc");
      if (ly === null) return yok("uzaklik");
      const L = seSayi(ly, d, 0);
      if (ad === "uzaklik") {
        const P = pc ? (tr ? ` (${seSayi(pc, d, 1)} parsek)` : ` (${seSayi(pc, d, 1)} parsecs)`) : "";
        return tr ? `Yaklaşık ${L} ışık yılı uzakta${P}.` : `It is about ${L} light years away${P}.`;
      }
      if (ad === "isik_yolu") return tr ? `Şu an gördüğün ışık bu yıldızdan yaklaşık ${L} yıl önce yola çıktı.` : `The light you see now left this star about ${L} years ago.`;
      return tr ? `Işık hızıyla bile yaklaşık ${L} yıl sürer, çünkü yıldız ${L} ışık yılı uzakta.` : `Even at the speed of light it would take about ${L} years, since the star is ${L} light years away.`;
    }
    if (ad === "sicaklik") {
      const t = seAl(kart, "teff");
      if (t === null) return yok(ad);
      return tr ? `Yüzey sıcaklığı yaklaşık ${seSayi(t, d, 0)} K.` : `Its surface temperature is about ${seSayi(t, d, 0)} K.`;
    }
    if (ad === "kutle") {
      const v = seAl(kart, "mass");
      if (v === null) return yok(ad);
      return tr ? `Gaia'nın evrim modeline göre kütlesi yaklaşık ${seSayi(v, d, 2)} Güneş kütlesi.` : `Gaia's evolution model gives it a mass of about ${seSayi(v, d, 2)} solar masses.`;
    }
    if (ad === "yas") {
      const v = seAl(kart, "age");
      if (v === null) return yok(ad);
      return tr ? `Gaia'nın evrim modeline göre yaklaşık ${seSayi(v, d, 1)} milyar yaşında.` : `Gaia's evolution model puts its age at about ${seSayi(v, d, 1)} billion years.`;
    }
    if (ad === "yaricap") {
      const v = seAl(kart, "rad");
      if (v === null) return yok(ad);
      return tr ? `Yarıçapı Güneş'inkinin yaklaşık ${seSayi(v, d, 2)} katı.` : `Its radius is about ${seSayi(v, d, 2)} times the Sun's.`;
    }
    if (ad === "hiz") {
      const v = seAl(kart, "rv");
      if (v === null) return yok(ad);
      const [ytr, yen] = v < 0 ? ["bize yaklaşıyor", "approaching us"] : ["bizden uzaklaşıyor", "moving away from us"];
      return tr ? `Saniyede yaklaşık ${seSayi(Math.abs(v), d, 1)} km hızla ${ytr} (dikine hız).` : `It is ${yen} at about ${seSayi(Math.abs(v), d, 1)} km per second (radial velocity).`;
    }
    if (ad === "parlaklik" || ad === "gorunur") {
      const g = seAl(kart, "v", "g", "mag");
      if (g === null) return tr ? "Kartta parlaklık ölçümü yok." : "The card has no brightness measurement.";
      const G = seSayi(g, d, 1);
      if (ad === "gorunur") {
        if (g < 6) return tr ? `Görünür parlaklığı ${G} kadir: karanlık bir gökte çıplak gözle görülebilir.` : `Its apparent magnitude is ${G}: visible to the naked eye under a dark sky.`;
        if (g < 9) return tr ? `Görünür parlaklığı ${G} kadir: çıplak gözle görülmez ama dürbünle görülebilir.` : `Its apparent magnitude is ${G}: too faint for the naked eye, but visible in binoculars.`;
        return tr ? `Görünür parlaklığı ${G} kadir: görmek için teleskop gerekir.` : `Its apparent magnitude is ${G}: you need a telescope to see it.`;
      }
      const mm = seAl(kart, "absmag");
      const ek = mm !== null ? (tr ? ` Uzaklığı hesaba katılınca mutlak kadiri ≈ ${seSayi(mm, d, 2)}.` : ` Allowing for its distance, its absolute magnitude is ≈ ${seSayi(mm, d, 2)}.`) : "";
      return tr ? `Görünür parlaklığı ${G} kadir (küçük sayı daha parlak demek).${ek}` : `Its apparent magnitude is ${G} (smaller numbers mean brighter).${ek}`;
    }
    if (ad === "kimya") {
      const mh = seAl(kart, "mh", "feh");
      if (mh === null) return null;
      const y = mh < -0.3 ? ["Güneş'ten metalce fakir; eski kuşak yıldızlara benziyor", "metal-poor compared with the Sun, like older-generation stars"]
        : mh > 0.2 ? ["Güneş'ten metalce zengin", "metal-rich compared with the Sun"] : ["Güneş'e benzer metal bolluğunda", "similar to the Sun in metal content"];
      return tr ? `Metal bolluğu [M/H] = ${seSayi(mh, d, 2)}: ${y[0]}.` : `Its metallicity is [M/H] = ${seSayi(mh, d, 2)}: ${y[1]}.`;
    }
    if (ad === "tur" || ad === "evre") {
      const dv = kart.derived && typeof kart.derived === "object" && !Array.isArray(kart.derived) ? kart.derived : {};
      const sp = typeof kart.sp === "string" ? kart.sp : null;
      const cls = dv.cls || (sp ? sp.slice(0, 1) : null);
      const lc = dv.lum_class;
      const EVRE = SE.EVRE, evreVar = typeof lc === "string" && Object.prototype.hasOwnProperty.call(EVRE, lc);
      if (ad === "evre") {
        if (!evreVar) return tr ? "Kartta ışınım sınıfı yok, dev mi cüce mi söyleyemiyorum." : "The card has no luminosity class, so I can't tell whether it is a giant or a dwarf.";
        return tr ? `Işınım sınıfı ${lc}: ${EVRE[lc][0]}.` : `Luminosity class ${lc}: a ${EVRE[lc][1]}.`;
      }
      const c1 = cls ? String(cls).slice(0, 1) : "";
      if (!cls || !Object.prototype.hasOwnProperty.call(SE.RENK, c1)) return null;
      const ad_ = sp && sp.length > 1 ? sp : c1;
      const r = SE.RENK[c1];
      const e = tr && evreVar ? `, ${EVRE[lc][0].split(";")[0].replace(" (cüce)", "")}`
        : evreVar ? `, a ${EVRE[lc][1].split(",")[0].split(":")[0].replace(" (dwarf)", "")}` : "";
      return tr ? `Tayf türü ${ad_}: ${r[0]} renkli bir ${c1} tipi yıldız${e}.` : `Spectral type ${ad_}: ${"aeiou".includes(r[1][0]) ? "an" : "a"} ${r[1]} ${c1}-type star${e}.`;
    }
    return null;
  }

  function konuDisi(soru, esitte = "tr", gecmis = false) {
    const d = dil(soru, esitte);
    // Python'un re.I'si "I"yı "ı" ile de eşler; JavaScript'te Türkçe küçük harfe çevrilmiş hali de denenir
    const k = katla(soru);
    if (YILDIZ.test(soru) || YILDIZ.test(soru.toLocaleLowerCase("tr")) || YILDIZ_K.test(k) ||
      (gecmis && TAKIP_K.test(k) && !KESIN_DISI_K.test(k))) return null;
    const selam = SELAM.test(soru) || SELAM.test(soru.toLocaleLowerCase("tr")) || SELAM_K.test(k);
    return K.CEVAP[d][selam ? "selam" : "disi"];
  }

  // ------------------------------------------------------------------ kart (data/narrate_batch.js + lm/sohbet_verisi.py)
  const r = (x, n) => (x == null || !isFinite(x) ? undefined : +Number(x).toPrecision(n));
  const KEEP = ["name", "desig", "con", "hip", "gaia", "v", "bv", "g", "bprp", "plx", "eplx", "sp", "teff", "logg", "mh",
    "rad", "teff_s", "logg_s", "mh_s", "fem", "alpha", "ca", "mg", "si", "ti", "rv", "ruwe", "lumf", "mass", "age", "var"];

  /** Modelin eğitimde gördüğü olgular: yıldızın ölçülen alanları + Draugr'un türettikleri (narrate_batch.js facts)
   *  + kart zenginleştirmesi (lm/zengin.py ek_alanlar). gezegenler: gezegenDizini() sonucu. */
  function facts(s, d, gezegenler = null) {
    const f = {};
    // Takımyıldızı yazmayan Gaia yıldızları: eğitimde kaynak kimliğindeki konumdan, burada doğrudan konumdan
    const con = s.con || (global.LichTakimyildiz ? global.LichTakimyildiz.takimyildiz(s.ra, s.dec) : null);
    for (const k of KEEP) {
      const v = k === "con" ? con : s[k];
      if (v != null && v !== "") f[k] = v;
    }
    if (s._spec_skip) f.spec_dropped = s._spec_skip.why;
    const dv = {
      dist_pc: r(d.dist_pc, 4), dist_ly: r(d.dist_ly, 4), dist_err_pct: r(d.dist_err_pct, 3), dist_uncertain: d.dist_uncertain || undefined,
      absmag: r(d.absmag, 4), lum_v_sun: r(d.lum_sun, 4), teff: r(d.teff, 5),
      teff_from_colour: (d.teff_est && !d.teff_sp) || undefined, teff_from_sp: d.teff_sp || undefined,
      cls: d.cls || undefined, cls_from_teff: d.cls_est || undefined, lum_class: d.lum ? d.lum.code : undefined,
      lum_class_from_logg: d.lum && d.lum.logg ? true : undefined, mh: r(d.mh, 3), X: r(d.X, 3), Y: r(d.Y, 3), Z: r(d.Z, 3),
    };
    f.derived = Object.fromEntries(Object.entries(dv).filter(([, v]) => v !== undefined));
    // Poltergeist tahmini (web/js/poltergeist.js; Draugr lm/tahmin_kartlari.py ile aynı biçim), eğitimdeki gibi en sonda
    if (s.pg) f.pg = { ...s.pg };
    return ekAlanlar(f, gezegenler);
  }

  // ------------------------------------------------------------------ kart zenginleştirme (lm/zengin.py)
  const VOYAGER_KM_S = 17, YIL_S = 3.156e7, ISIK_YILI_KM = 9.4607e12;
  const anlamli = (x, n = 2) => (!x ? x : pyRound(x, n - 1 - Math.floor(Math.log10(Math.abs(x)))));

  function sonKodu(m, sp, cls, lum) {
    if (m) return m < 0.5 ? "kc" : m < 8 ? "bc" : m < 25 ? "ny" : "kd";
    sp = (sp || "").trim(); lum = lum || "";
    if (sp.startsWith("O") || ["B0", "B1", "B2"].some((x) => sp.startsWith(x)) ||
      ((lum.startsWith("I") || lum.startsWith("0")) && !["II", "III", "IV"].includes(lum))) return "ny";
    if (cls === "M" && lum === "V") return "kc";
    if (["A", "F", "G", "K", "M", "B"].includes(cls)) return "bc";
    return null;
  }

  /** Kartta doğrudan yazmayan ama karttan kesin çıkan bilgiler: kütle (log g'den), yarıçap (L ve T'den), içine kaç
   *  Dünya sığar, paralaks yoksa kaba uzaklık, Voyager 1 ile yolculuk, yıldızın sonu, bilinen gezegenleri. */
  function ekAlanlar(f, gezegenler) {
    const d = f.derived || (f.derived = {});
    const pg = f.pg || {};
    const logg = f.logg_s || f.logg || pg.logg;
    if (!f.mass && f.rad && logg) {
      const m = 10 ** (logg - 4.438) * f.rad ** 2;
      if (m >= 0.08 && m <= 150) d.m_logg = anlamli(m);
    }
    const t = d.teff;
    if (!f.rad && t) {
      const L = f.lumf || (t > 4500 && t < 7500 ? d.lum_v_sun : null);
      if (L) d.r_lt = anlamli(Math.sqrt(L) * (5772 / t) ** 2);
    }
    const R = f.rad || d.r_lt;
    if (R) d.dunya_sigar = anlamli(1.295e6 * R ** 3); // (R / R_Dünya)³, R_Güneş = 109 R_Dünya
    if (!d.dist_ly && f.g != null) { // ışınım gücü ve G parlaklığından kaba uzaklık (toz ihmal)
      let L = f.lumf;
      if (!L && f.rad && t) L = f.rad ** 2 * (t / 5772) ** 4;
      if (L && L > 0) {
        const Mbol = 4.74 - 2.5 * Math.log10(L);
        d.dist_fot_ly = anlamli(10 ** ((f.g - Mbol + 5) / 5) * 3.2616);
        d.L_fot = anlamli(L, 3);
      }
    }
    if (d.dist_ly) d.yolculuk_yil = anlamli((d.dist_ly * ISIK_YILI_KM) / (VOYAGER_KM_S * YIL_S));
    const son = sonKodu(f.mass || d.m_logg, f.sp, d.cls, d.lum_class);
    if (son) d.son = son;
    if (gezegenler) {
      let g = null;
      for (const a of [f.hip ? `hip:${f.hip}` : null, f.gaia ? `gaia:${f.gaia}` : null,
        f.name ? `ad:${f.name.toLowerCase()}` : null, f.desig ? `ad:${f.desig.toLowerCase()}` : null]) {
        if (a && a in gezegenler.anahtar) { g = gezegenler.kayit[gezegenler.anahtar[a]]; break; }
      }
      d.gezegen = g || 0;
    }
    return f;
  }

  let gezegenSozu = null;
  /** Açık Ötegezegen Kataloğu'ndan bilinen gezegenli yıldızlar (data/gezegenler.json); yalnızca Draugr'la bir kez. */
  function gezegenDizini() {
    if (!gezegenSozu) {
      gezegenSozu = fetch(GEZEGEN_URL).then((y) => { if (!y.ok) throw new Error(`${GEZEGEN_URL}: ${y.status}`); return y.json(); })
        .catch((e) => { gezegenSozu = null; throw e; });
    }
    return gezegenSozu;
  }

  let derinSozu = null;
  /** Derin gök ya da kompakt cismin kartı ("dso:M031", "cmp:PSR B0531+21"); eğitimdekiyle aynı dize, yoksa null.
   *  Kartlar (data/draugr_derin.json) ilk derin gök kartında bir kez iner. */
  async function derinKart(id) {
    if (!derinSozu) {
      derinSozu = fetch(DERIN_URL).then((y) => { if (!y.ok) throw new Error(`${DERIN_URL}: ${y.status}`); return y.json(); })
        .catch((e) => { derinSozu = null; throw e; });
    }
    return (await derinSozu).kart[id] || null;
  }

  /** Sohbetin kartı: modelin girdisi olan dize. */
  async function kart(s, d) {
    return kartGirdisi(facts(s, d, await gezegenDizini()));
  }

  // Python'un round(x, n)'i: tam ortadaki değerde çifte yuvarlar (toPrecision yukarı yuvarlar)
  function pyRound(x, n) {
    let s = n >= 0 ? x.toFixed(Math.min(n, 100)) : String(Math.round(x / 10 ** -n) * 10 ** -n);
    if (n >= 0 && n <= 20) {
      const step = 10 ** -n;
      const lo = Math.floor(x / step), frac = x / step - lo;
      if (frac === 0.5 && Number.isFinite(lo) && isTie(x, n)) s = ((lo % 2 === 0 ? lo : lo + 1) * step).toFixed(n);
    }
    return parseFloat(s);
  }
  // x ondalıkta tam olarak iki n-basamaklı sayının ortası mı? (ikilik gösterimde kesin)
  function isTie(x, n) {
    const ex = exactDecimal(x);
    const [, frac = ""] = ex.split(".");
    return frac.length === n + 1 && frac.endsWith("5");
  }
  // double'ın kesin ondalık açılımı (ikilik kesir her zaman sonlu ondalıktır)
  function exactDecimal(x) {
    const neg = x < 0; x = Math.abs(x);
    let e = 0;
    while (!Number.isInteger(x) && e < 1100) { x *= 2; e++; }
    let N = BigInt(x);
    if (e === 0) return (neg ? "-" : "") + N.toString();
    N *= 5n ** BigInt(e); // x/2^e = N·5^e/10^e
    let str = N.toString().padStart(e + 1, "0");
    str = `${str.slice(0, -e)}.${str.slice(-e)}`.replace(/0+$/, "").replace(/\.$/, "");
    return (neg ? "-" : "") + str;
  }

  /** Python'un float repr'i (json.dumps böyle yazar). */
  function pyFloat(x) {
    if (!isFinite(x)) return x > 0 ? "Infinity" : x < 0 ? "-Infinity" : "NaN";
    if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
    const [mant, ex] = x.toExponential().split("e");
    const e = +ex;
    if (e < -4 || e >= 16) {
      const m = mant.includes(".") ? mant : mant + ".0";
      return `${m.replace(/\.0$/, "")}e${e < 0 ? "-" : "+"}${String(Math.abs(e)).padStart(2, "0")}`;
    }
    const s = String(x);
    return s.includes(".") || s.includes("e") ? s : s + ".0";
  }

  /** lm/sohbet_verisi.py kart_girdisi: "origin" atılır, ondalıklar 4 anlamlı basamağa iner, kısa JSON. */
  function kartGirdisi(f) {
    const yaz = (v) => {
      if (v === null || v === undefined) return "null";
      if (typeof v === "boolean") return v ? "true" : "false";
      if (typeof v === "string") return JSON.stringify(v);
      if (typeof v === "number") {
        if (Number.isInteger(v)) return String(v); // JSON'da tam sayı → Python int, olduğu gibi kalır
        const rr = pyRound(v, 3 - Math.floor(Math.log10(Math.abs(v))));
        if (Number.isInteger(rr) && Math.abs(rr) >= 1000) return String(rr);
        return pyFloat(rr);
      }
      if (Array.isArray(v)) return `[${v.map(yaz).join(",")}]`;
      return `{${Object.entries(v).filter(([k]) => k !== "origin").map(([k, x]) => `${JSON.stringify(k)}:${yaz(x)}`).join(",")}}`;
    };
    return yaz(f);
  }

  // ------------------------------------------------------------------ indirme ve önbellek
  /** Eski model sürümlerinin önbelleğini sil: kullanıcının diskinde iki model birden durmasın. */
  async function eskiOnbellekleriSil() {
    try {
      for (const ad of await caches.keys()) if (ad.startsWith("lichspec-draugr-") && ad !== CACHE) await caches.delete(ad);
    } catch (e) { /* önbellek yoksa önemsiz */ }
  }
  async function getir(url, onProgress, etiket) {
    let cache = null;
    try { cache = await caches.open(CACHE); } catch (e) { cache = null; }
    eskiOnbellekleriSil();
    if (cache) {
      const hit = await cache.match(url);
      if (hit) return new Uint8Array(await hit.arrayBuffer());
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${etiket}: HTTP ${res.status}`);
    const total = +(res.headers.get("content-length") || 0);
    let buf;
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader(), parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        onProgress && onProgress(got, total);
      }
      buf = new Uint8Array(got);
      let o = 0;
      for (const p of parts) { buf.set(p, o); o += p.length; }
    } else buf = new Uint8Array(await res.arrayBuffer());
    if (cache) {
      try { await cache.put(url, new Response(buf, { headers: { "content-type": "application/octet-stream" } })); } catch (e) { /* yer yoksa önbelleksiz devam */ }
    }
    return buf;
  }

  /** Model daha önce indirilip saklandı mı? (düğme yerine doğrudan soru kutusu göstermek için) */
  async function indirildi() {
    try {
      const cache = await caches.open(CACHE);
      return !!(await cache.match(MODEL_URL)) && !!(await cache.match(VOCAB_URL));
    } catch (e) { return false; }
  }

  // ------------------------------------------------------------------ model
  let hazir = null;

  /** Modeli ve sözlüğü yükle (bir kez). onProgress(indirilen, toplam) indirme sırasında çağrılır. */
  function yukle(onProgress) {
    if (hazir) return hazir;
    hazir = (async () => {
      const ort = await global.LichPhobetor.runtime();
      const [model, sozluk] = await Promise.all([
        getir(MODEL_URL, onProgress, "Draugr modeli"),
        getir(VOCAB_URL, null, "Draugr sözlüğü"),
      ]);
      const sozlukJson = JSON.parse(new TextDecoder().decode(sozluk));
      const sp = new Parcalayici(sozlukJson);
      const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
      // Bağlam uzunluğu modelle gelir (onnx_aktar.py sözlüğe yazar); eski sözlükte yoksa 1024.
      return { ort, sp, session, blok: sozlukJson.blok || 1024, son: sp.ozel.find(([p]) => p === SON)[1] };
    })();
    hazir.catch(() => { hazir = null; });
    return hazir;
  }

  function onek(sp, kart, gecmis, soru) {
    let ids = sp.encode(`${KART}${kart}\n`);
    for (const [q, c] of gecmis) ids = ids.concat(sp.encode(`${SORU}${q}\n${CEVAP}`), sp.encode(`${c}${SON}`), sp.encode("\n"));
    return ids.concat(sp.encode(`${SORU}${soru}\n${CEVAP}`));
  }

  function ornekle(logit, sicaklik) {
    let en = 0;
    for (let i = 1; i < logit.length; i++) if (logit[i] > logit[en]) en = i;
    if (sicaklik <= 0) return en;
    const idx = Array.from(logit.keys()).sort((a, b) => logit[b] - logit[a]).slice(0, TOP_K);
    const p = idx.map((i) => Math.exp((logit[i] - logit[en]) / sicaklik));
    let u = Math.random() * p.reduce((a, b) => a + b, 0);
    for (let k = 0; k < idx.length; k++) { u -= p[k]; if (u <= 0) return idx[k]; }
    return idx[idx.length - 1];
  }

  // session.run çözülürken olay döngüsüne dönülmüyor: her parçadan sonra sayfaya nefes aldır (tıklama, çizim)
  const nefes = () => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = () => res(); c.port2.postMessage(0); });

  async function uret(m, ids, sicaklik, iptal) {
    const { ort, session, sp, son } = m;
    const n_en = Math.min(SINIR, m.blok - ids.length);
    let bitti = false;
    let k = new ort.Tensor("float32", new Float32Array(0), [KATMAN, 1, BAS, 0, BAS_BOYU]);
    let v = k;
    let girdi = ids;
    const out = [];
    for (let n = 0; n < n_en; n++) {
      await nefes();
      if (iptal && iptal()) break;
      const sonuc = await session.run({
        ids: new ort.Tensor("int64", BigInt64Array.from(girdi.map(BigInt)), [1, girdi.length]),
        gecmis_k: k, gecmis_v: v,
      });
      k = sonuc.k; v = sonuc.v;
      const t = ornekle(sonuc.logit.data, sicaklik);
      if (t === son) { bitti = true; break; }
      out.push(t);
      girdi = [t];
    }
    return { metin: sp.decode(out).trim(), bitti };
  }

  /**
   * Bir soruyu cevapla. kart: kartGirdisi() dizesi; gecmis: [[soru, cevap], …] (bu yıldızla önceki sohbet).
   * siteDili: sorunun dili anlaşılmazsa ("Hello") cevabın dili. onDeneme(i): i. deneme başlarken.
   * Döner: { cevap, dogrulandi, deneme } (iptal edildiyse null).
   */
  async function cevapla(kart, soru, gecmis = [], { iptal, siteDili = "tr", onDeneme, anlatim = null } = {}) {
    const f = JSON.parse(kart);
    const d = dil(soru, siteDili);
    const ad = niyet(soru);
    const hazirCevap = ad ? null : konuDisi(soru, siteDili, gecmis.length > 0);
    if (hazirCevap) return { cevap: hazirCevap, dogrulandi: true, deneme: 0 };
    // Niyeti açık soru: cevabı kod verir ya da kartın doğrulanmış şablon anlatımındaki ilgili cümle (model çalışmaz)
    const dogrudan = (ad ? kodCevap(ad, f, d, soru) : null) || ilgiliCumleler(ad, anlatim, f);
    if (dogrudan && !checkNumbers(dogrudan, f).length) return { cevap: dogrudan, dogrulandi: true, deneme: 0, kod: true };
    const m = await yukle();
    // yıldız kartı (gök cismi ya da Phobetor kartı değil): konusu açık soru eğitimdeki biçimiyle sorulur
    const yildiz = !("kind" in f) && !("kaynak" in f);
    const mq = ad ? kalipSoru(ad, d) : kanonikSoru(soru, siteDili, yildiz);
    let g = gecmis.slice();
    let ids = onek(m.sp, kart, g, mq);
    while (ids.length + YENI > m.blok && g.length) { g = g.slice(1); ids = onek(m.sp, kart, g, mq); }
    if (ids.length + YENI > m.blok) ids = ids.slice(ids.length + YENI - m.blok);
    for (let i = 0; i < DENEME; i++) {
      onDeneme && onDeneme(i + 1);
      const u = await uret(m, ids, i === 0 ? 0 : 0.7, iptal);
      if (iptal && iptal()) return null;
      const c = ozetDuzelt(u.metin, f);
      if (u.bitti && c && !checkNumbers(c, f).length && !sorunlar(c, soru, f, siteDili).length && !(yildiz && konuSorunlari(c, soru).length)
          && konuyaUygun(ad, c) && !dokumMu(c, soru)) return { cevap: c, dogrulandi: true, deneme: i + 1 };
    }
    const yedek = ilgiliCumleler(ad, anlatim);
    if (yedek && !checkNumbers(yedek, f).length) return { cevap: yedek, dogrulandi: true, deneme: DENEME, kod: true };
    return {
      cevap: d === "tr" ? "Bu soruya kartla doğrulanmış bir cevap üretemedim." : "I couldn't produce an answer that the card supports.",
      dogrulandi: false, deneme: DENEME,
    };
  }

  global.LichDraugrLM = {
    yukle, indirildi, cevapla, facts, ekAlanlar, kart, derinKart, gezegenDizini, kartGirdisi, konuDisi, checkNumbers, sorunlar, ozetDuzelt, dil, Parcalayici,
    soruKonusu, konuSorunlari, kanonikSoru, niyet, kalipSoru, konuyaUygun, dokumMu, fazladan, ilgiliCumleler, kodCevap,
    MODEL_URL, BOYUT_MB, get yuklendi() { return !!hazir; },
  };
})(typeof window !== "undefined" ? window : globalThis);
