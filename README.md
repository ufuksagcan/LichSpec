<p align="center">
  <img src="web/assets/logo.svg" alt="LichSpec logo" width="120">
</p>

<h1 align="center">LichSpec</h1>

<p align="center">
  AI system that identifies stars in space images (Phobetor), infers their composition from spectra (Poltergeist), and explains the results (Draugr).
</p>

<p align="center">
  <b><a href="https://ufuksagcan.github.io/LichSpec/">Live sky explorer</a></b> ·
  <a href="web/README.md">Türkçe ayrıntılar</a> ·
  <a href="LICENSE">MIT licence</a>
</p>

## Quick install

Run LichSpec on your own computer with one command (needs [Git](https://git-scm.com/downloads) and [Python 3.9+](https://www.python.org/downloads/)):

**Linux / macOS**

```bash
git clone --depth 1 https://github.com/ufuksagcan/LichSpec && cd LichSpec && ./install.sh
```

**Windows (PowerShell)**

```powershell
git clone --depth 1 https://github.com/ufuksagcan/LichSpec; cd LichSpec; powershell -ExecutionPolicy Bypass -File install.ps1
```

The script makes a local Python environment (`.venv`) with the optional server's packages, starts LichSpec at http://localhost:8000 and opens it in your browser. The models and star catalogues are already in the repository, so nothing else is downloaded. Next time, run `./install.sh` (or `install.ps1`) again to start it. Add `--static` (`-Static` on Windows) to skip the packages and serve the static site only, the same as the hosted one.

---

## The sky explorer

A browser app for the whole sky as you would see it from where you stand: look around, click any star and
get a card built from its measured data, or drop in a night photo from your phone and see which stars and
constellations are in it.

| | |
|---|---|
| ![The sky seen from the ground: horizon, compass points and constellation figures with Turkish names](docs/screenshots/sky.jpg) | ![Gaia DR3 stars streamed into the open cluster M67, with a star card](docs/screenshots/gaia-m67.jpg) |
| **From the ground.** The sky as it looks from where you stand right now: horizon, compass points, constellation figures with their names (Turkish, or the IAU's Latin names on the English site). 15,504 stars modelled offline with Gaia DR3 parameters and proper names: every Hipparcos star brighter than V 7, plus well-known fainter ones (Proxima Centauri, Barnard's Star, Wolf 359, TRAPPIST-1); clickable and searchable by name, typos included. | **All 1.8 billion Gaia DR3 stars.** Zoom in and the brightest stars of the visible field stream in; the card shows temperature, gravity, chemistry, FLAME mass/age, radial velocity. |
| ![Star card for Betelgeuse over Orion, with narration and measured values](docs/screenshots/star-card.jpg) | ![A night photo of Orion solved in the browser: star names and the constellation figure drawn on the photo](docs/screenshots/photo-solve.jpg) |
| **Star card.** Every value names its source. Draugr (template version) narrates only what was measured; Poltergeist reads the star's Gaia XP spectrum in the browser: temperature, gravity, metallicity and 20 elements, each with its uncertainty. | **Photo → stars.** Night photos (JPG/PNG): Phobetor finds the stars in the browser and the star pattern is matched to the sky; star names and constellation figures are drawn on the photo (shown: the synthetic stacked-camera test photo). FITS images with a WCS header are solved too (matches astropy to 1e-10″). |

### How it works

- **One view, from the ground.** The sky is drawn the way a camera sees it from where you stand (gnomonic projection: straight lines stay straight and the horizon is always a straight line, up to a 120° field of view), with the observer's horizon, ground and compass points worked out for their place and time, and the constellation figures with their names (`web/js/sky.js`). Dragging turns the view in altitude and azimuth, the way you turn your head, so it never flips at the zenith or the nadir. The ground is see-through (30% by default) so the sky below the horizon still shows; the "Yer" slider sets how much it covers, from clear to opaque. A star that is below the horizon right now is shown through the ground, with a note when it never rises from the observer's latitude.
- **Deep sky** (`web/js/deepsky.js`): 17,667 more objects drawn with their own symbols at their true size (galaxies as ellipses at their position angle): every NGC and IC object and OpenNGC's addendum (galaxies, nebulae, open and globular clusters, the Magellanic Clouds), the Galactic supernova remnants (Green 2019), Barnard's dark nebulae, the Sharpless HII regions, the 4,503 pulsars of the current ATNF Pulsar Catalogue (v2.9.0), the McGill magnetars and the black holes of BlackCAT and WATCHDOG, plus Sgr A*, M87*, Cygnus X-1, Gaia BH1–3, GW170817 and other well-known objects with their papers. Zoomed out only the famous ones show; zooming in brings in the fainter ones. A click opens a card with the measured values and the source of each (distance, size, age, member stars, mass, metallicity, spin period, magnetic field, orbit ...), narrated by Draugr; derived values are labelled as such. Messier, NGC, IC, Caldwell, Barnard and Sharpless numbers and Turkish names are searchable (`m42`, `Andromeda`, `kara delik`, `Yengeç Pulsarı`). A solved night photo lists and marks the deep-sky objects in it. The catalogue is built by `tools/build_sky_objects.py` from the tables `tools/fetch_sky_tables.py` downloads.
- **Turkish and English** (`web/js/i18n.js`): the site opens in the browser's language (Turkish for a Turkish browser, English for any other); the TR/EN button in the top bar (in the layers menu on a phone) switches language and remembers the choice, and `?lang=tr` or `?lang=en` links to either. Menus, cards, Draugr's narrations, the photo screen and messages are written in both languages; constellations are named in Turkish or with the IAU's Latin names, and search understands names in both.
- **Search** (`web/js/search.js`) runs offline over every star and constellation name: proper and Turkish names (`Kutup Yıldızı`, `Avcı`), Bayer letters in Greek or spelled out (`α Cen`, `Alfa Erboğa`), Flamsteed numbers, HIP, HD, Gliese and Gaia DR3 ids, with one or two typos forgiven (`proxima centuri`, `betelguese`). A star below the horizon is shown with the ground hidden.
- **Sky imagery** streams as HiPS tiles through [Aladin Lite v3](https://aladin.cds.unistra.fr/AladinLite/): Axel Mellinger's all-sky photograph when zoomed out, DSS2 fading in as you zoom, and below 1.6° the newer and deeper Pan-STARRS1 (2009–2015; DECaPS2 along the southern Milky Way). Large nebulae and galaxies stay on DSS2, because the Pan-STARRS background subtraction removes their light; nothing is embedded in the site.
- **Gaia DR3** comes straight from the browser: CDS's Gaia HiPS catalogue when it answers, otherwise one "brightest 3,000 in this field" query to a VizieR mirror (CDS, Harvard CfA or IDIA, whichever answers first). Field size on that path is capped by galactic latitude, because the query scans every star in the circle.
- **Gaia DR4, live** (`web/js/gaia4.js`): the star card finds the star's DR4 identifier and asks ESA's archive for it on the spot: a summary, the RVS element abundances, every one of the 96 DR4 tables that can be looked up by star with all of their columns, and links to the epoch data (light curve, spectra, images, radial velocities). Nothing is copied. ESA does not allow direct browser requests, so this needs `server/app.py` or a Netlify deployment, both of which forward `/gaia-tap`; on GitHub Pages, or when ESA does not answer, the card shows the short DR4 table that GAVO opens to browsers (`gaia.dr4lite`) with the same links to the epoch data. The sky layer and Poltergeist still use DR3. The table list is rebuilt with `tools/build_gaia_dr4_index.py`.
- **Phobetor in the browser.** The star detector trained on Euclid Q1 is exported to ONNX without PyTorch (`tools/export_phobetor_onnx.py`, checked against an independent numpy forward pass) and runs in the visitor's browser with onnxruntime-web, on WebGPU when available, otherwise WebAssembly (`web/js/phobetor.js`). Stars so bright that their core is clipped at 255 are measured from the clipped core (Phobetor never saw such stars in Euclid images). Nothing is uploaded anywhere.
- **Blind star-pattern matching** (`web/js/solve.js`, in a Web Worker): unknown focal length is searched (EXIF first, including the sensor size for cameras that do not write the 35 mm focal length), triangles of the brightest stars are matched by angular distance against the bright-star catalogue, a fourth star must fit, each candidate is verified against the whole image (false-match probability < 1e-9), then attitude, focal length, lens distortion and optical centre are fitted to all matched stars. Aircraft and satellite trails and other straight lines are kept out of the triangles.
- **Measured.** All seven synthetic test photos (main camera, 3x tele, 100° ultrawide, city sky with only 13 stars, trailed stars, heavy noise reduction, a stacked camera photo with clipped stars) are solved to within 0.03°. Of 11 freely licensed real night photos from Wikimedia Commons, 8 are solved (fields from 16° to 73°); in those, 129 of the 147 stars brighter than V 3.5 inside the frame are found and named, most misses being low on the horizon or behind the foreground. The 3 that are not solved: a side-by-side composite, and two photos in which house and street lights are brighter than the stars (cutting the lights away solved one of them). Details in [web/README.md](web/README.md).
- **No server needed.** The site is static files (`web/`). An optional Flask server (`server/app.py`) adds a Gaia TAP proxy with ESA → Heidelberg failover and an Astrometry.net fallback for photos the browser cannot solve.
- **FITS/WCS in JavaScript** (`web/js/fits.js`): TAN and SIN projections, CD / PC / CDELT+CROTA matrices, gzip, BSCALE/BZERO, asinh preview stretch.
- **Tested on the real internet.** [`site-check`](.github/workflows/site-check.yml) probes every data service (DNS, CORS, latency, column names), then opens the static site in Playwright and checks the sky, the Gaia layer, a star card and a FITS solve. [`photo_check.js`](tools/photo_check.js) then uploads the synthetic test photos and the real photos from Wikimedia Commons (downloaded only for the test, never committed) and checks that each lands at the right place on the sky.

### Run it

```bash
./install.sh                                  # one command: sets up .venv, starts the server, opens the browser
cd web && python -m http.server 8080          # static, same as the hosted site
# or, with the optional server:
pip install -r server/requirements.txt && python server/app.py   # http://localhost:8000
```

Deployment: GitHub Pages (`.github/workflows/pages.yml`, Settings → Pages → Source: GitHub Actions) or Netlify (`netlify.toml`, publish folder `web`).

## The models

The name comes from the pulsar **Lich (PSR B1257+12)**, the first star found to host planets. Its three planets name the models, and each has its own repository. LichSpec is the pulsar in the middle: the site and the project that ties them together.

| | Planet (orbit) | Model | Role |
|---|---|---|---|
| ◉ | **Lich**, PSR B1257+12 | **[LichSpec](https://github.com/ufuksagcan/LichSpec)** (this repository) | The sky explorer: runs the models in the browser and shows their results with sources |
| ● | **Draugr** (A, 0.19 AU, 25 days) | **[Draugr](https://github.com/ufuksagcan/Draugr)** | Explains the findings in plain language |
| ● | **Poltergeist** (B, 0.36 AU, 66 days) | **[Poltergeist](https://github.com/ufuksagcan/Poltergeist)** | Predicts temperature, gravity, metallicity and elements from a star's spectrum |
| ● | **Phobetor** (C, 0.46 AU, 98 days) | **[Phobetor](https://github.com/ufuksagcan/Phobetor)** | Finds and classifies stars, galaxies, nebulae and clusters in sky images |

Where they stand:

- **Phobetor** has three trained modes, each published as its own release in the Phobetor repository:
  - **PHAST** (Hubble ACS, Andromeda's disk, ~61 million catalogue stars): 98.3% of stars brighter than 22 mag found; recall 87.9%, precision 96.5% over all 9.9 million test stars.
  - **Wide-field v3** (DSS2 plates, 4,331 fields, 5 classes; labels merged from OpenNGC, Hunt & Reffert 2024, Sharpless, RCW, LBN, van den Bergh, Acker, Bica 2008 and 2MASS XSC): test F1 0.73 galaxies, 0.54 globular clusters, 0.41 planetary nebulae (0.73 on the original fields), 0.31 open clusters, 0.12 nebulae. Open clusters and diffuse nebulae are mostly missed: many catalogue entries are hard to see on the plates and the largest objects do not fit the model's view; a visibility-filtered v4 is planned ([data notes](https://github.com/ufuksagcan/Phobetor/blob/main/data/genis_v3_README.md)). Runs on the site as "scan its field in the archive image".
  - **Euclid** (Euclid Q1): the star mode reaches precision 0.90, recall 0.76 on the test split and finds the stars in uploaded night photos; the multi-class mode (star / galaxy / quasar) reaches F1 0.83 / 0.93 / 0.46.
- **Poltergeist** (Gaia XP spectra + GALAH DR4, 45,239 stars): temperature ±65 K, log g ±0.10, [Fe/H] ±0.07 on 8,834 test stars; 12 elements within ±0.2 dex for over 90% of stars, the neutron-capture elements still weak. On the site in every star card that has a Gaia XP spectrum: a small "lite" version (2 MB) runs in the browser on the spectrum from the GAVO Data Center and reproduces v1 to 45 K in Teff and 0.09 dex in [Fe/H].
- **Draugr** narrates only measured values, with their sources, from templates; an LLM version is planned.

## Data and credits

Gaia data © ESA/Gaia/DPAC (CC BY-SA 3.0 IGO); the Hipparcos Catalogue (ESA 1997) and its new reduction (van Leeuwen 2007); star names, constellation figures and boundaries from d3-celestial (BSD-3-Clause; figures after the IAU and Sky & Telescope charts); deep-sky objects from [OpenNGC](https://github.com/mattiaverga/OpenNGC) (M. Verga, CC BY-SA 4.0), the [ATNF Pulsar Catalogue](https://www.atnf.csiro.au/research/pulsar/psrcat/) and published catalogues read through VizieR; Aladin Lite, VizieR and HiPS by CDS, Strasbourg. Details and full notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Licence

Code: [MIT](LICENSE). The bundled star catalogue (`web/data/bright_stars.json`, split for the site into `stars_core.json` and `stars_detail.json`) contains Gaia DR3 values and is shared under CC BY-SA 3.0 IGO; the deep-sky catalogue (`web/data/deep_sky.json`) is derived from OpenNGC and shared under CC BY-SA 4.0, as described in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
