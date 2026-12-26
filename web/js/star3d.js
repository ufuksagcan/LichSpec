/*
 * LichSpec — seçili yıldızın 3B modeli.
 *
 * Bir yıldız seçilince haritada nokta olarak kalır; kullanıcı oradan yakınlaştırınca nokta solar, yerini dönen bir
 * küre alır. Model kendiliğinden belirmez, boyu yakınlaştıkça değişmez. Kütüphane yok: WebGL2'de tek bir
 * dörtgen, küre her pikselde ışın-küre kesişimiyle bulunur. WebGL2 yoksa ya da shader derlenmezse nokta kalır.
 *
 * Görünüş rastgele değildir, kartın verisinden hesaplanır (fromStar, fromPulsar):
 *   renk, kenar kararması  sıcaklık (kartta yoksa renk indeksinden)
 *   granül boyu, kaynama   yüzey çekimi (log g; ölçülmemişse yarıçap, ışınım sınıfı ya da ışınım gücünden)
 *   lekeler                tayf sınıfı (yalnız K ve M)
 *   hale, dış gaz          ışınım gücü
 *   pulsar ışını           dönme dönemi (hız), yüzey manyetik alanı (ışının ve bulutsunun gücü)
 * Gürültü dokusu yıldızın kimliğinden tohumlanır: aynı yıldız her açılışta aynı yüzle gelir.
 * Ekrandaki boy temsilidir, ölçekli değildir.
 */
