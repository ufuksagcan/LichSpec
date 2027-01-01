# LichSpec Gökyüzü (prototip)

Tüm gökyüzünü gezip bir yıldıza tıklayınca o yıldızın ölçülmüş verilerini, Poltergeist'in tayftan kimya tahminini ve Draugr anlatımını gösteren site. Gece fotoğrafı yükleyince Phobetor içindeki yıldızları tarayıcıda bulur, yıldız deseni gökyüzüyle eşleştirilir ve fotoğraftaki yıldızlar ile takımyıldızlar adlarıyla işaretlenir.

## Çalıştırma

```bash
pip install -r server/requirements.txt
python server/app.py          # http://localhost:8000
```

JPG/PNG fotoğraflar ve WCS başlıklı FITS dosyaları anahtarsız, tarayıcıda çözülür. Sunucu modunda tarayıcıdaki
eşleştirme bir fotoğrafı çözemezse isteğe bağlı olarak Astrometry.net API'si denenir; bunun için (ücretsiz) anahtar:

```bash
export ASTROMETRY_API_KEY=...   # nova.astrometry.net → giriş yap → "API" sayfası
```

## Yayınlamak (sunucusuz)

Site statik dosyalardan ibarettir (`web/`), sunucu olmadan da tam çalışır:

- **Netlify** (repo gizli kalabilir): app.netlify.com → *Add new site* → *Import an existing project* → GitHub → `LichSpec`. Ayarlar repodaki `netlify.toml` dosyasından gelir (yayın klasörü `web`).
- **GitHub Pages** (açık repo ya da GitHub Pro): *Settings → Pages → Source: GitHub Actions*. `main`'e her gönderimde `.github/workflows/pages.yml` siteyi yayınlar.

Statik çalışırken Gaia DR3 verisi tarayıcıdan doğrudan CDS'ten gelir: CDS'nin Gaia DR3 HiPS kataloğuna ulaşılabiliyorsa gökyüzü katmanı oradan (karolar, her ölçekte hızlı), ulaşılamıyorsa VizieR'in bir yansısından (CDS, Harvard CfA ya da IDIA; açılışta hangisi önce cevap verirse) görünen alanın en parlak 3.000 yıldızı sorgulanır. VizieR'de bu sorgu dairedeki bütün yıldızları taradığından yavaştır, bu yüzden o yolda alan galaktik enleme göre sınırlanır (Samanyolu düzleminde daha çok yakınlaşmak gerekir). FITS ve JPG/PNG dosyaları tarayıcıda çözülür (aşağıda). `python server/app.py` ile açıldığında site bunu algılar ve Gaia sorgularını kendi sunucusu üzerinden yapar (ESA → Heidelberg yansısı geçişiyle); tarayıcıdaki eşleştirme bir fotoğrafı çözemezse Astrometry.net API'sini dener.

`.github/workflows/site-check.yml` her değişiklikte önce veri servislerini yoklar (`tools/probe_services.py`: her VizieR yansısı için DNS, CORS, süre; Gaia sütun adları; alan sorgusunun süresi ve doğru sıralanıp sıralanmadığı), sonra siteyi gerçek internette statik olarak açıp gökyüzü, Gaia katmanı, yıldız kartı ve FITS çözümünü dener. Ardından `tools/photo_check.js` yapay test fotoğraflarını ve Wikimedia Commons'taki serbest lisanslı gerçek gece fotoğraflarını (yalnızca test sırasında indirilir, depoya girmez) siteye bir ziyaretçi gibi yükleyip Phobetor'un yıldız bulmasını ve fotoğrafın gökyüzünde doğru yere oturmasını denetler.

## Nasıl çalışıyor

| Parça | Ne yapar | Veri |
|---|---|---|
| Gökyüzü | Aladin Lite v3, HiPS karolarını akıtır; tüm gökyüzü siteye gömülmez, yalnızca ekrandaki karolar indirilir. Tek görünüm: gökyüzüne yerden, bir fotoğraf makinesinin vizöründen bakar gibi bakılır (gnomonik izdüşüm: düz çizgiler düz kalır, ufuk her zaman düz bir çizgi; görüş alanı en çok 120°). Geniş bakışta Mellinger'in tüm gökyüzü fotoğrafı, yakınlaştıkça (36° → 22°) DSS2 yavaşça üstüne biner, 1,6°'nin altında daha yeni ve daha derin Pan-STARRS1 (güney Samanyolu'nda DECaPS2) gelir; büyük bulutsu ve galaksilerde DSS2 kalır | Mellinger, DSS2, Pan-STARRS1, DECaPS2 |
| Ufuk ve takımyıldızlar | Gözlemcinin yerine ve saatine göre yer, ufuk çizgisi, yönler (K, D, G, B); yukarısı hep başucu. Konum açılışta saat diliminden (İstanbul vb.), "Konumum" düğmesiyle tarayıcıdan alınır. Takımyıldız çizgileri ve adları (İngilizcede IAU'nun Latince adları). Yıldız kartı yıldızın şu an ufkun kaç derece üstünde ve hangi yönde olduğunu yazar. Sürükleyince bakış baş çevirir gibi yükseklik ve yönde döner, başucunda ve ayakucunda görüntü ters dönmez. Yer yarı saydamdır (varsayılan %30): ufkun altındaki gökyüzü de görünür; üstteki "Yer" ayarı saydamdan opağa ayarlar (telefonda Katmanlar menüsünde). Şu an ufkun altında olan bir yıldız aranınca yer kapanmaz, yıldız yerin içinden görünür; kartı kaç derece altta olduğunu ve bulunulan enlemden hiç doğmuyorsa bunu yazar | `web/js/sky.js`, `web/data/constellations.json` |
| Parlak yıldız modeli | 15.504 yıldız haritada tıklanabilir, çevrimdışı: V 7'den parlak bütün Hipparcos yıldızları ve bilinen sönük yıldızlar (Proxima Centauri, Barnard Yıldızı, Wolf 359, TRAPPIST-1, Teegarden Yıldızı, UY Scuti …) | `web/data/bright_stars.json`; site bunu ikiye bölünmüş indirir: önce konum ve adlar (`stars_core.json`), sonra kart ayrıntıları (`stars_detail.json`, `tools/split_star_catalog.py`) |
| 3B yıldız modeli | Seçilen yıldız haritada nokta kalır; kullanıcı yakınlaştırınca (10°'nin altında belirir, 3°'de tamamlanır; bakış zaten yakınsa bulunduğu yerden iki kat yakınlaştırınca) nokta solar, yerini dönen bir 3B model alır. Model kendiliğinden belirmez, ekrandaki boyu değişmez. Kütüphanesiz WebGL2; WebGL2 yoksa nokta kalır, yavaş cihazda çözünürlük kendiliğinden düşer, hareketi azaltma ayarı açıksa model donuk durur. Görünüş karttaki veriden gelir: renk ve kenar kararması sıcaklıktan, granül boyu log g'den (ölçülmemişse yarıçap ya da ışınım sınıfından), lekeler yalnız K ve M sınıfında, hale ve gaz ışınım gücünden; pulsarda ışınlar manyetik kutuplardan çıkar ve yıldızla döner, hızı dönme döneminden (10 saniyeden hızlıysa yavaşlatılmış), gücü manyetik alandan. Yıldızların dönme hızı kartta olmadığından temsilidir (dev yavaş, cüce hızlı). Desen yıldızın kimliğinden tohumlanır, her açılışta aynıdır. Boyut ölçekli değildir. Sıcaklığı hiçbir yoldan bilinmeyen yıldızda model çizilmez. 6°'nin altında haritadaki noktalar da büyür (en çok 3 kat); sönük Gaia yıldızları daha yakında büyümeye başlar | `web/js/star3d.js` |
| Arama | Yıldız ve takımyıldız adları çevrimdışı aranır: özel ad, Türkçe ad (Kutup Yıldızı, Demirkazık, Avcı), Bayer adı Yunan harfiyle ya da okunuşuyla (α Cen, Alfa Erboğa, alf Ori), Flamsteed numarası, HIP, HD, Gliese, Gaia DR3 kimliği, koordinat. Sözcük başına 1–2 harflik yazım hatası kabul edilir ("proxima centuri", "betelguese"). Ufkun altındaki bir yıldız seçilince yer gizlenir ve bu kartta yazılır | `web/js/search.js` |
| Derin gök | 17.667 cisim kendi simgesiyle ve gerçek boyuyla çizilir (galaksiler eğikliğiyle elips): OpenNGC'nin bütün NGC ve IC cisimleri ve eki (galaksiler, bulutsular, açık ve küresel kümeler, Macellan Bulutları), Samanyolu süpernova kalıntıları (Green 2019), Barnard karanlık bulutsuları, Sharpless HII bölgeleri, güncel ATNF Pulsar Kataloğu'nun (2.9.0) 4.503 pulsarı, McGill magnetarları, BlackCAT ve WATCHDOG kara delikleri ve makaleleriyle ünlüler (Sgr A*, M87*, Kuğu X-1, Gaia BH1–3, GW170817 …). Uzaktan yalnızca ünlüler görünür, yakınlaştıkça sönükler gelir. Tıklanınca kart: uzaklık, boy, yaş, üye yıldız sayısı, kütle, metal bolluğu, dönme dönemi, manyetik alan, yörünge … her değerin kaynağıyla; hesaplananlar "hesaplandı" diye işaretli. Messier, NGC, IC, Caldwell, Barnard, Sharpless numarasıyla ve Türkçe adıyla aranır. Çözülen fotoğraftaki derin gök cisimleri fotoğrafın üstüne çizilir ve listelenir. Telefonda "Derin gök" düğmesi Katmanlar menüsündedir | `web/js/deepsky.js`, `web/data/deep_sky.json`, `web/data/compact.json` |
| Kayıtlı tüm yıldızlar | 2,5°'nin altına yakınlaşınca görünen alandaki Gaia DR3 yıldızları (en parlak 3.000) akar; yakınlaştıkça daha sönükleri gelir. Böylece Gaia'nın 1,8 milyar yıldızının hepsine ulaşılır. Tıklanan yıldızın kartı, ölçülmüş tüm parametrelerinden (Teff, log g, [M/H], element oranları, FLAME kütle/yaş/ışınım gücü, dikine hız) otomatik oluşur | `web/js/data.js` (VizieR ya da `GET /api/gaia/field`, `GET /api/gaia/source/<id>`) |
| Gaia DR4 (canlı) | Kart açılınca yıldızın DR4 kimliği bulunur ve ölçümleri ESA arşivinden o anda sorulur: özet, element bollukları, yıldızla sorulabilen 96 tablonun bütün sütunları, her gözlem anının dosyaları. ESA tarayıcıya izin vermediği için `server/app.py` ya da Netlify gerekir (`/gaia-tap`); GitHub Pages'te ve ESA cevap vermeyince GAVO'nun tarayıcıya açık kısa DR4 tablosu (`gaia.dr4lite`) gösterilir | `js/gaia4.js`, `data/gaia_dr4.json` |
| Gaia yansıları | ESA arşivi kapalıysa (ör. DR4 hazırlığı) Heidelberg ARI yansısına otomatik geçilir; sıra `GAIA_TAP_MIRRORS` ile değişir | `server/app.py` |
| Fotoğraf → yıldız | JPG/PNG gece fotoğrafı: Phobetor yıldızları tarayıcıda bulur, yıldız deseni parlak yıldız kataloğuyla eşleştirilir (kör astrometri), fotoğrafın üstüne yıldız adları, takımyıldız çizgileri ve adları çizilir. FITS WCS tarayıcıda çözülür (TAN/SIN, CD/PC/CROTA; astropy ile birebir doğrulandı), ardından parlak katalog + Gaia DR3 eşleştirme | `web/js/phobetor.js`, `web/js/solve.js`, `web/js/fits.js`, `web/models/phobetor_euclid.onnx` |
| Draugr (şablon) | Yalnızca kartta bulunan ölçülmüş alanlardan Türkçe ya da İngilizce anlatım; olmayan veri hakkında cümle kurmaz | `web/js/draugr.js` |
| Draugr'a sor (dil modeli) | Yıldız kartında sohbet: Draugr v0.1 (42 milyon parametre, sıfırdan eğitildi) soruyu kartın ölçümleriyle Türkçe ya da İngilizce cevaplar. Model yalnızca "Draugr'u indir" düğmesine basılınca iner (43 MB, int8 ONNX) ve tarayıcının önbelleğinde kalır; onnxruntime-web ile tarayıcıda çalışır, soru hiçbir yere gitmez. Selam ve yıldızla ilgisiz sorulara model çalışmadan hazır cevap verilir. Her cevap Draugr reposundaki `verify.py` ve `denetim.py` denetiminin JavaScript karşılığından geçer (kartta olmayan sayı ya da konu, dil karışması, yarım parantez); geçmezse yeniden yazılır, 4 denemede de geçmezse "doğrulanmış bir cevap üretemedim" denir. Sözlük ve denetimler Python'la 8 bin metin ve 9,6 bin cevapta birebir aynı sonucu veriyor | `web/js/draugr_lm.js`, `web/models/draugr.onnx`, `web/models/draugr_sozluk.json` (Draugr reposu: `lm/onnx_aktar.py`) |
| Dil | Site Türkçe ve İngilizcedir: tarayıcının dili Türkçeyse Türkçe, değilse İngilizce açılır. Üst çubuktaki EN/TR düğmesi (telefonda Katmanlar menüsünde "English" / "Türkçe") dili değiştirir ve seçimi saklar; `?lang=tr` ya da `?lang=en` ile bağlantı verilebilir. Menüler, kartlar, Draugr'un anlatımları, fotoğraf ekranı ve hata mesajları iki dilde yazılıdır (kodda `L("Türkçe", "English")`, sayfadaki sabit metinlerde `data-i18n`). Arama iki dildeki adları da bulur | `web/js/i18n.js` |
| Poltergeist (model) | Yıldızın Gaia DR3 XP tayfı (400–800 nm, 41 nokta) GAVO Data Center'dan (`dc.g-vo.org`, tarayıcıya açık; ESA arşivi kapalı) alınır, Poltergeist lite tarayıcıda çalışır (2 MB ONNX, onnxruntime-web): Teff, log g, [Fe/H] ve 20 element oranı, her biri modelin kendi belirsizliğiyle; küçük bir tayf çizimi de gösterilir. Lite, Poltergeist v1'in (343 noktalık tayf) tahminlerini ve belirsizliklerini 41 noktadan yeniden üretmeyi öğrenmiş küçük bir ağ: görülmemiş gök bölgesinde v1'den sapması Teff 45 K, log g 0,08, [Fe/H] 0,09 dex. GAVO tayfı eğitimdeki GaiaXPy tayfıyla %0,3 içinde aynı. Sonuç kartın `pg` alanına Draugr'ın beklediği biçimde yazılır (Draugr reposu `lm/tahmin_kartlari.py`). Tayfı eğitim yıldızlarına (FGK, 3.800–7.200 K, az tozlu) benzemeyen yıldızlarda değerler soluk gösterilir ve Draugr'a verilmez. XP tayfı olmayan yıldızlarda (G ≳ 17,6 ya da çok parlak) neden yazılır. Kartın kalanı: Gaia [M/H] → kütlece H/He/metal oranı; tayf sınıfından beklenen çizgiler (açıkça "ölçülmedi" etiketli) | `web/js/poltergeist.js`, `web/models/poltergeist_lite.onnx` + `.json` (Poltergeist reposu: `lite/`) |

## Fotoğraftan yıldız bulma: Phobetor tarayıcıda

Gece fotoğrafı (telefon ya da fotoğraf makinesi, JPG/PNG) yüklenince her şey ziyaretçinin tarayıcısında olur: fotoğraf hiçbir sunucuya gitmez, ücretli ya da anahtarlı bir servis yoktur.

1. **Phobetor yıldızları bulur.** Euclid Q1 görüntüleriyle eğitilen model (`en_iyi.pt`, 4,7 milyon parametre, Euclid test bölümünde kesinlik 0,90, duyarlılık 0,76) `tools/export_phobetor_onnx.py` ile ONNX'e çevrildi: `web/models/phobetor_euclid.onnx`, 9,4 MB, ağırlıklar float16, hesap float32. Çeviri, numpy ile ayrıca yazılmış bir ileri geçişle karşılaştırıldı (fark < 3·10⁻⁷). Tarayıcıda [onnxruntime-web](https://onnxruntime.ai/) 1.31.1 ile, varsa WebGPU'da, yoksa WebAssembly'de çalışır (`web/js/phobetor.js`). Fotoğraf uzun kenarı 1280 (WebGPU) ya da 800 piksel (WebAssembly) olacak şekilde küçültülür, sRGB'den doğrusal parlaklığa çevrilir, gökyüzü arka planı ve gürültüsü 32 piksellik hücrelerde ölçülür ve model eğitimdeki normalizasyonla (asinh(S/N / 3)) beslenir; Euclid'in dört bandına aynı parlaklık verilir. Çekirdeği 255'te kırpılmış (doymuş) çok parlak yıldızlar ayrıca ölçülür: Phobetor Euclid görüntülerinde böyle yıldız görmediği için bunları ya hiç bulmuyor ya da halesini birkaç parça sanıyor. Konum olarak kırpılmış çekirdeğin ağırlık merkezi, parlaklık olarak geniş bir açıklıktaki toplam ışık alınır, aynı yıldızın hale parçaları silinir.
2. **Yıldız deseni gökyüzüyle eşleştirilir** (`web/js/solve.js`, sayfa donmasın diye ayrı bir iş parçacığında). Odak uzaklığı bilinmediği için olası görüş açıları (6°–130°) sırayla denenir: önce EXIF'ten çıkan açı (35 mm karşılığı odak; bunu yazmayan fotoğraf makinelerinde odak uzaklığı ve sensör boyutu), EXIF yoksa telefonların ana kamerası (~67°). En parlak yıldızların açısal uzaklıklarından üçgenler kurulur, katalogda aynı üçgen aranır (ayna görüntüleri elenir) ve dördüncü bir yıldızın da tutması gerekir. Aday kamera yönü diğer parlak yıldızlarla denetlenir, sonra bütün görüntüyle doğrulanır: bu kadar eşleşmenin rastlantıyla çıkma olasılığı 10⁻⁹'dan büyükse çözüm reddedilir. Uçak ve uydu izleri, düz bir çizgi üstünde dizilen noktalar ve sıkışık ışık kümeleri üçgenlere alınmaz. Kabul edilen çözümde kamera yönü, odak, mercek bozulması ve optik merkez bütün eşleşen yıldızlara adım adım uydurulur. 45 saniyede çözüm bulunamazsa arama durur.
3. Fotoğrafın üstüne tanınan yıldızlar (en parlak 15'i adıyla), takımyıldız çizgileri ve Türkçe adları çizilir. Phobetor'un bulamadığı çok parlak yıldızlar (V ≤ 1,5; örneğin doymuş ya da bulutun, ağacın arkasında kalmış) çözümden hesaplanan yerlerinde kesikli halkayla gösterilir ve listede "yeri hesaplandı" diye yazar. Phobetor'un bulup katalogla eşleşmeyen noktaları (sönük yıldız, gezegen, uçak, lamba) küçük sarı halkayla gösterilir. Bir yıldıza tıklayınca gökyüzünde fotoğrafın kapladığı alan ve yıldızın kartı açılır.

### Ölçülen sonuçlar

Gerçekçi yapay telefon fotoğraflarıyla ölçüldü (`tools/make_test_photos.py`): parlak yıldız kataloğundan çizilirler; mercek, yıldız profili, gökyüzü parlaması ve eğimi, foton ve okuma gürültüsü, telefonun gürültü azaltması, sRGB tonu, JPEG sıkıştırması, bazılarında ön planda karanlık yer ve iz bırakan yıldızlar vardır. Yedincisi birleştirilmiş (stack) bir fotoğraf makinesi pozudur: V 5'ten parlak bütün yıldızların çekirdeği 255'te kırpılmıştır. Doğru cevap bilindiği için sonuç kesin ölçülebiliyor.

Phobetor, ilk altı fotoğrafta (1024 piksellik görüntüler, eşik 0,10; "görünür yıldız" = S/N > 7):

| Fotoğraf | Bulunan görünür yıldız | Tespitlerden yıldız olan |
|---|---|---|
| Avcı (Orion), karanlık gökyüzü, ana kamera | %90 | %100 |
| Büyükayı, şehir ışığı, ön planda yer | %50 (V < 3 olanların hepsi) | %91 |
| Boğa ve Ülker, 3x tele, dikey | %97 | %99 |
| Kuğu, ultra geniş açı (100°), mercek bozulması | %90 | %100 |
| Kraliçe, iz bırakan yıldızlar | %71 | %97 |
| Akrep, yoğun gürültü azaltma, JPEG | %56 | %72 |

- Euclid'de seçilen 0,63 eşiğiyle aynı fotoğraflarda görünür yıldızların yalnızca %5–24'ü bulunuyordu. Euclid görüntülerinde sönük kaynakların çoğu galaksi olduğundan model sönük noktalara "yıldız" demekten çekiniyor. Gece fotoğrafında galaksi neredeyse olmadığından eşik 0,10'a indirildi.
- Parlak yıldızların (V < 3) hepsini her fotoğrafta buldu; eşleştirme için gereken de bu.
- Karşılaştırma için klasik bir bulucu (Gauss süzgeci + 5σ tepe) daha çok sönük yıldız buluyor ama zor fotoğraflarda (şehir ışığı, yoğun gürültü azaltma) tespitlerinin yalnızca %12–18'i yıldız. Phobetor bu fotoğraflarda çok daha güvenilir.
- Telefon fotoğraflarıyla ince ayar (fine-tune) yapılırsa sönük yıldızlarda da iyileşmesi beklenir.

Eşleştirme: 7 yapay fotoğrafın 7'si çözüldü. Merkez hatası en fazla 0,03°, görüş açısı hatası %0,3'ün altında; eşleşen yıldızların %95–100'ü doğru yıldız. Süre: ana kamera açısında 0,1 saniyenin altında, tele ve ultra geniş açıda 0,5–1,5 saniye. Rastgele noktalardan oluşan 6 sahte "fotoğrafta" yanlış çözüm çıkmadı.

Tarayıcıda (WebAssembly, tek iş parçacığı, 800 piksel) Phobetor bir fotoğrafı 5–8 saniyede işliyor; WebGPU'lu cihazlarda çok daha hızlı. İlk kullanımda model (9,4 MB) ve onnxruntime-web (sıkıştırılmış yaklaşık 7 MB) bir kez iner.

### Gerçek fotoğraflar

`site-check` her çalışmada Wikimedia Commons'tan 11 serbest lisanslı gece fotoğrafı indirip siteye yükler (yalnızca test için; depoya girmez, lisansı ve yazarı sonuçla birlikte yazdırılır). Bunlarda yalnızca hangi takımyıldızın çekildiği bilinir; denetlenen, çözümün o takımyıldıza düşmesi ve kadrajdaki parlak yıldızların bulunup adlandırılmasıdır.

| Fotoğraf | Görüş alanı | Kadrajdaki V ≤ 3,5 yıldızlardan bulunan |
|---|---|---|
| Avcı, dar alan | 16° × 24° | 11 / 11 |
| Avcı, 40 mm objektif | 44° × 31° | 18 / 18 |
| Avcı, Büyük Kanyon | 36° × 25° | 12 / 13 |
| Avcı, dikey, geniş açı | 58° × 73° | 29 / 34 |
| Kraliçe (Cassiopeia) | 25° × 26° | 6 / 6 |
| Akrep, Bali | 68° × 53° | 35 / 46 |
| Akrep | 26° × 22° | 14 / 15 |
| Kuğu ve Samanyolu | 25° × 17° | 4 / 4 |
| Avcı, aynı alan yan yana iki kez, birinin üstünde çizilmiş çizgiler | – | çözülemedi |
| Avcı, evin üstünde (ön planda ev ışıkları) | – | çözülemedi |
| Büyükayı, ince bulut, ön planda sokak ve ev ışıkları | – | çözülemedi |

- 11 fotoğrafın 8'i çözüldü; bunlarda kadrajdaki V 3,5'ten parlak 147 yıldızın 129'u bulundu ve adlandırıldı. Kaçanların çoğu ufka çok yakın ya da ön planın arkasında.
- Çözülemeyen üçünden biri tek bir fotoğraf değil (aynı alanın yan yana iki kopyası). Diğer ikisinde ev ve sokak ışıkları yıldızlardan parlak: eşleştirme en parlak noktalardan başladığı için ışıklar üçgenlere giriyor ve 45 saniyelik süre doluyor. Kırpmanın etkisi Phobetor'un bu iki fotoğraftaki tespitleri üzerinde denendi: evli fotoğrafın ışıklı alt kısmı kesilince 1,3 saniyede çözüldü, bulutlu fotoğraf kesilince de çözülmedi.
- Tarayıcıda (WebAssembly) Phobetor fotoğraf başına 5–8 saniye, eşleştirme 0,1–2,5 saniye sürdü.

### Şehir ışığı altında: ufuk önbilgisi ve yıldızı elle gösterme

Işık kirliliğinde fotoğrafta 3–15 parlak yıldız kalır ve tespitlerin bir kısmı sahte olur. Üç şey eklendi:

- **Ufuk önbilgisi.** Fotoğrafın EXIF'inde çekim saati (ve varsa UTC farkı) ile GPS konumu varsa, önce yalnızca o an ufkun üstündeki gökyüzü aranır (GPS yoksa sitede seçili yer, pay daha geniş). EXIF'teki odak uzaklığının ±%15 çevresi ilk denenir.
- **Anlamlılık parlak yıldızlarla da hesaplanır.** Önceden rastlantı olasılığı görüntüdeki bütün katalog yıldızlarıyla (V ≤ 6,5) hesaplanıyordu; şehirde bu yıldızların çoğu görünmediği için 13 doğru eşleşme bile "rastlantı olabilir" sayılıp reddediliyordu. Şimdi en parlak (tespit sayısının iki katı kadar) katalog yıldızıyla da hesaplanır, ikisinden anlamlı olanı alınır (iki sınama olasılığı en çok iki katına çıkarır; eşik yine 10⁻⁹). Ayrıca yıldızların ortalama sapması 2,5 pikseli aşan ya da EXIF odağıyla çok çelişen çözümler reddedilir. Rastgele noktalardan oluşan 40 sahte "fotoğrafta" yanlış çözüm çıkmadı.
- **Yıldızı elle gösterme.** Desen yine eşleşmezse (1–2 yıldız görünüyorsa olanaksız) fotoğraftaki en parlak 8 nokta numaralanır; kullanıcı birine dokunup hangi yıldız olduğunu seçer. Liste çekim anında ufkun üstündeki parlak yıldızlardır (yönü ve yüksekliğiyle). Saat ve yer biliniyorsa tek yıldız yeter: telefonun dik tutulduğu (görüntünün yatay kenarı ufka paralel) varsayılır. İki yıldız işaretlenince varsayım gerekmez, odak da iki yıldız arasındaki açıdan bulunabilir (`LichSolve.pointing`). Sonuç "yaklaşık" diye yazılır.

Yapay şehir fotoğraflarıyla (`make_test_photos.py`, 5 alan × 3 ışık kirliliği düzeyi, İstanbul konumu ve EXIF'li): Phobetor en az ışık kirliliğinde kadrajdaki V < 3,5 yıldızların ancak üçte birini buluyor, diğer düzeylerde daha azını; asıl sınır bu. Yıldızların çoğu bulunduğunda (Avcı) fotoğraf 0,03° doğrulukla çözülüyor; hiçbir şehir fotoğrafı yanlış yere oturmuyor. Elle göstermede Kuğu fotoğrafında Vega ve Deneb işaretlenince merkez 0,04° doğru çıktı; yalnızca Vega işaretlenince (telefon dik varsayımıyla) birkaç derece.

## Arşiv görüntüsünde derin gök taraması

Bir galaksinin, bulutsunun ya da kümenin kartında "Çevresini arşiv görüntüsünde tara" düğmesi vardır (`web/js/arsiv.js`). Cismin çevresinin DSS2 kırmızı, mavi ve kızılötesi plak taramaları IRSA Finder Chart servisinden doğrudan tarayıcıya iner (FITS) ve Phobetor geniş alan modeli (`models/phobetor_genis.onnx`, OpenNGC etiketleriyle eğitildi) tarayıcıda çalışır. Model galaksi, açık küme, küresel küme, gezegenimsi bulutsu, salma ve yansıma bulutsusu, süpernova kalıntısı bulur; boyutunu ve basıklığını tahmin eder. Bulunanlar OpenNGC'deki cisimlerle karşılaştırılır: katalogdaki karşılığı ve türünün tutup tutmadığı, katalogda karşılığı olmayan tespitler ("aday ya da yanlış tespit") ve modelin kaçırdığı katalog cisimleri listelenir. Hiçbir sonuç kataloğa yazılmaz.

Görüntü eğitim verisiyle (`phobetor/data/genis_alan_dataset.py`) aynı hazırlanır: alan = 3,5 × büyük eksen (8′–60′), kuzey yukarı TAN ızgarası, ölçek max(1″, alan/768); bantlar iki doğrusal yeniden örneklenir. Hizalama FITS başlığındaki CD matrisiyle değil DSS plak çözümüyle (AMD polinomu) yapılır, çünkü astropy de onu kullanıyor (CD matrisi ondan 0,3 piksele kadar sapıyor). `tools/archive_check.js` siteyi gerçek tarayıcıda çalıştırıp modelin girdisini kaydeder, `tools/archive_check.py` aynı FITS dosyalarından eğitim hattının (astropy + reproject + `common.normalize`) girdisini yeniden kurar: dört alanda (M51, M57, NGC 891, M13) fark 0, tespit konumları aynı, skorlar ±0,001.

Geniş alan modeli sitede yoksa düğme görünmez.

**Kartı olmayan yerler.** Haritada boş bir noktaya (ya da bir Gaia noktasına) tıklayınca açılan kartta "Çevresini Phobetor'la tara" düğmesi vardır: o noktanın çevresinde haritada görünen alan (8′–60′ sınırında) taranır. Kataloğumuzda karşılığı olmayan tespitlerin yanında "haritada göster" bağlantısı çıkar. Taranan görüntü haritadaki renkli resim değil, aynı yerin DSS2 FITS görüntüsüdür; model yalnızca onunla eğitildi.

IRSA bağlantıları ara sıra koparıyor (25 Aralık 2026'da 18 istekten 7'si). Kopan istek en çok 6 kez denenir; kırmızı bant şarttır, mavi ya da kızılötesi inmezse tarama eldeki bantlarla sürer ve sonuç notunda "indirilemedi" yazar.

Rastgele gökyüzünde ölçüm (25 Aralık 2026, 48 alan: 36'sı 20′, 12'si 60′; sitenin kendi koduyla, WebAssembly; karşılaştırma 2MASS XSC ve SDSS DR17):

| | Sonuç |
|---|---|
| "Galaksi" tespitleri | 153; 140'ı katalogla doğrulandı, kalan 13'ü gözle bakınca galaksiye benziyor (bağımsız doğrulanmadı) |
| Bulutsu / gezegenimsi bulutsu tespitleri | 9; hiçbiri bulutsu değil (çoğu parlak yıldız halesi). Bu yüzden listede "büyük olasılıkla yanlış tespit" yazar |
| Açık küme tespiti | 1; yerinde bir galaksi var |
| Kartı olmayan 2MASS galaksilerini bulma, Samanyolu düzleminden uzakta | K < 12: 9/11, K 12–13: 47/64, K > 13: 64/413 |
| Aynısı, düzlemde (galaktik enlem 12°'nin altında), K < 13 | 4/24 |

Yani "galaksi" sonucuna güvenilir, ama "bir şey bulunmadı" orada bir şey yok demek değildir.

## Gezerken tarama

Üst çubuktaki "Phobetor" düğmesi açıkken (`web/js/canli.js`) harita durduğunda ve görüş alanı 48′ ya da daha darken ekrandaki yerler kendiliğinden taranır. Düğme her açılışta kapalı başlar; ilk kullanımda inecek veri söylenip onay istenir. WebGPU olmayan tarayıcıda açılmaz.

- **Bölgeler:** gökyüzü 20′'lık sabit bölgelere bölünür, ekranın ortasından başlayarak en çok 4 bölge taranır. Harita oynarsa kalan bölgeler indirilmez. Sonuçlar (görüntüler değil) tarayıcıda saklanır, aynı bölge yeniden inmez.
- **Görüntü:** aynı DSS2 plakları, IRSA'nın FITS'i yerine CDS hips2fits'ten üç gri JPEG olarak: bölge başına yaklaşık 0,3 MB (FITS'le 9 MB). Plağının bir parçası eksik olan bölge atlanır.
- **İki model:** geniş alan modeli galaksi, küme ve bulutsuyu, fotoğraf modeli (`phobetor_euclid.onnx`) noktasal ışıkları arar. İkincisi yıldızla küçük galaksiyi ayıramaz, bu yüzden bulduklarına "ışık kaynağı" denir.

Ölçüm (25 Aralık 2026, aynı 36 rastgele 20′ alan ve aynı JPEG ayarları; modeller Python'da çalıştırıldı):

| | Sonuç |
|---|---|
| "Galaksi" tespitleri | 20; hepsi 2MASS XSC ya da SDSS ile doğrulandı |
| Bulutsu ve küme tespitleri | 11; hiçbiri doğrulanamadı, 5'inin yerinde galaksi var. Kataloğumuzda karşılığı olmayanlar haritada kesikli halka ve "?" ile çizilir |
| Kartı olmayan 2MASS galaksilerini bulma, düzlemden uzakta | K 12–13: 8/18, K > 13: 8/111 |
| Bilinen 14 cisim (bulutsu, küme, bir galaksi) | 10'u bulundu (M57, M13, M15 gibi; M11 açık küme olduğu hâlde küresel küme sanıldı); M27, M1, NGC 7023 ve NGC 891 kaçtı |
| Gaia yıldızlarını bulma (8 alan) | G < 18: %97–98, G 18–19: %82, G 19–20: %38 |
| Işık kaynaklarının gerçekliği (3 SDSS alanı, eşik 0,2) | %99'dan fazlası gerçek; %37–43'ü yıldız değil galaksi |

Parlak bir bulutsunun hemen çevresinde ışık kaynakları işaretlenmez: M57'nin 1,5′ yakınındaki yıldızların neredeyse hiçbiri bulunmadı, çünkü modelin arka plan ve gürültü ölçüsü orada bulutsunun ışığıyla yükseliyor. Aynı bölgenin geri kalanında 1.584 tespitin %99'u bir Gaia yıldızına denk geliyor (M13'te 1.117 tespitin %98'i).

JPEG 8 bit olduğu için sönük galaksiler FITS taramasındakinden daha çok kaçar; karttaki tarama düğmesi FITS kullanmayı sürdürür.

## Kataloğu yeniden üretmek

```bash
npm pack d3-celestial@0.7.35 && tar xzf d3-celestial-0.7.35.tgz   # yıldız adları, takımyıldızlar, sınırlar
python tools/build_bright_catalog.py --vmax 7.0 --d3 package/data
# ESA arşivi kapalıyken (ör. DR4 hazırlığı): var olan dosyanın V < 7 satırları korunur, adlar yenilenir,
# eksik adlı yıldızlar Hipparcos yeni indirgemesinden (Heidelberg ARI) eklenir
python tools/build_bright_catalog.py --base web/data/bright_stars.json --d3 package/data
python tools/build_constellations.py package/data web/data/constellations.json
```

Derin gök kataloğu (galaksiler, bulutsular, kümeler, pulsarlar, kara delikler):

```bash
python tools/fetch_sky_tables.py --out sky-tables      # OpenNGC, ATNF psrcat ve VizieR tabloları
python tools/build_sky_objects.py --tables sky-tables  # → web/data/deep_sky.json, web/data/compact.json
```

VizieR'in Strasbourg sunucusuna ya da ATNF'ye ulaşılamayan yerde GitHub Actions'taki "Sky object tables" işi tabloları indirip iş çıktısı olarak saklar.

Phobetor modelini yeniden çevirmek (PyTorch gerekmez; `pip install onnx onnxruntime numpy`):

```bash
python tools/export_phobetor_onnx.py en_iyi.pt web/models/phobetor_euclid.onnx --check
```

Derin gök kaynakları: OpenNGC (M. Verga, CC BY-SA 4.0; `deep_sky.json` de bu yüzden CC BY-SA 4.0), ATNF Pulsar Kataloğu (Manchester vd. 2005), McGill Magnetar Kataloğu, BlackCAT, WATCHDOG ve VizieR'deki kataloglar; tam liste `THIRD_PARTY_NOTICES.md` dosyasında.

Kaynaklar: ESA Hipparcos Kataloğu (1997) ve yeni indirgemesi (van Leeuwen 2007, Heidelberg ARI üzerinden), Gaia DR3 `astrophysical_parameters` ve Hipparcos dışındaki birkaç ünlü yıldız için `gaia_source` (Gaia Collaboration 2023), yıldız adları, takımyıldızlar ve takımyıldız sınırları d3-celestial (BSD-3, O. Frohn; çizgiler IAU ve Sky & Telescope haritalarından, sınırlar Davenhall ve Leggett 1989).

## Bilinen sınırlar

- Phobetor telefon fotoğrafı görmeden (Euclid ile) eğitildi; sönük yıldızlarda temkinli. Gerçek fotoğraf denemeleri Wikimedia Commons'taki serbest lisanslı fotoğraflarla yapılıyor (yukarıda); telefonla çekildiği bilinen bir gece fotoğrafıyla henüz denenmedi.
- Ön planda yıldızlardan parlak ışıklar (ev, sokak lambası) olan fotoğraflar çoğu zaman çözülemiyor; ışıklı kısım kırpılırsa şans artar. Bulut, uzun pozlamadaki yıldız izleri ve üstüne çizim yapılmış ya da birleştirilmiş (kolaj) görüntüler de çözümü bozabilir.
- Eşleştirme parlak yıldız kataloğuyla (V ≤ 6,5) yapılır: görüş alanı 6°'den dar (teleskop) fotoğraflarda yeterince parlak yıldız olmayabilir; bunlar için WCS başlıklı FITS ya da Astrometry.net.
- Ayna görüntüsü (ön kamera) ve çok kırpılmış ya da bükülmüş fotoğraflar çözülemeyebilir. Gezegenler, Ay ve uçak/uydu izleri katalogda yok.
- Sunucudaki Astrometry.net yolu bu ortamda test edilemedi (ağ erişimi yoktu); kod nova API belgelerine göre yazıldı.
- CDS'nin Strasbourg sunucularına (VizieR, HiPS kataloğu) GitHub'ın test makinelerinden ulaşılamadı; site testleri VizieR'in Harvard CfA yansısıyla geçti. HiPS kataloğu yolu sahte (mock) bir CDS servisiyle denendi.
- Galaksilerin çoğunun uzaklığı ölçülmemiş: Cosmicflows-4'te ya da yakın galaksiler kataloğunda olmayanlarda uzaklık kırmızıya kaymadan Hubble yasasıyla (H0 = 70) tahmin edilir; kartta "≈" ve "Hubble yasasıyla tahmin" diye yazar. Bulutsuların ve kümelerin çoğunda uzaklık yok; kart o zaman uzaklık yazmaz.
- Arama yalnızca gömülü kataloğun 15.504 yıldızını, 88 takımyıldızı ve 17.667 derin gök cismini bilir. Adı olmayan sönük bir yıldıza koordinatla (ör. `269.45 4.67`) gidilip yakınlaşılır; kartı Gaia DR3'ten gelir.
- Çok parlak yıldızlar (V < 3) Gaia'yı doyurduğu için Gaia parametreleri çoğunda yok; kart bu durumda Hipparcos ve B−V'den hesaplanan değerleri gösterir ve bunu etiketler.
- Gaia'nın RVS tayfından (GSP-Spec) gelen sıcaklık, yüzey çekimi, metal bolluğu ve element oranları iki durumda kullanılmaz: Gaia'nın soğuk K ve M yıldızlarına koyduğu ortak sabit değer (tam olarak 4250 K ve log g 1,5; KMgiantPar bayrağı, bu katalogda 314 yıldız, Barnard Yıldızı da içinde) ve 3500 K ve altı (model ızgarasının kenarı; kırmızı cücelerde log g 3,5–4, [M/H] çok düşük çıkıyor). Kart o zaman Gaia fotometrisine (GSP-Phot) ya da renge döner ve nedenini yazar (`Draugr.cleanSpec`).
- Çözüm işleri sunucu belleğinde tutulur (prototip).