(function (global) {
  "use strict";

  // ------------------------------------------------------------------ veriden görünüşe
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const num = (x) => (x == null || x === "" || !isFinite(+x) ? null : +x);
  /** Parçalı doğrusal ara değer: tablo [[x, y], …], x artan. */
  function interp(table, x) {
    if (x <= table[0][0]) return table[0][1];
    for (let i = 1; i < table.length; i++) {
      const [x1, y1] = table[i], [x0, y0] = table[i - 1];
      if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
    return table[table.length - 1][1];
  }

  /** Kimlikten [0, 32) aralığında üç sayı (FNV-1a). */
  function seedOf(id) {
    let h = 2166136261;
    const next = (c) => { h ^= c; h = Math.imul(h, 16777619) >>> 0; };
    for (const ch of String(id)) next(ch.codePointAt(0));
    return [1, 2, 3].map((k) => { next(k); return (h % 32768) / 1024; });
  }

  // Işınım sınıfının tipik log g değeri: yalnız log g ve yarıçap ölçülmemişse
  const LOGG_OF_CLASS = { "0": 0, Ia: 0.6, Iab: 0.8, Ib: 1.2, "III/I": 1.5, II: 1.8, III: 2.4, IV: 3.7, V: 4.4, VI: 4.9 };
  const SUN_T = 5772, SUN_LOGG = 4.44;

  /**
   * s: yıldız kartının alanları, d: Draugr.derive(s). Dönüş: model değerleri; sıcaklığı hiçbir yoldan
   * bilinmeyen yıldızda null (uydurma renk yok, haritada nokta kalır).
   */
  function fromStar(s, d, teffFromBV) {
    let T = num(d.teff);
    if (T == null && s.bprp != null && !s.dusty) T = num(teffFromBV(0.85 * s.bprp - 0.05));   // haritadaki noktanın renginin aynısı
    if (T == null) T = num({ M: 3300, C: 3000, S: 3100, W: 40000 }[d.cls]);                    // tozlu kırmızı devler, Wolf-Rayet
    if (T == null) return null;
    const whiteDwarf = d.cls === "D";

    // ışınım gücü ve yarıçap (Güneş = 1): ölçülen yoksa biri ötekinden
    const t4 = Math.pow(T / SUN_T, 4);
    let rad = num(s.rad), lum = num(s.lumf);
    if (!(lum > 0)) lum = rad > 0 ? rad * rad * t4 : num(d.lum_sun);
    if (!(rad > 0) && lum > 0) rad = Math.sqrt(lum / t4);
    // yüzey çekimi
    let g = num(s.logg_s) ?? num(s.logg);
    if (g == null && whiteDwarf) g = 8;
    if (g == null && num(s.rad) > 0) g = SUN_LOGG - 2 * Math.log10(rad) + Math.log10(num(s.mass) || (rad > 3 ? 1.3 : clamp(rad, 0.1, 3)));
    if (g == null && d.lum && LOGG_OF_CLASS[d.lum.code] != null) g = LOGG_OF_CLASS[d.lum.code];
    if (g == null && rad > 0) g = SUN_LOGG - 2 * Math.log10(rad) + Math.log10(rad > 3 ? 1.3 : clamp(rad, 0.1, 3));
    if (g == null) g = 4.4;
    if (!(rad > 0)) rad = Math.pow(10, (SUN_LOGG - g) / 2);
    if (!(lum > 0)) lum = rad * rad * t4;

    const logL = clamp(Math.log10(lum), -5, 6.5), hot = smooth(6500, 13000, T);
    const giant = 1 - smooth(1.5, 3.7, g), superg = clamp(1 - g / 1.5, 0, 1);
    const cls = d.cls || "";
    const spots = cls === "M" || cls === "K" ? (cls === "M" ? 0.6 : 0.42) * (1 - 0.75 * giant) * (1 - superg) : 0;
    return {
      kind: "star", t: clamp(T, 2300, 40000), logg: g, logL,
      gran: (whiteDwarf ? 8 : interp([[2500, 38], [3300, 42], [5000, 62], [5772, 72], [6500, 62], [8000, 32], [12000, 34]], T) * (1 - 0.15 * giant) + 34 * superg) / 100,
      cells: 34 - 0.3 * interp([[0, 92], [1.7, 50], [3.5, 28], [4.44, 16], [5.2, 9], [8, 2]], g),
      flare: (whiteDwarf ? 8 : interp([[3000, 78], [4500, 60], [5772, 62], [7000, 40], [8500, 28], [12000, 34]], T) * (1 - 0.5 * giant)) / 100,
      gas: clamp(4 + (5 + 9.5 * hot) * logL, 0, 80) / 100,
      halo: clamp(1 + 0.12 * logL, 0.55, 1.6),
      // yıldızın dönüşü kartta yok: dev yavaş, cüce hızlı (temsili)
      spin: 0.02 + interp([[0, 0.05], [1.7, 0.09], [4.44, 0.2], [5.2, 0.3]], g),
      R: whiteDwarf ? 0.2 : clamp(0.45 + 0.03 * Math.log10(rad), 0.4, 0.54),
      spots, beam: 0, bpow: 0, pitch: 0.22,
    };
  }

  /**
   * o: derin gök kataloğunun pulsar / magnetar / nötron yıldızı kaydı (P: dönem, saniye; bs: yüzey alanı, gauss).
   * Gerçek hızla dönen ışın saniyede onlarca kez parlardı: 10 saniyeden kısa dönemler, sırası korunarak
   * yavaşlatılır (en hızlısı ~3,5 saniyede bir tur): ışınların kutuplarla birlikte dönüşü gözle izlenebilsin.
   */
  function fromPulsar(o) {
    const P = num(o.P), B = num(o.bs);
    const real = P > 0 ? (2 * Math.PI) / P : null;
    const spin = real == null ? 0.7 : P >= 10 ? real : 0.63 + 0.3 * Math.log10(10 / Math.max(P, 0.001));
    const k = B > 0 ? clamp((Math.log10(B) - 8) / 7, 0, 1) : 0.5;                 // 10⁸ G milisaniye pulsarı, 10¹⁵ G magnetar
    return {
      kind: "pulsar", t: 40000, logg: 14, logL: 0, gran: 0.15, cells: 32, flare: 0.08, gas: 0.12 + 0.5 * k, halo: 1,
      spin, slowed: P > 0 && P < 10, R: 0.15, spots: 0, beam: 1, bpow: 0.45 + 0.85 * k, pitch: 0.72,
    };
  }

  // Görsel palet: kara cisim tonunu izler, doygunluğu artırılmış
  const PAL = [[2500, [1, .24, .04]], [3200, [1, .34, .07]], [4000, [1, .46, .11]], [5000, [1, .58, .16]], [5800, [1, .68, .22]], [7000, [1, .86, .6]],
    [8500, [.9, .92, 1]], [10000, [.72, .84, 1]], [14000, [.52, .72, 1]], [22000, [.4, .62, 1]], [40000, [.34, .56, 1]]];
  const pal = (T) => [0, 1, 2].map((i) => interp(PAL.map(([t, c]) => [t, c[i]]), T));

  // ------------------------------------------------------------------ shader
  const VS = `#version 300 es
in vec2 p;out vec2 uv;void main(){uv=p;gl_Position=vec4(p,0,1);}`;
  const FS = `#version 300 es
precision highp float;precision highp int;
in vec2 uv;out vec4 o;
uniform float time,R,px,gran,cells,flare,gas,halo,beam,bpow,hot,limbU,spots,tilt;
uniform vec3 cD,cM,cH,cG,seed;
uniform mat3 rot;

// tamsayı karma (pcg3d): her ekran kartında aynı desen
vec3 h3(vec3 p){uvec3 v=uvec3(ivec3(p));v=v*1664525u+1013904223u;
 v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;v^=v>>16u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;
 return vec3(v>>8u)*(2./16777215.)-1.;}
float n3(vec3 p){vec3 i=floor(p),f=p-i,u=f*f*(3.-2.*f);
 return mix(mix(mix(dot(h3(i),f),dot(h3(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),mix(dot(h3(i+vec3(0,1,0)),f-vec3(0,1,0)),dot(h3(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
 mix(mix(dot(h3(i+vec3(0,0,1)),f-vec3(0,0,1)),dot(h3(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),mix(dot(h3(i+vec3(0,1,1)),f-vec3(0,1,1)),dot(h3(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z);}
// oktavlar arası döndürme: ızgara izini kırar
const mat3 OR=mat3(0.36,0.48,-0.80,-0.80,0.60,0.0,0.48,0.64,0.60);
float fbm(vec3 p,int oc){float a=.5,s=0.;for(int i=0;i<oc;i++){s+=a*n3(p);p=OR*p*2.03;a*=.5;}return s;}
float ridge(vec3 p,int oc){float a=.5,s=0.;for(int i=0;i<oc;i++){s+=a*(1.-abs(n3(p)*1.8));p=OR*p*2.1;a*=.5;}return s;}
// Worley F1,F2: parlak granül merkezleri, koyu ara şeritler
vec2 worley(vec3 p){vec3 i=floor(p),f=p-i;float d1=8.,d2=8.;
 for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++)for(int z=-1;z<=1;z++){vec3 g=vec3(x,y,z);vec3 r=g+.5+.42*h3(i+g)-f;float d=dot(r,r);
  if(d<d1){d2=d1;d1=d;}else if(d<d2)d2=d;}
 return sqrt(vec2(d1,d2));}
vec3 ramp(float I){return I<.55?mix(cD,cM,I/.55):mix(cM,cH,(I-.55)/.75);}

void main(){
 vec2 q=uv;
 float r=length(q),t=time;
 float edge=smoothstep(1.,mix(.4,.7,beam),r);           // tuvalin kenarında kalıntı bırakmadan söner
 if(edge<=0.){o=vec4(0);return;}
 vec2 dir=q/max(r,1e-4);
 vec3 col=vec3(0);
 float aa=smoothstep(R-px,R+px,r);                      // 0 içeride, 1 dışarıda
 // pulsar: dönme ekseni (sv) ve ondan eğik manyetik eksen (mv), görüş uzayında
 mat3 irot=transpose(rot);
 vec3 mo=vec3(-sin(tilt),cos(tilt),0.);
 vec3 mv=irot*mo,sv=irot*vec3(0,1,0);
 float flash=exp(-(1.-abs(mv.z))*140.)*beam;             // ışın bize dönünce parlama

 // ---------- dış gaz bulutu ----------
 vec2 gq=q/R;
 float gden=0.;
 if(gas*(1.-beam)>.001){
  float g1=fbm(seed+vec3(gq*1.1,t*.015),3);
  float g2=fbm(seed+vec3(gq*2.2+vec2(g1*2.2,-g1*1.6),t*.025+3.7),4);
  float d0=max(r/R-1.,0.);
  gden=smoothstep(-.05,.5,g2+.08)*exp(-d0*1.25)*(.35+.65*smoothstep(-.2,.4,g1))*gas*(1.-beam);
 }
 vec3 gasC=mix(mix(cG,vec3(1),.08+.1*hot),vec3(.32,.5,1.),.35*hot);

 // ---------- yüzey ----------
 if(r<R+px){
  vec3 n=vec3(q/R,sqrt(max(0.,1.-dot(q,q)/(R*R))));
  float mu=n.z;
  vec3 sp=rot*n,so=sp+seed;
  // akan plazma: alan bükme
  vec3 wp=sp*1.7+seed;
  vec3 w=vec3(fbm(wp+vec3(0,0,t*.05),3),fbm(wp+vec3(4.1,1.7,-t*.04),3),fbm(wp+vec3(-2.3,5.9,t*.045),3));
  vec3 p=sp+w*(.32+.25*gran);
  float big=fbm(p*2.3+seed+vec3(0,t*.02,0),4);
  vec2 F=worley(p*cells+seed+w*1.2+vec3(0,0,t*.12));
  float gr=1.-smoothstep(0.,.85,F.x);
  float lane=1.-smoothstep(0.,.2+.12*hot+2.2/cells,F.y-F.x);
  float rf=ridge(p*3.4+seed+w*2.2+vec3(t*.03),4);
  float fil=pow(clamp(rf*1.25-.25,0.,1.),3.)*smoothstep(-.25,.2,-big+.05);
  float I=.56+.1*hot+.65*big;
  I+=gran*(.32*gr-.38*lane*(1.-.6*hot));
  I-=gran*.75*fil*(1.-hot);                              // koyu dolanık iplikler (Güneş benzeri)
  I+=hot*(.35+.7*gran)*fil;                              // sıcak yıldızda parlak girdaplar
  I+=smoothstep(.08,.36,big)*.6;
  I+=.12*gran*n3(p*cells*2.6+seed-vec3(t*.4));
  // lekeler: orta enlem kuşaklarında koyu çekirdek + yarı gölge, çevresinde parlak fakül
  if(spots>.001){
   float lat=abs(sp.y);
   float band=smoothstep(.06,.2,lat)*(1.-smoothstep(.5,.66,lat));
   float sn=fbm(so*2.6+vec3(7.1,0,t*.01),3)+.07*n3(so*16.);
   float th=.3-spots*.2;
   float pen=smoothstep(th,th+.045,sn)*band;
   float umb=smoothstep(th+.065,th+.09,sn)*band;
   I+=smoothstep(th-.13,th-.01,sn)*(1.-pen)*band*.3;
   I*=1.-.55*pen;I*=1.-.75*umb;
  }
  // nötron yıldızı: pürüzsüz, manyetik kutuplarda akkor noktalar
  I=mix(I,.95+.2*big,beam*.75);
  I+=beam*(pow(abs(dot(sp,mo)),40.)*2.2+pow(abs(dot(sp,mo)),400.)*3.);
  I=max(I,0.);
  // kenar kararması: kenara doğru hem kararır hem kızarır
  float limb=1.-limbU*(1.-pow(mu,.7));
  vec3 s=ramp(I*(.55+.6*limb)+.3*pow(mu,3.));
  s*=.6+.4*limb;
  s+=cG*pow(1.-mu,6.)*(.2+.9*flare);
  s+=cH*pow(1.-mu,14.)*.35*(.2+flare);
  s=mix(s,gasC*1.6,clamp(gden*(1.-mu*.55)*.55,0.,1.)); // diskin üstüne taşan gaz
  col=s*(1.-aa);
 }

 // ---------- korona, alevler, hale ----------
 if(r>R-3.*px||beam>.001){
  float d=max(r/R-1.,0.);
  vec3 ds=seed+vec3(dir*3.,t*.08);
  float tw=n3(ds)*.35;
  vec2 dr=vec2(dir.x*cos(tw*d*6.)-dir.y*sin(tw*d*6.),dir.x*sin(tw*d*6.)+dir.y*cos(tw*d*6.));
  float fl=fbm(seed+vec3(dr*7.,d*2.6-t*.35),4)*.5+.5;
  float fl2=fbm(seed+vec3(dr*19.+3.,d*5.-t*.6),3)*.5+.5;
  float reach=.02+flare*(.3*fl*fl*fl+.14*fl2*fl2*fl2);
  float flame=exp(-d/max(reach,.004))*(.6+.8*fl2);
  float pa=n3(seed+vec3(dir*2.1,t*.03+11.))+.15*n3(seed+vec3(dir*6.,t*.05));
  float prom=smoothstep(.18,.42,pa)*exp(-d/.16)*smoothstep(.55,.95,ridge(seed+vec3(dr*10.,d*7.-t*.18),3))*flare*(1.-.8*hot);
  float hs=(1.+.7*hot)*(.6+.4*halo);
  float hl=halo*(1.1*exp(-d*12./hs)+.55*exp(-d*3.4/hs)+.22*exp(-d*1.05/hs));
  vec3 c=cG*hl*(.45+.7*flare)+mix(cG,cH,.35)*flame*(1.+2.*flare)+mix(cG,cH,.5)*prom*4.+gasC*gden*1.1;
  if(beam>.001){
   vec3 bw=vec3(.72,.86,1.);
   // rüzgâr bulutsusu (Yengeç benzeri): iç halka, simit, kutup jetleri, sinkrotron pusu
   vec3 uu=normalize(vec3(sv.y,-sv.x,0.)+vec3(1e-5,0,0));
   vec3 ww=cross(sv,uu);
   float ea=dot(q,uu.xy);vec2 rem=q-ea*uu.xy;
   float eb=dot(rem,ww.xy)/max(dot(ww.xy,ww.xy),.03);
   vec2 e=vec2(ea,eb)/.42;
   float rho=length(e);vec2 ed=e/max(rho,1e-4);
   float knots=.45+.55*n3(seed+vec3(ed*3.,t*.25));
   float ring=exp(-pow(abs(rho-.3)/.03,2.))*knots;
   float wisp=fbm(seed+vec3(e*5.,t*.08),4);
   float tor=exp(-pow(abs(rho-.62)/.2,2.))*(.35+.65*smoothstep(-.2,.35,wisp));
   float wisps=exp(-pow(abs(rho-.45)/.12,2.))*pow(max(0.,ridge(seed+vec3(rho*9.-t*.35,ed*2.),3)),5.);
   vec3 neb=(vec3(.6,.82,1.)*ring*2.2+mix(vec3(.4,.55,1.),vec3(.72,.38,1.),smoothstep(.4,.9,rho))*tor*1.1+vec3(.6,.75,1.)*wisps*1.4)*.4/max(abs(sv.z),.22);
   float ls=length(sv.xy);
   if(ls>.04){
    vec2 sa=sv.xy/ls;
    float al=dot(q,sa),pp=dot(q,vec2(-sa.y,sa.x));
    float wig=.15*n3(seed+vec3(al*7.-t*.7,al>0.?1.:5.,2.))*abs(al);
    float jw=.012+.09*abs(al);
    float jet=exp(-pow(abs(pp-wig)/jw,2.))*exp(-abs(al)/.17)*smoothstep(R*1.2,R*3.,abs(al))*ls*(.6+.4*n3(seed+vec3(al*14.-t*2.,3.,4.)));
    neb+=vec3(.55,.78,1.)*jet*1.3;
   }
   float hz=(.45+.55*fbm(seed+vec3(q*2.6,t*.03),4))*exp(-r/.42);
   float fil=pow(max(0.,ridge(seed+vec3(q*3.2+fbm(seed+vec3(q*1.5,4.),3),1.7),4)),6.)*smoothstep(.95,.45,r)*smoothstep(.2,.45,r);
   neb+=vec3(.3,.3,.85)*hz*.45+vec3(1.,.42,.25)*fil*.28;
   c+=neb*gas*beam;
   // ışın hüzmeleri: manyetik kutuplardan çıkan, uzaklıkla açılan koniler
   vec2 mxy=mv.xy;float l2=dot(mxy,mxy);
   if(l2>1e-4){
    float sb=dot(q,mxy)/l2,as=abs(sb);
    float pd=abs(q.x*mxy.y-q.y*mxy.x)/sqrt(l2);
    // ışın kutbun yüzeyinden başlar; arkaya bakan kutbun ışınını yıldız örter, öndekininki diskin üstünden geçer
    float occ=sb*mv.z<0.?smoothstep(R*.98,R*1.03,r):1.;
    float wb=R*.1+max(as-R*.9,0.)*.17;
    float stri=.7+.3*n3(vec3(as*10.-t*9.,pd*25.,sb>0.?1.:7.));
    float bm=exp(-pd*pd/(wb*wb))*exp(-max(as-R,0.)*1.5)*smoothstep(R*.9,R*1.06,as)*stri;
    float core=exp(-pd*pd/(wb*wb*.05));
    vec3 light=bw*(bm*1.1+core*bm*2.2)*min(1./sqrt(l2),3.)*.6*occ*beam*bpow;
    c+=light;
    col+=light*(1.-aa);
   }
   float spk=exp(-abs(q.y)*90.)*exp(-abs(q.x)*3.)+exp(-abs(q.x)*90.)*exp(-abs(q.y)*3.);
   c+=bw*beam*(.6*exp(-d*.9)+.15*exp(-r*5.));
   c+=bw*flash*bpow*(2.2*exp(-d*.6)+.45*exp(-r*3.)+.9*spk);
  }
  col+=c*aa+cG*(1.-aa)*.12*(.45+.7*flare);
 }
 // ton eşleme: rengi koruyarak sıkıştır, çok parlak yerler beyaza kayar
 float mx=max(max(col.r,col.g),col.b);
 vec3 hue=col/max(mx,1e-4);
 col=mix(hue*(1.-exp(-mx*1.85)),1.-exp(-col*1.85),.22)+vec3(1)*smoothstep(1.2,4.,mx)*.25;
 col=min(col,vec3(1));
 col+=(vec3(h3(vec3(gl_FragCoord.xy,1.)).x)*.5)/255.*step(.004,mx);
 // disk örter; hale, parlaklığı kadar örter: gökyüzü arkadan görünür (önceden çarpılmış alfa)
 col=max(col,0.)*mix(1.,edge,aa);
 o=vec4(col,max(1.-aa,max(max(col.r,col.g),col.b)));
}`;
  // pulsarın dipol alan çizgileri: r = L·R·sin²θ, üstünde akan parçacıklar nokta olarak
  const LVS = `#version 300 es
in vec4 a;
uniform mat3 rot;uniform float R,time,tilt,amt,psz;
out float vb;
void main(){
 float L=a.x,ph=a.y,u=a.z;
 float th0=asin(sqrt(1./L)),th=mix(th0,3.14159265-th0,u);
 float sn=sin(th),rr=L*R*sn*sn;
 vec3 pm=vec3(rr*sn*cos(ph),rr*cos(th),rr*sn*sin(ph));
 float c=cos(tilt),s=sin(tilt);
 vec3 v=transpose(rot)*vec3(c*pm.x-s*pm.y,s*pm.x+c*pm.y,pm.z);
 float hid=(v.z<0.&&length(v.xy)<R*1.03)?0.:1.;
 float w=1.-abs(2.*u-1.);
 float pulse=pow(.5+.5*sin(w*20.-time*4.+a.w*6.2832),10.);
 vb=amt*hid*(.13+.9*pulse)*(1.-.6*smoothstep(4.,12.,L))*(.35+.65*smoothstep(0.,.08,w));
 gl_Position=vec4(v.xy,0,1);
 gl_PointSize=psz*(.8+.6*pulse);
}`;
  const LFS = `#version 300 es
precision mediump float;
in float vb;out vec4 o;
void main(){float d=length(gl_PointCoord-.5)*2.;float k=max(exp(-d*d*3.5)*(1.-d),0.);o=vec4(vec3(.42,.68,1.)*vb*k,0);}`;
  const TILT = 0.85;

  // ------------------------------------------------------------------ çizici
  const MORPH = ["t", "gran", "cells", "flare", "gas", "halo", "spin", "R", "spots", "beam", "bpow", "pitch"];
  // Görüş alanı (derece): model bu aralıkta belirir. Yıldız seçildiğinde bakış zaten yakınsa aralık o bakışın altına
  // iner: seçmek tek başına modeli göstermez, kullanıcının oradan yakınlaştırması gerekir.
  const SHOW_FROM = 10, SHOW_FULL = 3, NEED_ZOOM = 0.85, FULL_ZOOM = 0.5;
  const MAX_CSS = 600, MAX_DPR = 2, FRAME_MS = 30;

  /**
   * host: gökyüzü kutusu (.sky-wrap); project(ra, dec) → [x, y] piksel ya da null; fov() → uzun kenarın gördüğü
   * derece; moving(): bakış kendiliğinden kayıyor mu; onChange(): modelin yeri ya da opaklığı değişti (harita yeniden çizilsin). set(hedef) hedefi değiştirir ({ id, ra, dec, look, visible() }), wake() görünüm değişince çağrılır.
   */
  function create(host, { project, fov, moving, onChange }) {
    const cv = document.createElement("canvas");
    cv.className = "star3d";
    cv.setAttribute("aria-hidden", "true");
    cv.hidden = true;
    host.appendChild(cv);
    const still = matchMedia("(prefers-reduced-motion: reduce)");

    let gl = null, prog = null, state = "idle";   // idle | building | ready | none
    let cur = null, next = null, st = null;         // çizilen ve sıradaki hedef; st: yumuşak geçen değerler
    let swap = 0, raf = 0, last = 0, lastDraw = 0, T = 7, yaw = 0;
    let qual = 1, avg = 1 / 60, seen = 0, frames = 0, disc = null;

    function build() {
      gl = gl || cv.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true });
      if (!gl) { state = "none"; return; }
      state = "building";
      const par = gl.getExtension("KHR_parallel_shader_compile");
      const make = (vs, fs) => {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
          const sh = gl.createShader(type);
          gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(p, sh);
        }
        gl.linkProgram(p);
        return p;
      };
      const ps = [make(VS, FS), make(LVS, LFS)];
      // derleme bazı sürücülerde saniyeler sürer: bitene kadar sayfa durmasın, nokta görünmeye devam eder
      const poll = () => {
        if (state !== "building") return;
        if (par && !gl.isContextLost() && !ps.every((p) => gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR))) { setTimeout(poll, 60); return; }
        finish(ps);
      };
      setTimeout(poll, 0);
    }
    function finish(ps) {
      if (gl.isContextLost()) { state = "idle"; return; }
      const bad = ps.find((p) => !gl.getProgramParameter(p, gl.LINK_STATUS));
      if (bad) {
        console.warn("Yıldız modeli shader'ı derlenemedi:", gl.getProgramInfoLog(bad), gl.getAttachedShaders(bad).map((s) => gl.getShaderInfoLog(s)).join("\n"));
        state = "none";
        return;
      }
      const uni = (p, names) => Object.fromEntries(names.map((k) => [k, gl.getUniformLocation(p, k)]));
      const vao = (p, name, size, data) => {
        const v = gl.createVertexArray();
        gl.bindVertexArray(v);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
        const l = gl.getAttribLocation(p, name);
        gl.enableVertexAttribArray(l);
        gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0);
        return v;
      };
      const pts = [];
      [1.5, 2.1, 3, 4.3].forEach((L, i) => {
        for (let j = 0; j < 6; j++) for (let k = 0; k < 360; k++) pts.push(L, ((j + 0.5 * (i % 2)) / 6) * Math.PI * 2, k / 359, ((i * 6 + j) * 0.618034) % 1);
      });
      prog = {
        body: ps[0], line: ps[1], n: pts.length / 4,
        U: uni(ps[0], ["time", "R", "px", "gran", "cells", "flare", "gas", "halo", "beam", "bpow", "hot", "limbU", "spots", "tilt", "cD", "cM", "cH", "cG", "seed", "rot"]),
        V: uni(ps[1], ["rot", "R", "time", "tilt", "amt", "psz"]),
        quad: vao(ps[0], "p", 2, [-1, -1, 1, -1, -1, 1, 1, 1]), pts: vao(ps[1], "a", 4, pts),
      };
      state = "ready";
      wake();
    }
    cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); prog = null; state = "idle"; hide(); });
    cv.addEventListener("webglcontextrestored", () => { if (cur || next) build(); });

    function draw(px) {
      if (cv.width !== px) cv.width = cv.height = px;
      gl.viewport(0, 0, px, px);
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(st.pitch), sp = Math.sin(st.pitch);
      const rot = [cy, 0, -sy, sy * sp, cp, cy * sp, sy * cp, -sp, cy * cp];
      const hot = smooth(6500, 13000, st.t), base = pal(st.t), { U, V } = prog;
      gl.disable(gl.BLEND);
      gl.useProgram(prog.body);
      gl.bindVertexArray(prog.quad);
      for (const k of ["R", "gran", "cells", "flare", "gas", "halo", "beam", "bpow", "spots"]) gl.uniform1f(U[k], st[k]);
      gl.uniform1f(U.time, T); gl.uniform1f(U.px, 2 / px); gl.uniform1f(U.hot, hot); gl.uniform1f(U.tilt, TILT);
      gl.uniform1f(U.limbU, clamp(0.8 - (st.t - 3000) / 22000, 0.25, 0.8));
      gl.uniform3fv(U.cD, base.map((x) => x * x * (0.2 + 0.35 * hot)));
      gl.uniform3fv(U.cM, base);
      gl.uniform3fv(U.cH, base.map((x, i) => (x + ([1, 1, 0.95][i] - x) * (0.45 + 0.2 * hot)) * 1.6));
      gl.uniform3fv(U.cG, pal(st.t * (0.85 + 0.5 * hot)));
      gl.uniform3fv(U.seed, cur.seed);
      gl.uniformMatrix3fv(U.rot, false, rot);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (st.beam > 0.01) {
        gl.useProgram(prog.line);
        gl.bindVertexArray(prog.pts);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.uniformMatrix3fv(V.rot, false, rot);
        gl.uniform1f(V.R, st.R); gl.uniform1f(V.time, T); gl.uniform1f(V.tilt, TILT);
        gl.uniform1f(V.amt, st.beam * st.bpow * 0.55); gl.uniform1f(V.psz, clamp(px / 170, 2.5, 8));
        gl.drawArrays(gl.POINTS, 0, prog.n);
      }
      frames++;
    }

    function hide() { cv.hidden = true; if (disc) { disc = null; if (onChange) onChange(); } }

    /** Seçimden beri görülen en geniş bakışı tutar; kayarak geçiş sürerken sıfırdır. */
    function watch(t) { t.base = moving && moving() ? 0 : Math.max(t.base || 0, fov()); }

    /** Modelin belirme aralığı: seçimden beri görülen en geniş bakışa göre. Kayarak geçiş sürerken null. */
    function range() {
      watch(cur);
      if (!cur.base) return null;
      return [Math.max(0.0045, Math.min(SHOW_FROM, cur.base * NEED_ZOOM)), Math.max(0.0025, Math.min(SHOW_FULL, cur.base * FULL_ZOOM))];
    }

    /** Modelin o anki yeri ve opaklığı; görünmüyorsa null. */
    function place() {
      const show = cur && range();
      const k = show && (!cur.visible || cur.visible()) ? 1 - smooth(Math.log(show[1]), Math.log(show[0]), Math.log(fov())) : 0;
      if (k <= 0) return null;
      const p = project(cur.ra, cur.dec), w = host.clientWidth, h = host.clientHeight;
      if (!p || !isFinite(p[0]) || !isFinite(p[1])) return null;
      const size = Math.round(Math.min(MAX_CSS, 0.95 * Math.min(w, h)));
      if (p[0] < -size / 2 || p[1] < -size / 2 || p[0] > w + size / 2 || p[1] > h + size / 2) return null;
      return { x: p[0], y: p[1], size, k };
    }

    function frame(now) {
      raf = 0;
      if (state !== "ready" || document.hidden) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      // hedef değişti: eski model solar, sonra yenisi kendi yerinde belirir
      if (next !== cur && (swap <= 0 || !place())) { cur = next; st = cur && { ...cur.look }; yaw = cur ? cur.seed[0] / 5 : 0; swap = 0; }
      const at = place();
      if (!at) { hide(); return; }                       // görünüm değişince wake() yeniden başlatır
      const fading = next !== cur ? -1 : swap < 1 ? 1 : 0;
      swap = clamp(swap + fading * (still.matches ? 1 : dt / 0.3), 0, 1);
      let moving = fading !== 0;
      const e = still.matches ? 1 : 1 - Math.exp(-dt * 4);
      for (const a of MORPH) {
        const dd = cur.look[a] - st[a];
        if (Math.abs(dd) > 1e-3 * Math.max(1, Math.abs(cur.look[a]))) { st[a] += dd * e; moving = true; } else st[a] = cur.look[a];
      }
      if (!still.matches) { T += dt; yaw = (yaw + dt * st.spin) % (2 * Math.PI); }

      cv.hidden = false;
      const a = at.k * swap;
      cv.style.width = cv.style.height = at.size + "px";
      cv.style.transform = `translate(${(at.x - at.size / 2).toFixed(1)}px, ${(at.y - at.size / 2).toFixed(1)}px)`;
      cv.style.opacity = a.toFixed(3);
      const was = disc || { x: 0, y: 0, r: 0, a: 0 };
      disc = { x: at.x, y: at.y, r: (st.R * at.size) / 2, a };
      if (onChange && (Math.abs(was.a - a) > 1e-3 || Math.abs(was.x - disc.x) + Math.abs(was.y - disc.y) + Math.abs(was.r - disc.r) > 0.5)) onChange();

      if (still.matches || now - lastDraw >= FRAME_MS) {
        lastDraw = now;
        // yavaş cihazda çözünürlük kendiliğinden düşer
        avg = avg * 0.85 + dt * 0.15;
        if (++seen > 14 && !still.matches) {
          if (avg > 1 / 34 && qual > 0.35) { qual = Math.max(0.35, qual * (avg > 1 / 15 ? 0.6 : 0.85)); seen = 0; }
          else if (avg < 1 / 55 && qual < 1 && seen > 150) { qual = Math.min(1, qual * 1.12); seen = 0; }
        }
        draw(Math.max(160, Math.round(at.size * Math.min(global.devicePixelRatio || 1, MAX_DPR) * qual)));
      }
      if (!still.matches || moving) raf = requestAnimationFrame(frame);
    }

    function wake() {
      if (!cur && !next) return;
      // model daha derlenirken yapılan yakınlaştırma da sayılsın
      if (cur) watch(cur);
      if (next && next !== cur) watch(next);
      if (state === "idle") build();
      if (state !== "ready" || raf) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
    document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });

    return {
      /** t: { id, ra, dec, look, visible } ya da null. Aynı kimlik yeniden verilirse yalnız değerler yumuşakça geçer. */
      set(t) {
        const n = t && t.look ? { ...t, seed: seedOf(t.id) } : null;
        const same = n && [cur, next].find((x) => x && x.id === n.id);
        if (same) n.base = same.base;
        if (n && cur && n.id === cur.id) cur = n;         // ör. Gaia kartının ayrıntıları sonradan indi
        next = n;
        wake();
      },
      wake,
      /** Haritadaki nokta ne kadar solsun: verilen konum modelinse modelin opaklığı, değilse 0. */
      cover: (ra, dec) => (disc && cur && cur.ra === ra && cur.dec === dec ? disc.a : 0),
      /** Ekran noktası modelin diskinde mi (tıklama arkadaki yıldıza gitmesin). */
      hit: (x, y) => !!disc && disc.a > 0.5 && Math.hypot(x - disc.x, y - disc.y) < disc.r,
      get disc() { return disc; },
      /** Bu tarayıcı modeli çizebilir mi. */
      get supported() { return state !== "none" && !!global.WebGL2RenderingContext; },
      /** Testler için. */
      get info() { return { state, base: cur && cur.base, id: cur && cur.id, look: cur && cur.look, disc, frames, qual, pixels: cv.width }; },
    };
  }

  global.LichStar3D = { create, fromStar, fromPulsar, seedOf };
})(window);
