/* Polyfill Array.prototype.at (audit 03/08/2026) : indisponible sur Safari
   < 15.4 (mars 2022), utilisé 16 fois dans ce fichier (courbes MMP, CTL/ATL,
   FTP…). Ne remplace rien s'il existe déjà nativement. */
if(!Array.prototype.at){
  Array.prototype.at=function(n){
    n=Math.trunc(n)||0; if(n<0) n+=this.length;
    return (n<0||n>=this.length)?undefined:this[n];
  };
}

/* ============================================================
   TÉLÉMÉTRIE D'ERREUR — capture window.onerror / unhandledrejection
   et logue via PF.logClientError (table client_errors, cf. migration
   0034). Best-effort, plafonné, jamais bloquant. window.PF n'est pas
   encore prêt à ce stade (sillance-integration.js est un module chargé
   en fin de page) → mise en file d'attente + vidage dès que possible.
   ============================================================ */
(function(){
  const MAX_REPORTS = 20;
  let sent = 0;
  const seen = new Set();
  const queue = [];
  function report(message, stack, context){
    if(sent >= MAX_REPORTS) return;
    const key = String(message).slice(0,200);
    if(seen.has(key)) return;   // évite le flood si une erreur boucle
    seen.add(key);
    const payload = { message, stack, url: location.href, context };
    if(window.PF?.logClientError){ sent++; window.PF.logClientError(payload).catch(()=>{}); }
    else queue.push(payload);
  }
  let tries = 0;
  const flush = setInterval(()=>{
    tries++;
    if(window.PF?.logClientError){
      while(queue.length && sent < MAX_REPORTS){ sent++; window.PF.logClientError(queue.shift()).catch(()=>{}); }
      clearInterval(flush);
    } else if(tries > 20) clearInterval(flush);   // ~10s, abandonne (mode démo sans cloud probable)
  }, 500);
  window.addEventListener('error', e=>{
    report(e.message || 'Erreur inconnue', e.error?.stack || null, { line:e.lineno, col:e.colno, file:e.filename });
  });
  window.addEventListener('unhandledrejection', e=>{
    const reason = e.reason;
    report(reason?.message || String(reason), reason?.stack || null, { kind:'unhandledrejection' });
  });
})();

/* ============================================================
   Sillance — logique
   ------------------------------------------------------------
   Enveloppé dans une IIFE (03/08/2026, constat architecture/perf de
   l'audit pré-prod : script applicatif entier en portée globale). Toute
   communication vers l'extérieur passe déjà par des assignations
   explicites à window (window.__pf_app, window.PF, window.loadStravaData,
   window.exportBilan…) — inchangées, elles continuent de fonctionner
   depuis l'intérieur d'une closure. Découpage modulaire (03/08/2026) :
   plus aucun onclick= en dur dans le HTML, tout est attaché en JS.
   ============================================================ */
(function(){
/* i18n (03/08/2026) : raccourci vers SilI18n.t — nommé "tr" (pas "t") car
   "t" est déjà utilisé partout dans ce fichier comme paramètre local pour
   "template" (tplCard(t,z), t.disc, t.title…). Ne traduit que le texte pur
   affiché à l'écran — jamais les valeurs qui servent aussi de clé de
   données (ex. noms de zones dans INTENSITY_MODELS, laissés en français
   volontairement : les toucher demanderait de séparer affichage/logique). */
function tr(key, vars){ return window.SilI18n ? SilI18n.t(key, vars) : key; }
const DATE_LOCALE = {fr:'fr-FR', en:'en-US', es:'es-ES'};
function localeStr(){ return DATE_LOCALE[window.SilI18n ? SilI18n.getLang() : 'fr'] || 'fr-FR'; }
const DISC = {
  swim:     {get label(){return tr('disc.swim')}, ico:'ic-waves',    color:'var(--swim)', get gear(){return [tr('gear.swim1'),tr('gear.swim2'),tr('gear.swim3')]}},
  bike:     {get label(){return tr('disc.bike')}, ico:'ic-bike',     color:'var(--bike)', get gear(){return [tr('gear.bike1'),tr('gear.bike2'),tr('gear.bike3'),tr('gear.bike4')]}},
  run:      {get label(){return tr('disc.run')},  ico:'ic-run',      color:'var(--run)', get gear(){return [tr('gear.run1'),tr('gear.run2')]}},
  strength: {get label(){return tr('disc.strength')}, ico:'ic-dumbbell', color:'var(--strength)', get gear(){return [tr('gear.strength1'),tr('gear.strength2')]}},
  hyrox:    {get label(){return tr('disc.hyrox')}, ico:'ic-zap',      color:'#FF8A3D', get gear(){return [tr('gear.hyrox1'),tr('gear.hyrox2'),tr('gear.hyrox3'),tr('gear.hyrox4')]}}
};
/* Icône HTML d'une discipline (usage innerHTML uniquement — pas dans <option>/textContent/SVG). */
function discIcon(d){ return d && d.ico ? `<i class="ic ${d.ico}"></i>` : ''; }
/* ============================================================
   HYROX — 8 stations officielles (avec 8 × 1 km course entre elles)
   Chaque station a une unité de mesure propre :
     - distance (m) : SkiErg, Sled Push, Sled Pull, Burpee Broad Jump,
                      Rowing, Farmers Carry, Sandbag Lunges
     - répétitions : Wall Balls
   Certaines stations ont un poids (réglable à la création).
   ============================================================ */
const HYROX_STATIONS = [
  {key:'ski',     name:'SkiErg',              unit:'m',   def:1000, weighted:false, short:'Ski'},
  {key:'sledpush',name:'Sled Push',           unit:'m',   def:50,   weighted:true,  wDef:152, short:'Push'},
  {key:'sledpull',name:'Sled Pull',           unit:'m',   def:50,   weighted:true,  wDef:103, short:'Pull'},
  {key:'burpee',  name:'Burpee Broad Jump',   unit:'m',   def:80,   weighted:false, short:'Burpee'},
  {key:'row',     name:'Rowing',              unit:'m',   def:1000, weighted:false, short:'Row'},
  {key:'farmer',  name:'Farmers Carry',       unit:'m',   def:200,  weighted:true,  wDef:24,  short:'Farmer'},
  {key:'lunges',  name:'Sandbag Lunges',      unit:'m',   def:100,  weighted:true,  wDef:20,  short:'Lunges'},
  {key:'wallball',name:'Wall Balls',          unit:'reps',def:100,  weighted:true,  wDef:9,   short:'W.Ball'}
];
function hyroxStation(key){ return HYROX_STATIONS.find(s=>s.key===key); }
/* Durée estimée d'une station (30/11/2026) : secondes par mètre ou par répétition,
   ordre de grandeur d'un athlète intermédiaire (1000 m SkiErg ≈ 4 min, 50 m de
   sled push ≈ 1 min 30, 100 wall balls ≈ 5 min). Même table côté serveur
   (_shared/intensity.ts). */
const HX_SEC_PER_UNIT = {ski:0.24, sledpush:1.8, sledpull:2.4, burpee:3, row:0.23, farmer:0.45, lunges:2.4, wallball:3};
function stationMinutes(ln){ const k=(hyroxStation(ln.station)||HYROX_STATIONS[0]).key; return (+ln.target||0)*(HX_SEC_PER_UNIT[k]||1)/60; }
/* Une séance Hyrox mélange stations et course : toute ligne qui n'est pas une
   station s'y lit comme de la course (allure, % VMA…). */
function lineDisc(ln){ return (builderState.disc==='hyrox' && ln && ln.type!=='station') ? 'run' : builderState.disc; }
/* matériel optionnel déclenché par mots-clés dans le titre de la séance.
   Ajoute ici tes propres tags (plaquettes, pull-buoy, etc.). */
const GEAR_TAGS = {
  // plaquettes, pull-buoy, palmes, tuba, home-trainer… : désormais détectés
  // par le catalogue du matériel (sillance-equipment.js, SilEquip.detect).
  'vma':'montre GPS', 'vo2max':'montre GPS',
  'longue':'ravitaillement (gels/barres)', 'ld':'ravitaillement (gels/barres)'
};
/* montre GPS recommandée dès qu'il y a une séance à intensité — une seule
   mention (« montre connectée » faisait doublon avec « montre GPS », retour
   Rowan 03/11/2026). Course : « baskets » + la paire du jour, celle choisie
   par le coach à la création de la séance (s.shoeId), sinon celle conseillée
   selon le type de séance parmi les paires de l'athlète (recommendShoe). */
function shoeForSession(s){
  if(!s || s.disc!=='run') return null;
  try {
    if(s.shoeId){ const g = GEAR.find(x=>x.id===s.shoeId); if(g) return g; }
    return recommendShoe(s)?.shoe || null;
  } catch(_){ return null; }   // GEAR pas encore déclaré au tout premier rendu
}
function gearForSession(s){
  let base = (DISC[s.disc].gear||[]).slice();
  const title = (s.title||'').toLowerCase();
  for(const k in GEAR_TAGS){ if(title.includes(k)) base.push(GEAR_TAGS[k]); }
  if(['Z4','Z5'].includes(s.zone) || /vma|vo2|seuil|intervalle|fractionn|lt2/i.test(title)) base.push('montre GPS');
  if(s.disc==='run'){
    const shoe = shoeForSession(s);
    if(shoe) base = base.map(g=> g===tr('gear.run1') ? tr('gear.shoesNamed', {name:shoe.name}) : g);
  }
  // Matériel demandé par la séance (coché par le coach ou détecté dans la
  // notation : « 400 pull plaquettes ») + capteurs que l'athlète POSSÈDE :
  // ceinture cardio pour une séance à intensité en course/vélo, capteur de
  // puissance pour le vélo (03/11/2026, demande Rowan).
  const EQ = window.SilEquip;
  if(EQ){
    const keys = new Set([...(s.gear||[]), ...EQ.detect(s)]);
    const intense = ['Z4','Z5'].includes(s.zone) || /vma|vo2|seuil|intervalle|fractionn|lt2/i.test(title);
    if(intense && ['run','bike'].includes(s.disc) && EQ.owns('hr_strap')) keys.add('hr_strap');
    if(s.disc==='bike' && EQ.owns('power_meter')) keys.add('power_meter');
    keys.forEach(k=> base.push(EQ.gearLabel(k)));
  }
  return [...new Set(base)];
}

/* ============================================================
   NUTRITION — consignes automatiques avant / pendant / après
   ------------------------------------------------------------
   Génère des conseils selon le type, l'intensité et la durée.
   Le coach peut surcharger via s.nutrition = {pre, during, post}.
   Repère le macronutriment clé (protéines / glucides) pour la
   notification post-synchro.
   ============================================================ */
/* Nutrition d'une séance (12/11/2026) :
   - le coach qui a créé la séance a masqué la nutrition (réglage) → rien chez l'athlète ;
   - consignes écrites ou validées par le coach (enregistrées depuis 0097) → affichées telles quelles ;
   - compte réel sans consigne → rien (plus de texte générique présenté comme une recommandation) ;
   - démo → suggestions automatiques par type de séance, comme avant. */
function nutritionForSession(s){
  const NONE={pre:'',during:'',post:'',key:'',none:true};
  if(s && s._nutriHidden && typeof mode!=='undefined' && mode==='athlete') return NONE;
  if(s && s.nutrition && (s.nutrition.pre||s.nutrition.post||s.nutrition.during)) return {...s.nutrition, key:s.nutrition.key||nutritionAuto({...s,nutrition:null}).key};
  if(window.PF?.user) return NONE;
  return nutritionAuto(s);
}
function nutritionAuto(s){
  const t=(s.title||'').toLowerCase();
  const dur=s.dur||0;
  const hard = ['Z4','Z5'].includes(s.zone) || /vma|vo2|seuil|intervalle|fractionn|lt2|sv2/i.test(t);
  const long = dur>=120;
  let pre, during='', post, key;
  if(long){
    pre=tr('nutriFull.longPre');
    during=tr('nutriFull.longDuring');
    post=tr('nutriFull.longPost');
    key='glucides';
  } else if(hard){
    pre=tr('nutriFull.hardPre');
    during=tr('nutriFull.hardDuring');
    post=tr('nutriFull.hardPost');
    key='protéines';
  } else {
    pre=tr('nutriFull.easyPre');
    during=tr('nutriFull.easyDuring');
    post=tr('nutriFull.easyPost');
    key='hydratation';
  }
  if(s.disc==='swim'){ during=tr('nutriFull.swimDuring'); }
  return {pre, during, post, key, auto:true};
}
/* phrase courte pour la notification "pense à prendre : X" */
function nutritionReminder(s){
  const n=nutritionForSession(s);
  if(n.key==='glucides') return tr('nutriReminder.carbs');
  if(n.key==='protéines') return tr('nutriReminder.protein');
  return tr('nutriReminder.hydrate');
}

/* ============================================================
   BIBLIOTHÈQUE VIDÉO — éducatifs & gammes
   ------------------------------------------------------------
   Pour ajouter une vidéo : remplis un objet ci-dessous.
      - id     : identifiant unique
      - disc   : swim | bike | run | strength
      - title  : nom affiché
      - dur    : durée (texte libre, ex "1:24")
      - level  : Débutant | Inter | Avancé
      - desc   : courte description / focus technique
      - tags   : mots-clés qui déclenchent le lien dans les séances
      - src    : URL de la vidéo (mp4 direct OU embed). Démo = vide.
      - poster : image d'aperçu (optionnel)
   Le champ src est laissé vide ici : branche tes vraies vidéos
   (hébergées chez toi, ou embed YouTube/Vimeo) côté production.
   ============================================================ */
const VIDEOS = [
  // --- Natation ---
  {id:'v1', disc:'swim', get title(){return tr('video.v1.title')}, dur:'1:24', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.v1.desc')}, tags:['rattrapé','rattrape'], src:''},
  {id:'v2', disc:'swim', get title(){return tr('video.v2.title')}, dur:'0:58', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.v2.desc')}, tags:['poings fermés','poings'], src:''},
  {id:'v3', disc:'swim', get title(){return tr('video.v3.title')}, dur:'1:10', get level(){return tr('videoLevel.beginner')},
   get desc(){return tr('video.v3.desc')}, tags:['battement','planche'], src:''},
  {id:'v4', disc:'swim', get title(){return tr('video.v4.title')}, dur:'1:05', get level(){return tr('videoLevel.beginner')},
   get desc(){return tr('video.v4.desc')}, tags:['respiration','3 temps'], src:''},
  {id:'v5', disc:'swim', get title(){return tr('video.v5.title')}, dur:'1:32', get level(){return tr('videoLevel.advanced')},
   get desc(){return tr('video.v5.desc')}, tags:['virage','culbute'], src:''},
  {id:'v6', disc:'swim', get title(){return tr('video.v6.title')}, dur:'1:18', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.v6.desc')}, tags:['plaquette','pull-buoy','pull'], src:''},
  // --- Course ---
  {id:'v7', disc:'run', get title(){return tr('video.v7.title')}, dur:'0:48', get level(){return tr('videoLevel.beginner')},
   get desc(){return tr('video.v7.desc')}, tags:['gammes','montées de genoux','genoux'], src:''},
  {id:'v8', disc:'run', get title(){return tr('video.v8.title')}, dur:'0:44', get level(){return tr('videoLevel.beginner')},
   get desc(){return tr('video.v8.desc')}, tags:['talons-fesses','gammes'], src:''},
  {id:'v9', disc:'run', get title(){return tr('video.v9.title')}, dur:'1:02', get level(){return tr('videoLevel.advanced')},
   get desc(){return tr('video.v9.desc')}, tags:['bondissantes','foulées','foulee'], src:''},
  {id:'v10', disc:'run', get title(){return tr('video.v10.title')}, dur:'0:55', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.v10.desc')}, tags:['lignes droites','strides','ligne'], src:''},
  // --- Vélo ---
  {id:'v11', disc:'bike', get title(){return tr('video.v11.title')}, dur:'1:15', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.v11.desc')}, tags:['vélocité','cadence'], src:''},
  {id:'v12', disc:'bike', get title(){return tr('video.v12.title')}, dur:'1:40', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.v12.desc')}, tags:['aéro','position','posture'], src:''},
  {id:'v13', disc:'bike', get title(){return tr('video.v13.title')}, dur:'1:08', get level(){return tr('videoLevel.advanced')},
   get desc(){return tr('video.v13.desc')}, tags:['danseuse','montée','grimpe'], src:''},
  // --- Renfo ---
  {id:'v14', disc:'strength', get title(){return tr('video.v14.title')}, dur:'1:00', get level(){return tr('videoLevel.beginner')},
   get desc(){return tr('video.v14.desc')}, tags:['gainage','planche'], src:''},
  {id:'v15', disc:'strength', get title(){return tr('video.v15.title')}, dur:'1:22', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.v15.desc')}, tags:['squat'], src:''},
  {id:'v16', disc:'strength', get title(){return tr('video.v16.title')}, dur:'0:52', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.v16.desc')}, tags:['fente','fentes'], src:''},
  // --- Hyrox (les 8 stations) ---
  {id:'h1', disc:'hyrox', get title(){return tr('video.h1.title')}, dur:'1:20', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.h1.desc')}, tags:['ski','skierg'], src:''},
  {id:'h2', disc:'hyrox', get title(){return tr('video.h2.title')}, dur:'1:05', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.h2.desc')}, tags:['sled push','sledpush','traîneau'], src:''},
  {id:'h3', disc:'hyrox', get title(){return tr('video.h3.title')}, dur:'1:12', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.h3.desc')}, tags:['sled pull','sledpull','tirage'], src:''},
  {id:'h4', disc:'hyrox', get title(){return tr('video.h4.title')}, dur:'0:58', get level(){return tr('videoLevel.advanced')},
   get desc(){return tr('video.h4.desc')}, tags:['burpee','broad jump'], src:''},
  {id:'h5', disc:'hyrox', get title(){return tr('video.h5.title')}, dur:'1:15', get level(){return tr('videoLevel.beginner')},
   get desc(){return tr('video.h5.desc')}, tags:['row','rowing','rameur'], src:''},
  {id:'h6', disc:'hyrox', get title(){return tr('video.h6.title')}, dur:'0:50', get level(){return tr('videoLevel.beginner')},
   get desc(){return tr('video.h6.desc')}, tags:['farmer','farmers carry','port'], src:''},
  {id:'h7', disc:'hyrox', get title(){return tr('video.h7.title')}, dur:'1:08', get level(){return tr('videoLevel.advanced')},
   get desc(){return tr('video.h7.desc')}, tags:['lunges','sandbag','fentes lestées'], src:''},
  {id:'h8', disc:'hyrox', get title(){return tr('video.h8.title')}, dur:'1:00', get level(){return tr('videoLevel.inter')},
   get desc(){return tr('video.h8.desc')}, tags:['wallball','wall balls','wall ball'], src:''}
];
/* trouve la vidéo liée à une séance d'après son titre/description */
function videoForSession(s){
  const txt = ((s.title||'')+' '+(s.desc||'')).toLowerCase();
  // 1. correspondance directe par tag
  let hit = VIDEOS.find(v => v.disc===s.disc && v.tags.some(t=>txt.includes(t)))
         || VIDEOS.find(v => v.tags.some(t=>txt.includes(t)));
  if(hit) return hit;
  // 2. fallback intelligent pour les séances techniques/qualité courantes
  if(s.disc==='swim' && /natation|technique|éducatif|educatif/.test(txt))
    return VIDEOS.find(v=>v.id==='v1'); // crawl rattrapé par défaut
  if(s.disc==='run' && /vma|vo2|piste|intervalle|fractionn|seuil|lt/.test(txt))
    return VIDEOS.find(v=>v.id==='v7'); // gammes montées de genoux
  if(s.disc==='bike' && /vo2|ht|home|intervalle|ftp|seuil/.test(txt))
    return VIDEOS.find(v=>v.id==='v11'); // vélocité
  if(s.disc==='strength' || /renfo|gainage/.test(txt))
    return VIDEOS.find(v=>v.id==='v14'); // gainage
  return null;
}

/* ============================================================
   RÉFÉRENCES D'INTENSITÉ DE L'ATHLÈTE
   ------------------------------------------------------------
   Le coach planifie selon CE QUE L'ATHLÈTE A COMME RÉFÉRENCE :
   certains ont des zones lactate, d'autres juste une VMA, etc.
   On stocke toutes les références disponibles ; l'éditeur de
   séance laisse choisir laquelle utiliser pour chaque bloc.
   Backend : ces valeurs viennent du profil de chaque athlète.
   ============================================================ */
const ATHLETE_REF = {
  // — Vélo —
  ftp: 310,        // W
  pma: 415,        // W
  cpBike: 300,     // puissance critique W (optionnel)
  // — Course —
  vma: 20.3,       // km/h
  cv: 18.4,        // vitesse critique km/h
  seuilRun: 210,   // allure seuil en s/km (3'30")
  // — Natation —
  css: 98,         // critical swim speed : s/100m (1'38")
  // — FC —
  fcMax: 190, fcRepos: 47,
  // — Tests de profil (démo) : 50 m lancé en course (s), 50 m nage (s), meilleure puissance sur 5 s (W)
  sprint50Run: 6.9, swim50: 36, p5s: 1080,
  // — HRV (variabilité de fréquence cardiaque, rMSSD ms) — base de repos
  //   sur 7 jours, sert de référence pour détecter une chute. null = l'athlète
  //   ne suit pas le HRV. Renseignée par la montre/bracelet ou à la main.
  hrvBase: 62,
  // Dernière modification des références physio (demo : ancienne, pour
  // illustrer le rappel de retest). En prod, vient de athlete_profiles.updated_at.
  updatedAt: new Date(Date.now()-1000*60*60*24*132).toISOString()
};
/* Statut HRV du matin par rapport à la base 7 j : une baisse marquée
   (< 92 % de la base) = stress/fatigue/début d'infection → à surveiller. */
function hrvStatus(hrv, base){
  base = base || (typeof ATHLETE_REF!=='undefined' ? ATHLETE_REF.hrvBase : null);
  if(!hrv || !base) return null;
  const r = hrv/base;
  if(r < 0.85) return {level:'low',  c:'var(--run)',  txt:tr('hrv.low'), pct:Math.round((r-1)*100)};
  if(r < 0.92) return {level:'warn', c:'var(--bike)', txt:tr('hrv.warn'), pct:Math.round((r-1)*100)};
  if(r > 1.08) return {level:'high', c:'var(--good)', txt:tr('hrv.high'), pct:Math.round((r-1)*100)};
  return {level:'ok', c:'var(--good)', txt:tr('hrv.ok'), pct:Math.round((r-1)*100)};
}

/* Définition des "modèles de zones" sélectionnables par bloc.
   Chaque référence sait calculer une cible à partir d'un % ou d'une zone. */
const INTENSITY_MODELS = {
  // VÉLO — puissance
  ftp:  {disc:'bike', label:'% FTP', unit:'W', ref:()=>ATHLETE_REF.ftp,
         zones:[['Z1 Récup',0,55],['Z2 Endurance',56,75],['Z3 Tempo',76,90],['Z4 Seuil',91,105],['Z5 VO2max',106,120],['Z6 Anaérobie',121,150]]},
  pma:  {disc:'bike', label:'% PMA', unit:'W', ref:()=>ATHLETE_REF.pma,
         zones:[['Endurance',0,60],['Tempo',60,75],['Seuil',75,85],['VO2max',85,100],['Sur-PMA',100,120]]},
  cpBike:{disc:'bike', label:'% Puissance critique', unit:'W', ref:()=>ATHLETE_REF.cpBike,
         zones:[['Sous-CP',0,95],['Autour CP',95,105],['Sur-CP',105,130]]},
  // COURSE — vitesse / allure
  vma:  {disc:'run', label:'% VMA', unit:'kmh', ref:()=>ATHLETE_REF.vma,
         zones:[['Z1 Récup',0,60],['Z2 Endurance',60,75],['Z3 Tempo',75,85],['Z4 Seuil',85,92],['Z5 VO2max',92,100],['Z6 Vitesse',100,115]]},
  cv:   {disc:'run', label:'% Vitesse critique', unit:'kmh', ref:()=>ATHLETE_REF.cv,
         zones:[['Sous-CV',0,95],['Autour CV',95,103],['Sur-CV',103,115]]},
  seuilRun:{disc:'run', label:'% allure seuil', unit:'pace', ref:()=>ATHLETE_REF.seuilRun, invert:true,
         zones:[['Endurance',115,108],['Marathon',108,103],['Seuil',103,98],['10K',98,94],['VMA',94,88]]},
  // NATATION — temps/100m
  css:  {disc:'swim', label:'% CSS (vitesse critique nat)', unit:'pace100', ref:()=>ATHLETE_REF.css, invert:true,
         zones:[['Récup',115,108],['Aérobie',108,103],['Seuil (CSS)',103,98],['VO2max',98,92],['Vitesse',92,85]]},
  // UNIVERSEL — FC
  fc:   {disc:'all', get label(){ return fcRestOk()?'% FC de réserve':'% FC max'; }, unit:'bpm', ref:()=>ATHLETE_REF.fcMax,
         zones:[['Z1',0,60],['Z2',60,70],['Z3',70,80],['Z4',80,90],['Z5',90,100]]}
};

/* ============================================================
   ZONES DE TRAVAIL PERSONNALISÉES PAR ATHLÈTE (#5 retour coach)
   ------------------------------------------------------------
   Par défaut : les zones de INTENSITY_MODELS (partagées). Le coach
   peut redéfinir, par athlète et par modèle (FTP, VMA, FC…), ses
   propres zones (nom + borne haute %). Stockées par athlète
   (localStorage + hook backend PF.saveAthleteZones). Utilisées partout
   où une zone est nommée (builder, analyse). La borne basse d'une zone
   = la borne haute de la précédente. Les modèles en allure (inversés :
   seuilRun, css) gardent les zones standard pour l'instant.
   ============================================================ */
const CUSTOM_ZONES = {};   // { athleteId: { modelKey: [[nom, lo, hi], ...] } }
function zoneAthleteId(){
  if(typeof mode!=='undefined' && mode==='coach' && typeof currentAthleteId!=='undefined' && currentAthleteId) return currentAthleteId;
  return (window.PF && PF.user && PF.user.id) || '_self';
}
/* FC de réserve (Karvonen, 13/11/2026) : si la FC de repos est connue, % → repos + % × (max − repos).
   Même règle que le serveur (_shared/intensity.ts hrAt / pctOfHr). Sinon % de FC max. */
function fcRestOk(max){ const R=(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF)||{}; const m=max||+R.fcMax||0, r=+R.fcRepos||0; return (m && r>=30 && r<m-40) ? r : 0; }
function fcAt(pct, max){ const R=(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF)||{}; const m=max||+R.fcMax||0, r=fcRestOk(m); return r ? r+pct/100*(m-r) : m*pct/100; }
function fcPctOf(bpm, max){ const R=(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF)||{}; const m=max||+R.fcMax||0, r=fcRestOk(m); if(!m) return 0; return r ? (bpm-r)/(m-r)*100 : bpm/m*100; }
function zonesFor(modelKey, aid){
  aid = aid || zoneAthleteId();
  const c = CUSTOM_ZONES[aid] && CUSTOM_ZONES[aid][modelKey];
  if(c && c.length) return c;
  return (INTENSITY_MODELS[modelKey] && INTENSITY_MODELS[modelKey].zones) || [];
}
function hasCustomZones(modelKey, aid){
  aid = aid || zoneAthleteId();
  return !!(CUSTOM_ZONES[aid] && CUSTOM_ZONES[aid][modelKey] && CUSTOM_ZONES[aid][modelKey].length);
}
/* Couleurs des zones au choix de l'utilisateur (17/11/2026, sillance-zone-colors.js) :
   une seule source pour toutes les couleurs de zones de l'app. Sans réglage : couleurs Sillance. */
const ZONE_DEFAULT = {Z1:'#2FD9FF',Z2:'#39E6A3',Z3:'#FFD43D',Z4:'#FFB13D',Z5:'#FF5470',Z6:'#E36BFF'};
const ZONE_RAMP_DEFAULT = ['#2FD9FF','#39E6A3','#FFD43D','#FFB13D','#FF7A3D','#FF5470','#E0457A'];
// 18/11/2026 (retour Rowan) : le reste de l'app garde les couleurs Sillance (forme, semaine, planning…).
// Les couleurs choisies dans Paramètres ne s'appliquent qu'aux graphiques d'une SÉANCE réalisée
// (courbe cardio par zone, zones des tours) : ceux qu'on partage en Story.
function zonePal(){ return ZONE_DEFAULT; }
function sessionPal(){ try{ return (window.SilZoneColors && SilZoneColors.colors()) || ZONE_DEFAULT; }catch(e){ return ZONE_DEFAULT; } }
function mixHex(a,b){ const p=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)); const x=p(a), y=p(b); return '#'+x.map((v,i)=>Math.round((v+y[i])/2).toString(16).padStart(2,'0')).join(''); }
function zoneRampFrom(c){
  if(['Z1','Z2','Z3','Z4','Z5','Z6'].every(z=>String(c[z]).toUpperCase()===ZONE_DEFAULT[z])) return ZONE_RAMP_DEFAULT.slice();
  return [c.Z1,c.Z2,c.Z3,c.Z4,mixHex(c.Z4,c.Z5),c.Z5,c.Z6];
}
const ZONE_RAMP = zoneRampFrom(zonePal());
function zoneColorAt(i, total){
  if(total<=1) return ZONE_RAMP[1];
  const idx = Math.round((i/(total-1))*(ZONE_RAMP.length-1));
  return ZONE_RAMP[Math.max(0,Math.min(ZONE_RAMP.length-1, idx))];
}
// Piste du slider d'intensité peinte par bandes de zones réelles (celles du
// modèle choisi — %FTP, %VMA, %FC max…, ou les zones perso de l'athlète),
// plutôt que l'ancien dégradé fixe à 3 couleurs identique quel que soit le
// modèle. Bandes dures (pas de fondu) : une zone est une catégorie, pas un
// continuum. `min`/`max` = bornes du slider (40-130 en dur partout où il est
// utilisé aujourd'hui) ; une zone inversée (lo>hi, ex. allures) est bornée
// dans le bon sens avant calcul des % de piste.
function zoneGradientFor(modelKey, min, max){
  const FALLBACK = 'linear-gradient(90deg,var(--good),var(--bike),var(--run))';
  const zList = zonesFor(modelKey);
  if(!zList || !zList.length) return FALLBACK;
  const stops = [];
  zList.forEach((z,i)=>{
    const color = zoneColorAt(i, zList.length);
    const lo = Math.max(min, Math.min(z[1], z[2]));
    const hi = Math.min(max, Math.max(z[1], z[2]));
    if(hi<=lo) return;
    const pLo = ((lo-min)/(max-min))*100;
    const pHi = ((hi-min)/(max-min))*100;
    stops.push(`${color} ${pLo.toFixed(1)}%`, `${color} ${pHi.toFixed(1)}%`);
  });
  return stops.length ? `linear-gradient(90deg,${stops.join(',')})` : FALLBACK;
}
function loadCustomZones(){
  try{ const raw=localStorage.getItem('sil_custom_zones'); if(raw) Object.assign(CUSTOM_ZONES, JSON.parse(raw)); }catch(e){}
}
function persistCustomZones(aid){
  try{ localStorage.setItem('sil_custom_zones', JSON.stringify(CUSTOM_ZONES)); }catch(e){}
  if(window.PF && PF.user && PF.saveAthleteZones){
    try{ PF.saveAthleteZones(aid||zoneAthleteId(), CUSTOM_ZONES[aid||zoneAthleteId()]||{})
      .catch(e=>console.warn('[PF] saveAthleteZones',e)); }catch(e){}
  }
}
loadCustomZones();

/* Convertit un % de référence en cible affichable selon l'unité */
function computeTarget(modelKey, pct){
  const m = INTENSITY_MODELS[modelKey];
  if(!m) return '';
  const base = m.ref();
  if(m.unit==='W')   return Math.round(base*pct/100)+' W';
  if(m.unit==='bpm') return Math.round(fcAt(pct))+' bpm';
  if(m.unit==='kmh'){ const v=base*pct/100; return v.toFixed(1)+' km/h · '+paceFromKmh(v); }
  if(m.unit==='pace'){ // base en s/km ; pct>100 = plus lent
    const s=Math.round(base*pct/100); return paceStr(s)+'/km'; }
  if(m.unit==='pace100'){ const s=Math.round(base*pct/100); return paceStr(s)+'/100m'; }
  return '';
}
// "65–75%" si une tolérance est réglée sur la ligne, "70%" sinon — texte du
// % affiché (bulle du slider, cf. ln-pct) et de la puce ± lue par le coach.
function pctRangeText(pct, tol){ return tol ? `${Math.max(1,pct-tol)}–${pct+tol}` : `${pct}`; }
// Variante "plage" de computeTarget — utilisée quand une ligne porte une
// tolérance (ln.pctTol>0, ex. "70% VMA ± 5" → "65–75% · 11.2–12.9 km/h"),
// cf. demande coach du 19/10/2026 ("entre 65 et 70%" plutôt qu'un % figé).
// Sans tolérance, se comporte exactement comme computeTarget (texte identique).
function computeTargetRange(modelKey, pct, tol){
  const m = INTENSITY_MODELS[modelKey];
  if(!m || !tol) return computeTarget(modelKey, pct);
  const base = m.ref();
  const lo = Math.max(1, pct-tol), hi = pct+tol;
  if(m.unit==='W')   return `${Math.round(base*lo/100)}–${Math.round(base*hi/100)} W`;
  if(m.unit==='bpm') return `${Math.round(fcAt(lo))}–${Math.round(fcAt(hi))} bpm`;
  if(m.unit==='kmh'){
    const vLo=base*lo/100, vHi=base*hi/100;
    // l'allure est inversement proportionnelle à la vitesse : la borne basse
    // de vitesse donne l'allure la PLUS LENTE (et inversement) — à inverser.
    return `${vLo.toFixed(1)}–${vHi.toFixed(1)} km/h · ${paceFromKmh(vHi)}–${paceFromKmh(vLo)}`;
  }
  if(m.unit==='pace'){
    const sLo=Math.round(base*lo/100), sHi=Math.round(base*hi/100);
    return `${paceStr(Math.min(sLo,sHi))}–${paceStr(Math.max(sLo,sHi))}/km`;
  }
  if(m.unit==='pace100'){
    const sLo=Math.round(base*lo/100), sHi=Math.round(base*hi/100);
    return `${paceStr(Math.min(sLo,sHi))}–${paceStr(Math.max(sLo,sHi))}/100m`;
  }
  return '';
}
function paceStr(s){ return Math.floor(s/60)+"'"+String(Math.round(s%60)).padStart(2,'0')+'"'; }
function paceFromKmh(kmh){ return paceStr(3600/kmh)+'/km'; }
const TEMPLATES = [
  {id:'t1', disc:'swim', get title(){return tr('tpl.t1.title')}, dur:60, tss:45, zone:'Z2',
   get desc(){return tr('tpl.t1.desc')}},
  {id:'t2', disc:'swim', get title(){return tr('tpl.t2.title')}, dur:75, tss:70, zone:'Z4',
   get desc(){return tr('tpl.t2.desc')}},
  {id:'t3', disc:'bike', get title(){return tr('tpl.t3.title')}, dur:150, tss:95, zone:'Z2',
   get desc(){return tr('tpl.t3.desc')}},
  {id:'t4', disc:'bike', get title(){return tr('tpl.t4.title')}, dur:90, tss:88, zone:'Z4',
   get desc(){return tr('tpl.t4.desc')}},
  {id:'t5', disc:'run', get title(){return tr('tpl.t5.title')}, dur:50, tss:42, zone:'Z2',
   get desc(){return tr('tpl.t5.desc')}},
  {id:'t6', disc:'run', get title(){return tr('tpl.t6.title')}, dur:65, tss:75, zone:'Z5',
   get desc(){return tr('tpl.t6.desc')}},
  {id:'t7', disc:'run', get title(){return tr('tpl.t7.title')}, dur:80, tss:85, zone:'Z3',
   get desc(){return tr('tpl.t7.desc')}},
  {id:'t8', disc:'strength', get title(){return tr('tpl.t8.title')}, dur:40, tss:25, zone:'—',
   get desc(){return tr('tpl.t8.desc')}},
  {id:'t9', disc:'swim', get title(){return tr('tpl.t9.title')}, dur:95, tss:85, zone:'Z4',
   get desc(){return tr('tpl.t9.desc')}},
  {id:'t10', disc:'swim', get title(){return tr('tpl.t10.title')}, dur:90, tss:82, zone:'Z4',
   get desc(){return tr('tpl.t10.desc')}},
  {id:'t11', disc:'swim', get title(){return tr('tpl.t11.title')}, dur:85, tss:78, zone:'Z3',
   get desc(){return tr('tpl.t11.desc')}},
  {id:'t12', disc:'swim', get title(){return tr('tpl.t12.title')}, dur:90, tss:80, zone:'Z3',
   get desc(){return tr('tpl.t12.desc')}},
  {id:'t13', disc:'swim', get title(){return tr('tpl.t13.title')}, dur:80, tss:68, zone:'Z3',
   get desc(){return tr('tpl.t13.desc')}},
  {id:'t14', disc:'swim', get title(){return tr('tpl.t14.title')}, dur:85, tss:75, zone:'Z3',
   get desc(){return tr('tpl.t14.desc')}},
  {id:'t15', disc:'swim', get title(){return tr('tpl.t15.title')}, dur:80, tss:72, zone:'Z3',
   get desc(){return tr('tpl.t15.desc')}},
  {id:'t16', disc:'swim', get title(){return tr('tpl.t16.title')}, dur:95, tss:75, zone:'Z3',
   get desc(){return tr('tpl.t16.desc')}},
  {id:'t17', disc:'swim', get title(){return tr('tpl.t17.title')}, dur:85, tss:60, zone:'Z2',
   get desc(){return tr('tpl.t17.desc')}},
  {id:'t18', disc:'swim', get title(){return tr('tpl.t18.title')}, dur:70, tss:50, zone:'Z2',
   get desc(){return tr('tpl.t18.desc')}}
];

/* ---- état (en mémoire — branchez votre backend ici) ---- */
let weekOffset = 0;
// Vue jour/semaine du calendrier (demande Rowan 18/09/2026, surtout pour
// l'app mobile où 7 colonnes empilées sont peu lisibles). dayIndex = jour
// affiché en vue "jour" (0=lundi..6=dimanche), init sur AUJOURD'HUI.
let calViewMode = localStorage.getItem('sil_cal_view') || 'week';
let dayIndex = (new Date().getDay()+6)%7;
// Nombre de semaines empilées affichées en vue "semaine" (demande Rowan
// 28/09/2026 : Quentin ne trouvait pas comment planifier au-delà de la
// semaine courante). 1 par défaut, sinon 3/5/10 — on scrolle la PAGE, pas
// un panneau interne, cf. .cal-grid-multi.
const WEEKS_SHOWN_OPTIONS = [1,3,5,10];
let weeksShown = WEEKS_SHOWN_OPTIONS.includes(+localStorage.getItem('sil_cal_weeks')) ? +localStorage.getItem('sil_cal_weeks') : 1;
// Calendrier de l'onglet Club (créneaux + compétitions + inscriptions de
// tout le club) — navigation/affichage INDÉPENDANTS du calendrier coach/
// athlète ci-dessus (même famille de contrôles, même options de semaines).
let clubCalWeekOffset = 0;
let clubCalWeeksShown = WEEKS_SHOWN_OPTIONS.includes(+localStorage.getItem('sil_club_cal_weeks')) ? +localStorage.getItem('sil_club_cal_weeks') : 3;
let clubCalGroupFilter = null; // null = tous les groupes
let mode = 'coach';
let uid = 100;
const planning = {}; // clé "YYYY-MM-DD" -> [sessions]
const realised = {}; // clé "YYYY-MM-DD" -> [activités réalisées importées (Strava/Coros/…)], posées sur leur jour
function fmtDur(min){ const h=Math.floor(min/60), m=min%60; return h?`${h}h${String(m).padStart(2,'0')}`:`${m}min`; }
// Durée d'une LIGNE (h/m/s, cf. ln-dur-hms) en libellé court. Avant l'ajout
// des champs heures/secondes au builder (19/10/2026), ces affichages ne
// lisaient que ln.dur.m — une ligne de 1h30 ou de 45s s'affichait "0'".
function fmtLineDur(d){
  d = d||{}; const h=d.h||0, m=d.m||0, s=d.s||0;
  if(h) return `${h}h${String(m).padStart(2,'0')}`;
  if(m) return s ? `${m}'${String(s).padStart(2,'0')}"` : `${m}'`;
  return `${s}"`;
}

/* ============================================================
   COACH — roster d'athlètes suivis (sélecteur riche, style Nolio/iDO)
   ------------------------------------------------------------
   Le coach choisit QUEL athlète il regarde : le calendrier, la charge
   et la fraîcheur affichés sont ceux de l'athlète sélectionné.
   Chaque entrée montre la forme du check-in DU MATIN + la prochaine
   course : le coach repère d'un coup d'œil qui a besoin d'un
   allègement avant même d'ouvrir son plan.
   En démo : 6 athlètes fictifs, plans dérivés du plan de base avec
   une assiduité propre à chacun. Connecté : le roster réel (Supabase)
   remplace la démo via setCoachAthletes().
   ============================================================ */
const COACH_ROSTER = [
 {id:'a1', name:'Léa Fontan',     ini:'LF', color:'#46C2D8', checkin:{sommeil:8,fatigue:3,motivation:8,cyclePhase:'follicular',cycleDay:9}, race:{name:'Gorillaman · Sprint',   days:22}, group:'g3', drop:0,    comp:1.0,  planGap:null, refsUpdatedAt:new Date(Date.now()-1000*60*60*24*10).toISOString(),
  races:[
    {name:'Tri de Balma (M)', location:'Balma', days:-70, priority:'B', type:'tri', result:'1:58:32 · 4e SF'},
    {name:'10 km de Muret', location:'Muret', days:-40, priority:'C', type:'run', result:'42:18 · 3e V2'},
    {name:'Gorillaman · Sprint', location:'Gorille', days:22, priority:'A', type:'tri'},
    {name:'70.3 Vichy', location:'Vichy', days:130, priority:'A', type:'tri'},
  ],
  gear:[
    {id:'g1', type:'shoe', name:'Nike Pegasus 40', km:612, max:900, price:130, cat:'daily', comm:870, notified:[540]},
    {id:'g2', type:'shoe', name:'Saucony Endorphin Speed 4', km:284, max:650, price:180, cat:'tempo', comm:630, notified:[]},
    {id:'g3', type:'shoe', name:'Asics Metaspeed Sky Paris', km:118, max:350, price:250, cat:'race', comm:320, notified:[]},
    {id:'g4', type:'bike', name:'Canyon Ultimate CF', km:4380, max:20000, price:3200, cat:null, comm:null, notified:[]},
  ]},
 {id:'a2', name:'Marc Delieux',   ini:'MD', color:'#D9962F', checkin:{sommeil:5,fatigue:7,motivation:5,dispo:'fatigue',get dispoNote(){return tr('demoNote.a2')},hrv:56}, race:{name:'Marathon de Toulouse',  days:60}, drop:0.18, comp:0.55, planGap:'h48', refsUpdatedAt:new Date(Date.now()-1000*60*60*24*210).toISOString(),
  races:[
    {name:'Semi de Colomiers', location:'Colomiers', days:-55, priority:'C', type:'run', result:'1:32:10'},
    {name:'Marathon de Toulouse', location:'Toulouse', days:60, priority:'A', type:'run'},
  ],
  gear:[
    {id:'g5', type:'shoe', name:'Adidas Boston 12', km:723, max:700, price:150, cat:'tempo', comm:660, notified:[420,595,700]},
    {id:'g6', type:'shoe', name:'Adidas Ultraboost Light', km:214, max:850, price:180, cat:'daily', comm:800, notified:[]},
  ]},
 {id:'a3', name:'Chloé Vasseur',  ini:'CV', color:'#8E7FD0', checkin:{sommeil:7,fatigue:4,motivation:8,cyclePhase:'luteal',cycleDay:24}, race:{name:'HYROX Bordeaux',        days:35}, group:'g6', drop:0.10, comp:0.95, planGap:null, refsUpdatedAt:new Date(Date.now()-1000*60*60*24*25).toISOString(),
  races:[
    {name:'HYROX Bordeaux', location:'Bordeaux', days:35, priority:'A', type:'hyrox'},
    {name:'HYROX Lyon', location:'Lyon', days:150, priority:'B', type:'hyrox'},
  ],
  gear:[
    {id:'g7', type:'shoe', name:'Puma Deviate Nitro 3', km:405, max:700, price:160, cat:'tempo', comm:650, notified:[420]},
  ]},
 {id:'a4', name:'Théo Rambert',   ini:'TR', color:'#DD5C72', checkin:{sommeil:6,fatigue:5,motivation:6,dispo:'blesse',get dispoNote(){return tr('demoNote.a4')},hrv:60}, race:{name:'Semi de Blagnac',       days:14}, group:'g3', drop:0.25, comp:0.70, planGap:'h24', refsUpdatedAt:new Date(Date.now()-1000*60*60*24*104).toISOString(),
  gear:[
    {id:'g8', type:'shoe', name:'Asics Novablast 5', km:648, max:750, price:150, cat:'tempo', comm:710, notified:[450,638]},
    {id:'g9', type:'bike', name:'BMC Roadmachine', km:2150, max:20000, price:2400, cat:null, comm:null, notified:[]},
  ]},
 {id:'a5', name:'Emma Laurens',   ini:'EL', color:'#35C58C', checkin:{sommeil:9,fatigue:2,motivation:9,cyclePhase:'menstrual',cycleDay:2}, race:{name:'70.3 Aix-en-Provence',  days:98}, group:'g4', drop:0.30, comp:1.0,  planGap:'h72', refsUpdatedAt:new Date(Date.now()-1000*60*60*24*45).toISOString(),
  gear:[]},
 {id:'a6', name:'Sofiane Kerbal', ini:'SK', color:'#FF8A3D', checkin:{sommeil:4,fatigue:8,motivation:4,dispo:'malade',get dispoNote(){return tr('demoNote.a6')},hrv:48}, race:{name:'10 km de Toulouse',     days:9},  drop:0.15, comp:0.35, planGap:'h72',
  gear:[]},
];
let ROSTER = COACH_ROSTER;     // remplacé par le roster réel une fois connecté
window.ROSTER = ROSTER;        // alias lecture/écriture pour sillance-integration.js (précharge des courses)
let rosterIsReal = false;
let selectedAthleteIdx = 0;
let currentAthleteId = null;   // id Supabase (mode réel uniquement)

function athForme(a){ return a.checkin ? Math.round((a.checkin.sommeil + (10-a.checkin.fatigue) + a.checkin.motivation)/30*100) : null; }
function athFormeColor(s){ return s==null ? 'var(--muted)' : s>=75 ? 'var(--good)' : s>=55 ? 'var(--bike)' : 'var(--run)'; }
/* Journal dispo/blessure : l'athlète signale sa disponibilité au check-in,
   le coach la voit (bandeau, sélecteur, table de suivi). */
const DISPO_META = {
  ok:     {get l(){return tr('dispo.ok')},      c:'var(--good)', ic:'ic-check'},
  fatigue:{get l(){return tr('dispo.fatigue')}, c:'var(--bike)', ic:'ic-battery'},
  malade: {get l(){return tr('dispo.malade')},  c:'#FF8A4D',     ic:'ic-thermometer'},
  blesse: {get l(){return tr('dispo.blesse')},  c:'var(--run)',  ic:'ic-alert-triangle'}
};
function athDispo(a){ const d=a&&a.checkin&&a.checkin.dispo; return (d&&DISPO_META[d])?d:null; }
/* Texte déjà échappé au chargement (sillance-integration.js esc) : on le décode avant de
   ré-échapper, sinon « 3' » devenait « 3&amp;#39; » à l'écran (13/11/2026). */
function plainText(t){ return String(t||'').replace(/&(amp|lt|gt|quot|#39);/g, (m,e)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"}[e])); }
function dispoSafe(t){ return plainText(t).replace(/[<>&"]/g, c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c])); }

/* ============================================================
   PHYSIO FÉMININE — suivi du cycle menstruel (opt-in, sensible)
   ------------------------------------------------------------
   Donnée de santé (art.9 RGPD) : facultative, activée par l'athlète,
   visible du coach pour adapter l'entraînement au jour du cycle.
   Repères d'adaptation issus de la littérature (indicatifs, à croiser
   avec le ressenti — la réponse est très individuelle).
   ============================================================ */
const CYCLE_META = {
  menstrual: {get l(){return tr('cycle.menstrual.l')},  short:'J1–5',   c:'#DD5C72', ic:'ic-waves',
    get tip(){return tr('cycle.menstrual.tip')}},
  follicular:{get l(){return tr('cycle.follicular.l')}, short:'J6–13',  c:'#35C58C', ic:'ic-zap',
    get tip(){return tr('cycle.follicular.tip')}},
  ovulation: {get l(){return tr('cycle.ovulation.l')},  short:'~J14',   c:'#46C2D8', ic:'ic-target',
    get tip(){return tr('cycle.ovulation.tip')}},
  luteal:    {get l(){return tr('cycle.luteal.l')},     short:'J15–28', c:'#D9962F', ic:'ic-thermometer',
    get tip(){return tr('cycle.luteal.tip')}}
};
/* phase auto-déduite du jour de cycle (repère 28 j, ajusté au ressenti) */
function cyclePhaseFromDay(d){
  if(!d||d<1) return null;
  if(d<=5) return 'menstrual';
  if(d<=13) return 'follicular';
  if(d<=15) return 'ovulation';
  return 'luteal';
}
function athCycle(a){ const p=a&&a.checkin&&a.checkin.cyclePhase; return (p&&CYCLE_META[p])?p:null; }
function athNote(s){ return s==null ? '' : s>=75 ? tr('athNote.ready') : s>=55 ? tr('athNote.watch') : tr('athNote.lighten'); }

function setCoachAthletes(list, defaultId){
  // Appelé uniquement au login réel : on remplace TOUJOURS le roster de démo,
  // même par une liste vide — un vrai coach sans athlète ne doit pas voir les
  // athlètes de démonstration (Léa, Marc…) comme si c'étaient les siens.
  ROSTER = (list||[]).map(a=>({ id:a.id, name:a.name,
    ini:(a.name||'?').split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase(),
    color:'#46C2D8', checkin:a.checkin||null, race:null, refsUpdatedAt:a.refsUpdatedAt||null,
    group:a.group||null }));
  window.ROSTER = ROSTER;
  rosterIsReal = true;
  selectedAthleteIdx = ROSTER.length ? Math.max(0, ROSTER.findIndex(a=>a.id===defaultId)) : 0;
  currentAthleteId = defaultId || (ROSTER[0] && ROSTER[0].id) || null;
  renderAthPicker();
  updatePlanAthleteVisibility();
  // Sans ça, la carte "Athlète suivi" et le bandeau "Prochaine course" en haut
  // du dashboard restaient figés sur l'athlète de DÉMO (Léa Fontan, Gorillaman)
  // pour TOUT coach réel, jusqu'à ce qu'il clique lui-même un athlète dans le
  // sélecteur — aucun autre appel de l'hydratation ne les rafraîchit (trouvé
  // en testant en direct le 16/10/2026, pas visible à la seule lecture du code).
  renderCoachBand();
  updateRaceBanner();
}
function updatePlanAthleteVisibility(){
  const el = document.getElementById('athPicker'); if(el) el.hidden = mode!=='coach';
  const band = document.getElementById('coachBand'); if(band) band.hidden = mode!=='coach';
}
// Compte confirmé sans la moindre activité réelle : masque l'analyse et les
// records de démo plutôt que de les présenter comme si c'était les siens.
function setActivityState(hasActivity){
  const an=document.getElementById('analytics'), anEmpty=document.getElementById('analyticsEmpty');
  if(!an || !anEmpty) return;
  an.hidden = !hasActivity;
  anEmpty.hidden = hasActivity;
  // 19/11/2026 : ces 4 graphiques lisent STRAVA_DEMO (loadStravaData n'est jamais
  // appelé) → sur un vrai compte ils montraient des chiffres de démo. Masqués ;
  // la charge et la forme réelles sont dans l'écran Analyse (sillance-analyse.js).
  if(window.PF?.user) ['ftpChart','hrChart','distChart','loadChart'].forEach(id=>{
    const c=document.getElementById(id)?.closest('.chart-card'); if(c) c.hidden=true; });
}

/* ============================================================
   DONNÉES RÉELLES — importées du calendrier iDO de l'athlète
   3 semaines : S22 (offset -2), S23 (-1), S24 (0, en cours)
   Objectif : Triathlon de Montauban — Gorillaman (début juillet)
   Chaque séance : disc, title, dur(min), dist(km), tss, zone, done, rpe
   ============================================================ */
(function seed(){
  // pose une séance sur (semaine offset, jour 0=lundi)
  const add = (wOff, day, s) => {
    const date = iso(addDays(mondayOf(wOff), day));
    (planning[date] ||= []).push({...s, id:'s'+(uid++)});
  };
  const D=(disc,title,dur,dist,tss,zone,done,rpe)=>({disc,title,dur,dist:dist||0,tss,zone,done:!!done,rpe});

  /* ---------- S22 (offset -2) — TSS ≈ 388 ---------- */
  // Lun-Mar : repos
  add(-2,2, D('run',tr('seed.footing'),45,8.5,42,'Z2',1,4));
  add(-2,2, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(-2,3, D('bike',tr('seed.enduranceFond'),90,33,70,'Z2',1,6));
  add(-2,4, D('bike',tr('seed.enduranceFond'),150,88,110,'Z2',1,6));
  add(-2,4, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(-2,5, D('run',tr('seed.footingLD'),58,12.3,56,'Z2',1,6));

  /* ---------- S23 (offset -1) — TSS ≈ 879 ---------- */
  add(-1,0, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(-1,0, D('run',tr('seed.vmaCourt'),55,12.1,80,'Z5',1,8)); // 30/45
  add(-1,1, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(-1,1, D('run',tr('seed.lt2IntCourts'),84,10.7,92,'Z4',1,8));
  add(-1,2, D('bike',tr('seed.enduranceFond'),150,55,108,'Z2',1,6));
  add(-1,2, D('run',tr('seed.footingFacile'),70,15.6,62,'Z2',1,5));
  add(-1,3, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(-1,3, D('run',tr('seed.sv2IntCourts'),68,11,85,'Z4',1,8,tr('seed.noteGoodSensations')));
  add(-1,4, D('bike',tr('seed.enduranceFond'),90,33,70,'Z2',1,6));
  add(-1,4, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(-1,4, D('run',tr('seed.footingFacile'),45,9.3,42,'Z2',1,4));
  add(-1,5, D('bike',tr('seed.sortieLongueD3'),120,39.4,95,'Z2',1,6)); // weekend D3
  add(-1,6, D('bike',tr('seed.enduranceD3'),75,21.8,68,'Z2',1,7));
  add(-1,6, D('run',tr('seed.footingD3'),60,13.7,55,'Z2',1,6));

  /* ---------- S24 (offset 0, EN COURS) — TSS ≈ 1867 ---------- */
  add(0,0, D('bike',tr('seed.enduranceFond'),90,33,75,'Z2',1,6));
  add(0,0, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(0,0, D('run',tr('seed.footingFacile'),50,9.7,46,'Z2',1,5));
  add(0,1, D('bike',tr('seed.vo2maxHT'),78,39.5,105,'Z5',1,9,tr('seed.noteHardLastReps'))); // 30/30
  add(0,1, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(0,1, D('run',tr('seed.vo2maxPiste'),65,11.9,95,'Z5',1,9)); // 10×300m r1
  add(0,2, D('bike',tr('seed.enduranceFond'),180,53.1,135,'Z2',1,7));
  add(0,2, D('run',tr('seed.footingFacile'),45,8.5,42,'Z2',1,5));
  add(0,3, D('swim',tr('seed.natationClub'),75,0,55,'Z2',1,5));
  add(0,3, D('run',tr('seed.actif'),76,18.8,72,'Z3',1,6));
  add(0,4, D('bike',tr('seed.enduranceFond'),120,86.3,130,'Z2',0)); // aujourd'hui, à faire
  add(0,4, D('swim',tr('seed.natationClub'),75,0,55,'Z2',0));
  add(0,5, D('bike',tr('seed.enduranceLT1'),220,0,175,'Z3',0)); // samedi à venir
  add(0,5, D('run',tr('seed.footingFacile'),60,0,55,'Z2',0));
  add(0,6, D('bike',tr('seed.enduranceFond'),90,0,75,'Z2',0)); // dimanche à venir
  add(0,6, D('run',tr('seed.sv2'),72,0,90,'Z4',0));
})();


/* ---- utilitaires dates ---- */
/* lundi (00:00) de la semaine contenant la date d */
function mondayOfDate(d){ const m=new Date(d); m.setHours(0,0,0,0); m.setDate(m.getDate()-((m.getDay()+6)%7)); return m; }
function mondayOf(offset){
  const d = new Date(); d.setHours(0,0,0,0);
  const day = (d.getDay()+6)%7;
  d.setDate(d.getDate()-day+offset*7);
  return d;
}
function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x}
// Date LOCALE en "YYYY-MM-DD" — jamais toISOString() ici : elle convertit en
// UTC, donc pour tout fuseau à l'est de Greenwich (France UTC+1/+2 incluse)
// un minuit local se retrouve la veille en UTC → toutes les clés de date
// (planning, séances, cycles…) tombaient un jour trop tôt. Bug silencieux
// car auto-cohérent (mêmes clés utilisées en lecture/écriture partout) —
// découvert le 12/08/2026 via le toast d'ajout au calendrier affichant
// "dimanche 9 août" pour une séance posée sur lundi 10.
function iso(d){ return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
const DAYS = [tr('day.monShort'),tr('day.tueShort'),tr('day.wedShort'),tr('day.thuShort'),tr('day.friShort'),tr('day.satShort'),tr('day.sunShort')];
const fmt = new Intl.DateTimeFormat(localeStr(),{day:'numeric',month:'short'});
const fmtDayFull = new Intl.DateTimeFormat(localeStr(),{weekday:'long',day:'numeric',month:'long',year:'numeric'});

/* ---- état check-in & records (démo — à brancher au backend) ---- */
const checkin = { sommeil:7, fatigue:4, motivation:8, poids:70, dispo:'ok', dispoNote:'', hrv:null, cyclePhase:null, cycleDay:null };
const RECORDS = [
  {d:'10 km', v:'31:45', isNew:true},
  {get d(){return tr('recordSeed.halfMarathon')}, v:'1:08:52', isNew:true},
  {d:'FTP', v:'310 W', isNew:false},
  {d:'PMA', v:'415 W', isNew:false}
];
/* ---- Fiche athlète (coach) : VO2max, parcours, records, blessures, habitudes.
   Indexée par athlète (contrairement à ATHLETE_REF/RECORDS ci-dessus qui sont
   des singletons "athlète actuellement affiché", pensés pour l'auto-édition
   côté athlète). 100% front pour l'instant, pas de colonne backend dédiée. */
let ATHLETE_PROFILES = {};
function athleteProfile(aid){
  if(!ATHLETE_PROFILES[aid]) ATHLETE_PROFILES[aid] = {vo2max:null, background:'', records:[], injuries:[], diet:'', work:''};
  return ATHLETE_PROFILES[aid];
}

/* ============================================================
   DÉBRIEF POST-COURSE — journal de course de l'athlète
   ------------------------------------------------------------
   Indexé par id athlète (comme ATHLETE_PROFILES) : sert à la fois la vue
   Athlète (ses propres débriefs) et la Fiche athlète du coach (lecture
   seule). Persisté côté réel (table race_debriefs) ; en démo, un seul
   débrief d'exemple sur Léa (a1) pour montrer la fonctionnalité.
   ============================================================ */
let RACE_DEBRIEFS = { a1: [
  { race:"Gorillaman · Sprint 2025", date:'2025-06-14', result:"1h12'30",
    get felt(){return tr('seed.debriefFelt')},
    nutrition:'oui', get weather(){return tr('seed.debriefWeather')},
    get good(){return tr('seed.debriefGood')},
    get bad(){return tr('seed.debriefBad')} }
]};
function debriefsFor(aid){ return RACE_DEBRIEFS[aid] || (RACE_DEBRIEFS[aid]=[]); }
/* clé de "mes" débriefs en vue Athlète : mon id réel une fois connecté,
   sinon Léa (a1) en démo (c'est elle qu'incarne la vue Athlète démo). */
function myDebriefKey(){ return (window.PF?.user) ? PF.user.id : 'a1'; }
function debriefItemHTML(d){
  const bits=[]; if(d.result) bits.push(dispoSafe(d.result)); if(d.felt) bits.push(dispoSafe(d.felt));
  return `<div class="sn-item"><div class="sn-when">${dispoSafe(d.race)} · ${d.date?fmtDateFr(new Date(d.date+'T12:00:00')):''}</div><div class="sn-txt">${bits.join(' · ')||'—'}</div></div>`;
}
function debriefsBlockHTML(list, emptyTxt){
  if(!list || !list.length) return `<p class="club-hint">${emptyTxt}</p>`;
  const sorted = list.slice().sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  return `<div class="sn-block" style="margin-top:0"><div class="sn-head"><i class="ic ic-flag"></i> ${tr('race.debriefsHeading')}</div>${sorted.map(debriefItemHTML).join('')}</div>`;
}

/* ============================================================
   ÉQUIPE DE COACHS (co-coaching)
   ------------------------------------------------------------
   Un athlète peut avoir plusieurs coachs (coach vélo + coach course,
   ou nutritionniste/data analyst + entraîneur principal) — DÉCISION :
   accès complet pour tous les coachs liés, le rôle n'est qu'une
   étiquette d'affichage (pas de moteur de permissions par domaine).
   Ajout à double consentement : celui qui n'initie PAS la demande
   valide (coach existant ↔ athlète) ; le coach visé doit déjà avoir
   un compte Sillance (pas d'onboarding coach par email en v1).
   ============================================================ */
let CO_TEAM = { a1: [
  {id:'ct1', coachId:'demo-principal', get roleLabel(){return tr('coRole.principal')}, coach:{get full_name(){return tr('demoCoach.you')}}},
  {id:'ct2', coachId:'demo-nutri', get roleLabel(){return tr('coRole.nutrition')}, coach:{full_name:'Camille Aubert'}},
]};
let CO_PENDING = { a1: [
  {id:'ccr1', coachEmail:'julien.velo@example.com', get roleLabel(){return tr('coRole.velo')}, requestedByRole:'coach'},
]};
function coTeamFor(aid){ return CO_TEAM[aid] || (CO_TEAM[aid]=[]); }
function coPendingFor(aid){ return CO_PENDING[aid] || (CO_PENDING[aid]=[]); }
function coTeamItemHTML(t){
  return `<div class="sn-item"><div class="sn-when">${dispoSafe(t.roleLabel||tr('crd.coach'))}</div><div class="sn-txt">${dispoSafe((t.coach&&(t.coach.full_name||t.coach.email))||tr('crd.coach'))}</div></div>`;
}
/* canDecide = le viewer courant n'est pas à l'origine de la demande donc
   c'est à lui de valider/refuser ; sinon lecture seule "en attente". */
function coPendingItemHTML(r, viewerRole, aid){
  const canDecide = r.requestedByRole !== viewerRole;
  const who = r.requestedByRole==='coach' ? 'un coach' : "l'athlète";
  return `<div class="sn-item">
    <div class="sn-when">${dispoSafe(r.roleLabel||'Coach')}</div>
    <div class="sn-txt">${dispoSafe(r.coachEmail)} (proposé par ${who})
      ${canDecide ? `<div style="margin-top:6px;display:flex;gap:8px">
        <button class="btn" style="padding:5px 12px;font-size:11.5px" data-cc-approve="${r.id}" data-cc-aid="${aid}">Valider</button>
        <button class="group-edit" style="padding:5px 12px;font-size:11.5px" data-cc-decline="${r.id}" data-cc-aid="${aid}">Refuser</button>
      </div>` : `<div style="margin-top:4px;color:var(--muted);font-size:11.5px">En attente de validation…</div>`}
    </div>
  </div>`;
}
function coTeamBlockHTML(aid, viewerRole){
  const team = coTeamFor(aid), pending = coPendingFor(aid);
  const teamHtml = team.length ? team.map(coTeamItemHTML).join('') : `<p class="club-hint">Aucun coach supplémentaire pour l'instant.</p>`;
  const pendingHtml = pending.length ? pending.map(r=>coPendingItemHTML(r,viewerRole,aid)).join('') : '';
  return `<div class="sn-block" style="margin-top:0">
    <div class="sn-head"><i class="ic ic-users"></i> Équipe de coachs</div>
    ${teamHtml}
    ${pendingHtml}
    <button class="group-edit" style="margin-top:8px" data-cc-invite="${aid}" data-cc-role="${viewerRole}">+ Proposer un coach</button>
  </div>`;
}
function wireCoTeamActions(container){
  if(!container) return;
  container.querySelectorAll('[data-cc-approve]').forEach(b=> b.onclick=()=> decideCoCoach(b.dataset.ccApprove, b.dataset.ccAid, 'approve'));
  container.querySelectorAll('[data-cc-decline]').forEach(b=> b.onclick=()=> decideCoCoach(b.dataset.ccDecline, b.dataset.ccAid, 'decline'));
  container.querySelectorAll('[data-cc-invite]').forEach(b=> b.onclick=()=> openCoCoachInvite(b.dataset.ccInvite, b.dataset.ccRole));
}
let coCoachTargetAthleteId = null, coCoachViewerRole = null;
function openCoCoachInvite(athleteId, viewerRole){
  coCoachTargetAthleteId = athleteId; coCoachViewerRole = viewerRole;
  document.getElementById('ccEmail').value = '';
  document.getElementById('ccRole').value = '';
  const hint = document.getElementById('ccHint');
  if(hint) hint.textContent = viewerRole==='athlete'
    ? "Le coach doit déjà avoir un compte Sillance. Un de tes coachs actuels devra valider avant que l'accès soit actif."
    : "Le coach doit déjà avoir un compte Sillance. L'athlète devra valider avant que l'accès soit actif.";
  document.getElementById('coCoachOverlay').classList.add('open');
}
function saveCoCoachInvite(){
  const email = document.getElementById('ccEmail').value.trim();
  const role = document.getElementById('ccRole').value.trim();
  if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ toast(tr('toast.renseigneEmailValide')); return; }
  const aid = coCoachTargetAthleteId;
  coPendingFor(aid).unshift({id:'ccr'+Date.now(), coachEmail:email, roleLabel:role||null, requestedByRole:coCoachViewerRole});
  if(window.PF?.user){
    PF.requestCoCoach(aid, email, role||null).catch(e=>{ console.warn('[PF] requestCoCoach', e); toast(tr('toast.requestUnavailableForNow'), 'error'); });
  }
  document.getElementById('coCoachOverlay').classList.remove('open');
  toast(tr('toast.demandeEnvoyeeEnAttenteValidation'));
  if(document.getElementById('profileOverlay')?.classList.contains('open')) renderProfCoTeam(aid);
  if(mode==='athlete') renderSidebar();
}
function decideCoCoach(id, aid, decision){
  const list = coPendingFor(aid);
  const idx = list.findIndex(r=>r.id===id);
  if(idx>-1){
    if(decision==='approve'){
      const r = list[idx];
      coTeamFor(aid).push({id:'ct'+Date.now(), coachId:null, roleLabel:r.roleLabel, coach:{full_name:r.coachEmail}});
    }
    list.splice(idx,1);
  }
  if(window.PF?.user){
    PF.approveCoCoach(id, decision).catch(e=> console.warn('[PF] approveCoCoach', e));
  }
  toast(decision==='approve' ? tr('toast.coachAjouteEquipe') : tr('toast.demandeRefusee'));
  if(document.getElementById('profileOverlay')?.classList.contains('open')) renderProfCoTeam(aid);
  if(mode==='athlete') renderSidebar();
}
(function initCoCoach(){
  const ov=document.getElementById('coCoachOverlay'); if(!ov) return;
  document.getElementById('coCoachSave').addEventListener('click', saveCoCoachInvite);
  document.getElementById('coCoachClose').addEventListener('click', ()=> ov.classList.remove('open'));
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
})();
function readinessScore(){
  return Math.round((checkin.sommeil + (10-checkin.fatigue) + checkin.motivation)/30*100);
}
// Ressenti du check-in (16/11/2026) : une étiquette tirée des notes brutes, la même règle
// que « Ton point du jour », au lieu d'un pourcentage qui laissait croire à une mesure.
function feelOf(c){
  if(c.fatigue>=7 || c.sommeil<=4) return {level:'bad', l:tr('today.feelBad'), c:'var(--run)', t:'Fatigue marquée : privilégie du Z1/Z2 ou du repos, préviens ton coach'};
  if(c.fatigue>=5 || c.sommeil<=6 || c.motivation<=4) return {level:'mid', l:tr('today.feelMid'), c:'var(--bike)', t:'Séance OK, garde une marge sur l\'intensité'};
  return {level:'good', l:tr('today.feelGood'), c:'var(--good)', t:'Feu vert : la qualité passera bien aujourd\'hui'};
}
function readinessAdvice(){ const f=feelOf(checkin); return {c:f.c, t:f.t}; }

/* ---- sidebar dynamique selon le mode ---- */
const AI_ADDON_PRICE = 12; // €/mois — add-on Assistant IA (voir plan financier)
const sidebarContent = document.getElementById('sidebarContent');
/* ============================================================
   LISTE DE DÉMARRAGE DU COACH (30/10/2026)
   ------------------------------------------------------------
   Avant : texte figé de 4 étapes (dont une promesse Garmin fausse, et les
   cycles mis en avant). Maintenant chaque étape se coche toute seule à
   partir des vraies données, avec un bouton qui fait l'action :
     1. un athlète dans le roster (ou soi-même)
     2. une séance enregistrée (marque posée au premier enregistrement)
     3. une activité montre reçue pour le roster (coach-needs.last_activity)
     4. l'onglet Rappels & alertes ouvert une fois
   Disparaît quand tout est fait ; masquable. Démo : étapes 1 et 3 vues
   faites (roster et activités de démonstration).
   ============================================================ */
function sgKey(k){ return 'sil_sg_'+k+'_'+(window.PF?.user?.id||'demo'); }
function sgMark(k){ try{ localStorage.setItem(sgKey(k),'1'); }catch(e){} }
function sgHas(k){ try{ return localStorage.getItem(sgKey(k))==='1'; }catch(e){ return false; } }
function coachGuideSteps(){
  const real = rosterIsReal;
  const hasAth = ROSTER.length>0;
  const hasSession = sgHas('session') || Object.values(planning||{}).some(l=>(l||[]).some(x=>x && !x.creneau && (!real || /^[0-9a-f-]{36}$/i.test(String(x.id||'')))));
  // NEEDS est déclaré plus bas (let) : accès protégé si la sidebar se rend avant
  let hasActivity = !real;
  try{ if(real) hasActivity = !!(NEEDS && (NEEDS.athletes||[]).some(a=>a.last_activity)); }catch(e){}
  return [
    {k:'athlete', done:hasAth, act:'athlete'},
    {k:'session', done:hasSession, act:'session'},
    {k:'watch', done:hasActivity, act:null},
    {k:'notifs', done:sgHas('notifs') || !real, act: real?'notifs':null},
  ];
}
function coachGuideHTML(){
  if(localStorage.getItem('sil_coach_guide')==='off') return '';
  const steps=coachGuideSteps(), n=steps.filter(x=>x.done).length;
  if(n===steps.length) return '';
  const next=steps.find(x=>!x.done);
  return `
      <div class="startguide" id="startGuide">
        <div class="sg-head"><b><i class="ic ic-lightbulb"></i> ${tr('guide.whereToStart')} · ${n}/${steps.length}</b><button class="sg-x" id="sgClose" title="${tr('common.hide')}"><i class="ic ic-x"></i></button></div>
        <div class="sg-prog"><i style="width:${Math.round(n/steps.length*100)}%"></i></div>
        <ol class="sg-steps sg-live">
          ${steps.map(x=>`<li class="${x.done?'done':''}${x===next?' next':''}"><span class="sg-dot">${x.done?'✓':''}</span><span><b>${tr('guide.s.'+x.k+'.t')}</b><br><small>${tr('guide.s.'+x.k+'.d')}</small></span>${!x.done&&x.act?`<button type="button" class="sg-go" data-sg="${x.act}">${tr('guide.s.'+x.k+'.btn')}</button>`:''}</li>`).join('')}
        </ol>
      </div>`;
}
/* ============================================================
   TABLEAU DE BORD RECONFIGURABLE + ALERTES À SEUIL PERSO
   ------------------------------------------------------------
   #4 et #5 de l'audit concurrentiel (suivi athlètes). Le coach choisit,
   dans Paramètres > Tableau de bord :
     - quels modules affiche la sidebar/le tableau de forme (dw.*)
     - ses propres règles d'alerte (métrique + seuil), évaluées sur
       chaque athlète du roster et injectées dans le radar "qui a
       besoin de toi" ci-dessous (mêmes signaux, seuils personnalisés).
   Métriques limitées à ce qui a un vrai équivalent en prod (pas
   l'adhérence a.comp, démo-only — même logique que le radar plus bas).
   ============================================================ */
function dashWidgetPrefs(){
  try{ const s=JSON.parse(localStorage.getItem('sil_dash_widgets')||'null'); if(s) return {needRadar:true,planningRadar:true,readyhub:true,advanced:true,...s}; }catch(e){}
  return {needRadar:true, planningRadar:true, readyhub:true, advanced:true};
}
function saveDashWidgetPrefs(p){ try{ localStorage.setItem('sil_dash_widgets', JSON.stringify(p)); }catch(e){} }
const ALERT_METRICS = [
  {key:'forme', get label(){return tr('alert.metric.forme')}, get:a=>athForme(a), unit:'%'},
  {key:'hrv',   get label(){return tr('alert.metric.hrv')}, get:a=>(a.checkin&&a.checkin.hrv)??null, unit:'ms'},
  {key:'drop',  get label(){return tr('alert.metric.drop')}, get:a=>a.drop!=null?Math.round(a.drop*100):null, unit:'%'},
  {key:'racedays', get label(){return tr('alert.metric.racedays')}, get:a=>(a.race?a.race.days:null), unit:'j'},
];
function loadCustomAlerts(){ try{ return JSON.parse(localStorage.getItem('sil_custom_alerts')||'[]'); }catch(e){ return []; } }
function saveCustomAlerts(list){ try{ localStorage.setItem('sil_custom_alerts', JSON.stringify(list)); }catch(e){} }
function evalCustomAlerts(a){
  return loadCustomAlerts().map(r=>{
    const m=ALERT_METRICS.find(x=>x.key===r.metric); if(!m) return null;
    const v=m.get(a); if(v==null) return null;
    const trig = r.cmp==='lt' ? v<r.value : v>r.value;
    return trig ? `${m.label} ${r.cmp==='lt'?'<':'>'} ${r.value}${m.unit} (${v}${m.unit})` : null;
  }).filter(Boolean);
}

/* ============================================================
   RADAR "QUI A BESOIN DE MOI CETTE SEMAINE"
   ------------------------------------------------------------
   Trie le roster par urgence au lieu de forcer le coach à cliquer
   athlète par athlète. Volontairement basé UNIQUEMENT sur des signaux
   fiables en démo ET en réel (checkin du jour, refs physio) — pas sur
   l'adhérence (a.comp), qui n'existe que côté démo et donnerait une
   fausse impression de fiabilité pour un vrai coach.
   ============================================================ */
function athNeedScore(a){
  let score=0; const reasons=[];
  evalCustomAlerts(a).forEach(txt=>{ score+=25; reasons.push(txt); });
  const dk = athDispo(a);
  if(dk==='blesse'){ score+=100; reasons.push(tr('need.injured')); }
  else if(dk==='malade'){ score+=70; reasons.push(tr('need.sick')); }
  else if(dk==='fatigue'){ score+=40; reasons.push(tr('need.tired')); }
  const forme = athForme(a);
  if(forme!=null && forme<55){ score+=30; reasons.push(tr('need.lowForm', {pct:forme})); }
  const hs = a.checkin && hrvStatus(a.checkin.hrv, ATHLETE_REF.hrvBase);
  if(hs && hs.level==='low'){ score+=35; reasons.push(tr('need.lowHrv')); }
  if(a.refsUpdatedAt){
    const days = Math.floor((Date.now()-new Date(a.refsUpdatedAt).getTime())/86400000);
    if(days>=90){ score+=15; reasons.push(tr('need.zonesToRetest', {days})); }
  }
  if(!a.checkin){ score+=8; reasons.push(tr('need.noCheckinToday')); }
  return {score, reasons};
}
/* ============================================================
   ÉCRAN « QUI A BESOIN DE TOI » (29/10/2026)
   ------------------------------------------------------------
   Compte réel : signaux calculés par le serveur (coach-needs) pour tout
   le roster — séances manquées, semaine prochaine vide, plus d'activité,
   check-in blessé/malade/fatigué/forme basse, check-in absent. Même règle
   « séance réalisée » que l'alerte email de 9 h.
   Démo : raisons de athNeedScore (check-in du jour, références).
   « Traité » : mémorisé sur cet appareil, tant que l'événement ne change
   pas (sig) ; un nouvel événement réapparaît.
   ============================================================ */
let NEEDS=null, NEEDS_AT=0, NEEDS_LOADING=false, NEEDS_ERR=false, NEEDS_FOR=null, needsShowDone=false;
function loadNeeds(force){
  if(!rosterIsReal || !window.PF?.user || !PF.coachNeeds || NEEDS_LOADING) return;
  if(NEEDS_FOR!==PF.user.id){ NEEDS=null; NEEDS_FOR=PF.user.id; }
  if(!force && NEEDS && Date.now()-NEEDS_AT < 5*60*1000) return;
  NEEDS_LOADING=true;
  PF.coachNeeds().then(r=>{
    NEEDS_LOADING=false;
    if(r && r.error){ NEEDS_ERR=true; console.warn('[PF] coach-needs :', r); return; }
    NEEDS=r; NEEDS_AT=Date.now(); NEEDS_ERR=false;
    // marques « Traité » faites avant 0081 (navigateur seul) : envoyées une fois en base
    if(Array.isArray(r.done_keys) && PF.setNeedDismissed){
      let local={}; try{ local=JSON.parse(localStorage.getItem(needsDoneKey())||'{}')||{}; }catch(e){}
      const flag='sil_needs_migrated_'+PF.user.id;
      let migrated=false; try{ migrated=localStorage.getItem(flag)==='1'; }catch(e){}
      if(!migrated){
        Object.keys(local).filter(k=>!r.done_keys.includes(k)).forEach(k=>{ r.done_keys.push(k); PF.setNeedDismissed(k, true).catch(()=>{}); });
        try{ localStorage.setItem(flag,'1'); }catch(e){}
      }
    }
    if(Array.isArray(r.to_check) && r.to_check.length) runComplianceQueue(r.to_check);
    if(mode==='coach') renderSidebar();
    if(document.getElementById('needsOverlay')?.classList.contains('open')) renderNeedsOverlay();
  }).catch(e=>{ NEEDS_LOADING=false; NEEDS_ERR=true; console.warn('[PF] coach-needs :', e); });
}
/* Contrôle de consigne en arrière-plan (29/10/2026) : pour chaque séance
   réalisée sans verdict (liste fournie par coach-needs), même chaîne que la
   fenêtre d'analyse — courbes de la montre → PFFit → SilConsigne avec les
   références et zones DE CET ATHLÈTE — puis verdict stocké en base une
   seule fois. Une séance à la fois, pour ménager l'API COROS. */
let COMPLIANCE_RUNNING=false, COMPLIANCE_LEFT=0;
const COMPLIANCE_TRIED=new Set(); // une séance n'est tentée qu'une fois par session (pas de boucle)
const REFS_CACHE={};
function refsFromRow(p){ return p ? {ftp:p.ftp, pma:p.pma, cpBike:p.cp_bike, vma:p.vma, cv:p.cv, seuilRun:p.seuil_run, css:p.css, fcMax:p.fc_max, fcRepos:p.fc_repos} : {}; }
async function athleteRefsFor(aid){
  if(REFS_CACHE[aid]) return REFS_CACHE[aid];
  const [row, zones] = await Promise.all([
    PF.getAthleteRefs(aid).catch(()=>null),
    CUSTOM_ZONES[aid] ? null : PF.getAthleteZones(aid).catch(()=>null)]);
  if(zones && Object.keys(zones).length && !CUSTOM_ZONES[aid]) CUSTOM_ZONES[aid]=zones;
  return (REFS_CACHE[aid]=refsFromRow(row));
}
async function runComplianceQueue(list){
  if(COMPLIANCE_RUNNING || !window.SilConsigne || !window.PFFit || !PF.saveCompliance) return;
  list = list.filter(it=>!COMPLIANCE_TRIED.has(it.scheduled_session_id));
  if(!list.length) return;
  list.forEach(it=>COMPLIANCE_TRIED.add(it.scheduled_session_id));
  COMPLIANCE_RUNNING=true; COMPLIANCE_LEFT=list.length; let stored=0;
  if(document.getElementById('needsOverlay')?.classList.contains('open')) renderNeedsOverlay();
  for(const it of list){
    try{
      const refs = await athleteRefsFor(it.athlete_id);
      const {points, laps} = await PF.getActivityStreams(it.activity_id, it.provider);
      if(!points || !points.length) continue; // fichier pas encore dispo côté montre : on réessaiera
      const res = PFFit.buildFromRaw(points, it.disc, laps||[], {ftp: refs.ftp || 0});
      if(!res.ok) continue;
      const c = SilConsigne.evaluate({ blocks: it.blocks, disc: it.disc, data: res.data, refs,
        zonesOf: k=>zonesFor(k, it.athlete_id), lineSec: ln=>lineMinutesFor(ln, it.disc)*60 });
      const major = (c.constats||[]).find(x=>x.majeur) || (c.constats||[])[0];
      const bad = (c.lignes||[]).find(l=>l.status==='bad') || (c.lignes||[]).find(l=>l.status==='partial');
      await PF.saveCompliance({ scheduled_session_id: it.scheduled_session_id, athlete_id: it.athlete_id,
        activity_id: it.activity_id, verdict: c.verdict || 'none',
        summary: String((major && major.texte) || (bad && bad.text) || '').slice(0, 300),
        issues: (c.constats||[]).slice(0, 6) });
      stored++;
    }catch(e){ console.warn('[consigne auto]', it.scheduled_session_id, e); }
    finally{ COMPLIANCE_LEFT--; }
  }
  COMPLIANCE_RUNNING=false;
  if(stored) loadNeeds(true);
  else if(document.getElementById('needsOverlay')?.classList.contains('open')) renderNeedsOverlay();
}
function needsDoneKey(){ return 'sil_needs_done_'+(window.PF?.user?.id||'demo'); }
/* « Traité » : en base pour un compte réel (0081, partagé entre appareils,
   relu via coach-needs → done_keys) ; localStorage en démo et comme cache
   immédiat de l'action. */
function needsDone(){
  let d={}; try{ d=JSON.parse(localStorage.getItem(needsDoneKey())||'{}')||{}; }catch(e){}
  if(rosterIsReal && NEEDS && Array.isArray(NEEDS.done_keys)){
    // la base fait foi : une marque retirée sur un autre appareil disparaît ici aussi
    const db={}; NEEDS.done_keys.forEach(k=>{ db[k]=1; });
    return db;
  }
  return d;
}
function setNeedDone(key, on){
  let d={}; try{ d=JSON.parse(localStorage.getItem(needsDoneKey())||'{}')||{}; }catch(e){}
  if(rosterIsReal && window.PF?.user && PF.setNeedDismissed){
    if(NEEDS && Array.isArray(NEEDS.done_keys)){
      NEEDS.done_keys = NEEDS.done_keys.filter(k=>k!==key); if(on) NEEDS.done_keys.push(key);
    }
    PF.setNeedDismissed(key, on).catch(e=>{ console.warn('[PF] need dismiss :', e); toast(tr('needs.saveFailed'), 'error'); });
  }
  if(on) d[key]=Date.now(); else delete d[key];
  try{ localStorage.setItem(needsDoneKey(), JSON.stringify(d)); }catch(e){}
}
function needDateTxt(iso){ return iso ? new Date(iso+'T12:00:00').toLocaleDateString(localeStr(),{weekday:'short', day:'numeric', month:'short'}) : ''; }
function needItemText(it){
  const p=it.params||{};
  switch(it.kind){
    case 'missed': return tr(p.n>1?'needs.k.missedPlural':'needs.k.missed', {n:p.n, dates:(p.dates||[]).map(needDateTxt).join(', ')});
    case 'inactive': return p.days==null ? tr('needs.k.inactiveNever') : tr('needs.k.inactive', {days:p.days});
    case 'next_week_empty': return tr('needs.k.nextWeekEmpty', {date:needDateTxt(p.monday)});
    case 'no_checkin': return tr('needs.k.noCheckin', {days:p.days});
    case 'low_readiness': return tr('needs.k.lowReadiness', {pct:p.readiness});
    case 'not_compliant': case 'partial':
      return tr(it.kind==='partial'?'needs.k.partial':'needs.k.notCompliant', {title:p.title||'', date:needDateTxt(p.date)})
        + (p.summary ? ' : '+String(p.summary).slice(0,160) : '');
    case 'injured': case 'sick': case 'tired':
      return tr('needs.k.'+it.kind, {date:needDateTxt(p.date)}) + (p.note ? ' : « '+String(p.note).slice(0,120)+' »' : '');
    default: return it.text || '';
  }
}
/* Liste unifiée {aid, name, week, items:[{level, text, key, done}]} */
function needsList(){
  const done=needsDone();
  let list;
  if(rosterIsReal){
    if(!NEEDS || NEEDS_FOR!==window.PF?.user?.id) return null;
    list=(NEEDS.athletes||[]).map(a=>({aid:a.athlete_id, name:a.name, week:a.week,
      items:a.items.map(it=>({level:it.level, text:needItemText(it), key:a.athlete_id+'|'+it.kind+'|'+it.sig}))}));
  } else {
    list=ROSTER.map(a=>{ const r=athNeedScore(a); return {aid:a.id, name:a.name, week:null,
      items:r.reasons.map(t=>({level:/bless|injur|lesion/i.test(t)?'urgent':/malad|sick|enferm/i.test(t)?'alert':'warn', text:t, key:a.id+'|'+t}))}; });
  }
  list.forEach(a=>a.items.forEach(it=>{ it.done=!!done[it.key]; }));
  return list;
}
const NEED_LVL={urgent:0, alert:1, warn:2, info:3};
function needRadarHTML(){
  if(!ROSTER.length) return '';
  if(rosterIsReal) loadNeeds();
  const list=needsList();
  const open=`<button type="button" class="needs-open" id="needsOpen">${tr('needs.seeAll')}</button>`;
  if(list===null) return `<div class="sn-block" style="margin-bottom:14px"><div class="sn-head"><i class="ic ic-alert-triangle"></i> ${tr('needs.title')}</div><p class="club-hint">${NEEDS_ERR?tr('needs.loadError'):tr('needs.loading')}</p></div>`;
  const top=list.map(a=>({...a, items:a.items.filter(i=>!i.done).sort((x,y)=>NEED_LVL[x.level]-NEED_LVL[y.level])}))
    .filter(a=>a.items.length).sort((x,y)=>NEED_LVL[x.items[0].level]-NEED_LVL[y.items[0].level] || y.items.length-x.items.length).slice(0,5);
  if(!top.length) return `<div class="sn-block" style="margin-bottom:14px"><div class="sn-head"><i class="ic ic-check"></i> ${tr('needs.title')}</div><p class="club-hint">${tr('needs.allGood')}</p>${open}</div>`;
  return `<div class="sn-block" style="margin-bottom:14px"><div class="sn-head"><i class="ic ic-alert-triangle"></i> ${tr('needs.title')}</div>
    ${top.map(a=>`<div class="sn-item" style="cursor:pointer" data-need-aid="${a.aid}"><div class="sn-when">${dispoSafe(a.name)}</div><div class="sn-txt"><span class="need-dot lvl-${a.items[0].level}"></span>${dispoSafe(a.items[0].text)}${a.items.length>1?` <span class="muted">+${a.items.length-1}</span>`:''}</div></div>`).join('')}
    ${open}
  </div>`;
}
function ensureNeedsOverlay(){
  let ov=document.getElementById('needsOverlay'); if(ov) return ov;
  ov=document.createElement('div'); ov.className='overlay'; ov.id='needsOverlay';
  ov.setAttribute('role','dialog'); ov.setAttribute('aria-modal','true');
  ov.innerHTML=`<div class="modal needs-modal"><button class="close" id="needsClose" aria-label="${tr('modal.closeAria')}"><i class="ic ic-x"></i></button><div id="needsBody"></div></div>`;
  document.body.appendChild(ov);
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
  ov.querySelector('#needsClose').onclick=()=>ov.classList.remove('open');
  ov.addEventListener('click', e=>{
    const d=e.target.closest('[data-need-done]');
    if(d){ setNeedDone(d.dataset.needDone, d.dataset.on==='1'); renderNeedsOverlay(); if(mode==='coach') renderSidebar(); return; }
    const go=e.target.closest('[data-need-go]');
    if(go){ const idx=ROSTER.findIndex(x=>x.id===go.dataset.needGo); ov.classList.remove('open'); if(idx>-1){ selectAthlete(idx); render(); } return; }
    if(e.target.closest('#needsShowDone')){ needsShowDone=!needsShowDone; renderNeedsOverlay(); return; }
    if(e.target.closest('#needsRefresh')){ loadNeeds(true); return; }
  });
  return ov;
}
function renderNeedsOverlay(){
  const body=document.getElementById('needsBody'); if(!body) return;
  const list=needsList();
  const head=`<span class="badge">${tr('needs.badge')}</span><h2 class="needs-h">${tr('needs.title')}</h2>
    <p class="hint">${rosterIsReal?tr('needs.hintReal'):tr('needs.hintDemo')}</p>
    <div class="needs-tools"><button type="button" class="btn-ghost" id="needsShowDone">${needsShowDone?tr('needs.hideDone'):tr('needs.showDone')}</button>${rosterIsReal?`<button type="button" class="btn-ghost" id="needsRefresh">${tr('needs.refresh')}</button>`:''}</div>`;
  if(list===null){ body.innerHTML=head+`<p class="club-hint">${NEEDS_ERR?tr('needs.loadError'):tr('needs.loading')}</p>`; return; }
  const running = COMPLIANCE_RUNNING && COMPLIANCE_LEFT>0 ? `<p class="club-hint" style="margin:-4px 0 12px"><i class="ic ic-loader"></i> ${tr('needs.checking',{n:COMPLIANCE_LEFT})}</p>` : '';
  const rows=list.map(a=>({...a, items:a.items.filter(i=>needsShowDone||!i.done).sort((x,y)=>NEED_LVL[x.level]-NEED_LVL[y.level])}))
    .filter(a=>a.items.length)
    .sort((x,y)=>NEED_LVL[x.items[0].level]-NEED_LVL[y.items[0].level] || y.items.length-x.items.length);
  const ok=list.filter(a=>!a.items.some(i=>!i.done)).length;
  // Une ligne par athlète, repliée (13/11/2026) : avec 20 athlètes, une carte dépliée par raison noyait l'essentiel.
  // On clique sur le nom pour voir toutes les raisons ; l'état ouvert est gardé entre deux rafraîchissements.
  window.__needsOpen = window.__needsOpen || new Set();
  body.innerHTML=head + running + (rows.length ? rows.map(a=>`
    <details class="need-card" data-need-card="${a.aid}" ${window.__needsOpen.has(a.aid)?'open':''}>
      <summary class="need-top"><span class="need-dot lvl-${a.items[0].level}"></span><b>${dispoSafe(a.name)}</b><span class="need-count">${tr(a.items.length>1?'needs.reasons':'needs.reason',{n:a.items.length})}</span>${a.week&&a.week.planned?`<span class="need-week">${tr('needs.week',{done:a.week.done, planned:a.week.planned})}</span>`:''}</summary>
      ${a.items.map(i=>`<div class="need-row${i.done?' is-done':''}"><span class="need-dot lvl-${i.level}"></span><span class="need-txt">${dispoSafe(i.text)}</span>
        <button type="button" class="need-done-btn" data-need-done="${dispoSafe(i.key)}" data-on="${i.done?'0':'1'}">${i.done?tr('needs.undo'):tr('needs.done')}</button></div>`).join('')}
      <button type="button" class="need-go" data-need-go="${a.aid}">${tr('needs.openPlanning')}</button>
    </details>`).join('') : `<p class="club-hint">${tr('needs.allGood')}</p>`)
    + (ok && rows.length ? `<p class="hint" style="margin-top:12px">${tr(ok>1?'needs.okPlural':'needs.ok',{n:ok})}</p>` : '');
  body.querySelectorAll('[data-need-card]').forEach(d=>d.addEventListener('toggle',()=>{ d.open?window.__needsOpen.add(d.dataset.needCard):window.__needsOpen.delete(d.dataset.needCard); }));
}
function openNeeds(){
  ensureNeedsOverlay(); loadNeeds(); renderNeedsOverlay();
  document.getElementById('needsOverlay').classList.add('open');
}

/* ============================================================
   RAPPEL PLANIF COACH — semaine suivante pas encore planifiée
   ------------------------------------------------------------
   Jour deadline choisi par le coach (vendredi/samedi/dimanche) : les 3
   rappels (H-72/H-48/H-24) sont comptés à rebours depuis CE jour, pas
   depuis un jour fixe. Spec complète :
   ~/sillance-docs-prives/SPEC-RAPPEL-PLANIF-COACH.md.
   En démo, chaque athlète du ROSTER porte un `planGap` figé
   ('h72'|'h48'|'h24'|null) — le modèle démo ne garde que le planning de
   l'athlète sélectionné (cf. applyDemoAthlete), impossible d'y calculer
   un vrai statut par athlète sans le reconstruire pour chacun.
   ============================================================ */
const WEEK_DEADLINE_DAYS = ['friday','saturday','sunday'];
let weekDeadlineDay = localStorage.getItem('sil_week_deadline') || 'sunday';
function setWeekDeadlineDay(d){
  if(!WEEK_DEADLINE_DAYS.includes(d) || d===weekDeadlineDay) return;
  weekDeadlineDay = d;
  try{ localStorage.setItem('sil_week_deadline', d); }catch(e){}
  if(window.PF?.user && PF.setWeekDeadlineDay) PF.setWeekDeadlineDay(d).catch(e=>console.warn('[PF] weekDeadlineDay:', e));
  renderSidebar();
}
const PLAN_GAP_ORDER = {h24:0, h48:1, h72:2}; // le plus urgent (H-24) en premier
function planGapMeta(gap){
  return {
    h72:{c:'var(--swim)', l:tr('planGap.h72')},
    h48:{c:'var(--bike)', l:tr('planGap.h48')},
    h24:{c:'var(--run)',  l:tr('planGap.h24')},
  }[gap] || null;
}
function planningRadarHTML(){
  if(!ROSTER.length) return '';
  // pas encore câblé côté compte réel (Phase 2 backend) : on se tait plutôt
  // que d'affirmer à tort que tout le monde est planifié.
  if(rosterIsReal && !ROSTER.some(a=>a.planGap!==undefined)) return '';
  const dLabel = tr('weekDeadline.'+weekDeadlineDay);
  const seg = `<div class="pr-seg" role="group" aria-label="${tr('planGap.deadlineAria')}">
      <span class="pr-seg-lbl">${tr('planGap.deadlineLabel')}</span>
      ${WEEK_DEADLINE_DAYS.map(d=>`<button type="button" data-wd="${d}" class="${weekDeadlineDay===d?'sel':''}">${tr('weekDeadline.'+d)}</button>`).join('')}
    </div>`;
  const gaps = ROSTER.filter(a=>a.planGap).sort((a,b)=>PLAN_GAP_ORDER[a.planGap]-PLAN_GAP_ORDER[b.planGap]);
  if(!gaps.length) return `<div class="sn-block" style="margin-bottom:14px"><div class="sn-head"><i class="ic ic-calendar"></i> ${tr('planGap.title')}</div><p class="club-hint">${tr('planGap.allSet', {day:dLabel})}</p>${seg}</div>`;
  return `<div class="sn-block" style="margin-bottom:14px">
    <div class="sn-head"><i class="ic ic-calendar"></i> ${tr('planGap.title')}</div>
    ${gaps.map(a=>{ const m=planGapMeta(a.planGap); return `<div class="sn-item" style="cursor:pointer" data-need-aid="${a.id}"><div class="sn-when" style="color:${m.c}">${m.l}</div><div class="sn-txt">${dispoSafe(a.name)}</div></div>`; }).join('')}
    ${seg}
  </div>`;
}
function renderSidebar(){
  // Bug signalé 07/10/2026 : en quittant la vue Athlète, #refsBlock et
  // #morningCard (contrairement à #athBelowGrid, déjà vidé juste en dessous)
  // n'étaient jamais effacés — leur contenu de la dernière visite Athlète
  // restait affiché tel quel en haut de la vue Coach/Club. Rappel du matin
  // = athlète UNIQUEMENT, jamais ailleurs.
  if(mode!=='athlete'){
    const g=document.getElementById('athBelowGrid'); if(g) g.innerHTML='';
    const rb=document.getElementById('refsBlock'); if(rb) rb.innerHTML='';
    const mc=document.getElementById('morningCard'); if(mc) mc.innerHTML='';
  }
  if(mode==='coach'){
    const dw=dashWidgetPrefs();
    sidebarContent.innerHTML = coachGuideHTML() + (dw.needRadar?needRadarHTML():'') + (dw.planningRadar?planningRadarHTML():'') + `
      <button class="btn adh-open-btn" id="adhOpen"><i class="ic ic-users"></i> ${tr('sidebar.myAthletesTracking')}</button>
      <button class="btn adh-open-btn" id="inviteAthOpen" style="margin-top:8px"><i class="ic ic-user-plus"></i> ${tr('sidebar.inviteAthlete')}</button>
      <button class="btn adh-open-btn" id="compareAthOpen" style="margin-top:8px"><i class="ic ic-chart"></i> ${tr('compareAth.btn')}</button>
      <h2>${tr('sidebar.library')}</h2>
      <p class="hint">${tr('sidebar.libraryHint')}</p>
      <button class="create-btn" id="createSessionBtn">${tr('sidebar.createSession')}</button>
      <div id="premiumUpsell"></div>
      <div id="tplList" style="margin-top:12px"></div>
      <h2 style="margin-top:20px">${tr('sidebar.cycles')}</h2>
      <p class="hint">${tr('sidebar.cyclesHint')}</p>
      <button class="create-btn" id="createCycleBtn">${tr('sidebar.createCycle')}</button>
      <div id="cycleList" style="margin-top:12px"></div>
      <div class="lib-note"><i class="ic ic-lightbulb"></i> <b>${tr('sidebar.coachTip')}</b> ${tr('sidebar.coachTipText')}</div>
      <div class="readiness" style="margin-top:14px">
        <div class="lbl">${tr('sidebar.athleteFreshness')}</div>
        <div class="score" style="color:${feelOf(checkin).c}">${feelOf(checkin).l}</div>
      </div>
      <div class="lib-note" style="margin-top:14px"><i class="ic ic-credit-card"></i> ${tr('sidebar.accountMovedNote')}</div>`;
    buildTemplates(document.getElementById('tplList'));
    renderPremiumUpsell();
    loadSillanceLibrary();
    loadMyLibraryAndCycles();
    document.getElementById('createSessionBtn').addEventListener('click', ()=> openBuilder(null, null));
    var _sgClose=document.getElementById('sgClose'); if(_sgClose) _sgClose.onclick=function(){ localStorage.setItem('sil_coach_guide','off'); renderSidebar(); };
    sidebarContent.querySelectorAll('[data-sg]').forEach(function(b){ b.onclick=function(){
      var a=b.dataset.sg;
      if(a==='athlete') openAddAthleteChoice();
      else if(a==='session') openBuilder(null,null);
      else if(a==='notifs' && typeof openSettings==='function') openSettings('notifs');
    }; });
    var _adhOpen=document.getElementById('adhOpen'); if(_adhOpen) _adhOpen.onclick=openAdherence;
    var _cmpAthOpen=document.getElementById('compareAthOpen'); if(_cmpAthOpen) _cmpAthOpen.onclick=openCompareAthletes;
    var _needsOpen=document.getElementById('needsOpen'); if(_needsOpen) _needsOpen.onclick=(e)=>{ e.stopPropagation(); openNeeds(); };
    // clic sur un athlète : la liste s'ouvre avec toutes ses raisons dépliées (13/11/2026)
    sidebarContent.querySelectorAll('[data-need-aid]').forEach(el=> el.onclick=()=>{
      window.__needsOpen = window.__needsOpen || new Set(); window.__needsOpen.add(el.dataset.needAid);
      openNeeds();
    });
    sidebarContent.querySelectorAll('[data-wd]').forEach(el=> el.onclick=()=> setWeekDeadlineDay(el.dataset.wd));
    var _invAthOpen=document.getElementById('inviteAthOpen'); if(_invAthOpen) _invAthOpen.onclick=openInviteAthlete;
    buildCycles(document.getElementById('cycleList'));
    document.getElementById('createCycleBtn').addEventListener('click', ()=> openCycleBuilder(null));
  } else {
    const s = readinessScore(), adv = readinessAdvice(s);
    const checkinEl = document.getElementById('checkinWrap');
    if(checkinEl) checkinEl.innerHTML = `
      <h2>${tr('checkin.title')}</h2>
      <p class="hint">${tr('checkin.hint')}</p>
      <div class="checkin">
        ${[['sommeil',tr('checkin.sleep'),'ic-moon'],['fatigue',tr('checkin.legFatigue'),'ic-battery'],['motivation',tr('checkin.motivation'),'ic-zap']].map(([k,l,ic])=>`
        <div class="row">
          <label><i class="ic ${ic}"></i> ${l}<span class="val" id="val-${k}">${checkin[k]}/10</span></label>
          <input type="range" min="1" max="10" value="${checkin[k]}" data-k="${k}" aria-label="${l}">
        </div>`).join('')}
        <div class="row ck-weight">
          <label>${tr('checkin.weight')}<span class="val" id="val-poids">${checkin.poids} kg</span></label>
          <div class="ck-wrow">
            <input type="number" min="30" max="150" step="0.1" value="${checkin.poids}" id="ckPoids" aria-label="${tr('checkin.weightAria')}">
            <span class="ck-wkg" id="ckWkg">${ATHLETE_REF.ftp?(ATHLETE_REF.ftp/checkin.poids).toFixed(2)+' W/kg':''}</span>
          </div>
          <p class="ck-weight-note">${tr('checkin.weightNote')}</p>
        </div>
        <div class="row ck-hrv">
          <label><i class="ic ic-refresh"></i> ${tr('checkin.hrvMorning')} <span class="ck-hrv-opt">${tr('checkin.hrvOptional')}</span></label>
          <div class="ck-wrow">
            <input type="number" min="10" max="200" step="1" value="${checkin.hrv||''}" id="ckHrv" placeholder="rMSSD (ms)" aria-label="${tr('checkin.hrvAria')}">
            <span class="ck-hrv-stat" id="ckHrvStat"></span>
          </div>
        </div>
        <div class="row ck-dispo">
          <label><i class="ic ic-clipboard"></i> ${tr('checkin.availability')}</label>
          <div class="ck-dispo-seg" id="ckDispoSeg" role="group" aria-label="${tr('checkin.availabilityAria')}">
            ${Object.entries(DISPO_META).map(([k,d])=>`<button type="button" data-dispo="${k}" class="${(checkin.dispo||'ok')===k?'sel':''}" style="--dc:${d.c}"><i class="ic ${d.ic}"></i>${d.l}</button>`).join('')}
          </div>
          <textarea id="ckDispoNote" rows="2" placeholder="${tr('checkin.notePlaceholder')}" ${(checkin.dispo||'ok')==='ok'?'hidden':''}>${dispoSafe(checkin.dispoNote)}</textarea>
        </div>
        ${(()=>{ const on = localStorage.getItem('sil_track_cycle')==='1' || checkin.cyclePhase; return `
        <div class="row ck-cycle">
          ${on ? `
          <label><i class="ic ic-waves"></i> ${tr('checkin.cycleTitle')} <button type="button" class="ck-cycle-off" id="ckCycleOff" title="${tr('checkin.cycleStopTracking')}">${tr('checkin.hide')}</button></label>
          <div class="ck-cycle-day">
            <span>${tr('checkin.cycleDay')}</span>
            <input type="number" min="1" max="40" value="${checkin.cycleDay||''}" id="ckCycleDay" placeholder="J—" aria-label="${tr('checkin.cycleDayAria')}">
            <span class="ck-cycle-hint">${tr('checkin.cycleOrChoose')}</span>
          </div>
          <div class="ck-cycle-seg" id="ckCycleSeg" role="group" aria-label="${tr('checkin.cyclePhaseAria')}">
            ${Object.entries(CYCLE_META).map(([k,d])=>`<button type="button" data-cyc="${k}" class="${checkin.cyclePhase===k?'sel':''}" style="--cc:${d.c}"><i class="ic ${d.ic}"></i>${d.l}<small>${d.short}</small></button>`).join('')}
          </div>
          <div class="ck-cycle-tip" id="ckCycleTip">${checkin.cyclePhase?CYCLE_META[checkin.cyclePhase].tip:''}</div>
          ` : `<button type="button" class="ck-cycle-optin" id="ckCycleOptin"><i class="ic ic-waves"></i> ${tr('checkin.cycleOptin')}</button>
               <div class="ck-cycle-note">${tr('checkin.cycleNote')}</div>`}
        </div>`; })()}
        <div class="readiness">
          <div class="lbl">${tr('checkin.freshness')}</div>
          <div class="score" id="readyScore" style="color:${adv.c}">${feelOf(checkin).l}</div>
          <div class="advice" id="readyAdvice" style="color:${adv.c}">${adv.t}</div>
        </div>
        <button class="btn checkin-validate" id="checkinValidate" style="width:100%;margin-top:10px">${tr('checkin.validate')}</button>
      </div>`;
    const recentRecordsEl = document.getElementById('recentRecordsCard');
    if(recentRecordsEl) recentRecordsEl.innerHTML = `
      <h2>${tr('records.title')}</h2>
      ${RECORDS.length ? RECORDS.map(r=>`<div class="pb"><span class="d">${r.d}</span>${r.isNew?'<span class="new">NEW</span>':''}<span class="v">${r.v}</span></div>`).join('') : `<p class="club-hint">${tr('records.empty')}</p>`}`;
    const refsEl = document.getElementById('refsBlock');
    if(refsEl) refsEl.innerHTML = `
      <h2>${tr('refs.title')}</h2>
      <p class="club-hint" style="margin:2px 0 8px">${(()=>{ if(!ATHLETE_REF.updatedAt) return tr('refs.never'); const days=Math.floor((Date.now()-new Date(ATHLETE_REF.updatedAt).getTime())/86400000); return tr('refs.lastUpdate', {days}) + (days>=90?' : '+tr('refs.retest'):''); })()}</p>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
        ${[['ftp','FTP','W'],['pma',tr('refs.map'),'W'],['cpBike',tr('refs.bikeCp'),'W'],['vma',tr('refs.vVo2max'),'km/h'],['cv','CV','km/h'],['seuilRun',tr('refs.threshold'),'s/km'],['css','CSS','s/100m'],['fcMax',tr('refs.maxHr'),'bpm'],['fcRepos',tr('refs.restHr'),'bpm']].map(([k,l,u])=>`
        <label style="display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--muted)"><span>${l} <em style="font-style:normal;opacity:.65">${u}</em></span>
          <input type="number" step="any" data-ref="${k}" value="${ATHLETE_REF[k]??''}" style="width:100%;box-sizing:border-box"></label>`).join('')}
      </div>
      <button class="btn" id="refsSave" style="width:100%;margin-top:10px">${tr('refs.save')}</button>
      ${aiConsentCardHtml()}`;
    renderAthleteBelow();
    (checkinEl ? checkinEl.querySelectorAll('input[type=range]') : []).forEach(inp=>{
      inp.addEventListener('input', ()=>{
        checkin[inp.dataset.k] = +inp.value;
        document.getElementById('val-'+inp.dataset.k).textContent = inp.value+'/10';
        const sc = readinessScore(), a = readinessAdvice(sc);
        const el1 = document.getElementById('readyScore'), el2 = document.getElementById('readyAdvice');
        el1.textContent = feelOf(checkin).l; el1.style.color = a.c;
        el2.textContent = a.t; el2.style.color = a.c;
        if(typeof renderReadiness==='function') renderReadiness();
      });
    });
    (function(){ var wp=document.getElementById('ckPoids'); if(wp) wp.addEventListener('input',function(){ var v=parseFloat(wp.value); if(!v||v<30||v>150) return; checkin.poids=v; var vl=document.getElementById('val-poids'); if(vl) vl.textContent=v+' kg'; var w=document.getElementById('ckWkg'); if(w&&ATHLETE_REF.ftp) w.textContent=(ATHLETE_REF.ftp/v).toFixed(2)+' W/kg'; }); })();
    (function(){
      var hp=document.getElementById('ckHrv'), st=document.getElementById('ckHrvStat');
      function upd(){
        var v=parseFloat(hp.value); checkin.hrv = (v&&v>=10&&v<=200)?Math.round(v):null;
        var s=hrvStatus(checkin.hrv, ATHLETE_REF.hrvBase);
        if(st){ if(s){ st.textContent=(s.pct>0?'+':'')+s.pct+'% · '+s.txt; st.style.color=s.c; } else { st.textContent = ATHLETE_REF.hrvBase?('base '+ATHLETE_REF.hrvBase+' ms'):''; st.style.color='var(--muted)'; } }
      }
      if(hp){ hp.addEventListener('input', upd); upd(); }
    })();
    (function(){
      var optin=document.getElementById('ckCycleOptin');
      if(optin) optin.onclick=function(){ localStorage.setItem('sil_track_cycle','1'); renderSidebar(); };
      var off=document.getElementById('ckCycleOff');
      if(off) off.onclick=function(){ localStorage.removeItem('sil_track_cycle'); checkin.cyclePhase=null; checkin.cycleDay=null; renderSidebar(); };
      var seg=document.getElementById('ckCycleSeg'), tip=document.getElementById('ckCycleTip'), dayIn=document.getElementById('ckCycleDay');
      function paint(){
        if(seg) seg.querySelectorAll('button').forEach(function(b){ b.classList.toggle('sel', b.dataset.cyc===checkin.cyclePhase); });
        if(tip) tip.textContent = checkin.cyclePhase?CYCLE_META[checkin.cyclePhase].tip:'';
      }
      if(seg) seg.querySelectorAll('button').forEach(function(b){ b.onclick=function(){ checkin.cyclePhase=b.dataset.cyc; paint(); }; });
      if(dayIn) dayIn.addEventListener('input', function(){ var v=parseInt(dayIn.value,10); checkin.cycleDay=(v>=1&&v<=40)?v:null; var ph=cyclePhaseFromDay(checkin.cycleDay); if(ph){ checkin.cyclePhase=ph; paint(); } });
    })();
    (function(){
      const seg=document.getElementById('ckDispoSeg'), note=document.getElementById('ckDispoNote');
      if(!seg) return;
      seg.querySelectorAll('button').forEach(b=> b.onclick=()=>{
        checkin.dispo=b.dataset.dispo;
        seg.querySelectorAll('button').forEach(x=>x.classList.toggle('sel',x===b));
        if(note){ note.hidden = checkin.dispo==='ok'; if(!note.hidden) note.focus(); }
      });
      if(note) note.addEventListener('input', ()=>{ checkin.dispoNote=note.value.trim(); });
    })();
    buildMorningPreview();
    renderStravaCard();
    renderMyClubCard();
    const cv = document.getElementById('checkinValidate');
    if(cv) cv.addEventListener('click', ()=> submitCheckin());
    const rs = document.getElementById('refsSave');
    if(rs) rs.addEventListener('click', ()=> saveMyRefs());
    wireAiConsentCard();
    const dab = document.getElementById('debriefAddBtn');
    if(dab) dab.addEventListener('click', ()=> openDebrief());
    wireCoTeamActions(document.getElementById('coTeamCard'));
    const assb = document.getElementById('athShareSpecBtn');
    if(assb) assb.addEventListener('click', ()=> openSpectatorShare(myDebriefKey()));
  }
}
/* Débriefs, équipe de coachs, partage, sync capteurs, abonnement coaching,
   rappel du matin — déplacés hors de la sidebar (#4 retour utilisateur
   25/08/2026) : en dessous de l'agenda, en grille de cartes alignées,
   plutôt qu'empilés dans la colonne latérale qui rendait la page (surtout
   mobile, où la sidebar passe déjà sous le calendrier) interminable. Les
   ids ne changent pas : le câblage des événements dans renderSidebar()
   fonctionne à l'identique, seul l'emplacement du markup change. */
function renderAthleteBelow(){
  const box=document.getElementById('athBelowGrid'); if(!box) return;
  box.innerHTML = `
    <div class="records ath-below-card" id="debriefCard">
      ${debriefsBlockHTML(debriefsFor(myDebriefKey()), tr('debrief.empty'))}
      <button class="btn" id="debriefAddBtn" style="width:100%;margin-top:10px"><i class="ic ic-flag"></i> ${tr('debrief.add')}</button>
    </div>
    <div class="records ath-below-card" id="coTeamCard">${coTeamBlockHTML(myDebriefKey(), 'athlete')}
      ${currentRace() ? `<button class="btn adh-open-btn" id="athShareSpecBtn" style="margin-top:10px"><i class="ic ic-link"></i> ${tr('race.shareWithLoved')}</button>` : ''}
    </div>`;
  renderMorningCard();
}
/* Rappel du matin — remonté en haut, à côté des références physio (07/10/2026,
   demandé par Rowan : "ça doit être une priorité d'affichage", enterré tout
   en bas sinon). Contenu inchangé, juste une AUTRE cible DOM (#morningCard
   vit maintenant dans #athHomeTop, plus dans la grille sous l'agenda) —
   tout le câblage (buildMorningPreview, #morningBtn…) ne fait que des
   lookups par id, donc indifférent à l'emplacement réel dans la page. */
function renderMorningCard(){
  const el = document.getElementById('morningCard'); if(!el) return;
  el.innerHTML = `
      <h2>${tr('morning.title')}</h2>
      <p class="hint" style="margin-bottom:10px">${tr('morning.text')}</p>
      <div class="morning-pre" id="morningPre"></div>
      <div class="morning-time">
        <label for="morningHour">${tr('morning.sendTime')}</label>
        <input type="time" id="morningHour" value="07:00" step="900">
      </div>
      <div class="morning-time">
        <label for="morningChannel">${tr('morning.wantToReceive')}</label>
        <select id="morningChannel">
          <option value="push">${tr('morning.push')}</option>
          <option value="email">${tr('morning.email')}</option>
          <option value="both">${tr('morning.both')}</option>
        </select>
      </div>
      <button class="btn morning-btn" id="morningBtn"><i class="ic ic-bell"></i> ${tr('morning.activate')}</button>
      <a class="morning-help" href="./notification-tuto.pdf" target="_blank" rel="noopener">${tr('morning.howTo')}</a>`;
}

/* Édition des références physiologiques de l'athlète.
   Met à jour ATHLETE_REF en place (les calculs de zones du builder s'en
   servent), persiste via Sillance cloud si connecté, puis re-render. */
/* Consentement à l'analyse IA (07/11/2026, politique 3.9 + exigence Garmin).
   Athlète connecté, sur SES données : interrupteur « Analyse IA de mes
   séances ». null (pas d'avis) = autorisé, sauf montre Garmin connectée où
   Garmin exige un « oui » explicite. Le serveur (session-summary,
   session-report, week-review) applique le même choix en 403. */
function aiConsentAllowed(){
  const v=ATHLETE_REF.aiConsent;
  return v===true || (v!==false && !ATHLETE_REF.garminLinked);
}
function aiConsentCardHtml(){
  if(!window.PF?.user || mode!=='athlete') return '';
  const on=aiConsentAllowed();
  const needGarmin = ATHLETE_REF.garminLinked && ATHLETE_REF.aiConsent!==true && ATHLETE_REF.aiConsent!==false;
  return `<div class="ai-consent" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--line)">
    <label style="display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer">
      <span style="font-weight:600"><i class="ic ic-brain"></i> ${tr('aiConsent.title')}</span>
      <input type="checkbox" id="aiConsentToggle" ${on?'checked':''} style="width:auto;transform:scale(1.25)">
    </label>
    <p class="club-hint" style="margin:6px 0 0">${tr('aiConsent.text')} <a href="./legal.html#confidentialite" target="_blank" rel="noopener">${tr('aiConsent.more')}</a></p>
    <p class="club-hint" id="aiConsentState" style="margin:6px 0 0;color:${on?'var(--good)':'var(--muted)'}">${needGarmin?tr('aiConsent.garmin'):(on?tr('aiConsent.on'):tr('aiConsent.off'))}</p>
  </div>`;
}
function wireAiConsentCard(){
  const t=document.getElementById('aiConsentToggle'); if(!t) return;
  t.onchange=()=>{
    const want=t.checked; t.disabled=true;
    PF.setAiConsent(want).then(()=>{
      ATHLETE_REF.aiConsent=want;
      const st=document.getElementById('aiConsentState');
      if(st){ st.textContent=want?tr('aiConsent.on'):tr('aiConsent.off'); st.style.color=want?'var(--good)':'var(--muted)'; }
      toast(tr('aiConsent.saved'));
    }).catch(e=>{ console.warn('[PF] ai consent:', e); t.checked=!want; toast(tr('aiConsent.error'), 'error'); })
      .finally(()=>{ t.disabled=false; });
  };
}
function saveMyRefs(){
  document.querySelectorAll('#refsBlock input[data-ref]').forEach(inp=>{
    const v = inp.value.trim();
    ATHLETE_REF[inp.dataset.ref] = v==='' ? null : +v;
  });
  ATHLETE_REF.updatedAt = new Date().toISOString();
  if(window.PF?.user){
    const m = ATHLETE_REF;
    PF.saveAthleteRefs({ ftp:m.ftp, pma:m.pma, cp_bike:m.cpBike, vma:m.vma,
      cv:m.cv, seuil_run:m.seuilRun, css:m.css, fc_max:m.fcMax, fc_repos:m.fcRepos })
      .catch(e=> console.warn('[PF] saveAthleteRefs échoué :', e));
  }
  render();
  toast(tr('toast.referencesMisesAJour'));
}

/* ============================================================
   ALERTE COACH — check-in faible (< 50% de fraîcheur)
   ------------------------------------------------------------
   À la validation du check-in athlète, on notifie le coach.
   Backend : remplacer l'ajout local + Notification par un
   POST vers l'API (push/email au coach concerné).
   ============================================================ */
const COACH_ALERTS = [];          // file d'alertes côté coach
const CHECKIN_THRESHOLD = 50;     // seuil orange (vigilance)
const CHECKIN_URGENT = 30;        // seuil rouge (urgent)
const ATHLETE_NAME = 'Romain D.'; // démo — vient du profil athlète

async function submitCheckin(){
  const score = readinessScore();
  const dispo = checkin.dispo || 'ok';
  const hrvS = hrvStatus(checkin.hrv, ATHLETE_REF.hrvBase);
  const hrvLow = hrvS && (hrvS.level==='low' || hrvS.level==='warn');
  // blessé/HRV effondrée = alerte prioritaire ; malade/fatigué/HRV sous base = alerte simple
  const low = score < CHECKIN_THRESHOLD || dispo !== 'ok' || hrvLow;
  const urgent = score < CHECKIN_URGENT || dispo === 'blesse' || (hrvS && hrvS.level==='low');
  // Persistance backend (Sillance cloud) — BLOQUANT : un signal comme « je suis
  // blessé » ne doit jamais afficher un succès si la sauvegarde a échoué.
  const btn = document.getElementById('checkinValidate');
  if(window.PF?.user){
    if(btn) btn.disabled=true;
    try{
      await PF.saveCheckin({ sommeil:checkin.sommeil, fatigue:checkin.fatigue,
        motivation:checkin.motivation, readiness:score,
        poids:checkin.poids||null, dispo, dispoNote:checkin.dispoNote||null, hrv:checkin.hrv||null,
        cyclePhase:checkin.cyclePhase||null, cycleDay:checkin.cycleDay||null });
    } catch(e){
      console.warn('[PF] saveCheckin échoué :', e);
      if(btn) btn.disabled=false;
      toast(tr('checkin.sendFailed'), 'error');
      return;
    }
    if(btn) btn.disabled=false;
  }
  // confirmation visuelle athlète (affichée seulement après sauvegarde confirmée, ou en démo)
  toast(dispo==='blesse' ? tr('checkin.sentInjuryAlert')
       : urgent ? tr('checkin.sentPriorityAlert')
       : low ? tr('checkin.sentCoachNotified')
             : tr('checkin.sent'));
  // Alerte locale : DÉMO seulement (nom « Romain D. » en dur). Compte réel : le coach est
  // prévenu par le serveur (coach-alert-on-checkin), rien à afficher dans la cloche de l'athlète.
  if(low && !window.PF?.user){
    const alert = {
      id:'al'+Date.now(), demo:true,
      athlete: ATHLETE_NAME,
      score,
      level: urgent ? 'urgent' : 'warn',
      checkin: {...checkin},
      time: new Date(),
      seen:false
    };
    COACH_ALERTS.unshift(alert);
    notifyCoach(alert);
    refreshAlertBadge();
  }
}

function notifyCoach(a){
  // démo : notification navigateur (le vrai envoi se fait côté serveur)
  const pre = a.level==='urgent' ? tr('notif.urgent') : tr('notif.alert');
  if('Notification' in window){
    if(Notification.permission==='granted'){
      new Notification(`${pre} ${a.athlete} · ${tr('notif.freshness')} ${a.score}%`,
        {body:tr('notif.checkinBody', {sommeil:a.checkin.sommeil, fatigue:a.checkin.fatigue, motiv:a.checkin.motivation})});
    } else if(Notification.permission!=='denied'){
      Notification.requestPermission();
    }
  }
}

/* — Cloche coach : badge + menu — */
// 17/11/2026 : la cloche n'a pas encore de vraies alertes côté compte réel (le coach est
// prévenu par le serveur, coach-alert-on-checkin). L'alerte de démo « Léa M. » s'affichait
// pourtant sur les vrais comptes : on retire tout ce qui est démo dès qu'un compte est connecté.
function purgeDemoAlerts(){
  if(!window.PF?.user) return;
  for(let i=COACH_ALERTS.length-1;i>=0;i--) if(COACH_ALERTS[i].demo) COACH_ALERTS.splice(i,1);
}
function refreshAlertBadge(){
  purgeDemoAlerts();
  const badge=document.getElementById('bellBadge');
  const bell=document.getElementById('bellBtn');
  const unseen=COACH_ALERTS.filter(a=>!a.seen).length;
  const hasUrgent=COACH_ALERTS.some(a=>!a.seen && a.level==='urgent');
  if(unseen>0){ badge.hidden=false; badge.textContent=unseen; bell.classList.add('has-alert');
    badge.style.background = hasUrgent ? '#FF5470' : '#FF8A4D'; }
  else { badge.hidden=true; bell.classList.remove('has-alert'); }
  // le badge numérique est un texte VISIBLE dans le bouton (ex. "1") : le nom
  // accessible doit l'inclure (WCAG 2.5.3 Label in Name, audit a11y 04/08/2026)
  // sinon la commande vocale/lecteur d'écran annonce juste "Notifications" et
  // n'a rien à faire correspondre au chiffre affiché.
  bell.setAttribute('aria-label', unseen>0 ? tr('notif.ariaWithCount', {n:unseen}) : tr('notif.aria'));
}
function timeAgo(d){
  const m=Math.round((Date.now()-d.getTime())/60000);
  if(m<1) return "à l'instant"; if(m<60) return `il y a ${m} min`;
  const h=Math.round(m/60); return `il y a ${h} h`;
}
function renderAlerts(){
  purgeDemoAlerts();
  const list=document.getElementById('bellList');
  // tri : urgent d'abord, puis par score croissant
  COACH_ALERTS.sort((a,b)=> (a.level==='urgent'?0:1)-(b.level==='urgent'?0:1) || a.score-b.score);
  if(!COACH_ALERTS.length){ list.innerHTML=`<div class="bell-empty">${tr('alerts.empty')}</div>`; return; }
  list.innerHTML=COACH_ALERTS.map(a=>{
    const urgent = a.level==='urgent';
    const col = urgent?'#FF5470':'#FF8A4D';
    const dk = a.checkin && a.checkin.dispo && a.checkin.dispo!=='ok' ? a.checkin.dispo : null;
    const dm = dk ? DISPO_META[dk] : null;
    const flag = dm ? `● ${dm.l.toLowerCase()}` : urgent?`● ${tr('alerts.freshnessCritical')}`:`● ${tr('alerts.freshnessLow')}`;
    return `<div class="alert-item ${a.seen?'':'unseen'}">
      <div class="alert-ring" style="--ac:${col};--p:${a.score}"><span>${a.score}</span></div>
      <div class="alert-body">
        <div class="an">${a.athlete} <span class="flag" style="color:${col}">${flag}</span></div>
        <div class="ad"><i class="ic ic-moon"></i> ${a.checkin.sommeil}/10 · <i class="ic ic-battery"></i> ${tr('alerts.fatigue')} ${a.checkin.fatigue}/10 · <i class="ic ic-zap"></i> ${a.checkin.motivation}/10</div>
        ${dm&&a.checkin.dispoNote?`<div class="ad" style="color:${dm.c}"><i class="ic ${dm.ic}"></i> ${dispoSafe(a.checkin.dispoNote)}</div>`:''}
        <div class="at">${timeAgo(a.time)}</div>
        <div class="alert-cta">
          <button data-act="adapt">${tr('alerts.adaptSession')}</button>
          <button data-act="message"><i class="ic ic-message-circle"></i> ${tr('alerts.message')}</button>
          <button data-act="dismiss">${tr('alerts.seen')}</button>
        </div>
      </div>
    </div>`;
  }).join('');
  // actions
  list.querySelectorAll('[data-act="dismiss"]').forEach((b,i)=>{
    b.addEventListener('click', ()=>{ COACH_ALERTS.splice(i,1); renderAlerts(); refreshAlertBadge(); });
  });
  list.querySelectorAll('[data-act="adapt"]').forEach(b=>{
    b.addEventListener('click', ()=>{
      document.getElementById('bellMenu').classList.remove('open');
      if(mode!=='coach'){ document.getElementById('modeCoach').click(); }
      document.getElementById('readyhub')?.scrollIntoView({behavior:'smooth'});
      toast(tr('toast.vueCoachPenseAAlleger'));
    });
  });
  list.querySelectorAll('[data-act="message"]').forEach((b,i)=>{
    b.addEventListener('click', ()=>{
      // COACH_ALERTS est encore 100% démo (seedDemoAlert plus bas, pas
      // d'id athlète réel) : on ouvre la liste des conversations plutôt que
      // de deviner un destinataire — openChat(athleteId) attend un vrai id
      // depuis le 09/10/2026 (ex-paramètre "prefill" texte, supprimé avec
      // le reste du prototype de chat factice).
      document.getElementById('bellMenu').classList.remove('open');
      openChat();
    });
  });
}
const bellBtn=document.getElementById('bellBtn');
const bellMenu=document.getElementById('bellMenu');
bellBtn.addEventListener('click', e=>{
  e.stopPropagation();
  const open=bellMenu.classList.toggle('open');
  if(open){ renderAlerts(); COACH_ALERTS.forEach(a=>a.seen=true); refreshAlertBadge(); }
});
document.addEventListener('click', e=>{ if(!bellMenu.contains(e.target)&&e.target!==bellBtn) bellMenu.classList.remove('open'); });

/* démo : une alerte déjà présente pour montrer le système au coach */
(function seedDemoAlert(){
  COACH_ALERTS.push({id:'al0', demo:true, athlete:'Léa M.', score:41, level:'warn',
    checkin:{sommeil:5,fatigue:7,motivation:4}, time:new Date(Date.now()-42*60000), seen:false});
  refreshAlertBadge();
})();

/* ---- Message matinal : récap séances + matériel agrégé ---- */
function buildMorningMessage(dateKey){
  const sessions = (planning[dateKey]||[]);
  if(!sessions.length) return {empty:true, title:tr('morning.restToday'), body:tr('morning.restBody')};
  const discs = [...new Set(sessions.map(s=>DISC[s.disc].label))];
  const gear = [...new Set(sessions.flatMap(gearForSession))];
  const lines = sessions.map(s=>`${discIcon(DISC[s.disc])} ${s.title} · ${fmtDur(s.dur)}`);
  return {
    empty:false,
    title:tr('morning.todayTraining', {discs:discs.join(' + ')}),
    sessions:lines,
    gear
  };
}
/* ============================================================
   NOTIFICATION DU MATIN — inscription Web Push du navigateur
   ------------------------------------------------------------
   Permission → service worker → abonnement push (clé VAPID) →
   enregistré en base (un par appareil). L'envoi quotidien est
   fait côté serveur (edge function morning-digest via cron).
   iPhone : nécessite d'ajouter le site à l'écran d'accueil
   (voir notification-tuto.pdf).
   ============================================================ */
const VAPID_PUBLIC_KEY = 'BDzIjqD-XIv4SqdtjPUm8hoiyPStpNT6sJI3w_URQNvvylfsIBj7aByCsUGSFEv7cfTbuBGEdDIn1T_s4kx-ynk';
function urlB64ToUint8(s){
  const pad = '='.repeat((4 - s.length % 4) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(c=>c.charCodeAt(0)));
}
async function enableMorningPush(){
  if(!('serviceWorker' in navigator) || !('Notification' in window))
    throw new Error(tr('morning.errNoNotif'));
  if(Notification.permission === 'denied')
    throw new Error(tr('morning.errBlocked'));
  if(Notification.permission !== 'granted')
    toast(tr('toast.chromeDemandePermissionCliqueAutoriser'));
  // certains navigateurs n'affichent qu'une icône discrète et la promesse reste
  // en attente : on borne à 25 s pour ne jamais laisser le bouton muet
  const perm = await Promise.race([
    Notification.requestPermission(),
    new Promise(res=> setTimeout(()=>res('timeout'), 25000)),
  ]);
  if(perm === 'timeout') throw new Error(tr('morning.errTimeout'));
  if(perm !== 'granted') throw new Error(tr('morning.errDenied'));
  const reg = await navigator.serviceWorker.register('./sillance-sw.js');
  await navigator.serviceWorker.ready;
  if(!reg.pushManager) throw new Error(tr('morning.errNoPush'));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey: urlB64ToUint8(VAPID_PUBLIC_KEY) });
  if(window.PF?.user && PF.savePushSubscription) await PF.savePushSubscription(sub.toJSON());
  return reg;
}

function buildMorningPreview(){
  const box = document.getElementById('morningPre');
  if(!box) return;
  const todayIso = iso(new Date());
  // si aujourd'hui n'a rien (on est peut-être hors semaine affichée), prendre le 1er jour rempli de la semaine courante
  let key = todayIso;
  if(!(planning[key]||[]).length){
    const mon = mondayOf(weekOffset);
    for(let i=0;i<7;i++){ const k=iso(addDays(mon,i)); if((planning[k]||[]).length){ key=k; break; } }
  }
  const m = buildMorningMessage(key);
  if(m.empty){ box.innerHTML = `<div class="mp-title">${m.title}</div><div class="mp-body">${m.body}</div>`; return; }
  box.innerHTML = `
    <div class="mp-title">${m.title}</div>
    <ul class="mp-sessions">${m.sessions.map(l=>`<li>${l}</li>`).join('')}</ul>
    <div class="mp-gear-lbl"><i class="ic ic-backpack"></i> ${tr('morning.toBring')}</div>
    <div class="mp-gear">${m.gear.map(g=>`<span>${g}</span>`).join('')}</div>
    `;

  const btn = document.getElementById('morningBtn');
  if(btn && !btn._wired){
    btn._wired = true;
    btn.addEventListener('click', async ()=>{
      const h = document.getElementById('morningHour').value || '07:00';
      const channel = document.getElementById('morningChannel').value || 'push';
      const [hh, mm] = h.split(':').map(Number);
      btn.disabled = true;
      try{
        if(channel !== 'email'){
          const reg = await enableMorningPush();
          // notification de test immédiate pour valider le canal
          reg.showNotification('Sillance · '+m.title, {body:tr('morning.toBring')+' : '+m.gear.join(', '), icon:'./icon-192.png', tag:'sillance-test'});
        }
        if(window.PF?.user && PF.saveNotifPrefs){
          await PF.saveNotifPrefs({ hour:hh, minute:mm - (mm % 15),
            tz: Intl.DateTimeFormat().resolvedOptions().timeZone, channel });
        }
        btn.innerHTML = `<i class="ic ic-check"></i> ${tr('morning.activatedAt', {h})}`;
        btn.classList.add('on');
        if(!window.PF?.user){
          toast(tr('toast.testEnvoyeDemoConnecteToi'));
        } else {
          toast(channel==='email' ? tr('morning.emailActivatedAt', {h})
               : channel==='both' ? tr('morning.bothActivatedAt', {h})
               : tr('morning.pushActivatedAt', {h}));
        }
      }catch(e){
        console.warn('[notif]', e);
        toast(e && e.message ? e.message : tr('morning.errNoActivate'), 'error');
      }finally{ btn.disabled = false; }
    });
  }
  // synchro activité → notification nutrition post-effort
  const sync = document.getElementById('syncActivityBtn');
  if(sync){
    sync.addEventListener('click', ()=>{
      const todaySessions = (planning[key]||[]);
      // on prend la séance la plus "marquante" du jour (longue ou intense)
      const s = todaySessions.slice().sort((a,b)=> (b.dur||0)-(a.dur||0))[0];
      if(!s) return;
      sync.textContent=tr('morning.activitySynced');
      sync.classList.add('done');
      const reminder = nutritionReminder(s);
      const n = nutritionForSession(s);
      toast(tr('morning.activityReceived', {reminder}));
      if('Notification' in window){
        if(Notification.permission==='granted'){
          new Notification(tr('morning.notifRecoveryTitle'), {body:tr('morning.notifRecoveryBody', {reminder})+(n.post?' '+n.post:'')});
        } else if(Notification.permission!=='denied'){
          Notification.requestPermission().then(p=>{ if(p==='granted') new Notification(tr('morning.notifRecoveryTitle'), {body:tr('morning.notifRecoveryBody', {reminder})}); });
        }
      }
    });
  }
}

/* ============================================================
   CONNEXION STRAVA (interface)
   ------------------------------------------------------------
   La vraie connexion OAuth nécessite un SERVEUR (le client
   secret ne doit jamais être dans cette page). Voir le guide
   d'intégration livré séparément.
   Ici : l'interface complète + une synchro simulée pour la démo.
   Backend : remplacer connectStrava()/syncStrava() par les appels
   réels (redirection OAuth puis fetch des activités via ton API).
   ============================================================ */
let stravaConnected = false;
let stravaActivities = [];     // activités importées (démo)
/* Profils de démo d'activités synchronisées (multi-plateforme : src = source).
   Utilisés uniquement en mode démo ; le sélecteur dans la carte permet d'en
   changer pour choisir le rendu préféré. */
const STRAVA_DEMO_SETS = {
  triathlete: [
    {disc:'bike', get name(){return tr('demoAct.tri1')},     dur:210, dist:72.4, get date(){return tr('date.today')},      src:'strava'},
    {disc:'swim', get name(){return tr('demoAct.tri2')},           dur:60,  dist:3.2,  get date(){return tr('date.today')},      src:'garmin'},
    {disc:'run',  get name(){return tr('demoAct.tri3')},         dur:25,  dist:5.3,  get date(){return tr('date.yesterday')},      src:'strava'},
    {disc:'run',  get name(){return tr('demoAct.tri4')},               dur:42,  dist:8.1,  get date(){return tr('date.yesterday')},      src:'coros'},
    {disc:'bike', get name(){return tr('demoAct.tri5')},             dur:75,  dist:34.0, get date(){return tr('date.daysAgo',{days:2})},src:'garmin'},
    {disc:'swim', get name(){return tr('demoAct.tri6')},       dur:50,  dist:2.4,  get date(){return tr('date.daysAgo',{days:3})},src:'coros'}
  ],
  course: [
    {disc:'run',      get name(){return tr('demoAct.run1')},    dur:58,  dist:11.2, get date(){return tr('date.today')},      src:'garmin'},
    {disc:'run',      get name(){return tr('demoAct.run2')},      dur:105, dist:21.6, get date(){return tr('date.yesterday')},      src:'garmin'},
    {disc:'run',      get name(){return tr('demoAct.run3')},         dur:45,  dist:9.0,  get date(){return tr('date.yesterday')},      src:'strava'},
    {disc:'strength', get name(){return tr('demoAct.run4')},           dur:35,  dist:0,    get date(){return tr('date.daysAgo',{days:2})},src:'coros'},
    {disc:'run',      get name(){return tr('demoAct.run5')},      dur:52,  dist:12.4, get date(){return tr('date.daysAgo',{days:3})},src:'garmin'}
  ],
  hyrox: [
    {disc:'hyrox',    get name(){return tr('demoAct.hx1')},   dur:48,  dist:6.0,  get date(){return tr('date.today')},      src:'coros'},
    {disc:'strength', get name(){return tr('demoAct.hx2')},  dur:55,  dist:0,    get date(){return tr('date.today')},      src:'strava'},
    {disc:'run',      get name(){return tr('demoAct.hx3')},     dur:32,  dist:6.5,  get date(){return tr('date.yesterday')},      src:'coros'},
    {disc:'strength', get name(){return tr('demoAct.hx4')}, dur:40, dist:0, get date(){return tr('date.daysAgo',{days:2})},src:'strava'},
    {disc:'run',      get name(){return tr('demoAct.hx5')},      dur:38,  dist:7.8,  get date(){return tr('date.daysAgo',{days:3})},src:'garmin'}
  ],
  velo: [
    {disc:'bike', get name(){return tr('demoAct.vel1')},             dur:240, dist:88.0, get date(){return tr('date.today')},      src:'strava'},
    {disc:'bike', get name(){return tr('demoAct.vel2')},               dur:90,  dist:42.5, get date(){return tr('date.yesterday')},      src:'garmin'},
    {disc:'bike', get name(){return tr('demoAct.vel3')},             dur:60,  dist:24.0, get date(){return tr('date.yesterday')},      src:'strava'},
    {disc:'run',  get name(){return tr('demoAct.vel4')},              dur:35,  dist:6.8,  get date(){return tr('date.daysAgo',{days:2})},src:'coros'},
    {disc:'bike', get name(){return tr('demoAct.vel5')},   dur:75,  dist:36.0, get date(){return tr('date.daysAgo',{days:3})},src:'garmin'}
  ]
};
const DEMO_SET_LABELS = { get triathlete(){return tr('demoSet.triathlete')}, get course(){return tr('demoSet.course')}, get hyrox(){return tr('demoSet.hyrox')}, get velo(){return tr('demoSet.velo')} };
let stravaDemoSet = 'triathlete';   // profil démo actif (changeable via le sélecteur)

// Chaque plateforme reste TOUJOURS visible avec son propre bouton
// (Connecter / Connecté+Synchroniser+Déconnecter) — retour utilisateur
// 17/09 : l'ancienne version basculait en mode "tout ou rien" dès qu'une
// seule plateforme était connectée, ce qui cachait les autres connecteurs.
const DEVICE_CONNECTORS = [
  {key:'strava', name:'Strava', icon:`<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169"/></svg>`},
  {key:'polar', name:'Polar', icon:'⌚'},
  {key:'coros', name:'Coros', icon:'⌚'},
];
function renderStravaCard(){
  const box=document.getElementById('stravaCard');
  if(!box) return;
  const devices = window.__pf_devices || [];
  // 24/11/2026 : une connexion peut exister en base alors que la plateforme refuse le jeton
  // (COROS : invalid_grant après 30 jours). La carte disait « Connecté » à tort : on affiche « À reconnecter ».
  const needsReconnect = p => !!window.PF?.user && devices.some(d=>d.provider===p && d.connected && /invalid_grant|reconnexion requise/i.test(d.meta?.sync_error?.msg||''));
  const isConnected = p => window.PF?.user ? devices.some(d=>d.provider===p && d.connected) && !needsReconnect(p) : (p==='strava' && stravaConnected);
  const anyConnected = DEVICE_CONNECTORS.some(p=>isConnected(p.key));

  const connectorsHtml = DEVICE_CONNECTORS.map(p=>{
    const conn = isConnected(p.key);
    return `<div class="dev-connector${conn?' connected':''}">
      <span class="dc-name">${p.icon} ${p.name}</span>
      ${conn ? `
        <span class="dc-badge"><i class="ic ic-check"></i> ${tr('devices.connected')}</span>
        <button class="dc-sync" data-p="${p.key}" title="${tr('sync.syncLatest')}"><i class="ic ic-refresh"></i></button>
        <button class="dc-disconnect" data-p="${p.key}">${tr('sync.disconnect')}</button>`
      : needsReconnect(p.key)
        ? `<span class="dc-badge dc-warn" style="color:var(--warn,#e8a23a)"><i class="ic ic-alert-triangle"></i> ${tr('devices.expired')}</span><button class="dc-connect" data-p="${p.key}">${tr('devices.reconnectBtn',{name:p.name})}</button>`
        : `<button class="dc-connect" data-p="${p.key}">${tr('devices.connectBtn',{name:p.name})}</button>`}
    </div>`;
  }).join('');

  const SRC={strava:'Strava',garmin:'Garmin',coros:'Coros',polar:'Polar'};
  const escAct=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const actsHtml = anyConnected ? (stravaActivities.length? `<div class="strava-acts">${stravaActivities.slice(0,6).map((a,i)=>{
      const D=DISC[a.disc]||DISC.run;
      const src = a.src? ` · ${escAct(SRC[a.src]||a.src)}` : '';
      const clickable = a.id && a.src==='strava';
      return `<div class="strava-act${clickable?' clickable':''}"${clickable?` data-idx="${i}" title="${tr('sync.seeDetailedAnalysis')}"`:''}><span class="ico">${discIcon(D)}</span><div class="ai"><div class="at">${escAct(a.name)}</div><div class="am">${fmtDur(a.dur)} · ${a.dist} km · ${escAct(a.date)}${src}</div></div></div>`;
    }).join('')}</div>` : `<p class="hint" style="margin-top:9px">${tr('sync.noActivity')}</p>`) : '';

  box.innerHTML=`
    <h2>${tr('sync.title')}</h2>
    <p class="hint" style="margin-bottom:10px">${tr('sync.connectWatch')}</p>
    <div class="dev-connectors">${connectorsHtml}</div>
    <button class="dev-mini" id="importFitBtn" title="${tr('sync.importFileTitle2')}"><i class="ic ic-upload"></i> ${tr('sync.importFile2')}</button>
    ${(!window.PF?.user)?`<div class="demo-pick"><span class="dp-lbl">${tr('sync.demoProfile')}</span>${Object.keys(STRAVA_DEMO_SETS).map(k=>`<button class="dp-chip${k===stravaDemoSet?' on':''}" data-set="${k}">${DEMO_SET_LABELS[k]}</button>`).join('')}</div>`:''}
    ${actsHtml}
    <p class="hint" style="margin-top:9px;font-size:11px;line-height:1.4">ℹ️ ${tr('sync.stravaPrivacy2')}</p>
    <div class="strava-powered">${tr('sync.poweredBy')}</div>`;

  box.querySelectorAll('.dc-connect').forEach(b=> b.onclick=()=>{
    const p=b.dataset.p;
    if(p==='strava') connectStrava(); else connectProvider(p);
  });
  box.querySelectorAll('.dc-sync').forEach(b=> b.onclick=()=>{
    const p=b.dataset.p;
    if(p==='strava'&&!window.PF?.user) syncStrava(); else syncProvider(p);
  });
  box.querySelectorAll('.dc-disconnect').forEach(b=> b.onclick=()=>{
    const p=b.dataset.p;
    if(!window.PF?.user){ stravaConnected=false; stravaActivities=[]; renderStravaCard(); toast(tr('toast.stravaDeconnecte')); return; }
    disconnectProvider(p);
  });
  box.querySelectorAll('.strava-act.clickable').forEach(el=> el.onclick=()=>openStravaAnalysis(stravaActivities[+el.dataset.idx]));
  box.querySelectorAll('.dp-chip').forEach(b=> b.onclick=()=>{ stravaDemoSet=b.dataset.set; stravaActivities=STRAVA_DEMO_SETS[stravaDemoSet].slice(); renderStravaCard(); });
  const ib=document.getElementById('importFitBtn'); if(ib) ib.onclick=()=>ensureFitInput().click();
}

// Import manuel d'un fichier d'activité (.TCX/.GPX) — voie SANS homologation
// (la sync API coach Garmin/Coros nécessite une homologation longue). Le fichier
// est parsé côté navigateur (window.PFFit) en la même structure que genSessionData,
// puis ouvert dans le modal d'analyse → découplage + IA tournent sur du RÉEL.
function ensureFitInput(){
  let inp=document.getElementById('fitFileInput');
  if(!inp){ inp=document.createElement('input'); inp.type='file'; inp.id='fitFileInput'; inp.accept='.fit,.tcx,.gpx';
    inp.style.display='none'; document.body.appendChild(inp);
    inp.addEventListener('change', e=>{ const f=e.target.files&&e.target.files[0]; e.target.value=''; if(f) importActivityFile(f); }); }
  return inp;
}
function importActivityFile(file){
  if(typeof PFFit==='undefined'){ toast(tr('toast.moduleDImportIndisponible'), 'error'); return; }
  const ftp=lapFTPval();
  toast(tr('toast.lectureFichier'));
  PFFit.parseFile(file, {ftp}).then(res=>{
    if(!res.ok){ toast(tr('sync.importPrefix')+res.error); return; }
    const s=res.summary;
    stravaConnected=true;
    stravaActivities.unshift({disc:s.disc, name:s.title, dur:s.durMin, dist:+(+s.dist).toFixed(1), date:tr('sync.imported'), src:'upload'});
    renderStravaCard();
    openAnalysis({id:'imp'+Date.now(), disc:s.disc, title:s.title, dur:s.durMin, zone:'Z2', _realData:res.data});
    toast(tr('toast.activiteImportee'));
    if(window.PF?.user){
      PF.saveActivity(res.summary, res.data).catch(e=>console.warn('[PF] saveActivity échoué :', e));
    }
  });
}

// Détail seconde-par-seconde d'une activité Strava synchronisée : récupère les
// séries (GPS/FC/allure/puissance) via l'edge function (cache serveur), les
// rejoue avec PFFit.buildFromRaw (même pipeline que l'import .FIT) puis ouvre
// le modal d'analyse habituel (découplage, comparateur, IA…).
function openStravaAnalysis(act, plan){
  if(!act || !act.id){ return; }
  toast(tr('toast.chargementDetail'));
  PF.getActivityStreams(act.id, act.src).then(({points, laps, avgTemp})=>{
    if(!points || !points.length){ toast(tr('toast.pasDetailSecondeParSeconde')); return; }
    const ftp=lapFTPval();
    // Vrais laps de la montre (bouton lap) si l'athlète en a posé, sinon []
    // → PFFit retombe sur son découpage automatique au km (comportement
    // historique). Avant ce correctif (23/09/2026), toujours [] : l'app
    // recalculait des splits au km même pour des intervalles lappés à la main
    // (ex. 15x30s actif) — illisible pour analyser la séance réellement faite.
    const res = PFFit.buildFromRaw(points, act.disc, laps||[], {ftp});
    if(!res.ok){ toast(res.error||tr('sync.analysisImpossible'), 'error'); return; }
    // Récap (22/11/2026) : calories et température viennent du résumé de l'activité (pas des points)
    res.data.meta={calories:act.calories??null, temp:act.temp??(avgTemp!=null?Math.round(avgTemp):null), durMin:act.dur||null};
    // plan : la séance prévue liée → l'IA juge contre SA consigne (titre,
    // objectif, durée prévue) et non contre le nom donné par la montre.
    // Un plantage de l'AFFICHAGE ne doit pas se faire passer pour un échec de
    // récupération (28/10/2026 : le catch ci-dessous affichait « récupération
    // impossible » alors que les données étaient bien arrivées).
    try{
      // _unplanned : activité hors plan. La zone 'Z2' ne sert qu'à l'affichage ;
      // elle ne doit jamais être présentée à l'IA comme une consigne (28/10/2026).
      openAnalysis(plan ? {...plan, _realData:res.data} : {id:act.id, disc:act.disc, title:act.name, dur:act.dur, zone:'Z2', _unplanned:true, _realData:res.data});
    }catch(err){
      console.error('[analyse] affichage impossible :', err);
      toast(tr('sync.analysisRenderFailed')+' : '+(err && err.message ? err.message : String(err)), 'error');
    }
  }).catch(e=>{ console.warn('[PF] getActivityStreams:',e); toast(e && e.serverReason ? e.message : tr('toast.recuperationDetailStravaImpossible'), 'error'); });
}

function connectStrava(){
  // RÉEL (connecté à Sillance cloud) → OAuth Strava ; sinon démo.
  if(window.PF?.user){
    const btn=document.getElementById('stravaConnectBtn');
    if(btn){ btn.textContent=tr('sync.redirectingStrava'); btn.disabled=true; }
    PF.connectDevice('strava').then(r=>{
      if(r&&r.pending){ if(btn) btn.disabled=false; renderStravaCard(); toast(r.message||tr('sync.integrationSoon')); }
      // sinon : redirection en cours vers Strava.
    }).catch(e=>{ console.warn('[PF] connectDevice:',e); if(btn) btn.disabled=false; renderStravaCard(); toast(tr('toast.connexionStravaImpossible'), 'error'); });
    return;
  }
  // DÉMO : simule le retour de l'autorisation OAuth.
  const btn=document.getElementById('stravaConnectBtn');
  if(btn){ btn.textContent=tr('sync.connectingStrava'); btn.disabled=true; }
  setTimeout(()=>{ stravaConnected=true; stravaActivities=STRAVA_DEMO_SETS[stravaDemoSet].slice(); renderStravaCard(); toast(tr('toast.stravaConnecte')); }, 800);
}

function syncStrava(){
  const btn=document.getElementById('stravaSyncBtn');
  if(btn){ btn.classList.add('syncing'); btn.textContent=tr('sync.syncing'); }
  // RÉEL : l'edge function appelle l'API Strava avec le token stocké.
  if(window.PF?.user){
    PF.syncDevice('strava')
      .then(()=> refreshDeviceState())
      .then(()=>{ if(window.__pf_loadPlanningFor) window.__pf_loadPlanningFor(window.__pf_app?.getCurrentAthleteId?.()); })
      .then(()=> toast(tr('sync.nActivitiesSynced', {n:stravaActivities.length})))
      .catch(e=>{ console.warn('[PF] syncDevice:',e); renderStravaCard(); toast(tr('toast.synchroStravaImpossible'), 'error'); });
    return;
  }
  // DÉMO : charge le profil d'activités sélectionné.
  setTimeout(()=>{
    stravaActivities = STRAVA_DEMO_SETS[stravaDemoSet].slice();
    renderStravaCard();
    toast(tr('sync.nActivitiesImported', {n:stravaActivities.length}));
  }, 1000);
}

// Charge l'état réel (comptes liés + activités, toutes plateformes) depuis le cloud.
async function refreshDeviceState(){
  if(!window.PF?.user) return;
  try{
    const devices = await PF.myDevices().catch(()=>[]);
    const providers = devices.filter(d=>d.connected).map(d=>d.provider);
    window.__pf_providers = providers;
    window.__pf_devices = devices;
    stravaConnected = providers.length>0;
    if(stravaConnected){
      const acts = await PF.getActivities(8);
      stravaActivities = acts.map(a=>({
        id: a.id,
        disc: a.disc || 'run',
        name: a.name || tr('sync.activity'),
        dur: a.duration_s ? Math.round(a.duration_s/60) : 0,
        dist: a.distance_m ? +(a.distance_m/1000).toFixed(1) : 0,
        date: fmtActDate(a.start_time),
        src: a.provider,
        calories: a.calories!=null ? Math.round(a.calories) : null,
        temp: a.raw && (a.raw.average_temp ?? a.raw.avg_temp)!=null ? Math.round(a.raw.average_temp ?? a.raw.avg_temp) : null
      }));
    } else { stravaActivities = []; }
    renderStravaCard();
    // render() (donc syncSendWeekButtonVisibility) peut avoir déjà tourné
    // AVANT que __pf_providers soit connu (chargé en parallèle du planning,
    // pas après) — sans ce re-sync direct, le bouton "Envoyer la semaine"
    // restait caché même une fois COROS bien détecté comme connecté.
    if(typeof syncSendWeekButtonVisibility==='function') syncSendWeekButtonVisibility();
  }catch(e){ console.warn('[PF] refreshDeviceState:',e); }
}

// Connexion d'une plateforme autre que Strava (Garmin/Coros).
function connectProvider(p){
  if(!window.PF?.user){ toast(tr('toast.connecteToiCloudPuisReessaie')); return; }
  PF.connectDevice(p).then(r=>{ if(r&&r.pending) toast(r.message||tr('sync.integrationSoon')); })
    .catch(e=>{ console.warn('[PF] connectDevice:',e); toast(tr('toast.connexionImpossible'), 'error'); });
}
// Synchronisation / déconnexion génériques (n'importe quelle plateforme,
// y compris Strava une fois réellement connecté) — chaque connecteur a son
// propre bouton, plus un seul bouton "tout ou rien" pour toutes.
function syncProvider(p){
  if(!window.PF?.user){ toast(tr('toast.connecteToiCloudPuisReessaie')); return; }
  toast(tr('sync.syncing'));
  PF.syncDevice(p).then(()=>refreshDeviceState())
    .then(()=>{ if(window.__pf_loadPlanningFor) window.__pf_loadPlanningFor(window.__pf_app?.getCurrentAthleteId?.()); })
    .then(()=> toast(tr('devices.synced', {name:DEVICE_CONNECTORS.find(x=>x.key===p)?.name||p})))
    .catch(e=>{ console.warn('[PF] syncDevice:',e); renderStravaCard(); toast(tr('toast.synchroStravaImpossible'), 'error'); });
}
function disconnectProvider(p){
  PF.disconnectDevice(p).then(()=>refreshDeviceState()).then(()=>toast(tr('toast.compteDelie')))
    .catch(e=>console.warn('[PF] disconnect:',e));
}

function fmtActDate(iso){
  if(!iso) return '';
  const d=new Date(iso);
  const days=Math.floor((new Date().setHours(0,0,0,0)-new Date(iso).setHours(0,0,0,0))/86400000);
  if(days<=0) return tr('date.today');
  if(days===1) return tr('date.yesterday');
  if(days<7) return tr('date.daysAgo', {days});
  return d.toLocaleDateString(localeStr(),{day:'2-digit',month:'2-digit'});
}

/* ============================================================
   BIBLIOTHÈQUE — filtres sport / type + groupes par zone
   ------------------------------------------------------------
   La catégorie d'une séance = la zone LA PLUS HAUTE atteinte par
   un de ses intervalles (une séance avec des intervalles Z5 est
   une séance Z5, même si le reste est en Z2). À défaut de
   structure détaillée, on lit la zone déclarée du modèle.
   ============================================================ */
function zoneFromPct(p){ if(p<62) return 1; if(p<78) return 2; if(p<88) return 3; if(p<103) return 4; return 5; }
function tplZoneCat(t){
  let best=0;
  if(t.blocksV2 && t.blocksV2.blocks){
    t.blocksV2.blocks.forEach(blk=>blk.lines.forEach(ln=>{
      if(ln.type==='exo') best=Math.max(best, zoneFromPct(profLinePct(ln)));
      else if(ln.type==='station') best=Math.max(best, 4);
    }));
  }
  if(!best){ const m=String(t.zone||'').match(/Z\s*(\d)/i); if(m) best=Math.min(5,+m[1]); }
  return best? 'Z'+best : '—';
}
const ZONE_CATS=[
  ['Z5','Z5 · '+tr('zoneCat.vo2max')], ['Z4','Z4 · '+tr('zoneCat.threshold')], ['Z3','Z3 · '+tr('zoneCat.tempo')],
  ['Z2','Z2 · '+tr('zoneCat.endurance')], ['Z1','Z1 · '+tr('zoneCat.recovery')], ['—',tr('zoneCat.strengthOther')]
];
const ZONE_COLORS=(()=>{ const c=zonePal(); return {Z1:c.Z1,Z2:c.Z2,Z3:c.Z3,Z4:c.Z4,Z5:c.Z5,'—':'#8B93A7'}; })();
// changement de couleurs dans les Paramètres : on met à jour les tables en place puis on redessine
// changement de couleurs dans les Paramètres : seule l'analyse de séance ouverte est redessinée
if(window.SilZoneColors) SilZoneColors.onChange(()=>{ try{ if(window.__lastHrData) drawHr(window.__lastHrData); }catch(e){} });
let libSport='all', libZone='all';

/* ------------------------------------------------------------------
   BIBLIOTHÈQUE OFFICIELLE SILLANCE (offre Premium)
   Les 100 séances-types sont fusionnées dans TEMPLATES avec un id
   `lib_<code>` + official:true → elles héritent du drag/drop, des
   cycles et des filtres. Éditer une fiche officielle = l'ouvrir dans
   le builder (id remis à null) → le coach en sauve SA copie.
   PREMIUM_OK : null = inconnu, false = pas d'accès (→ carte upsell),
   true = accès (fiches chargées).
   ------------------------------------------------------------------ */
let PREMIUM_OK = null, LIBRARY_LOADED = false;
function libTemplateFromRow(r){
  return {
    id: 'lib_' + r.code, official: true,
    disc: r.disc, title: r.title, dur: r.dur || 0, dist: 0, tss: r.tss || 0,
    zone: r.zone || '—',
    category: r.category, structure: r.structure, objective: r.objective,
    rationale: r.rationale, reference: r.reference,
    durationLabel: r.duration_label, zoneLabel: r.zone_label || r.zone_hr,
  };
}
/* Bibliothèque perso + cycles du coach (28/10/2026) : enregistrés en base
   mais jamais relus, ils disparaissaient au rechargement de la page. */
let MY_LIB_LOADED_FOR = null;
async function loadMyLibraryAndCycles(){
  const uid = window.PF?.user?.id;
  if(!uid || mode!=='coach' || MY_LIB_LOADED_FOR===uid || !PF.getTemplates) return;
  MY_LIB_LOADED_FOR = uid;
  try{
    const [rows, cycles] = await Promise.all([PF.getTemplates(), PF.getCycles ? PF.getCycles() : null]);
    (rows||[]).forEach(r=>{
      if(TEMPLATES.some(t=>t.id===r.id)) return;
      TEMPLATES.push({id:r.id, mine:true, disc:r.disc, title:r.title, dur:r.dur||0, dist:r.dist||0, tss:r.tss||0, zone:r.zone||'—',
        blocksV2:{blocks:r.blocks||[], title:r.title, disc:r.disc}});
    });
    // compte réel : ses cycles à lui (le cycle exemple de la démo n'est pas le sien)
    if(Array.isArray(cycles)){ CYCLES.length=0; cycles.forEach(c=>CYCLES.push({id:c.id, name:c.name, weeks:c.weeks, plan:c.plan||{}})); }
  }catch(e){ console.warn('[PF] bibliothèque perso / cycles :', e); MY_LIB_LOADED_FOR=null; return; }
  if(mode==='coach') renderSidebar();
}
async function loadSillanceLibrary(force){
  if(!window.PF?.user) return;
  if(LIBRARY_LOADED && !force) return;
  LIBRARY_LOADED = true;
  try{
    PREMIUM_OK = await PF.myLibraryAccess();
    if(PREMIUM_OK){
      const rows = await PF.getLibrarySessions();
      for(const r of rows){
        const id = 'lib_' + r.code;
        if(!TEMPLATES.some(t=>t.id===id)) TEMPLATES.push(libTemplateFromRow(r));
      }
    }
  }catch(e){ console.warn('[PF] bibliothèque Sillance :', e); }
  if(mode==='coach') renderSidebar();
}
function injectPremiumCss(){
  if(document.getElementById('pf-premium-css')) return;
  const st=document.createElement('style'); st.id='pf-premium-css';
  st.textContent=`
  .pf-premium-card{margin:12px 0;padding:14px 15px;border:1px solid var(--line);border-radius:12px;
    background:rgba(70,194,216,.08)}
  .pf-premium-card h3{margin:0 0 4px;font:600 14px/1.2 var(--font-display,inherit);display:flex;align-items:center;gap:6px}
  .pf-premium-card p{margin:0 0 10px;font-size:12px;color:var(--muted);line-height:1.5}
  .pf-premium-card button{width:100%;padding:9px 0;border:0;border-radius:9px;background:var(--accent,#46C2D8);
    color:#06222a;font-weight:700;font-size:13px;cursor:pointer}
  .pf-premium-card .pf-premium-sec{margin-top:7px;font-size:11px;color:var(--muted);text-align:center}
  .pf-premium-ok{margin:10px 0;font-size:11.5px;color:var(--good,#39E6A3);display:flex;align-items:center;gap:6px}
  .tpl-off{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:99px;font-size:9.5px;font-weight:700;
    letter-spacing:.04em;background:rgba(70,194,216,.16);color:var(--accent,#46C2D8);vertical-align:middle}`;
  document.head.appendChild(st);
}
function renderPremiumUpsell(){
  const box=document.getElementById('premiumUpsell'); if(!box) return;
  injectPremiumCss();
  const nLib = TEMPLATES.filter(t=>t.official).length;
  const T=(k,f,v)=>{ const s=tr(k,v); return (s===k)?f:s; };
  if(PREMIUM_OK===true){
    box.innerHTML = nLib ? `<div class="pf-premium-ok"><i class="ic ic-check"></i> ${T('premium.unlocked', nLib+' séances Sillance débloquées', {n:nLib})}</div>` : '';
    return;
  }
  // Statut encore inconnu pour un compte connecté → rien (évite le flash d'upsell).
  if(PREMIUM_OK===null && window.PF?.user){ box.innerHTML=''; return; }
  // Démo (pas connecté) OU coach connecté sans l'add-on → carte d'appel.
  // (T() ci-dessus : fallback en dur si sillance-i18n-app.js est en cache.)
  const demo = !window.PF?.user;
  box.innerHTML = `<div class="pf-premium-card">
    <h3><i class="ic ic-sparkles"></i> ${T('premium.title','Assistant IA + 100 séances')}</h3>
    <p>${T('premium.pitch','L’analyse IA de chaque séance + 100 séances-types course &amp; vélo prêtes à poser + tes vidéos éducatives. Fini la saisie une par une.')}</p>
    ${demo
      ? `<div class="pf-premium-sec">${T('premium.demoNote','Disponible une fois connecté à ton compte coach.')}</div>`
      : `<button id="premiumCta">${T('premium.cta','Activer l’option')}</button>
         <div class="pf-premium-sec">${T('premium.trialNote','Essai 14 jours · résiliable à tout moment')}</div>`}
  </div>`;
  const cta=document.getElementById('premiumCta');
  if(cta) cta.onclick=()=> aiTermsGate(()=>{
    cta.disabled=true; cta.textContent=T('premium.redirecting','Redirection…');
    PF.subscribeAiAddon().catch(e=>{ console.warn('[PF] subscribeAiAddon:',e); cta.disabled=false; cta.textContent=T('premium.cta','Activer l’option'); toast(T('premium.error','Impossible d’ouvrir le paiement'),'error'); });
  });
}

function buildTemplates(container){
  container.innerHTML='';
  const filt=document.createElement('div'); filt.className='lib-filters';
  filt.innerHTML=`
    <select id="libSport" aria-label="${tr('lib.filterBySport')}">
      <option value="all">${tr('lib.allSports')}</option>
      ${Object.entries(DISC).map(([k,d])=>`<option value="${k}"${libSport===k?' selected':''}>${d.label}</option>`).join('')}
    </select>
    <select id="libZone" aria-label="${tr('lib.filterByType')}">
      <option value="all">${tr('lib.allTypes')}</option>
      ${ZONE_CATS.map(([v,l])=>`<option value="${v}"${libZone===v?' selected':''}>${l}</option>`).join('')}
    </select>`;
  container.appendChild(filt);
  filt.querySelector('#libSport').addEventListener('change', e=>{ libSport=e.target.value; buildTemplates(container); });
  filt.querySelector('#libZone').addEventListener('change', e=>{ libZone=e.target.value; buildTemplates(container); });

  const list = TEMPLATES
    .map(t=>({t, z:tplZoneCat(t)}))
    .filter(x=> (libSport==='all'||x.t.disc===libSport) && (libZone==='all'||x.z===libZone));
  if(!list.length){
    container.insertAdjacentHTML('beforeend',`<div class="lib-empty">${tr('lib.empty')}</div>`);
    return;
  }
  // filtres actifs → groupes ouverts ; sinon tout replié pour rester compact
  const filtered = libSport!=='all' || libZone!=='all';
  ZONE_CATS.forEach(([v,label])=>{
    const items=list.filter(x=>x.z===v);
    if(!items.length) return;
    const grp=document.createElement('details'); grp.className='tpl-group'; grp.open=filtered;
    const sum=document.createElement('summary');
    sum.innerHTML=`${label} <em>${items.length}</em>`;
    grp.appendChild(sum);
    items.forEach(x=> grp.appendChild(tplCard(x.t, x.z)));
    container.appendChild(grp);
  });
}
function tplCard(t, z){
  const D = DISC[t.disc];
  const el = document.createElement('div');
  el.className='tpl'; el.draggable=true;
  el.dataset.disc=t.disc;
  el.style.setProperty('--c', D.color);
  const badge = t.official ? `<span class="tpl-off" title="${t.category||''} — ${(t.durationLabel||'')} ${(t.zoneLabel||'')}">Sillance</span>` : '';
  el.innerHTML = `<div class="t">${t.title}${badge}<span class="zb" style="color:${ZONE_COLORS[z]}">${z}</span></div>
                  <div class="m">${t.dur}min · ${t.tss} TSS</div>
                  <button class="tpl-assign" title="${tr('lib.assignToMultiple')}" aria-label="${tr('lib.assignToMultipleAria')}"><i class="ic ic-users"></i></button>`;
  el.addEventListener('dragstart', e=>{
    e.dataTransfer.setData('text/plain', JSON.stringify({type:'tpl', id:t.id}));
  });
  el.addEventListener('click', ()=> openModal({...t, id:null}, null));
  el.querySelector('.tpl-assign').addEventListener('click', e=>{ e.stopPropagation(); openAssign('tpl', t); });
  return el;
}

/* ============================================================
   CYCLES — programmes complets multi-semaines
   ------------------------------------------------------------
   Le coach compose un cycle (3 à 6 semaines de séances de la
   bibliothèque) et le pose en un clic sur le calendrier de
   l'athlète suivi. Les cibles restant exprimées en % des
   références, les allures s'adaptent au niveau de chaque athlète.
   Backend : persister CYCLES par coach (table cycles) ; la pose
   passe déjà par PF.scheduleSession séance par séance.
   ============================================================ */
const CYCLES = [
  {id:'c1', name:'Endurance · 4 semaines', weeks:4,
   plan:(()=>{ const p={}; for(let w=0;w<4;w++){ p[w+'-0']=['t1']; p[w+'-1']=['t5']; p[w+'-3']=['t8']; p[w+'-5']=['t3']; p[w+'-6']=['t17']; } delete p['3-5']; return p; })()}
];
let cycleState=null, cycleUid=10;

function cycleCount(c){ return Object.values(c.plan).reduce((a,x)=>a+x.length,0); }
function nextMonday(){ return addDays(mondayOf(0),7); }

function buildCycles(container){
  container.innerHTML='';
  if(!CYCLES.length){ container.innerHTML=`<div class="lib-empty">${tr('cycles.empty')}</div>`; return; }
  CYCLES.forEach(c=>{
    const el=document.createElement('div');
    el.className='tpl cycle-card';
    el.style.setProperty('--c','var(--accent)');
    el.innerHTML=`<div class="t">${c.name}</div>
      <div class="m">${c.weeks} ${tr('cycles.weeks')} · ${cycleCount(c)} ${tr('cycles.sessions')}</div>
      <button class="cy-apply"><i class="ic ic-calendar"></i> ${tr('cycles.addToAthlete')}</button>
      <button class="cy-multi"><i class="ic ic-users"></i> ${tr('cycles.assignMultiple')}</button>
      <button class="cy-del" aria-label="${tr('cycles.deleteAria')}"><i class="ic ic-x"></i></button>`;
    el.querySelector('.cy-apply').addEventListener('click', e=>{ e.stopPropagation(); applyCycle(c, null); });
    el.querySelector('.cy-multi').addEventListener('click', e=>{ e.stopPropagation(); openAssign('cycle', c); });
    el.querySelector('.cy-del').addEventListener('click', e=>{
      e.stopPropagation();
      const i=CYCLES.findIndex(x=>x.id===c.id); if(i>-1) CYCLES.splice(i,1);
      if(window.PF?.user && PF.deleteCycle && /^[0-9a-f-]{36}$/i.test(c.id)) PF.deleteCycle(c.id).catch(e=>console.warn('[PF] deleteCycle :', e));
      buildCycles(container); toast(tr('toast.cycleSupprime'));
    });
    el.addEventListener('click', ()=> openCycleBuilder(c));
    container.appendChild(el);
  });
}

/* développe un cycle en liste {key, t} à partir du lundi de la semaine choisie */
function cycleEntries(c, startIso){
  const start = startIso ? new Date(startIso+'T00:00:00') : nextMonday();
  const mon = addDays(start, -((start.getDay()+6)%7));
  const out = []; let missing = 0;
  for(let w=0; w<c.weeks; w++) for(let d=0; d<7; d++){
    (c.plan[w+'-'+d]||[]).forEach(tid=>{
      const t = TEMPLATES.find(x=>x.id===tid); if(!t){ missing++; return; }
      out.push({ key: iso(addDays(mon, w*7+d)), t });
    });
  }
  return { mon, out, missing };
}

/* pose le cycle sur le calendrier de l'athlète, à partir du lundi
   de la semaine choisie (défaut : lundi prochain) */
function applyCycle(c, startIso){
  const { mon, out, missing } = cycleEntries(c, startIso);
  out.forEach(({key, t})=>{
    const s = {...t, id:'s'+(uid++), done:false};
    (planning[key] ||= []).push(s);
    if(window.PF?.user){
      PF.scheduleSession(currentAthleteId || PF.user.id, key, { disc:s.disc, title:s.title, dur:s.dur,
        dist:s.dist||0, tss:s.tss, zone:s.zone, blocks:(s.blocksV2&&s.blocksV2.blocks)||[] })
        .then(saved=>{ if(saved) s.id=saved.id; })
        .catch(e=> scheduleFailed(e, s, key));
    }
  });
  weekOffset = Math.round((mon - mondayOf(0))/(7*864e5));
  render();
  toast(tr('cycles.appliedToast', {name:c.name, n:out.length, weeks:c.weeks}));
  // séances du cycle introuvables (supprimées de la bibliothèque) : on le dit
  if(missing) setTimeout(()=>toast(tr('cycles.missingToast', {n:missing}), 'error'), 1600);
}

/* ============================================================
   ATTRIBUTION MULTI-ATHLÈTES (coach)
   ------------------------------------------------------------
   Pose une séance ou un cycle sur le calendrier de plusieurs
   athlètes d'un coup : cases à cocher sur le roster + raccourcis
   « groupe du club » (sélectionne les athlètes du groupe).
   Démo : les poses sont mémorisées par athlète (ASSIGN_EXTRA) et
   réappliquées à chaque bascule. Réel : PF.scheduleSession par
   athlète, le planning affiché est rechargé du cloud à la bascule.
   ============================================================ */
const ASSIGN_EXTRA = {};   // {athleteId: {dateKey: [sessions]}}

function doAssign(kind, obj, dateIso, targets, opts){
  // Copie de semaine en mode « remplacer » : on vide d'abord la semaine cible
  // (séances non réalisées) de chaque athlète, PUIS on copie.
  if(kind==='week' && opts && opts.replace && !opts._cleared){
    const mon = mondayOfDate(new Date(dateIso+'T12:00:00')), from=iso(mon), to=iso(addDays(mon,6));
    const curId0 = rosterIsReal ? currentAthleteId : (ROSTER[selectedAthleteIdx] && ROSTER[selectedAthleteIdx].id);
    const clearLocal = (map)=>{ for(let d=0; d<7; d++){ const k=iso(addDays(mon,d)); if(map[k]) map[k]=map[k].filter(x=>x.done || x.creneau); } };
    targets.forEach(a=>{ if(ASSIGN_EXTRA[a.id]) clearLocal(ASSIGN_EXTRA[a.id]); if(a.id===curId0) clearLocal(planning); });
    if(rosterIsReal && window.PF?.user && PF.deletePlannedRange){
      Promise.all(targets.map(a=>PF.deletePlannedRange(a.id, from, to)))
        .then(()=> doAssign(kind, obj, dateIso, targets, {...opts, _cleared:true}))
        .catch(e=>{ console.warn('[PF] deletePlannedRange :', e); toast(tr('copyWeek.replaceFailed'), 'error'); });
      return;
    }
    return doAssign(kind, obj, dateIso, targets, {...opts, _cleared:true});
  }
  // 'week' (29/10/2026) : copie d'une semaine du calendrier, recalée sur le
  // lundi de la semaine cible (jour de la semaine conservé).
  const weekMon = kind==='week' ? mondayOfDate(new Date(dateIso+'T12:00:00')) : null;
  const entries = kind==='cycle' ? cycleEntries(obj, dateIso).out
    : kind==='week' ? obj.sessions.map(({dow, t})=>({ key: iso(addDays(weekMon, dow)), t }))
    : [{ key: dateIso, t: obj }];
  const curId = rosterIsReal ? currentAthleteId : (ROSTER[selectedAthleteIdx] && ROSTER[selectedAthleteIdx].id);
  // démo : figer le plan de référence AVANT la pose, sinon une attribution faite
  // avant la première bascule entrerait dans BASE_PLANNING (dupliquée pour
  // l'athlète courant, héritée par tous les autres)
  if(!rosterIsReal && !BASE_PLANNING) BASE_PLANNING = JSON.parse(JSON.stringify(planning));
  targets.forEach(a=>{
    entries.forEach(({key, t})=>{
      const s = {...t, id:'s'+(uid++), done:false};
      if(rosterIsReal && window.PF?.user){
        PF.scheduleSession(a.id, key, { disc:s.disc, title:s.title, dur:s.dur,
          dist:s.dist||0, tss:s.tss, zone:s.zone, blocks:(s.blocksV2&&s.blocksV2.blocks)||[] })
          .then(saved=>{ if(saved) s.id=saved.id; })
          .catch(e=> scheduleFailed(e));
      } else {
        ((ASSIGN_EXTRA[a.id] ||= {})[key] ||= []).push(s);
      }
      if(a.id===curId) (planning[key] ||= []).push(s);
    });
  });
  if(kind==='cycle' && targets.some(a=>a.id===curId)){
    weekOffset = Math.round((cycleEntries(obj, dateIso).mon - mondayOf(0))/(7*864e5));
  }
  if(kind==='week' && targets.some(a=>a.id===curId)){
    weekOffset = Math.round((weekMon - mondayOf(0))/(7*864e5));
  }
  render();
  const nA = targets.length;
  if(kind==='week'){
    toast(tr(nA>1?'copyWeek.donePlural':'copyWeek.doneSingular', {n:entries.length, a:nA, date:weekMon.toLocaleDateString(localeStr(),{day:'numeric', month:'long'})}));
    return;
  }
  toast(kind==='cycle'
    ? tr(nA>1?'assign.cyclePosedPlural':'assign.cyclePosedSingular', {name:obj.name, n:nA, entries:entries.length})
    : tr(nA>1?'assign.sessionAssignedPlural':'assign.sessionAssignedSingular', {title:obj.title, n:nA}));
}

function openAssign(kind, obj){
  const isCycle = kind==='cycle', isWeek = kind==='week';
  const defDate = isWeek ? iso(addDays(obj.monday, 7)) : isCycle ? iso(nextMonday()) : iso(addDays(new Date(), 1));
  // Destinataires (29/10/2026) : athlètes suivis + TOUS les membres du club
  // (avant : seulement les suivis, donc un groupe du club dont les membres
  // n'étaient pas reliés au coach ne recevait rien). Compte réel : un membre
  // sans compte (nom seul) ne peut pas recevoir de séance → affiché grisé.
  // La base autorise déjà le staff du club à planifier pour ses membres
  // (policy « sched: club coach manages member plan »).
  const cands = ROSTER.map(a=>({id:a.id, name:a.name, ini:a.ini, color:a.color, group:a.group||null, ok:true}));
  const clubOn = rosterIsReal ? !!window.__pf_clubId : true;
  if(clubOn && typeof CLUB_ATHLETES!=='undefined'){
    CLUB_ATHLETES.forEach(m=>{
      const uid = rosterIsReal ? m.athleteUid : 'club-'+m.id;
      const dup = uid && cands.find(c=>c.id===uid);
      if(dup){ if(!dup.group) dup.group=m.group||null; return; }
      cands.push({id:uid||('nouid-'+m.id), name:m.name,
        ini:(m.name||'?').split(/\s+/).map(w=>w[0]).join('').slice(0,2).toUpperCase(),
        color:(m.group && clubGroup(m.group)?.color) || '#8a949e', group:m.group||null, ok:!!uid});
    });
  }
  const groups = (typeof CLUB_GROUPS!=='undefined' ? CLUB_GROUPS : []).filter(g=> cands.some(a=>a.ok && a.group===g.id));
  const rows = cands.map((a,i)=>{
    const g = a.group && typeof clubGroup==='function' ? clubGroup(a.group) : null;
    return `<label class="asg-row${a.ok?'':' asg-off'}"><input type="checkbox" data-idx="${i}" ${a.group?`data-grp="${a.group}"`:''} ${a.ok?'':'disabled'}>
      <span class="ap-av" style="--ac:${a.color}">${a.ini}</span><span>${a.name}</span>
      ${a.ok?'':`<span class="asg-noacc">${tr('assign.noAccount')}</span>`}
      ${g?`<span class="asg-grp" style="color:${g.color}">${g.name}</span>`:''}</label>`;
  }).join('');
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML=`<div class="adh-modal asg-modal" role="dialog" aria-label="${tr('assign.dialogAria')}">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>${isWeek ? tr('copyWeek.title', {date:obj.monday.toLocaleDateString(localeStr(),{day:'numeric', month:'long'})}) : tr('assign.title', {name:isCycle?obj.name:obj.title})}</h3>
    <p class="adh-sub">${isWeek ? tr('copyWeek.sub', {n:obj.sessions.length, from:obj.fromName})
      : isCycle ? tr('assign.subCycle', {weeks:obj.weeks, n:cycleCount(obj)})
      : tr('assign.subSession')}</p>
    <div class="asg-date"><span>${(isCycle||isWeek)?tr('assign.weekOf'):tr('assign.onDate')}</span><input type="date" id="asgDate" value="${defDate}"></div>
    ${isWeek?`<p class="adh-sub" id="asgWeekHint" style="margin-top:-4px"></p>
      <label class="asg-all asg-replace"><input type="checkbox" id="asgReplace"> ${tr('copyWeek.replace')}</label>`:''}
    ${groups.length?`<div class="asg-groups">${groups.map(g=>{
      const n=cands.filter(a=>a.ok && a.group===g.id).length;
      return `<button class="asg-chip" data-g="${g.id}" style="--gc:${g.color}"><span class="dotc"></span>${g.name} · ${n}</button>`;
    }).join('')}</div>`:''}
    <div class="asg-list">${rows || `<div style="padding:18px;text-align:center;color:var(--muted);font-size:12.5px">${tr('assign.noAthlete')}</div>`}</div>
    ${rows?`<label class="asg-all"><input type="checkbox" id="asgAll"> ${tr('assign.selectAll')}</label>
    <button class="btn asg-go" id="asgGo" disabled>${isWeek?tr('copyWeek.btn'):tr('assign.assign')}</button>`:''}
  </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click', e=>{ if(e.target===el) close(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
  if(!rows) return;
  const boxes=[...el.querySelectorAll('.asg-row input:not([disabled])')];
  const go=el.querySelector('#asgGo'), all=el.querySelector('#asgAll');
  if(isWeek){
    // n'importe quel jour choisi = la semaine qui le contient (lundi affiché)
    const hint=el.querySelector('#asgWeekHint'), din=el.querySelector('#asgDate');
    const upd=()=>{ const m=mondayOfDate(new Date((din.value||defDate)+'T12:00:00'));
      hint.textContent=tr('copyWeek.target', {date:m.toLocaleDateString(localeStr(),{weekday:'long', day:'numeric', month:'long'})}); };
    din.addEventListener('change', upd); upd();
  }
  const sync=()=>{
    const n=boxes.filter(b=>b.checked).length;
    go.disabled=!n;
    go.textContent = isWeek ? (n ? tr(n>1?'copyWeek.goPlural':'copyWeek.goSingular', {n}) : tr('copyWeek.btn'))
      : n ? tr(n>1?'assign.assignToNPlural':'assign.assignToNSingular', {n}) : tr('assign.assign');
    all.checked = n===boxes.length;
    el.querySelectorAll('.asg-chip').forEach(ch=>{
      const m=boxes.filter(b=>b.dataset.grp===ch.dataset.g);
      ch.classList.toggle('on', m.length>0 && m.every(b=>b.checked));
    });
  };
  boxes.forEach(b=> b.addEventListener('change', sync));
  all.addEventListener('change', ()=>{ boxes.forEach(b=> b.checked=all.checked); sync(); });
  el.querySelectorAll('.asg-chip').forEach(ch=> ch.onclick=()=>{
    const m=boxes.filter(b=>b.dataset.grp===ch.dataset.g);
    const allOn=m.length && m.every(b=>b.checked);
    m.forEach(b=> b.checked=!allOn);
    sync();
  });
  go.onclick=()=>{
    const targets=boxes.filter(b=>b.checked).map(b=>cands[+b.dataset.idx]);
    if(!targets.length) return;
    const dIso = el.querySelector('#asgDate').value || defDate;
    const replace = isWeek && el.querySelector('#asgReplace')?.checked;
    if(replace){
      const m=mondayOfDate(new Date(dIso+'T12:00:00')).toLocaleDateString(localeStr(),{day:'numeric', month:'long'});
      if(!confirm(tr('copyWeek.replaceConfirm', {date:m, n:targets.length}))) return;
    }
    doAssign(kind, obj, dIso, targets, {replace});
    close();
  };
}

function openCycleBuilder(existing){
  cycleState = existing ? JSON.parse(JSON.stringify(existing))
                        : {id:'c'+(cycleUid++), name:'', weeks:4, plan:{}};
  document.getElementById('cyName').value = cycleState.name||'';
  document.getElementById('cyWeeks').value = String(cycleState.weeks);
  document.getElementById('cycleBadge').textContent = existing ? tr('cycleBuilder.edit') : tr('cycleBuilder.new');
  document.getElementById('cyStart').value = iso(nextMonday());
  renderCycleGrid();
  document.getElementById('cycleOverlay').classList.add('open');
}
function renderCycleGrid(){
  const wrap=document.getElementById('cyGrid');
  let html='';
  for(let w=0; w<cycleState.weeks; w++){
    const wk = Array.from({length:7},(_,d)=> (cycleState.plan[w+'-'+d]||[]));
    const wkTss = wk.flat().reduce((a,tid)=>{ const t=TEMPLATES.find(x=>x.id===tid); return a+(t?t.tss:0); },0);
    html += `<div class="cy-week">
      <div class="cy-week-t">${tr('cycleBuilder.week')} ${w+1} <em>${wkTss} TSS</em></div>
      <div class="cy-days">${wk.map((cell,d)=>`
        <div class="cy-day" data-w="${w}" data-d="${d}">
          <span class="d">${DAYS[d]}</span>
          ${cell.map((tid,i)=>{ const t=TEMPLATES.find(x=>x.id===tid); if(!t) return '';
            return `<span class="cy-chip" style="--c:${DISC[t.disc].color}" data-i="${i}" title="${tr('cycleBuilder.clickToRemove')}">${t.title}</span>`; }).join('')}
          <button class="cy-add-btn" aria-label="${tr('cycleBuilder.addSessionThisDay')}">+</button>
        </div>`).join('')}
      </div>
    </div>`;
  }
  wrap.innerHTML=html;
  wrap.querySelectorAll('.cy-add-btn').forEach(b=> b.addEventListener('click', e=>{
    const cell=e.target.closest('.cy-day');
    openCyPicker(e, +cell.dataset.w, +cell.dataset.d);
  }));
  wrap.querySelectorAll('.cy-chip').forEach(ch=> ch.addEventListener('click', ()=>{
    const cell=ch.closest('.cy-day');
    const k=cell.dataset.w+'-'+cell.dataset.d;
    cycleState.plan[k].splice(+ch.dataset.i,1);
    if(!cycleState.plan[k].length) delete cycleState.plan[k];
    renderCycleGrid();
  }));
}
/* petit menu flottant : bibliothèque groupée par sport */
function openCyPicker(e, w, d){
  const pk=document.getElementById('cyPicker');
  pk.innerHTML = Object.entries(DISC).map(([k,D])=>{
    const its=TEMPLATES.filter(t=>t.disc===k);
    if(!its.length) return '';
    return `<div class="g">${D.label}</div>` + its.map(t=>
      `<div class="it" style="--c:${D.color}" data-id="${t.id}">${t.title}<small>${t.dur}min</small></div>`).join('');
  }).join('');
  pk.hidden=false;
  pk.style.left=Math.min(e.clientX, innerWidth-270)+'px';
  pk.style.top=Math.min(e.clientY, innerHeight-300)+'px';
  pk.querySelectorAll('.it').forEach(it=> it.addEventListener('click', ()=>{
    (cycleState.plan[w+'-'+d] ||= []).push(it.dataset.id);
    pk.hidden=true; renderCycleGrid();
  }));
  setTimeout(()=> document.addEventListener('click', function close(ev){
    if(!pk.contains(ev.target)){ pk.hidden=true; document.removeEventListener('click', close); }
  }), 0);
}
function saveCycleFromModal(){
  cycleState.name = document.getElementById('cyName').value.trim() || tr('cycleBuilder.unnamed');
  cycleState.weeks = +document.getElementById('cyWeeks').value;
  const clean = {id:cycleState.id, name:cycleState.name, weeks:cycleState.weeks, plan:cycleState.plan};
  const i=CYCLES.findIndex(x=>x.id===clean.id);
  if(i>-1) CYCLES[i]=clean; else CYCLES.push(clean);
  // Cas silencieux rendus visibles (30/10/2026) : app pas à jour (client sans
  // saveCycle) ou pas connecté (démo) — avant, aucun message dans ces deux cas.
  if(window.PF?.user && !PF.saveCycle) toast(tr('toast.cycleAppOutdated'), 'error');
  if(window.PF?.user && PF.saveCycle){
    PF.saveCycle(clean).then(row=>{
      if(row && row.id && row.id!==clean.id){ if(cycleState && cycleState.id===clean.id) cycleState.id=row.id; clean.id=row.id; }
      // confirmation seulement quand la base a répondu (avant : affichée
      // tout de suite, même si rien n'était enregistré)
      toast(tr('toast.cycleSavedOnline'));
    }).catch(e=>{ console.warn('[PF] saveCycle :', e); toast(tr('toast.cycleSaveFailed'), 'error'); });
  }
  if(mode==='coach') renderSidebar();
  return clean;
}
document.getElementById('cycleClose').addEventListener('click', ()=> document.getElementById('cycleOverlay').classList.remove('open'));
document.getElementById('cycleOverlay').addEventListener('click', e=>{ if(e.target.id==='cycleOverlay') document.getElementById('cycleOverlay').classList.remove('open'); });
document.getElementById('cyName').addEventListener('input', e=>{ cycleState.name=e.target.value; });
document.getElementById('cyWeeks').addEventListener('change', e=>{
  cycleState.weeks=+e.target.value;
  Object.keys(cycleState.plan).forEach(k=>{ if(+k.split('-')[0]>=cycleState.weeks) delete cycleState.plan[k]; });
  renderCycleGrid();
});
document.getElementById('cySave').addEventListener('click', ()=>{
  saveCycleFromModal();
  document.getElementById('cycleOverlay').classList.remove('open');
  if(!window.PF?.user) toast(tr('toast.cycleDemoOnly')); // compte réel : confirmé par la base (saveCycleFromModal)
});
document.getElementById('cyApply').addEventListener('click', ()=>{
  const c=saveCycleFromModal();
  document.getElementById('cycleOverlay').classList.remove('open');
  applyCycle(c, document.getElementById('cyStart').value);
});

/* ============================================================
   PARAMÈTRES — page abonnements (Structure + coach/IA)
   ------------------------------------------------------------
   Accessible par la roue crantée du header. C'est ICI (et plus
   dans la sidebar) que le coach révoque l'assistant IA.
   Démo : valeurs d'exemple ; connecté : les boutons pointent vers
   le vrai checkout / portail Stripe.
   ============================================================ */
function fmtDateFr(d){ return d.toLocaleDateString(localeStr()); }
function aiTrialDaysLeft(){
  if(window.__pf_aiDemo && window.__pf_aiDemoStart)
    return Math.max(0, 14 - Math.floor((Date.now()-window.__pf_aiDemoStart)/86400000));
  return null;
}
function settingsStructureHtml(){
  // Même source de vérité que la carte sidebar (audit 04/08/2026) : l'ancien
  // bypass démo (|| !window.PF?.user) affichait toujours « actif » ici même
  // quand la sidebar affichait « non abonné » juste à côté — incohérent une
  // fois les deux écrans reliés par le bouton « Voir les formules ».
  const sub = window.__pf_subscribed===true;
  // Compte modérateur (bypass sillance-integration.js) : jamais de vrai
  // abonnement Stripe ni de bouton de paiement, quel que soit l'état de
  // `sub` — incident 08/2026, un clic sur "S'abonner" a réellement débité
  // 29€ un compte interne. On coupe court avant même d'atteindre le rendu
  // "abonné"/"s'abonner" habituel, qui garde un chemin vers un vrai checkout.
  if (window.__pf_isAdmin===true) {
    return `
    <div class="set-h">${tr('settings.structureSub')}</div>
    <div class="set-sub">${tr('settings.structureSubText')}</div>
    <div class="set-plan">
      <div style="display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div style="flex:1">
          <div class="p-name">${tr('settings.adminTitle')}</div>
          <p class="set-sub" style="margin:2px 0 0">${tr('settings.adminText')}</p>
        </div>
        <span class="set-status on">${tr('settings.active')}</span>
      </div>
    </div>`;
  }
  return `
    <div class="set-h">${tr('settings.structureSub')}</div>
    <div class="set-sub">${tr('settings.structureSubText')}</div>
    <div class="set-plan">
      ${sub ? `
      <div style="display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div style="flex:1">
          <div class="p-name">${COACH_TIERS.find(t=>t.id===selectedCoachTier).name}</div>
          <div class="p-price">${COACH_TIERS.find(t=>t.id===selectedCoachTier).price}€<small> /${tr('sidebar.perMonth')}</small></div>
        </div>
        <span class="set-status on">${tr('settings.active')}</span>
      </div>
      <div class="set-rows">
        <div><div class="k">${tr('settings.createdOn')}</div><div class="v">14/04/2026</div></div>
        <div><div class="k">${tr('settings.validUntil')}</div><div class="v">09/08/2026</div></div>
        <div><div class="k">${tr('settings.nextPayment')}</div><div class="v">${tr('settings.renewalOn', {date:'09/08/2026'})}</div></div>
        <div><div class="k">${tr('settings.lastPaymentStatus')}</div><div class="v" style="color:var(--good)">${tr('settings.paid')}</div></div>
        <div><div class="k">${tr('settings.issueDate')}</div><div class="v">09/07/2026</div></div>
        <div><div class="k">${tr('settings.paymentMethod')}</div><div class="v">Visa •••• 4242 · ${tr('settings.expires')} 11/2029</div></div>
      </div>
      <div class="set-actions">
        <button class="btn cy-ghost" id="setPortalBtn"><i class="ic ic-credit-card"></i> ${tr('settings.detailsManage')}</button>
      </div>` : `
      <div class="p-name">${tr('settings.planName')}</div>
      <p class="set-sub" style="margin:2px 0 12px">${tr('sidebar.unlockCoach')}</p>
      ${coachTiersHTML()}
      <div class="set-actions">
        <button class="btn" id="setSubscribeBtn">${tr('sidebar.subscribe')} · ${COACH_TIERS.find(t=>t.id===selectedCoachTier).price} €/${tr('sidebar.perMonth')}</button>
      </div>`}
    </div>
    <div class="set-upsell">
      <b>⭐ ${tr('settings.upgradeToPro')}</b>
      <p>${tr('settings.upgradeToProText')}</p>
      <button class="btn btn-secondary" id="setProBtn">${tr('settings.discover')}</button>
    </div>`;
}
function settingsCoachHtml(){
  const on = aiUnlocked();
  const days = aiTrialDaysLeft();
  const chip = on ? (days!=null?`<span class="set-status trial">${tr('settings.trialDaysLeft', {days})}</span>`:`<span class="set-status on">${tr('settings.active')}</span>`)
                  : `<span class="set-status off">${tr('settings.inactive')}</span>`;
  return `
    <div class="set-h">${tr('settings.coachAiSub')}</div>
    <div class="set-sub">${tr('settings.coachAiSubText')}</div>
    <div class="set-plan">
      <div style="display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div style="flex:1">
          <div class="p-name">${tr('settings.aiAssistantAddon')}</div>
          <div class="p-price">${AI_ADDON_PRICE}€<small> /${tr('sidebar.perMonth')} · ${tr('settings.trial14d')}</small></div>
        </div>
        ${chip}
      </div>
      ${on ? `
      <div class="set-rows">
        <div><div class="k">${tr('settings.status')}</div><div class="v">${days!=null?tr(days>1?'settings.trialInProgressPlural':'settings.trialInProgressSingular', {days}):tr('settings.subActive2')}</div></div>
        <div><div class="k">${tr('settings.nextCharge')}</div><div class="v">${days!=null?tr('settings.chargeOn', {price:AI_ADDON_PRICE, date:fmtDateFr(addDays(new Date(window.__pf_aiDemoStart||Date.now()),14))}):tr('settings.chargeAtNextDeadline', {price:AI_ADDON_PRICE})}</div></div>
      </div>
      <div class="set-actions">
        <button class="btn cy-ghost set-danger" id="setAiRevoke"><i class="ic ic-x"></i> ${tr('settings.revokeAiAccess')}</button>
      </div>
      <div class="set-note">${tr('settings.revokeNote')}</div>`
      : `
      <div class="set-actions" style="margin-top:12px">
        <button class="btn" id="setAiStart">${tr('settings.start14dTrial')}</button>
      </div>
      <div class="set-note">${tr('settings.trialNote', {price:AI_ADDON_PRICE})}</div>`}
    </div>`;
}
/* Onglet « Compte & paiements » : reçoit ce qui traînait avant en bas de la
   sidebar coach (Fais-toi payer/Stripe + Self-coach) — n'a rien à faire sur
   l'écran de planification au quotidien, déplacé dans Paramètres (25/08/2026). */
function settingsAccountHtml(){
  return `
    <div class="set-h">${tr('sidebar.getPaid')}</div>
    <div class="set-sub">${tr('sidebar.getPaidText')}</div>
    <div class="set-plan">
      <div class="cc-price">${tr('sidebar.trackingRate')} <b id="coachPriceVal">${COACH_OFFER.price} €</b><small>/${tr('sidebar.perMonth')}</small> · <a href="#" id="coachPriceEdit">${tr('sidebar.edit')}</a></div>
      <div class="set-actions">
        <button class="btn" id="coachConnectBtn">${tr('sidebar.connectStripe')}</button>
        <button class="btn cy-ghost" id="coachInvoicesBtn">${tr('sidebar.seeInvoices')}</button>
      </div>
    </div>
    ${window.PF?.user ? `
    <div class="set-plan" style="margin-top:14px">
      <div class="p-name"><i class="ic ic-user-plus"></i> ${tr('sidebar.selfCoach')}</div>
      ${window.__pf_selfCoached
        ? `<div class="set-sub" style="color:var(--good)"><i class="ic ic-check"></i> ${tr('sidebar.selfCoachActive')}</div>`
        : `<p class="set-sub">${tr('sidebar.selfCoachText')}</p>
           <div class="set-actions"><button class="btn cy-ghost" id="selfCoachBtn">${tr('sidebar.selfCoachBtn')}</button></div>`}
    </div>` : ''}`;
}
/* Onglet « Tableau de bord » : reconfiguration des widgets (#4 audit) +
   alertes à seuil personnalisé (#5 audit). */
const DASH_WIDGET_LIST = [
  {key:'needRadar', get label(){return tr('dash.widgetNeedRadar')}},
  {key:'planningRadar', get label(){return tr('dash.widgetPlanningRadar')}},
  {key:'readyhub', get label(){return tr('dash.widgetReadyhub')}},
  {key:'advanced', get label(){return tr('dash.widgetAdvanced')}},
  {key:'nutritionToday', get label(){return tr('dash.widgetNutritionToday')}},
];
function settingsDashboardHtml(){
  const dw=dashWidgetPrefs();
  const rules=loadCustomAlerts();
  return `
    ${window.PF?.user?`<div class="set-h">${tr('nutriSet.heading')}</div>
    <label class="dash-widget-row"><input type="checkbox" id="setShowNutri" ${window.__pf_showNutrition!==false?'checked':''}><span>${tr('nutriSet.label')}</span></label>
    <p class="club-hint" style="margin:6px 0 22px">${tr(window.__pf_aiAddon===true?'nutriSet.hintAi':'nutriSet.hintNoAi')}</p>`:''}
    <div class="set-h">${tr('dash.widgetsHeading')}</div>
    <div class="set-sub">${tr('dash.widgetsSub')}</div>
    <div class="dash-widget-list">
      ${DASH_WIDGET_LIST.map(w=>`<label class="dash-widget-row"><input type="checkbox" data-dw="${w.key}" ${dw[w.key]?'checked':''}><span>${w.label}</span></label>`).join('')}
    </div>
    <div class="set-h" style="margin-top:22px">${tr('dash.alertsHeading')}</div>
    <div class="set-sub">${tr('dash.alertsSub')}</div>
    <div class="dash-alert-list">
      ${rules.length ? rules.map((r,i)=>{
        const m=ALERT_METRICS.find(x=>x.key===r.metric);
        return `<div class="dash-alert-row">
          <span>${m?m.label:r.metric} ${r.cmp==='lt'?'&lt;':'&gt;'} ${r.value}${m?m.unit:''}</span>
          <button class="dash-alert-del" data-i="${i}" title="${tr('common.delete')}"><i class="ic ic-x"></i></button>
        </div>`;
      }).join('') : `<p class="club-hint">${tr('dash.noAlerts')}</p>`}
    </div>
    <div class="dash-alert-form">
      <select id="dashAlertMetric">${ALERT_METRICS.map(m=>`<option value="${m.key}">${m.label}</option>`).join('')}</select>
      <select id="dashAlertCmp"><option value="lt">&lt;</option><option value="gt">&gt;</option></select>
      <input type="number" id="dashAlertValue" placeholder="${tr('dash.threshold')}">
      <button class="btn cy-ghost" id="dashAlertAdd">${tr('dash.addAlert')}</button>
    </div>`;
}
let settingsTab='structure';
function renderSettings(){
  document.querySelectorAll('#setNav .set-tab').forEach(b=>b.classList.toggle('active', b.dataset.tab===settingsTab));
  const body=document.getElementById('setBody');
  // Rappels & alertes coach (28/10/2026) : sortis de la sidebar, rendus par
  // sillance-reminder.js dans #setNotifs (compte réel uniquement).
  body.innerHTML = settingsTab==='notifs' ? '<div id="setNotifs"><p class="hint">'+tr('settings.notifsLoading')+'</p></div>'
    : settingsTab==='structure' ? settingsStructureHtml() : settingsTab==='coach' ? settingsCoachHtml() : settingsTab==='dashboard' ? settingsDashboardHtml() : settingsAccountHtml();
  if(settingsTab==='notifs' && window.SilReminder?.paintSettings) window.SilReminder.paintSettings();
  wireCoachTiers(body, renderSettings);
  const showNutri=document.getElementById('setShowNutri');
  if(showNutri) showNutri.onchange=async()=>{ try{ await PF.setShowNutrition(showNutri.checked); window.__pf_showNutrition=showNutri.checked; toast(tr(showNutri.checked?'nutriSet.on':'nutriSet.off')); }catch(e){ showNutri.checked=!showNutri.checked; toast(tr('rem.saveErr'),'error'); } };
  body.querySelectorAll('[data-dw]').forEach(cb=>cb.onchange=()=>{
    const p=dashWidgetPrefs(); p[cb.dataset.dw]=cb.checked; saveDashWidgetPrefs(p);
    if(mode==='coach') renderSidebar();
    renderReadiness();
    if(typeof renderToday==='function') renderToday();
  });
  const alertAdd=document.getElementById('dashAlertAdd');
  if(alertAdd) alertAdd.onclick=()=>{
    const metric=document.getElementById('dashAlertMetric').value;
    const cmp=document.getElementById('dashAlertCmp').value;
    const value=+document.getElementById('dashAlertValue').value;
    if(!value && value!==0){ toast(tr('dash.thresholdRequired'), 'error'); return; }
    const rules=loadCustomAlerts(); rules.push({metric,cmp,value}); saveCustomAlerts(rules);
    renderSettings(); if(mode==='coach') renderSidebar();
    toast(tr('dash.alertAdded'));
  };
  body.querySelectorAll('.dash-alert-del').forEach(b=>b.onclick=()=>{
    const rules=loadCustomAlerts(); rules.splice(+b.dataset.i,1); saveCustomAlerts(rules);
    renderSettings(); if(mode==='coach') renderSidebar();
  });
  const ccb=document.getElementById('coachConnectBtn');
  if(ccb) ccb.onclick=()=>{
    if(window.PF?.user) PF.connectCoachStripe().catch(e=>{console.warn(e);toast(tr('toast.stripeIndisponible'), 'error');});
    else toast(tr('toast.connecteEspaceCoachPourRelier'));
  };
  const cib=document.getElementById('coachInvoicesBtn');
  if(cib) cib.onclick=()=> openCoachInvoices();
  const cpe=document.getElementById('coachPriceEdit');
  if(cpe) cpe.onclick=(ev)=>{
    ev.preventDefault();
    openMiniPrompt({title:tr('sidebar.trackingRate'), label:tr('sidebar.pricePrompt'), value:COACH_OFFER.price, inputType:'number', onSave:(v)=>{
      if(v===null || v==='' || isNaN(+v)) return;
      COACH_OFFER.price=+v;
      const pv=document.getElementById('coachPriceVal'); if(pv) pv.textContent=COACH_OFFER.price+' €';
      toast(tr('toast.tarifCoachingMisAJour'));
      if(window.PF?.user) PF.saveCoachOffer({name:COACH_OFFER.name, price:COACH_OFFER.price}).catch(er=>console.warn('saveCoachOffer',er));
    }});
  };
  const scb=document.getElementById('selfCoachBtn');
  if(scb) scb.onclick=()=>{
    if(!window.PF?.user || !PF.enableSelfCoaching) return;
    scb.disabled=true;
    PF.enableSelfCoaching().then(()=>{
      toast(tr('toast.selfCoachEnabled'));
      location.reload();
    }).catch(e=>{
      console.warn('[PF] self-coach:', e);
      scb.disabled=false;
      toast(tr('toast.selfCoachError'), 'error');
    });
  };
  const portal=document.getElementById('setPortalBtn');
  if(portal) portal.onclick=()=>{ if(window.PF?.user && PF.openBillingPortal){ PF.openBillingPortal().catch(()=>toast(tr('toast.portailIndisponible'), 'error')); } else toast(tr('toast.portailStripeDemo')); };
  const subB=document.getElementById('setSubscribeBtn');
  if(subB) subB.onclick=()=>{
    if(window.__pf_isAdmin===true) return; // garde défensive, cf. settingsStructureHtml
    if(window.PF?.user){ toast(tr('toast.redirectionVersPaiement')); PF.startCheckout('coach', selectedCoachTier).catch(e=>{console.warn(e);toast(tr('toast.paiementIndisponible'), 'error');}); }
    else toast(tr('toast.connecteEspaceCoachPourT'));
  };
  const pro=document.getElementById('setProBtn');
  if(pro) pro.onclick=()=>toast(tr('toast.coachProBientotDisponible'));
  const st=document.getElementById('setAiStart');
  if(st) st.onclick=()=>{
    if(window.PF?.user && PF.subscribeAiAddon){ aiTermsGate(()=>PF.subscribeAiAddon().catch(()=>toast(tr('toast.stripeIndisponible'), 'error'))); return; }
    window.__pf_aiDemo=true; window.__pf_aiDemoStart=Date.now();
    renderSettings(); if(mode==='coach') renderSidebar();
    toast(tr('toast.assistantIaActiveEssai14'));
  };
  const rv=document.getElementById('setAiRevoke');
  if(rv) rv.onclick=()=>{
    if(window.PF?.user && window.__pf_aiAddon===true && PF.openBillingPortal){ PF.openBillingPortal().catch(()=>toast(tr('toast.portailIndisponible'), 'error')); return; }
    window.__pf_aiDemo=false; window.__pf_aiDemoStart=null;
    renderSettings(); if(mode==='coach') renderSidebar();
    toast(tr('toast.accesALAssistantIa'));
  };
}
function openSettings(tab){
  if(tab) settingsTab=tab;
  if(settingsTab==='notifs' && !sgHas('notifs')){ sgMark('notifs'); if(mode==='coach') setTimeout(renderSidebar, 0); }
  const nt=document.getElementById('setTabNotifs'); if(nt) nt.hidden = !(mode==='coach' && window.PF?.user);
  if(settingsTab==='notifs' && nt && nt.hidden) settingsTab='structure';
  renderSettings();
  document.getElementById('settingsOverlay').classList.add('open');
}
document.getElementById('settingsBtn').addEventListener('click', ()=> openSettings());
window.openSettings = openSettings;
document.getElementById('settingsClose').addEventListener('click', ()=> document.getElementById('settingsOverlay').classList.remove('open'));
document.getElementById('settingsOverlay').addEventListener('click', e=>{ if(e.target.id==='settingsOverlay') document.getElementById('settingsOverlay').classList.remove('open'); });
document.querySelectorAll('#setNav .set-tab').forEach(b=> b.addEventListener('click', ()=>{ settingsTab=b.dataset.tab; if(settingsTab==='notifs' && !sgHas('notifs')){ sgMark('notifs'); if(mode==='coach') renderSidebar(); } renderSettings(); }));

/* ---- rendu calendrier ---- */
const calGrid = document.getElementById('calGrid');
const weekLabel = document.getElementById('weekLabel');

/* Barre de semaine (‹ 24 août → 30 août 2026 ›) : restait dans le topbar,
   loin du calendrier qu'elle pilote (signalé 25/08/2026, deux fois — le
   premier essai ne la déplaçait qu'en dessous de 980px, insuffisant : elle
   doit être collée au calendrier TOUT LE TEMPS, pas juste sur mobile).
   Déplacée en tête de la carte calendrier elle-même, systématiquement,
   quelle que soit la largeur d'écran. Déplace le NŒUD réel (pas de clone) :
   mêmes ids, mêmes écouteurs, rien à dupliquer. */
(function initWeekNavPlacement(){
  const wn = document.querySelector('.week-nav');
  const calendar = document.querySelector('.planner .calendar');
  if(!wn || !calendar) return;
  if(calendar.firstElementChild !== wn) calendar.insertBefore(wn, calendar.firstElementChild);
})();

/* ============================================================
   AFFÛTAGE / TAPERING — sur les courses de l'agenda (#audit 6)
   ------------------------------------------------------------
   Durée d'affûtage recommandée selon la distance : plus la course
   est longue, plus l'affûtage est long (littérature : 8-21 j, on
   réduit le VOLUME 40-60 % en gardant des rappels d'intensité courts).
   ============================================================ */
function taperDaysFor(name){
  const t = (name||'').toLowerCase();
  if(/ironman|140\.?6|full/.test(t)) return 21;
  if(/marathon|42 ?km|42\.2/.test(t)) return 14;
  if(/70\.?3|half|semi|21 ?km|ironman 70/.test(t)) return 11;
  if(/hyrox/.test(t)) return 10;
  if(/sprint|olympic|olympique|10 ?km|10k|5 ?km|5k/.test(t)) return 6;
  return 10;
}
function taperVolCut(days){ return days>=18?55 : days>=13?50 : days>=9?45 : 35; }
/* course cible de l'athlète affiché, avec date absolue + fenêtre d'affûtage.
   Compte réel (window.PF.user) : puise dans les VRAIES courses (calendrier de
   saison, table races) — jamais dans UPCOMING_RACES, qui reste une donnée de
   démo (Gorillaman J-22) pour l'aperçu marketing non connecté uniquement. */
function currentRace(){
  if(window.PF && window.PF.user){
    const races = (typeof mode!=='undefined' && mode==='coach' && typeof ROSTER!=='undefined' && ROSTER[selectedAthleteIdx])
      ? ROSTER[selectedAthleteIdx].races
      : window.__pf_selfRaces;
    if(!Array.isArray(races) || !races.length) return null;
    const upcoming = races.filter(r=>r.days!=null && r.days>=0).sort((a,b)=>a.days-b.days)[0];
    if(!upcoming) return null;
    const days = upcoming.days;
    const date = iso(addDays(new Date(), days));
    const taper = taperDaysFor(upcoming.name);
    return { name:upcoming.name, days, date, taperDays:taper, taperStart: iso(addDays(new Date(), days-taper)), volCut: taperVolCut(taper) };
  }
  // démo (non connecté) : passe par athRaces() (liste éditable — édition/
  // suppression du 07/10/2026) plutôt que de relire a.race figé, sinon une
  // course modifiée/supprimée dans le calendrier de saison ne se voyait
  // jamais reflétée ici (donc ni dans le bandeau, ni dans l'affûtage).
  const demoAth = (typeof ROSTER!=='undefined' && ROSTER[selectedAthleteIdx]) ? ROSTER[selectedAthleteIdx] : null;
  let r=null;
  if(demoAth){
    const races = athRaces(demoAth);
    r = races.filter(x=>x.days!=null && x.days>=0).sort((a,b)=>a.days-b.days)[0] || null;
  }
  if(!r){ try{ if(UPCOMING_RACES && UPCOMING_RACES[0]) r={name:UPCOMING_RACES[0].name, days:UPCOMING_RACES[0].inDays}; }catch(e){} }
  if(!r) return null;
  const days = r.days!=null?r.days:r.inDays;
  if(days==null || days<0) return null;
  const date = iso(addDays(new Date(), days));
  const taper = taperDaysFor(r.name);
  return { name:r.name, days, date, taperDays:taper, taperStart: iso(addDays(new Date(), days-taper)), volCut: taperVolCut(taper) };
}
// Bandeau "PROCHAINE COURSE" en haut : toujours dérivé de currentRace() (donc
// de la vraie liste a.races, pas du champ legacy a.race figé) — appelé au
// changement d'athlète ET après chaque édition/suppression de course
// (07/10/2026), sinon le bandeau restait affiché avec l'ancien nom/J- après
// une modification.
function updateRaceBanner(){
  const rc = document.getElementById('raceCountdown'), rn = document.getElementById('raceName');
  if(!rc && !rn) return;
  const race = currentRace();
  if(rc) rc.textContent = race ? 'J–'+race.days : '—';
  if(rn) rn.textContent = race ? race.name : '';
}
// Pas mal d'affichages ailleurs (bandeau coach, sélecteur d'athlète, alertes,
// comparateur…) lisent encore le champ legacy a.race plutôt que a.races —
// plus simple de le maintenir synchronisé ici (soonest upcoming) que de
// corriger chaque lecture éparpillée une par une.
function syncLegacyRace(a){
  if(!a) return;
  const races = athRaces(a);
  const upcoming = races.filter(x=>x.days!=null && x.days>=0).sort((x,y)=>x.days-y.days)[0];
  a.race = upcoming ? { name:upcoming.name, days:upcoming.days } : null;
}

/* Construit UNE rangée de 7 jours (semaine démarrant à `mon`) — extrait de
   render() pour pouvoir en empiler plusieurs (voir weeksShown). Renvoie
   l'élément DOM de la rangée + les totaux de CETTE semaine (utilisés par
   render() seulement pour la semaine de tête, les cartes stats/sidebar
   restant celles d'UNE semaine de référence). */
function buildWeekRow(mon){
  const todayIso = iso(new Date());
  const race = currentRace();
  let totalTss=0, totalMin=0, count=0, doneCount=0, doneTss=0;
  const minByDisc={};
  const maxDayTss = Math.max(60, ...Array.from({length:7},(_,i)=>{
    const s = planning[iso(addDays(mon,i))]||[];
    return s.reduce((a,x)=>a+x.tss,0);
  }));
  const row = document.createElement('div');
  row.className = 'week-row';

  for(let i=0;i<7;i++){
    const date = addDays(mon,i);
    const key = iso(date);
    const sessions = visibleSessions(planning[key]||[]);
    const acts = realised[key]||[];
    const dayTss = sessions.reduce((a,s)=>a+s.tss,0);
    totalTss += dayTss;
    totalMin += sessions.reduce((a,s)=>a+s.dur,0);
    count += sessions.length;
    doneCount += sessions.filter(s=>s.done).length;
    sessions.forEach(s=>{ minByDisc[s.disc]=(minByDisc[s.disc]||0)+(s.dur||0); if(s.done) doneTss+=(s.tss||0); });

    // volume réalisé du jour, ventilé par sport (couleur = discipline).
    // Les barres réalisées ET la légende partagent le MÊME ordre (agrégé par
    // discipline, durée décroissante) → chaque durée est alignée sous sa barre.
    const actColor = d => (DISC[d]||{color:'var(--muted)'}).color;
    const actMinByDisc = {};
    acts.forEach(a=>{ actMinByDisc[a.disc] = (actMinByDisc[a.disc]||0) + (a.dur||0); });
    const actByDisc = Object.entries(actMinByDisc).sort((a,b)=>b[1]-a[1]);
    const dayVol = actByDisc
      .map(([d,m])=>`<span class="dv" style="color:${actColor(d)}">${fmtDur(m)}</span>`).join('');

    // affûtage : ce jour est-il la course, ou dans la fenêtre d'affûtage ?
    const isRace = race && key===race.date;
    const inTaper = race && key>=race.taperStart && key<race.date;
    const isTaperStart = race && key===race.taperStart;

    const day = document.createElement('div');
    day.className = 'day'+(key===todayIso?' today':'')+(isRace?' day-race':'')+(inTaper?' day-taper':'');
    day.dataset.date = key;
    if(calViewMode==='day' && i!==dayIndex) day.style.display='none';
    day.innerHTML = `
      <div class="day-head">
        <span class="dname">${DAYS[i]}</span>
        <span class="dnum">${date.getDate()}</span>
      </div>
      ${isRace?`<div class="day-race-pill"><i class="ic ic-flag"></i>${race.name}</div>`:''}
      ${isTaperStart?`<div class="day-taper-tag"><i class="ic ic-gradient"></i>${tr('week.taperStart')}</div>`:''}
      ${mode==='coach'?`<button class="day-add" data-key="${key}" aria-label="${tr('week.createSessionThisDay')}">+</button>`:''}
      <div class="day-body"></div>
      <div class="day-load">
        ${sessions.map(s=>`<div class="bar" style="background:${DISC[s.disc].color};height:${Math.max(8, s.tss/maxDayTss*30)}px"></div>`).join('')}
        ${actByDisc.map(([d,m])=>`<div class="bar bar-real" style="background:${actColor(d)};height:${Math.max(6, Math.min(30, m/90*30))}px"></div>`).join('')}
        ${(!sessions.length && !acts.length)?'<div class="bar" style="background:var(--line);height:3px"></div>':''}
        <span class="tss">${dayTss||'—'}</span>
      </div>
      ${dayVol?`<div class="day-vol">${dayVol}</div>`:''}`;

    const addBtn = day.querySelector('.day-add');
    if(addBtn) addBtn.addEventListener('click', ()=> openBuilder(key, null));
    const body = day.querySelector('.day-body');
    sessions.forEach(s=> body.appendChild(sessionCard(s, key)));
    acts.filter(a=>!a.linkedTo).forEach(a=> body.appendChild(realisedCard(a)));

    /* drop */
    day.addEventListener('dragover', e=>{e.preventDefault(); day.classList.add('dragover')});
    day.addEventListener('dragleave', ()=> day.classList.remove('dragover'));
    day.addEventListener('drop', e=>{
      e.preventDefault(); day.classList.remove('dragover');
      if(mode!=='coach') return;
      let data; try{ data = JSON.parse(e.dataTransfer.getData('text/plain')) }catch{ return }
      if(data.type==='tpl'){
        const t = TEMPLATES.find(x=>x.id===data.id);
        const s = {...t, id:'s'+(uid++), done:false};
        (planning[key] ||= []).push(s);
        if(window.PF?.user){
          PF.scheduleSession(currentAthleteId || PF.user.id, key, { disc:s.disc, title:s.title, dur:s.dur,
            dist:s.dist||0, tss:s.tss, zone:s.zone, blocks:(s.blocksV2&&s.blocksV2.blocks)||[] })
            .then(saved=>{ if(saved) s.id=saved.id; })
            .catch(err=> console.warn('[PF] scheduleSession (drop tpl) échoué :', err));
        }
      } else if(data.type==='move' && data.from!==key){
        const from = planning[data.from]||[];
        const idx = from.findIndex(s=>s.id===data.id);
        if(idx>-1){
          const [s] = from.splice(idx,1);
          (planning[key] ||= []).push(s);
          if(window.PF?.user && s.id){
            PF.moveScheduled(s.id, key).catch(err=> console.warn('[PF] moveScheduled (drop) échoué :', err));
          }
        }
      }
      render();
    });
    row.appendChild(day);
  }
  return { el: row, totalTss, totalMin, count, doneCount, doneTss, minByDisc, race };
}

/* Bandeau au-dessus de chaque semaine : charge totale prévue (TSS), durée,
   nombre de séances, part réalisée et volume par sport. Pour que le coach
   gère la charge à la semaine, pas seulement jour par jour. */
const WEEK_SUM_TXT = {
  fr:{load:'Charge semaine', planned:'prévus', done:'réalisé', s:'séance', p:'séances'},
  en:{load:'Week load', planned:'planned', done:'done', s:'session', p:'sessions'},
  es:{load:'Carga semanal', planned:'previstos', done:'realizado', s:'sesión', p:'sesiones'}
};
function weekSummaryEl(b, wMon, withDates){
  const L = WEEK_SUM_TXT[window.SilI18n ? SilI18n.getLang() : 'fr'] || WEEK_SUM_TXT.fr;
  const el = document.createElement('div');
  el.className = 'week-sum';
  const discs = Object.entries(b.minByDisc).filter(([,m])=>m>0).sort((a,c)=>c[1]-a[1])
    .map(([d,m])=>`<span class="ws-disc" style="--c:${(DISC[d]||{color:'var(--muted)'}).color}">${(DISC[d]||{label:d}).label} ${fmtDur(Math.round(m))}</span>`).join('');
  const pct = b.totalTss ? Math.round(b.doneTss/b.totalTss*100) : 0;
  el.innerHTML = `
    ${withDates?`<span class="ws-dates">${fmt.format(wMon)} → ${fmt.format(addDays(wMon,6))}</span>`:''}
    <span class="ws-load"><span class="ws-k">${L.load}</span> <b>${b.totalTss}</b> TSS ${L.planned}</span>
    <span class="ws-meta">${fmtDur(Math.round(b.totalMin))} · ${b.count} ${b.count>1?L.p:L.s}</span>
    ${b.doneTss?`<span class="ws-done">${L.done} <b>${b.doneTss}</b> TSS (${pct} %)</span>`:''}
    ${discs?`<span class="ws-discs">${discs}</span>`:''}`;
  return el;
}

/* ============================================================
   LIEN ACTIVITÉS ↔ SÉANCES PRÉVUES (24/10/2026)
   ------------------------------------------------------------
   Une activité synchronisée (Coros/Strava/…) est rattachée à la séance
   prévue du MÊME jour et de la MÊME famille de sport ; s'il y a plusieurs
   candidats, on apparie par durée la plus proche (1 activité ↔ 1 séance).
   La séance passe "réalisée" (autoDone, recalculé à chaque rendu, jamais
   écrit en base) et garde l'activité pour l'analyse et l'IA. Avant : la
   séance prévue et l'activité vivaient côte à côte sans lien → séance
   jamais "faite", IA hebdo vide, analyse sur données générées.
   ============================================================ */
const discFamily = d => ({trail:'run', vtt:'bike', gravel:'bike', openwater:'swim'})[d] || d;
function linkRealisedToPlan(){
  for(const day in planning) (planning[day]||[]).forEach(s=>{
    if(s.autoDone){ s.done=false; s.autoDone=false; }
    s.linkedAct=null;
  });
  for(const day in realised){
    const acts=realised[day]||[]; acts.forEach(a=>{ a.linkedTo=null; a._plan=null; });
    const pairs=[];
    (planning[day]||[]).forEach(s=> acts.forEach(a=>{
      if(discFamily(s.disc)===discFamily(a.disc)) pairs.push({s, a, gap:Math.abs((a.dur||0)-(s.dur||0))});
    }));
    pairs.sort((x,y)=>x.gap-y.gap);
    pairs.forEach(({s,a})=>{
      if(s.linkedAct || a.linkedTo) return;
      s.linkedAct=a; a.linkedTo=s.id||true; a._plan=s;
      if(!s.done){ s.done=true; s.autoDone=true; }
    });
  }
}
/* Ouvre l'analyse d'une séance faite. Activité liée → vraies données montre,
   jugées contre la consigne prévue. Compte réel sans aucun fichier → pas de
   courbes générées : on le dit, et on ouvre le menu de la séance. */
function openSessionAnalysis(s, dateKey){
  // musculation : le carnet de séries vaut analyse (la montre n'a pas le détail)
  if(strengthLoggable(s) && s.strengthLog) return openModal(s, dateKey);
  if(s._realData) return openAnalysis(s);
  if(s.linkedAct) return openStravaAnalysis(s.linkedAct, s);
  if(window.PF?.user){ toast(tr('aiv.noFile')); if(mode==='coach' && dateKey) openSessionActions(s, dateKey); return; }
  openAnalysis(s);   // démo : séance-type simulée, c'est le but de la démo
}
// Bandeau « calendrier CLUB de X » : rappelle dans quel système on programme + case séances perso.
function renderPlanCtxBar(){
  let bar = document.getElementById('planCtxBar');
  const on = mode==='coach' && PLAN_CTX.kind==='club' && !!window.PF?.user;
  if(!on){ if(bar) bar.remove(); return; }
  const band = document.getElementById('coachBand'); if(!band) return;
  if(!bar){ bar=document.createElement('div'); bar.id='planCtxBar'; band.parentNode.insertBefore(bar, band); }
  const m = CLUB_ATHLETES.find(a=>a.athleteUid===PLAN_CTX.athleteId);
  const shown = !!(m && clubPersoShown().has(m.id));
  bar.innerHTML = `<span class="origin-tag o-club">${tr('origin.club')}</span>
    <span class="pcb-t">${tr('planCtx.title',{name:dispoSafe(m?m.name:'')})}</span>
    ${m?`<label class="pcb-chk"><input type="checkbox" ${shown?'checked':''}> ${tr('planCtx.showPerso')}</label>`:''}`;
  const cb = bar.querySelector('input'); if(cb) cb.onchange=()=>{ const s=clubPersoShown(); cb.checked?s.add(m.id):s.delete(m.id); setClubPersoShown(s); render(); };
}
function render(){
  window.__pf_chartRefresh?.();
  linkRealisedToPlan();
  renderPlanCtxBar();
  const mon = mondayOf(weekOffset);
  const nWeeks = calViewMode==='day' ? 1 : weeksShown;
  const sun = addDays(mon, nWeeks*7-1);
  weekLabel.textContent = (calViewMode==='day')
    ? fmtDayFull.format(addDays(mon,dayIndex))
    : `${fmt.format(mon)} → ${fmt.format(sun)} ${sun.getFullYear()}`;
  calGrid.classList.toggle('cal-grid-day', calViewMode==='day');
  calGrid.classList.toggle('cal-grid-multi', nWeeks>1);
  calGrid.innerHTML='';

  let primary = null;
  for(let w=0; w<nWeeks; w++){
    const wMon = addDays(mon, w*7);
    const built = buildWeekRow(wMon);
    if(calViewMode!=='day') calGrid.appendChild(weekSummaryEl(built, wMon, nWeeks>1));
    calGrid.appendChild(built.el);
    if(w===0) primary = built;
  }

  /* stats — toujours celles de la semaine de tête (mon), inchangé même
     quand plusieurs semaines sont affichées sous elle */
  document.getElementById('weekTss').innerHTML = `${primary.totalTss}<em>TSS</em>`;
  document.getElementById('weekHours').innerHTML = `${(primary.totalMin/60).toLocaleString(localeStr(),{minimumFractionDigits:1,maximumFractionDigits:1})}<em>h</em>`;
  document.getElementById('weekCount').textContent = tr(primary.count>1?'week.nSessionsPlural':'week.nSessionsSingular', {n:primary.count});
  document.getElementById('compliance').innerHTML = primary.count?`${Math.round(primary.doneCount/primary.count*100)}<em>%</em>`:'<em>—</em>';
  renderWeekIntensity(mon);
  renderTaperHint(primary.race, mon);
  renderWeekRiskHint(mon);
  renderWeekPulse(mon);
  if(typeof renderWeekAiBtn==='function') renderWeekAiBtn(mon);
  if(typeof wireSessionVideos==='function') wireSessionVideos();
  if(typeof syncSendWeekButtonVisibility==='function') syncSendWeekButtonVisibility();
}

/* Bandeau de suggestion d'affûtage quand la semaine affichée chevauche la
   fenêtre d'affûtage de la course cible. Suggestion, pas automatisme. */
function renderTaperHint(race, mon){
  const el = document.getElementById('taperHint'); if(!el) return;
  if(!race){ el.hidden=true; return; }
  const weekDays = Array.from({length:7},(_,i)=>iso(addDays(mon,i)));
  const overlaps = weekDays.some(k=> k>=race.taperStart && k<=race.date);
  if(!overlaps){ el.hidden=true; return; }
  const isCoach = (typeof mode!=='undefined' && mode==='coach');
  const forClause = isCoach ? ' '+tr('taper.forYourAthlete') : '';
  el.hidden=false;
  el.innerHTML = `<i class="ic ic-gradient"></i><div class="th-txt">
    <b>${tr('taper.title', {name:dispoSafe(race.name), days:race.days})}</b>
    ${tr('taper.body', {taperDays:race.taperDays, volCut:race.volCut, forClause})}</div>`;
}
/* Optimiseur de répartition hebdo : signale au coach les combinaisons à
   risque dans la semaine affichée (charge forte cumulée le même jour, ou
   deux jours forte intensité qui s'enchaînent sans récup entre les deux).
   Zone Z4/Z5 = seuil haut / VO2max, lue directement sur la séance (pas de
   déduction par titre : plus fiable, pas de faux positifs). */
function weekRiskFindings(mon){
  const isHigh = s => s.zone==='Z4' || s.zone==='Z5';
  const days = Array.from({length:7},(_,i)=> ({ i, high:(planning[iso(addDays(mon,i))]||[]).filter(isHigh) }));
  const findings = [];
  days.forEach(d=>{
    if(d.high.length>=2){
      const discs=[...new Set(d.high.map(s=>DISC[s.disc].label))];
      findings.push(`<b>${DAYS[d.i]}</b> ${tr('risk.stacksHighIntensity', {n:d.high.length, discs:discs.join(' + ')})}`);
    }
  });
  for(let i=0;i<6;i++){
    if(days[i].high.length && days[i+1].high.length){
      findings.push(`<b>${DAYS[i]} → ${DAYS[i+1]}</b> ${tr('risk.twoDaysInARow')}`);
    }
  }
  return findings;
}
function renderWeekRiskHint(mon){
  const el = document.getElementById('weekRiskHint'); if(!el) return;
  if(mode!=='coach'){ el.hidden=true; return; }
  const findings = weekRiskFindings(mon);
  if(!findings.length){ el.hidden=true; return; }
  el.hidden=false;
  el.innerHTML = `<i class="ic ic-alert-triangle"></i><div class="th-txt"><b>${tr('risk.checkDistribution')}</b> ${findings.slice(0,3).join(' ')}</div>`;
}

/* ============================================================
   FEEDBACK HEBDO BIDIRECTIONNEL
   ------------------------------------------------------------
   Bilan croisé de la semaine affichée dans le calendrier : ressenti +
   note de l'athlète (charge perçue), note du coach — chacun écrit dans
   sa vue, lit l'autre en lecture seule. Indexé par id athlète + lundi
   de semaine ISO, comme les débriefs de course.
   ============================================================ */
let WEEK_PULSES = {}; // clé "athleteId|weekMondayIso" -> {athleteFeel, athleteNote, coachNote}
const WEEK_FEELS = { hard:{get l(){return tr('weekFeel.hard')}, c:'var(--run)'}, ok:{get l(){return tr('weekFeel.ok')}, c:'var(--good)'}, easy:{get l(){return tr('weekFeel.easy')}, c:'var(--bike)'} };
/* id de l'athlète concerné par la vue courante : soi-même en vue Athlète,
   l'athlète suivi en vue Coach (démo ou réel). null en vue Club. */
function activeAthleteKey(){
  if(mode==='coach'){
    if(rosterIsReal) return currentAthleteId;
    return (ROSTER[selectedAthleteIdx] && ROSTER[selectedAthleteIdx].id) || null;
  }
  if(mode==='athlete') return myDebriefKey();
  return null;
}
function renderWeekPulse(mon){
  const el = document.getElementById('weekPulse'); if(!el) return;
  const key = activeAthleteKey();
  if(!key){ el.hidden=true; return; }
  const wk = iso(mon);
  const ck = key+'|'+wk;
  const p = WEEK_PULSES[ck] || {};
  el.hidden = false;
  el.innerHTML = `
    <div class="sn-head"><i class="ic ic-message-circle"></i> ${tr('pulse.weekReview')}</div>
    <div style="display:flex;flex-direction:column;gap:12px">
      <div>
        <div class="sn-when" style="margin-bottom:6px">${tr('pulse.athleteFeeling')}</div>
        ${mode==='athlete' ? `
          <div class="wp-feel-seg ck-dispo-seg" id="wpFeelSeg">${Object.entries(WEEK_FEELS).map(([k,f])=>`<button type="button" data-feel="${k}" class="${p.athleteFeel===k?'sel':''}" style="--dc:${f.c}">${f.l}</button>`).join('')}</div>
          <textarea id="wpAthNote" rows="2" placeholder="${tr('pulse.athNotePlaceholder')}" style="width:100%;box-sizing:border-box;margin-top:6px">${p.athleteNote?dispoSafe(p.athleteNote):''}</textarea>
          <button class="btn" id="wpAthSave" style="margin-top:6px">${tr('pulse.saveMyReview')}</button>
        ` : (p.athleteFeel||p.athleteNote) ? `
          <div class="sn-txt">${p.athleteFeel&&WEEK_FEELS[p.athleteFeel]?`<b style="color:${WEEK_FEELS[p.athleteFeel].c}">${WEEK_FEELS[p.athleteFeel].l}</b>${p.athleteNote?' · ':''}`:''}${p.athleteNote?dispoSafe(p.athleteNote):''}</div>
        ` : `<p class="club-hint">${tr('pulse.noAthleteReviewYet')}</p>`}
      </div>
      <div>
        <div class="sn-when" style="margin-bottom:6px">${tr('pulse.coachNote')}</div>
        ${mode==='coach' ? `
          <textarea id="wpCoachNote" rows="2" placeholder="${tr('pulse.coachNotePlaceholder')}" style="width:100%;box-sizing:border-box">${p.coachNote?dispoSafe(p.coachNote):''}</textarea>
          <button class="btn" id="wpCoachSave" style="margin-top:6px">${tr('pulse.saveMyNote')}</button>
        ` : p.coachNote ? `<div class="sn-txt">${dispoSafe(p.coachNote)}</div>` : `<p class="club-hint">${tr('pulse.noCoachNoteYet')}</p>`}
      </div>
    </div>`;
  const fs = document.getElementById('wpFeelSeg');
  if(fs) fs.querySelectorAll('button').forEach(b=> b.onclick=()=> fs.querySelectorAll('button').forEach(x=>x.classList.toggle('sel',x===b)));
  const as = document.getElementById('wpAthSave');
  if(as) as.onclick=()=> saveWeekPulseAthlete(key, wk);
  const cs = document.getElementById('wpCoachSave');
  if(cs) cs.onclick=()=> saveWeekPulseCoach(key, wk);
  // chargement réel à la demande (une fois par semaine consultée, pas à chaque re-render)
  if(window.PF?.user && !WEEK_PULSES['_f_'+ck]){
    WEEK_PULSES['_f_'+ck] = true;
    PF.getWeekPulse(key, wk).then(row=>{
      if(row){ WEEK_PULSES[ck] = { athleteFeel: row.athlete_feel, athleteNote: row.athlete_note, coachNote: row.coach_note };
        renderWeekPulse(mondayOf(weekOffset)); }
    }).catch(e=> console.warn('[PF] getWeekPulse :', e));
  }
}
function saveWeekPulseAthlete(key, wk){
  const seg = document.getElementById('wpFeelSeg');
  const sel = seg && seg.querySelector('button.sel');
  const feel = sel ? sel.dataset.feel : null;
  const note = document.getElementById('wpAthNote').value.trim();
  const ck = key+'|'+wk;
  const p = WEEK_PULSES[ck] || (WEEK_PULSES[ck]={});
  p.athleteFeel = feel; p.athleteNote = note;
  if(window.PF?.user){ PF.saveMyWeekFeel(wk, feel, note).catch(e=> console.warn('[PF] saveMyWeekFeel :', e)); }
  renderWeekPulse(mondayOf(weekOffset));
  toast(tr('toast.bilanSemaineEnregistre'));
}
function saveWeekPulseCoach(key, wk){
  const note = document.getElementById('wpCoachNote').value.trim();
  const ck = key+'|'+wk;
  const p = WEEK_PULSES[ck] || (WEEK_PULSES[ck]={});
  p.coachNote = note;
  if(window.PF?.user && rosterIsReal){ PF.saveCoachWeekNote(key, wk, note).catch(e=> console.warn('[PF] saveCoachWeekNote :', e)); }
  renderWeekPulse(mondayOf(weekOffset));
  toast(tr('toast.noteEnregistree'));
}

/* ============================================================
   ASSISTANT IA — SEMAINE (bouton sous le calendrier, 07/10/2026)
   ------------------------------------------------------------
   Agrège les séances marquées FAITES de la semaine affichée (titre,
   discipline, durée, TSS, zone, RPE) et envoie cette liste à l'edge
   function week-review, qui juge l'adhérence/répartition de la semaine —
   pas chaque séance en détail (ça reste le rôle de l'assistant par
   séance, cf. renderAi ci-dessus). Même gate (add-on IA, add_on_required)
   et même rendu (aiResultHtml, réutilisé tel quel — s/b n'y sont jamais
   lus). Caché par semaine+athlète en mémoire ET côté serveur
   (week_reviews) : un clic répété ne redéclenche jamais le modèle IA.
   ============================================================ */
let WEEK_REVIEW_CACHE = {}; // clé "athleteId|weekMondayIso" -> {mapped, isDemo}
// Données envoyées à l'IA pour la semaine (refonte 28/10/2026) : avant, seules
// les séances FAITES partaient, sans le plan, sans FC max ni zone cible →
// l'IA inventait « 5+ séances prévues », « objectif typique > 300 min ».
// Désormais : tout le plan de la semaine (fait / non fait / à venir), les
// activités hors plan, et pour chaque séance le prévu, le réalisé et l'écart
// DÉJÀ CALCULÉ (zone de la FC moyenne vs zone cible). L'IA ne fait que rédiger.
function weekHrFacts(avgHr){
  if(!avgHr) return null;
  const fcMax=aiFcMax();
  if(!fcMax) return { fc_moy: Math.round(avgHr), pct_fc_max: 'FC max non renseignée', zone_fc_moy: null };
  return { fc_moy: Math.round(avgHr), pct_fc_max: Math.round(avgHr/fcMax*100), zone_fc_moy: aiHrZone(avgHr, fcMax) };
}
function weekZoneCheck(type, cible, zoneReal){
  if(!zoneReal) return 'pas de fréquence cardiaque : zone non vérifiable';
  // Séance fractionnée : la FC MOYENNE mélange séries et récupérations, elle
  // ne dit pas si les séries étaient dans la cible.
  if(type==='vo2' || type==='seuil') return 'séance fractionnée : la FC moyenne ne suffit pas à juger les séries (voir l\'analyse de la séance)';
  const n=z=>parseInt(String(z).replace(/\D/g,''),10)||0, d=n(zoneReal)-n(cible);
  return d===0 ? 'zone cible respectée' : d>0 ? `plus intense que prévu (${zoneReal} au lieu de ${cible})` : `plus facile que prévu (${zoneReal} au lieu de ${cible})`;
}
function weekReviewSessions(mon){
  const out=[], today=iso(new Date());
  for(let i=0;i<7;i++){
    const dKey = iso(addDays(mon,i));
    (planning[dKey]||[]).forEach(s=>{
      const type=sessionType(s), cible=(s.objectif&&s.objectif.zone)||s.zone||aiTargetZone(type, s.objectif);
      const a=s.linkedAct, hr=a?weekHrFacts(a.avgHr):null;
      const statut = s.done ? 'réalisée' : (dKey<today ? 'non réalisée' : 'à venir');
      const item={ date:dKey, statut,
        prevu:{ titre:s.title, discipline:s.disc, duree_min:s.dur||null, zone_cible:cible, type } };
      if(s.done){
        item.realise={ duree_min:a?a.dur:null, distance_km:a?a.dist:null, rpe:s.rpe||null, source:a?a.src:'manuel', ...(hr||{}) };
        item.constat=(hr && !hr.zone_fc_moy) ? 'FC max non renseignée : zone non vérifiable' : weekZoneCheck(type, cible, hr&&hr.zone_fc_moy);
      }
      out.push(item);
    });
    // activités faites sans séance prévue ce jour-là
    (realised[dKey]||[]).filter(a=>!a.linkedTo).forEach(a=>{
      out.push({ date:dKey, statut:'hors plan',
        realise:{ titre:a.name, discipline:a.disc, duree_min:a.dur, distance_km:a.dist, source:a.src, ...(weekHrFacts(a.avgHr)||{}) } });
    });
  }
  return out;
}
// Compteurs calculés ici (jamais par l'IA) + FC max de référence.
function weekReviewPayload(mon){
  const items=weekReviewSessions(mon);
  const echues=items.filter(x=>x.statut==='réalisée'||x.statut==='non réalisée');
  const sum=(arr,f)=>arr.reduce((t,x)=>t+(f(x)||0),0);
  return {
    semaine_du: iso(mon), aujourd_hui: iso(new Date()), fc_max_athlete: aiFcMax(),
    bilan: {
      seances_prevues_a_date: echues.length,
      seances_realisees: items.filter(x=>x.statut==='réalisée').length,
      seances_non_realisees: items.filter(x=>x.statut==='non réalisée').length,
      seances_a_venir: items.filter(x=>x.statut==='à venir').length,
      activites_hors_plan: items.filter(x=>x.statut==='hors plan').length,
      duree_prevue_a_date_min: sum(echues, x=>x.prevu&&x.prevu.duree_min),
      duree_realisee_min: sum(items, x=>x.realise&&x.realise.duree_min),
    },
    seances: items,
  };
}
// Clé de cache de la synthèse : semaine + EMPREINTE de son contenu (06/11/2026).
// Avant : clé = semaine seule → une synthèse faite mercredi (2 sorties hors plan)
// était resservie telle quelle après la séance de jeudi, jamais analysée.
// Désormais toute séance ajoutée, réalisée, synchronisée ou modifiée change
// l'empreinte → nouvelle synthèse ; un clic répété sur la même semaine reste gratuit.
function weekAiKey(mon){
  const txt=JSON.stringify(weekReviewSessions(mon));
  let h=5381; for(let i=0;i<txt.length;i++) h=((h<<5)+h+txt.charCodeAt(i))|0;
  return 'v3|'+iso(mon)+'|'+(h>>>0).toString(36);
}
function weekHasRealised(mon){ return weekReviewSessions(mon).some(x=>x.statut==='réalisée'||x.statut==='hors plan'); }
function weekReviewMapped(r){
  return {headline:r.headline, tenu:r.verdict, bullets:(r.bullets||[]).map(x=>({s:x.status,t:x.text})), recos:r.recos||[]};
}
// « Semaine du 26 octobre · Léa Fontan » : contexte affiché en tête de la fenêtre IA.
function weekAiTitle(mon){
  const d = mon.toLocaleDateString(localeStr(), {day:'numeric', month:'long'});
  const a = (typeof ROSTER!=='undefined' && ROSTER[selectedAthleteIdx]) ? ROSTER[selectedAthleteIdx].name : '';
  return tr('aip.weekOf', {d}) + (a ? ' · '+a : '');
}
function renderWeekAiBtn(mon){
  const el = document.getElementById('weekAiAssist'); if(!el) return;
  if(mode!=='coach'){ el.hidden=true; return; }
  const key = activeAthleteKey();
  if(!key || !weekHasRealised(mon)){ el.hidden=true; return; }
  el.hidden=false;
  const wk = weekAiKey(mon), ck = key+'|'+wk;
  const cached = WEEK_REVIEW_CACHE[ck];
  if(cached){
    el.innerHTML = aiResultHtml(null, null, cached.mapped, cached.isDemo, ['ai.weekFootDemo','ai.weekFootReal'])
      + `<button class="btn ghost" id="weekAiOpen" style="margin-top:8px"><i class="ic ic-brain"></i> ${tr('aip.open')}</button>`;
    const ob = document.getElementById('weekAiOpen');
    if(ob) ob.onclick = ()=> window.SilAiPopup?.show({ kind:'week', title: weekAiTitle(mon), result: cached.mapped, isDemo: cached.isDemo });
    return;
  }
  el.innerHTML = `<button class="btn ghost" id="weekAiGo"><i class="ic ic-brain"></i> ${tr('weekAi.cta')}</button>`;
  const btn = document.getElementById('weekAiGo');
  if(btn) btn.onclick = ()=> renderWeekAiConfirm(mon);
}
function renderWeekAiConfirm(mon){
  const el = document.getElementById('weekAiAssist'); if(!el) return;
  el.innerHTML = `
    <div class="ai-confirm">
      <p>${tr('weekAi.confirm')}</p>
      <div class="ai-confirm-row">
        <button class="btn" id="weekAiYes">${tr('common.yes')}</button>
        <button class="btn ghost" id="weekAiNo">${tr('common.no')}</button>
      </div>
    </div>`;
  document.getElementById('weekAiNo').onclick = ()=> renderWeekAiBtn(mon);
  document.getElementById('weekAiYes').onclick = ()=> runWeekAi(mon);
}
function runWeekAi(mon){
  const el = document.getElementById('weekAiAssist'); if(!el) return;
  injectAiCss();
  // 'v3|' + empreinte du contenu (weekAiKey) : une semaine qui a changé
  // depuis la dernière synthèse est réanalysée au lieu de resservir l'ancienne.
  const key = activeAthleteKey(), wk = weekAiKey(mon), ck = key+'|'+wk;
  const sessions = weekReviewPayload(mon);
  if(!weekHasRealised(mon)){ el.innerHTML = `<p class="club-hint">${tr('weekAi.noSessions')}</p>`; return; }
  if(!aiUnlocked()){
    el.innerHTML = aiPaywallHtml();
    const btn=document.getElementById('aiActivate');
    if(btn) btn.onclick=()=>{
      if(window.PF?.user && PF.subscribeAiAddon){ aiTermsGate(()=>PF.subscribeAiAddon().catch(e=>console.warn('[PF] ai-addon:',e))); return; }
      window.__pf_aiDemo=true; renderWeekAiBtn(mon);
    };
    return;
  }
  el.innerHTML = `<div class="ai-loading"><span class="ai-dot"></span> ${tr('ai.analyzingInProgress')}</div>`;
  if(window.PF?.user && window.__pf_aiAddon===true && typeof PF.summarizeWeek==='function'){
    PF.summarizeWeek({ athlete_id: key, week_key: wk, sessions }).then(r=>{
      if(r && r.error){
        // Avant : retour silencieux au bouton, rien à l'écran (28/10/2026).
        if(r.error==='add_on_required') window.__pf_aiAddon=false;
        renderWeekAiBtn(mon);
        window.SilAiPopup?.showError({ kind:'week', detail: r.detail || r.error });
        return;
      }
      WEEK_REVIEW_CACHE[ck] = { mapped: weekReviewMapped(r), isDemo:false };
      renderWeekAiBtn(mon);
      window.SilAiPopup?.show({ kind:'week', title: weekAiTitle(mon), result: WEEK_REVIEW_CACHE[ck].mapped });
    }).catch(e=>{
      console.warn('[PF] summarizeWeek échoué :', e);
      renderWeekAiBtn(mon);
      window.SilAiPopup?.showError({ kind:'week', detail:'network' });
    });
  } else {
    // démo (ou add-on démo déverrouillé sans compte réel) : pas d'appel réseau
    setTimeout(()=>{
      WEEK_REVIEW_CACHE[ck] = { mapped:{headline:tr('weekAi.demoHeadline'), tenu:'oui',
        bullets:[{s:'ok', t:tr('weekAi.demoBullet')}], recos:[]}, isDemo:true };
      renderWeekAiBtn(mon);
      window.SilAiPopup?.show({ kind:'week', title: weekAiTitle(mon), result: WEEK_REVIEW_CACHE[ck].mapped, isDemo:true });
    }, 450);
  }
}

/* ============================================================
   PROFIL VISUEL DE SÉANCE — mini graphique de barres sous la carte
   ------------------------------------------------------------
   Hauteur = intensité (% de référence), couleur = zone, la ligne
   pointillée = seuil (100%). Séances construites avec l'éditeur :
   profil exact depuis blocksV2. Séances de la bibliothèque : profil
   estimé depuis la zone + le nombre de répétitions dans la description.
   ============================================================ */
function intensityColor(p){
  const c=zonePal();
  if(p<62)  return c.Z1; // récupération
  if(p<70)  return c.Z2; // endurance
  if(p<85)  return c.Z3; // tempo
  if(p<100) return c.Z4; // seuil
  if(p<112) return c.Z5; // VO2max
  return c.Z6;           // anaérobie / sprint
}
function profLineMin(ln, disc){
  if(ln.type==='station') return stationMinutes(ln);
  if(ln.metric==='dist'){
    const kmh = disc==='swim'?3.5:((disc==='run'||disc==='hyrox')?12:30);
    return (ln.dist||0)/1000/kmh*60;
  }
  return (ln.dur?.h||0)*60 + (ln.dur?.m||0) + (ln.dur?.s||0)/60;
}
/* Modèles INVERSÉS (% CSS natation, % allure seuil course : le % multiplie
   un TEMPS de référence, 112 % = plus lent = plus facile). On repère la zone
   du modèle où tombe le %, puis on renvoie l'intensité équivalente sur
   l'échelle générique (zoneFromPct / IF du TSS). 1/pct seul ne suffisait
   pas : en natation l'échelle est très resserrée (112 % CSS = récup, pas
   « 89 % » = seuil) — 04/11/2026. */
const INVERTED_EQUIV = { css:[55,70,95,108,118], seuilRun:[65,80,95,103,110] };
function invertedEquivPct(model, pct){
  const m = INTENSITY_MODELS[model]; const eq = INVERTED_EQUIV[model];
  if(!m || !m.invert || !eq || !pct) return null;
  const z = m.zones;                      // [nom, borne lente, borne rapide] du plus facile au plus dur
  if(pct >= z[0][1]) return eq[0] - Math.min(10, (pct - z[0][1]));          // plus lent que la 1re zone
  if(pct <= z[z.length-1][2]) return eq[eq.length-1];                        // plus rapide que la dernière
  for(let i=0;i<z.length;i++){ if(pct <= z[i][1] && pct >= z[i][2]) return eq[Math.min(i, eq.length-1)]; }
  return 10000/pct;
}
function profLinePct(ln){
  if(ln.type==='station') return 96;
  if(ln.metric==='reps') return Math.min(130, (ln.rpe||7)*12);
  if(ln.mode==='exact' && ln.exact){
    const ex=ln.exact;
    if(ex.kind==='power')   return ATHLETE_REF.ftp ? ex.w/ATHLETE_REF.ftp*100 : 90;
    if(ex.kind==='speed')   return ATHLETE_REF.vma ? ex.kmh/ATHLETE_REF.vma*100 : 85;
    if(ex.kind==='pace'){ const sec=(ex.m||0)*60+(ex.s||0); const v=sec?3600/sec:0; return ATHLETE_REF.vma&&v ? v/ATHLETE_REF.vma*100 : 85; }
    if(ex.kind==='time100'){ const sec=(ex.m||0)*60+(ex.s||0); return ATHLETE_REF.css&&sec ? ATHLETE_REF.css/sec*100 : 85; }
    if(ex.kind==='rpe')     return (ex.rpe||6)*12;
    if(ex.kind==='hr')      return ATHLETE_REF.fcMax ? fcPctOf(((ex.lo||0)+(ex.hi||0))/2) : 75;
    return 85;
  }
  // Modèle INVERSÉ (% CSS natation : le % multiplie un TEMPS de référence,
  // 112 % = plus lent que le seuil = plus facile) → intensité = 100/pct.
  // Lu tel quel, un échauffement à 112 % CSS apparaissait comme un effort
  // maximal (profil tout rouge, séance classée Z5, TSS gonflé) — 04/11/2026.
  if(ln.pct && INTENSITY_MODELS[ln.model]?.invert) return invertedEquivPct(ln.model, ln.pct) ?? 10000/ln.pct;
  return ln.pct||70;
}
const ZONE_PCT = {Z1:55, Z2:65, Z3:80, Z4:95, Z5:108, Z6:118};
/* profil estimé pour les séances sans structure (templates) */
function profileFromDesc(s){
  const dur = s.dur||60;
  const zPct = ZONE_PCT[s.zone] || 60;
  const segs = [];
  const warm = Math.min(20, Math.max(6, dur*0.2));
  const cool = Math.min(15, Math.max(4, dur*0.12));
  const main = Math.max(5, dur - warm - cool);
  // échauffement progressif
  [46,52,58,63].forEach(p=> segs.push({min:warm/4, pct:p}));
  const txt = (s.desc||'')+' '+(s.title||'');
  const hard = zPct>=90 || /vma|vo2|seuil|intervalle|fractionn|sprint/i.test(txt);
  if(s.disc==='hyrox' ){
    // alternance course / station × 8
    for(let i=0;i<8;i++){ segs.push({min:main/16, pct:72}); segs.push({min:main/16, pct:96}); }
  } else if(hard){
    // répétitions : on lit le premier "N×" de la description
    const m = txt.match(/(\d+)\s*[×x]/);
    const reps = Math.min(12, Math.max(3, m?+m[1]:5));
    const work = main*0.6/reps, rest = main*0.4/reps;
    for(let i=0;i<reps;i++){ segs.push({min:work, pct:zPct}); segs.push({min:rest, pct:46}); }
  } else if(s.disc==='strength' || s.zone==='—'){
    for(let i=0;i<3;i++){ segs.push({min:main/4.5, pct:76}); segs.push({min:main/9, pct:48}); }
  } else {
    segs.push({min:main, pct:zPct});
  }
  // retour au calme
  [56,48,42].forEach(p=> segs.push({min:cool/3, pct:p}));
  return segs;
}
function profileSegments(s){
  if(s.blocksV2 && s.blocksV2.blocks){
    const segs=[];
    s.blocksV2.blocks.forEach(blk=>{
      for(let r=0;r<(blk.series||1);r++)
        blk.lines.forEach(ln=> segs.push({min:profLineMin(ln, s.disc), pct:profLinePct(ln)}));
    });
    if(segs.some(x=>x.min>0)) return segs;
  }
  return profileFromDesc(s);
}
function sessionProfileHTML(s){
  const segs = profileSegments(s).filter(x=>x.min>0);
  const total = segs.reduce((a,x)=>a+x.min,0);
  if(!total) return '';
  const n = Math.max(18, Math.min(56, Math.round((s.dur||total)/3)));
  const rnd = seededRand((s.title||'x').split('').reduce((a,c)=>a+c.charCodeAt(0),3)+Math.round(total));
  let bars='', used=0, si=0;
  for(let i=0;i<n;i++){
    const t=(i+0.5)/n*total;
    while(si<segs.length-1 && used+segs[si].min < t){ used+=segs[si].min; si++; }
    const p=Math.max(30, Math.min(125, segs[si].pct + (rnd()*6-3)));
    bars+=`<i style="height:${Math.round(p/125*100)}%;background:${intensityColor(p)}"></i>`;
  }
  return `<div class="sess-profile" aria-hidden="true"><span class="thr"></span>${bars}</div>`;
}

/* ============================================================
   RÉPARTITION DES INTENSITÉS DE LA SEMAINE — prévu vs réalisé
   ------------------------------------------------------------
   Deux barres empilées par zone (mêmes couleurs que les profils) :
   ce qui était planifié vs ce que l'athlète a réellement fait.
   Si les RPE des séances faites dépassent nettement ce qu'on
   attend des zones prévues, une alerte suggère d'adapter la
   charge. Vue coach uniquement.
   ============================================================ */
function sessionZoneMinutes(s){
  const out={Z1:0,Z2:0,Z3:0,Z4:0,Z5:0};
  profileSegments(s).forEach(seg=>{ out['Z'+zoneFromPct(seg.pct)]+=seg.min; });
  return out;
}
function renderWeekIntensity(mon){
  const el=document.getElementById('weekIntensity'); if(!el) return;
  if(mode!=='coach'){ el.hidden=true; return; }
  const Z=['Z1','Z2','Z3','Z4','Z5'];
  const plan={Z1:0,Z2:0,Z3:0,Z4:0,Z5:0}, real={Z1:0,Z2:0,Z3:0,Z4:0,Z5:0};
  let planMin=0, realMin=0, planTss=0, realTss=0;
  let rpeSum=0, rpeExpSum=0, rpeN=0;
  const EXP_RPE={1:2,2:3.5,3:5.5,4:7.5,5:9}; // RPE « normal » attendu par zone dominante
  for(let i=0;i<7;i++){
    (planning[iso(addDays(mon,i))]||[]).forEach(s=>{
      const zm=sessionZoneMinutes(s);
      Z.forEach(z=>{ plan[z]+=zm[z]; if(s.done) real[z]+=zm[z]; });
      planMin+=s.dur||0; planTss+=s.tss||0;
      if(s.done){
        realMin+=s.dur||0; realTss+=s.tss||0;
        if(s.rpe){
          const m=String(s.zone||'').match(/Z(\d)/);
          rpeSum+=s.rpe; rpeExpSum+=EXP_RPE[m?+m[1]:3]||5.5; rpeN++;
        }
      }
    });
  }
  if(!planMin){ el.hidden=true; return; }
  el.hidden=false;
  const maxMin=Math.max(planMin, realMin, 1);
  const bar=dist=> Z.map(z=> dist[z]>0.5?`<i style="width:${(dist[z]/maxMin*100).toFixed(2)}%;background:${ZONE_COLORS[z]}" title="${z} · ${fmtDur(Math.round(dist[z]))}"></i>`:'').join('');
  let alert='';
  if(rpeN>=2){
    const d=(rpeSum-rpeExpSum)/rpeN, avg=(rpeSum/rpeN).toFixed(1);
    if(d>=1.5) alert=`<div class="wk-alert hard"><i class="ic ic-alert-triangle"></i> ${tr('weekInt.alertHard', {avg})}</div>`;
    else if(d<=-1.5) alert=`<div class="wk-alert easy"><i class="ic ic-check"></i> ${tr('weekInt.alertEasy', {avg})}</div>`;
  }
  el.innerHTML=`
    <div class="wk-int-head">${tr('weekInt.title')} <span>${tr('weekInt.subtitle')}</span></div>
    <div class="wk-row"><span class="wk-lbl">${tr('weekInt.planned')}</span><div class="wk-bar">${bar(plan)}</div><span class="wk-tot">${fmtDur(Math.round(planMin))} · ${planTss} TSS</span></div>
    <div class="wk-row"><span class="wk-lbl">${tr('weekInt.done')}</span><div class="wk-bar">${realMin?bar(real):''}</div><span class="wk-tot">${realMin?`${fmtDur(Math.round(realMin))} · ${realTss} TSS (${planTss?Math.round(realTss/planTss*100):0}%)`:'—'}</span></div>
    <div class="wk-legend">${Z.map(z=>`<span><i style="background:${ZONE_COLORS[z]}"></i>${z}</span>`).join('')}</div>
    ${alert}${intensityModelHTML(mon)}`;
  wireIntensityModel(mon);
}
/* ============================================================
   RÉPARTITION SUR 4 SEMAINES vs MODÈLE (12/11/2026, demande Rowan)
   Temps passé en intensité basse (Z1-Z2), modérée (Z3) et haute (Z4-Z5) sur les
   4 dernières semaines jusqu'à celle affichée, comparé au modèle choisi par le
   coach : polarisé 80/20, pyramidal ou orienté seuil. Calculé ligne par ligne
   (échauffements et récupérations comptent en basse intensité), sur le PRÉVU.
   ============================================================ */
const INT_MODELS={
  polar:{ get l(){return tr('intModel.polar')}, t:[80,5,15] },
  pyramid:{ get l(){return tr('intModel.pyramid')}, t:[75,17,8] },
  threshold:{ get l(){return tr('intModel.threshold')}, t:[65,25,10] }
};
function intModelKey(){ let k='polar'; try{ k=localStorage.getItem('sil_int_model')||k; }catch(e){} return INT_MODELS[k]?k:'polar'; }
function intensityModelHTML(mon){
  const tot=[0,0,0]; let done=[0,0,0];
  for(let i=-21;i<7;i++){
    (planning[iso(addDays(mon,i))]||[]).forEach(s=>{
      const zm=sessionZoneMinutes(s), v=[zm.Z1+zm.Z2, zm.Z3, zm.Z4+zm.Z5];
      v.forEach((x,k)=>{ tot[k]+=x; if(s.done) done[k]+=x; });
    });
  }
  const sum=tot[0]+tot[1]+tot[2]; if(sum<30) return '';
  const pct=tot.map(x=>Math.round(x/sum*100)), key=intModelKey(), M=INT_MODELS[key], tgt=M.t;
  const COL=['var(--good)','var(--bike)','var(--run)'], LAB=[tr('intModel.low'),tr('intModel.mid'),tr('intModel.high')];
  // écart principal : plus de 7 points sur une famille
  const gaps=pct.map((p,k)=>p-tgt[k]); let k=0; gaps.forEach((g,i)=>{ if(Math.abs(g)>Math.abs(gaps[k])) k=i; });
  const verdict = Math.abs(gaps[k])<=7 ? `<span class="im-ok"><i class="ic ic-check"></i> ${tr('intModel.ok', {model:M.l})}</span>`
    : `<span class="im-warn"><i class="ic ic-alert-triangle"></i> ${tr(gaps[k]>0?'intModel.tooMuch':'intModel.tooLittle', {zone:LAB[k], p:pct[k], t:tgt[k]})}${k===1&&gaps[k]>0&&key==='polar'?' '+tr('intModel.greyZone'):''}</span>`;
  return `<div class="im">
    <div class="wk-int-head">${tr('intModel.title')} <span>${tr('intModel.sub')}</span>
      <select class="im-sel" aria-label="${tr('intModel.choose')}">${Object.entries(INT_MODELS).map(([k2,m])=>`<option value="${k2}"${k2===key?' selected':''}>${m.l}</option>`).join('')}</select></div>
    <div class="im-row"><span class="wk-lbl">${tr('intModel.planned')}</span><div class="wk-bar">${pct.map((p,i)=>p?`<i style="width:${p}%;background:${COL[i]}" title="${LAB[i]} · ${p} %"></i>`:'').join('')}</div><span class="wk-tot">${pct.join(' / ')}</span></div>
    <div class="im-row"><span class="wk-lbl">${tr('intModel.target')}</span><div class="wk-bar">${tgt.map((p,i)=>`<i style="width:${p}%;background:${COL[i]};opacity:.45" title="${LAB[i]} · ${p} %"></i>`).join('')}</div><span class="wk-tot">${tgt.join(' / ')}</span></div>
    <div class="wk-legend">${LAB.map((l,i)=>`<span><i style="background:${COL[i]}"></i>${l}</span>`).join('')}</div>
    <div class="im-verdict">${verdict}</div></div>`;
}
function wireIntensityModel(mon){
  const sel=document.querySelector('#weekIntensity .im-sel'); if(!sel) return;
  sel.onchange=()=>{ try{ localStorage.setItem('sil_int_model', sel.value); }catch(e){} renderWeekIntensity(mon); };
}

/* ============================================================
   DEUX SYSTÈMES DE SÉANCES : CLUB et COACH PERSO (17/11/2026)
   ------------------------------------------------------------
   Une séance est « du club » si elle a été programmée depuis le club
   (club_id, 0101) ou vient d'un créneau ; « autonomie » si l'athlète se
   l'est posée ; sinon « coach perso ». Chacun garde son système :
   - le staff qui ouvre un adhérent DEPUIS le club (PLAN_CTX club) ne voit
     que les séances du club, sauf athlètes cochés dans « Voir les séances
     perso » — et celles-ci sont en lecture seule ;
   - le coach perso voit les séances du club en lecture seule (étiquette Club).
   La base applique la même règle (RLS 0101) : l'écran ne fait que suivre.
   ============================================================ */
let PLAN_CTX = { kind:'coach', clubId:null, athleteId:null };
window.__pf_planCtx = ()=> PLAN_CTX;
function sessionOrigin(s){
  if(!s || !window.PF?.user) return null;
  if(s.clubId || s.fromCreneau) return 'club';
  if(s.createdBy && s.athleteId && s.createdBy===s.athleteId) return 'self';
  return s.createdBy ? 'coach' : null;
}
function sessionForeign(s){
  if(mode!=='coach') return false;
  const o = sessionOrigin(s); if(!o) return false;
  return PLAN_CTX.kind==='club' ? o!=='club' : o==='club';
}
function visibleSessions(list){
  if(mode!=='coach' || PLAN_CTX.kind!=='club' || !window.PF?.user) return list;
  const m = CLUB_ATHLETES.find(a=>a.athleteUid===PLAN_CTX.athleteId);
  const showPerso = !!(m && clubPersoShown().has(m.id));
  return list.filter(s=> sessionOrigin(s)!=='self' && sessionOrigin(s)!=='coach' || showPerso);
}
function originBadge(s){
  const o = sessionOrigin(s); if(!o) return '';
  const k = {club:'origin.club', coach:'origin.coach', self:'origin.self'}[o];
  return `<span class="origin-tag o-${o}">${tr(k)}</span>`;
}
function sessionCard(s, dateKey){
  const D = DISC[s.disc];
  const foreign = sessionForeign(s);
  const vid = (mode==='athlete') ? videoForSession(s) : null;
  const el = document.createElement('div');
  el.className = 'session'+(s.done?' done':'')+(vid?' has-video':'')+(foreign?' foreign':'');
  el.dataset.disc = s.disc;
  if(vid) el.dataset.video = vid.id;
  el.style.setProperty('--c', D.color);
  el.draggable = (mode==='coach') && !foreign;
  el.innerHTML = `
    ${originBadge(s)}
    <div class="t">${s.title}</div>
    <div class="m"><span>${fmtDur(s.dur)}</span>${s.dist?`<span>${s.dist} km</span>`:''}<span>${s.tss} TSS</span><span>${s.zone}</span>${s.done&&s.rpe?`<span class="rpe-chip" style="color:${rpeColor(s.rpe)}">RPE ${s.rpe}</span>`:''}${s.done&&s.rpeMuscle?`<span class="mus-chip" style="color:${rpeColor(s.rpeMuscle)}" title="${tr('session.muscleEffort')}"><i class="ic ic-dumbbell" style="width:10px;height:10px;vertical-align:-1px"></i>${s.rpeMuscle}</span>`:''}</div>
    ${sessionProfileHTML(s)}
    ${s.linkedAct?`<div class="real-tag"><i class="ic ic-check"></i> ${tr('week.realised')} · ${realisedSrcLabel(s.linkedAct.src)}${s.linkedAct.dur?' · '+fmtDur(s.linkedAct.dur):''}${s.linkedAct.avgHr?' · '+s.linkedAct.avgHr+' bpm':''}</div>`:''}
    ${vid?`<span class="video-chip">${vid.title}</span>`:''}
    ${s.done?'<span class="done-chip"><i class="ic ic-check"></i></span>':''}
    ${mode==='coach'&&!foreign?`<button class="note-btn ${s.coachNote?'has-note':''}" aria-label="${tr('session.noteForAthlete')}" title="${s.coachNote?dispoSafe(s.coachNote):tr('session.addNoteForAthlete')}"><i class="ic ic-message-circle"></i></button>`:''}
    ${mode==='coach'&&!foreign?`<button class="del" aria-label="${tr('common.delete')}"><i class="ic ic-x"></i></button>`:''}
    ${mode==='athlete'?`<button class="check-btn">${s.done?'<i class="ic ic-check"></i> '+tr('session.done'):tr('session.markDone')}</button>`:''}
  `;
  el.addEventListener('dragstart', e=>{
    if(mode!=='coach' || foreign) return;
    el.classList.add('dragging');
    e.dataTransfer.setData('text/plain', JSON.stringify({type:'move', id:s.id, from:dateKey}));
  });
  el.addEventListener('dragend', ()=> el.classList.remove('dragging'));
  el.addEventListener('click', e=>{
    if(e.target.closest('.note-btn')){
      openMiniPrompt({title:tr('session.notePrompt'), value:s.coachNote||'', textarea:true, onSave:(next)=>{
        if(next!=null){
          s.coachNote = next.trim() || null;
          if(window.PF?.user && s.id){ PF.setCoachNote(s.id, s.coachNote).catch(err=>console.warn('[PF] setCoachNote', err)); }
          render();
        }
      }});
      return;
    }
    if(e.target.closest('.del')){
      if(window.PF?.user && s.id){ PF.deleteScheduled(s.id).catch(err=>console.warn('[PF] deleteScheduled', err)); }
      planning[dateKey] = planning[dateKey].filter(x=>x.id!==s.id); render(); return;
    }
    if(e.target.closest('.check-btn')){
      if(s.autoDone){ openRpeModal(s); return; }
      if(s.done){
        s.done=false; delete s.rpe; delete s.note;
        if(window.PF?.user && s.id){ PF.markSessionDone(s.id, { done:false, rpe:null }).catch(e=>console.warn('[PF] markSessionDone', e)); }
        render();
      }
      else openRpeModal(s);
      return;
    }
    if(e.target.closest('.video-chip') && vid){ openVideo(vid); return; }
    // COACH sur une séance FAITE : la vraie fenêtre d'analyse (laps, courbes,
    // meilleurs efforts...). Séance pas encore faite : rien à analyser, on
    // ouvre le menu d'actions (modifier / bibliothèque / autre athlète /
    // supprimer) — cliquer une séance prévue ne faisait jusqu'ici RIEN de
    // ce que le coach en attend (retour Rowan 28/09/2026).
    // ATHLÈTE : garde la fiche séance (détails, nutrition, mark-done).
    // séance de l'AUTRE système (club ↔ coach perso) : consultation seulement, jamais d'actions
    if(mode==='coach'){ if(s.done) openSessionAnalysis(s, dateKey); else if(foreign) openModal(s, dateKey); else openSessionActions(s, dateKey); }
    else openModal(s, dateKey);
  });
  return el;
}
/* Envoi réel d'UNE séance vers la montre connectée de l'athlète concerné
   (29/09/2026 — COROS seulement pour l'instant). Utilisable côté coach
   (pousse vers la montre DE L'ATHLÈTE affiché, pas celle du coach) ou côté
   athlète (sa propre montre) — le serveur résout qui est le destinataire
   réel via scheduled_sessions.athlete_id, pas via qui a cliqué.
   08/10/2026 : si le push échoue, on retombe automatiquement sur l'export
   .tcx (PFExport) plutôt que de juste afficher une erreur — c'est le cas
   Garmin/Polar qui n'ont pas d'écriture self-service. */
/* Message clair selon le code renvoyé par push-session-to-watch. */
function watchErrMsg(e){
  const c = e && e.code;
  const known = ['no_coros','polar_unsupported','past_date','unsupported_sport','empty_session','coros_auth','coros_rejected'];
  if(known.includes(c)) return tr('watch.err.'+c, {detail: String(e.detail||'').slice(0,120)});
  return tr('watch.sendFailed', {reason: String(e?.message||e).slice(0,120)});
}
function watchSentDate(e){
  try{ return fmtDayFull.format(new Date(e.pushedAt)); }catch(_){ return ''; }
}
/* Anti-doublon (08/11/2026) : COROS crée une nouvelle séance à chaque envoi.
   Déjà envoyée → on demande avant de renvoyer ; si elle a été modifiée
   depuis, on prévient que l'ancienne version reste sur la montre. */
function pushSingleSessionToWatch(s, dateKey, force=false){
  if(!window.PF?.user){ toast(tr('watch.needAccount')); return; }
  if(!s.id){ toast(tr('watch.needSavedFirst')); return; }
  toast(tr('watch.sending'));
  PF.pushSessionToWatch(s.id, dateKey, {force}).then(()=>{
    toast(tr('watch.sent'));
  }).catch(e=>{
    if(e?.code==='already_sent' && !force){
      const msg = tr(e.changed ? 'watch.resendChangedConfirm' : 'watch.resendConfirm', {date: watchSentDate(e)});
      if(confirm(msg)) pushSingleSessionToWatch(s, dateKey, true);
      return;
    }
    console.warn('[PF] pushSessionToWatch', e);
    toast(watchErrMsg(e), 'error');
  });
}
/* Déplace une séance vers une autre date — même logique que le drop du
   drag&drop (persistance PF.moveScheduled), réutilisée ici pour un accès
   explicite au clic. No-op si la date choisie est la même. */
function moveSessionToDate(s, fromKey, toKey){
  if(!toKey || toKey===fromKey) return;
  const from = planning[fromKey]||[];
  const idx = from.findIndex(x=>x.id===s.id);
  if(idx>-1) from.splice(idx,1);
  (planning[toKey] ||= []).push(s);
  if(window.PF?.user && s.id){
    PF.moveScheduled(s.id, toKey).catch(err=> console.warn('[PF] moveScheduled échoué :', err));
  }
  render();
  toast(tr('toast.seanceDeplacee', {date: fmtDayFull.format(new Date(toKey+'T00:00:00'))}) || `Séance déplacée au ${toKey}`);
}
function openMoveDatePicker(s, dateKey){
  openMiniPrompt({
    title: tr('builder.moveSession') || 'Déplacer la séance',
    label: tr('builder.moveSessionLabel') || 'Nouvelle date',
    value: dateKey, inputType: 'date',
    onSave: (v)=>{ if(v) moveSessionToDate(s, dateKey, v); },
  });
}
/* Menu d'actions sur une séance PRÉVUE (pas encore faite), coach uniquement :
   modifier / ranger en bibliothèque / programmer pour un autre athlète ou
   groupe / déplacer / supprimer. Avant ça, cliquer une séance prévue
   n'ouvrait rien d'exploitable côté coach (revealAnalysis() sur une séance
   vide). */
function openSessionActions(s, dateKey){
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML = `<div class="adh-modal" role="dialog" aria-label="Actions sur la séance" style="max-width:400px">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>${dispoSafe(s.title||'')}</h3>
    <p class="adh-sub">${fmtDur(s.dur)} · ${s.tss} TSS · ${s.zone||''}</p>
    ${sessionProfileHTML(s) ? `<div class="sa-profile">${sessionProfileHTML(s)}</div>` : ''}
    <div class="addath-choices">
      <button class="addath-choice" data-act="view" type="button"><i class="ic ic-chart"></i> <span class="addath-t">Voir la séance (graphique et détail)</span></button>
      <button class="addath-choice" data-act="edit" type="button"><i class="ic ic-edit"></i> <span class="addath-t">${tr('builder.editSession')}</span></button>
      <button class="addath-choice" data-act="move" type="button"><i class="ic ic-calendar"></i> <span class="addath-t">${tr('builder.moveSession') || 'Déplacer la séance'}</span></button>
      <button class="addath-choice" data-act="lib" type="button"><i class="ic ic-book"></i> <span class="addath-t">Enregistrer dans la bibliothèque</span></button>
      <button class="addath-choice" data-act="assign" type="button"><i class="ic ic-users"></i> <span class="addath-t">Programmer pour un autre athlète</span></button>
      <button class="addath-choice" data-act="watch" type="button"><i class="ic ic-send"></i> <span class="addath-t">${tr('watch.sendToWatch')}</span></button>
      <button class="addath-choice" data-act="fit" type="button"><i class="ic ic-download"></i> <span class="addath-t">${tr('fit.btn')}</span></button>
      <button class="addath-choice" data-act="del" type="button" style="color:var(--danger,#e5484d)"><i class="ic ic-x"></i> <span class="addath-t">Supprimer la séance prévue</span></button>
    </div>
  </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click', e=>{ if(e.target===el) close(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
  el.querySelector('[data-act="edit"]').onclick=()=>{ close(); openBuilder(dateKey, s); };
  el.querySelector('[data-act="view"]').onclick=()=>{ close(); openModal(s, dateKey); };
  el.querySelector('[data-act="move"]').onclick=()=>{ close(); openMoveDatePicker(s, dateKey); };
  el.querySelector('[data-act="lib"]').onclick=()=>{
    saveSessionToLibrary(s); close();
    toast(tr('toast.seanceRangeeEnBibliotheque'));
  };
  el.querySelector('[data-act="assign"]').onclick=()=>{ close(); openAssign('session', s); };
  el.querySelector('[data-act="watch"]').onclick=()=>{ close(); pushSingleSessionToWatch(s, dateKey); };
  el.querySelector('[data-act="fit"]').onclick=()=>{ close(); downloadGarminFit(s); };
  el.querySelector('[data-act="del"]').onclick=()=>{
    if(window.PF?.user && s.id){ PF.deleteScheduled(s.id).catch(err=>console.warn('[PF] deleteScheduled', err)); }
    planning[dateKey] = (planning[dateKey]||[]).filter(x=>x.id!==s.id);
    close(); render();
  };
}
/* Ouvre l'analyse (repliée par défaut, sous le calendrier, mode coach
   uniquement — côté athlète cette même analyse vit dans l'onglet Forme &
   courses / Statistiques) et l'amène à l'écran. Déclenchée au clic sur une
   séance à analyser. */
function revealAnalysis(){
  document.body.setAttribute('data-analysis','open');
  const ap=document.getElementById('readyhub');
  if(ap) setTimeout(()=>{ try{ ap.scrollIntoView({behavior:'smooth',block:'start'}); }catch(e){} }, 80);
}
(function wireAnalysisClose(){
  const b=document.getElementById('analysisCollapseBtn'); if(!b) return;
  b.onclick=()=>{ document.body.removeAttribute('data-analysis');
    const cal=document.querySelector('.calendar'); if(cal){ try{ cal.scrollIntoView({behavior:'smooth',block:'center'}); }catch(e){} } };
})();
/* Carte "réalisé" : une activité importée (Strava/Coros/…) posée sur le jour
   où elle a eu lieu. Pas d'édition (pas de drag, pas de suppression) — un clic
   ouvre l'analyse détaillée seconde-par-seconde. */
function realisedSrcLabel(s){
  return s==='coros'?'Coros':s==='garmin'?'Garmin':s==='polar'?'Polar':s==='upload'?tr('sync.imported'):'Strava';
}
function realisedCard(act){
  const D = DISC[act.disc] || {color:'var(--muted)'};
  const el = document.createElement('div');
  el.className = 'session real';
  el.dataset.disc = act.disc||'';
  el.style.setProperty('--c', D.color);
  const bits = [];
  if(act.dur) bits.push(fmtDur(act.dur));
  if(act.dist) bits.push(`${act.dist} km`);
  if(act.avgHr) bits.push(`${act.avgHr} bpm`);
  if(act.avgPower) bits.push(`${act.avgPower} W`);
  if(act.elev) bits.push(`${act.elev} m D+`);
  el.innerHTML = `
    <div class="real-tag"><i class="ic ic-check"></i> ${tr('week.realised')} · ${realisedSrcLabel(act.src)}</div>
    <div class="t">${dispoSafe(act.name)||tr('sync.activity')}</div>
    <div class="m">${bits.map(b=>`<span>${dispoSafe(b)}</span>`).join('')}</div>`;
  el.addEventListener('click', ()=>{
    if(typeof openStravaAnalysis==='function') openStravaAnalysis(act);
  });
  return el;
}

/* ---- RPE ---- */
function rpeColor(n){
  // Variantes assombries en thème clair (audit a11y 04/08/2026) : les couleurs
  // vives d'origine, pensées pour le fond sombre, tombaient à 1.5-2.9:1 de
  // contraste utilisées comme texte sur fond clair — toutes remontées à 4.5:1+
  // en conservant la teinte (même logique que --accent assombri le 03/08).
  // Rouge thème sombre rééclairci (audit a11y suite, même jour) : #FF5470
  // passait bien seul, mais retombait à 4.25:1 une fois recomposé avec
  // l'opacity:.85 de .session.done — #FF6C84 remonte à 4.84:1 dans ce cas,
  // sans impact ailleurs (contexte pleine opacité, déjà large marge).
  const light = document.body.classList.contains('light');
  if(n<=3) return light ? '#0d6946' : '#39E6A3';
  if(n<=6) return light ? '#006176' : '#2FD9FF';
  if(n<=8) return light ? '#7a4900' : '#FFB13D';
  return light ? '#c40020' : '#FF6C84';
}
function openRpeModal(s){
  const D = DISC[s.disc];
  let rpe = null, rpeMuscle = null;
  modal.style.setProperty('--c', D.color);
  modal.innerHTML = `
    <button class="close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <span class="badge">${discIcon(D)} ${D.label}</span>
    <h3>${tr('rpe.wellDone')}</h3>
    <p class="desc">${tr('rpe.feelingHelps')}</p>
    <div class="rpe-lbl"><i class="ic ic-zap"></i> ${tr('rpe.cardioEffort')}</div>
    <div class="rpe-grid" id="rpeCardio">${Array.from({length:10},(_,i)=>`<button data-r="${i+1}" style="--rc:${rpeColor(i+1)}">${i+1}</button>`).join('')}</div>
    <div class="rpe-scale"><span>${tr('rpe.veryEasy')}</span><span>${tr('rpe.allOut')}</span></div>
    <div class="rpe-lbl" style="margin-top:14px"><i class="ic ic-dumbbell"></i> ${tr('rpe.muscleEffort')} <span class="rpe-opt">${tr('rpe.optional')}</span></div>
    <div class="rpe-grid" id="rpeMuscle">${Array.from({length:10},(_,i)=>`<button data-m="${i+1}" style="--rc:${rpeColor(i+1)}">${i+1}</button>`).join('')}</div>
    <div class="rpe-scale"><span>${tr('rpe.freshLegs')}</span><span>${tr('rpe.destroyedLegs')}</span></div>
    <textarea class="rpe-note" placeholder="${tr('rpe.notePlaceholder')}"></textarea>
    <button class="btn" id="rpeSave" disabled style="opacity:.5">${tr('rpe.validateSession')} <i class="ic ic-check"></i></button>`;
  overlay.classList.add('open');
  const save = modal.querySelector('#rpeSave');
  modal.querySelectorAll('#rpeCardio button').forEach(b=>{
    b.onclick = ()=>{
      modal.querySelectorAll('#rpeCardio button').forEach(x=>x.classList.remove('sel'));
      b.classList.add('sel'); rpe = +b.dataset.r;
      save.disabled=false; save.style.opacity=1;
    };
  });
  modal.querySelectorAll('#rpeMuscle button').forEach(b=>{
    b.onclick = ()=>{
      modal.querySelectorAll('#rpeMuscle button').forEach(x=>x.classList.remove('sel'));
      b.classList.add('sel'); rpeMuscle = +b.dataset.m;
    };
  });
  save.onclick = ()=>{
    if(!rpe) return;
    s.done = true; s.autoDone = false; s.rpe = rpe;
    if(rpeMuscle) s.rpeMuscle = rpeMuscle;
    const note = modal.querySelector('.rpe-note').value.trim();
    if(note) s.note = note;
    // Persistance backend (si connecté) — non bloquant.
    if(window.PF?.user && s.id){
      PF.markSessionDone(s.id, { done:true, rpe, rpeMuscle })
        .catch(e=> console.warn('[PF] markSessionDone échoué :', e));
    }
    closeModal(); render();
    // — attribution intelligente du matériel (course à pied) —
    if(s.disc==='run' && typeof recommendShoe==='function'){
      // paire choisie par le coach pour cette séance en priorité
      const picked = s.shoeId ? GEAR.find(g=>g.id===s.shoeId) : null;
      const rec = picked ? {shoe:picked} : recommendShoe(s);
      if(rec && rec.shoe){
        const dist = Math.round((s.km || (s.dur||60)/60*11) * 10)/10;
        addGearKm(rec.shoe, dist);
        setTimeout(()=> toast(tr('rpe.kmAssigned', {dist, name:rec.shoe.name, km:rec.shoe.km, max:rec.shoe.max})), 900);
      }
    }
  };
  modal.querySelector('.close').onclick = closeModal;
}

/* ---- modal ---- */
const overlay = document.getElementById('overlay');
const modal = document.getElementById('modal');
/* ============================================================
   ÉDITEUR DE ZONES DE TRAVAIL — coach (#5 retour coach)
   Le coach ouvre l'éditeur pour l'athlète suivi, redéfinit ses zones
   par modèle (nom + borne haute %). Enregistre par athlète.
   ============================================================ */
let ZED = null;   // brouillon d'édition { aid, name, models:{key:[[nom,lo,hi],...]} }

function editableZoneModels(){
  const out=[];
  for(const [k,m] of Object.entries(INTENSITY_MODELS)){
    if(m.invert) continue;                    // allure (seuilRun/css) : zones standard pour l'instant
    let hasRef=false; try{ hasRef=!!m.ref(); }catch(e){}
    if(hasRef || k==='ftp' || k==='vma' || k==='fc') out.push(k);
  }
  return out.length ? out : ['ftp','vma','fc'];
}
/* renormalise les bornes : lo = hi précédent, hi croissant, borné 0..150 */
function zedNormalize(zones){
  let prev=0;
  zones.forEach((z,i)=>{
    z[1]=prev;
    z[2]=Math.max(prev+1, Math.min(150, +z[2]||prev+1));
    if(i===zones.length-1) z[2]=Math.max(z[2],120);
    prev=z[2];
  });
  return zones;
}
function zedModelHTML(key){
  const m=INTENSITY_MODELS[key];
  const zones=ZED.models[key];
  const isCustom = hasCustomZones(key, ZED.aid);
  const total=zones.length, span=zones[total-1][2]||120;
  const bar = zones.map((z,i)=>`<i style="width:${((z[2]-z[1])/span*100).toFixed(1)}%;background:${zoneColorAt(i,total)}"></i>`).join('');
  const rows = zones.map((z,i)=>`
    <div class="zed-row" data-i="${i}">
      <span class="zed-dot" style="background:${zoneColorAt(i,total)}"></span>
      <input class="zed-name" value="${dispoSafe(z[0])}" data-zf="name" aria-label="${tr('zoneEd.zoneName')}">
      <span class="zed-lo">${tr('zoneEd.from')} ${z[1]}%</span>
      <span class="zed-hiwrap">→ <input class="zed-hi" type="number" min="1" max="150" value="${z[2]}" data-zf="hi" aria-label="${tr('zoneEd.upperBound')}"><span>%</span></span>
      <button class="zed-drow" data-zdel="${i}" aria-label="${tr('zoneEd.deleteZone')}" ${total<=1?'disabled style=opacity:.3':''}><i class="ic ic-x"></i></button>
    </div>`).join('');
  return `<div class="zed-model" data-model="${key}">
    <div class="zed-mhead">
      <span class="zed-mname">${m.label}</span>
      <span class="zed-mtag ${isCustom?'custom':''}">${isCustom?tr('zoneEd.custom'):tr('zoneEd.standard')}</span>
      <button class="zed-reset" data-zreset="${key}">${tr('zoneEd.reset')}</button>
    </div>
    <div class="zed-bar">${bar}</div>
    ${rows}
    <button class="zed-add" data-zadd="${key}">+ ${tr('zoneEd.addZone')}</button>
  </div>`;
}
function zedRenderModel(key, root){
  const sec=root.querySelector(`.zed-model[data-model="${key}"]`);
  if(sec) sec.outerHTML = zedModelHTML(key);
  zedWireModel(key, root);
}
function zedWireModel(key, root){
  const sec=root.querySelector(`.zed-model[data-model="${key}"]`);
  if(!sec) return;
  const zones=ZED.models[key];
  sec.querySelectorAll('.zed-name').forEach((inp,i)=> inp.addEventListener('input', ()=>{ zones[i][0]=inp.value; }));
  sec.querySelectorAll('.zed-hi').forEach((inp,i)=> inp.addEventListener('change', ()=>{
    zones[i][2]=+inp.value; zedNormalize(zones); zedRenderModel(key, root);
  }));
  sec.querySelectorAll('[data-zdel]').forEach(b=> b.onclick=()=>{
    if(zones.length<=1) return; zones.splice(+b.dataset.zdel,1); zedNormalize(zones); zedRenderModel(key, root);
  });
  sec.querySelector('[data-zadd]').onclick=()=>{
    const last=zones[zones.length-1];
    zones.push([tr('zoneEd.newZone'), last[2], Math.min(150,last[2]+10)]); zedNormalize(zones); zedRenderModel(key, root);
  };
  sec.querySelector('[data-zreset]').onclick=()=>{
    ZED.models[key]=JSON.parse(JSON.stringify(INTENSITY_MODELS[key].zones));
    delete (CUSTOM_ZONES[ZED.aid]||{})[key];
    zedRenderModel(key, root);
  };
}
/* toutes les références utilisables pour une zone perso (« tout ce qui existe ») */
const ZONE_REFS = [
  ['ftp','% FTP · '+tr('disc.bike')], ['pma','% '+tr('refs.map')+' · '+tr('disc.bike')], ['cpBike','% '+tr('zoneEd.criticalPower')+' · '+tr('disc.bike')],
  ['vma','% '+tr('refs.vVo2max')+' · '+tr('disc.run')], ['cv','% '+tr('zoneEd.criticalSpeed')+' · '+tr('disc.run')], ['seuilRun','% '+tr('zoneEd.thresholdPace')+' · '+tr('disc.run')],
  ['css','% CSS · '+tr('disc.swim')], ['fc','% '+tr('refs.maxHr')]
];
function customZones(aid){ aid=aid||zoneAthleteId(); return (CUSTOM_ZONES[aid] && CUSTOM_ZONES[aid]._custom) || []; }
/* aperçu de cible pour une zone perso (ex. "230 → 260 W") */
function zcTargetHint(ref, lo, hi){
  try{ const a=computeTarget(ref,lo), b=computeTarget(ref,hi); if(!a||!b) return '';
    const unit=(b.match(/[^0-9.,\s]+.*$/)||[''])[0]; const bn=b.replace(/\s*[^0-9.,].*$/,'');
    return `${a.replace(/\s*[^0-9.,].*$/,'')} → ${b}`; }catch(e){ return ''; }
}
function zcRowHTML(z,i){
  return `<div class="zc-row" data-i="${i}">
    <span class="zc-dot" style="background:${zoneColorAt(i, Math.max(1,ZED.custom.length))}"></span>
    <input class="zc-name" value="${dispoSafe(z.name)}" data-zc="name" placeholder="${tr('zoneEd.zoneName')}">
    <select data-zc="ref">${ZONE_REFS.map(([k,l])=>`<option value="${k}" ${k===z.ref?'selected':''}>${l}</option>`).join('')}</select>
    <span class="zc-range">${tr('zoneEd.from')} <input type="number" min="0" max="200" value="${z.lo}" data-zc="lo"> ${tr('zoneEd.to')} <input type="number" min="0" max="200" value="${z.hi}" data-zc="hi"> %</span>
    <button class="zed-drow" data-zcdel="${i}" aria-label="${tr('common.delete')}"><i class="ic ic-x"></i></button>
    <div class="zc-tgt">${zcTargetHint(z.ref,z.lo,z.hi)}</div>
  </div>`;
}
function zedRenderCustom(root){
  root.innerHTML = `<p class="zed-note">${tr('zoneEd.customNote')}</p>`
    + (ZED.custom.length ? ZED.custom.map(zcRowHTML).join('') : `<div class="zc-empty">${tr('zoneEd.noCustomZone')}</div>`)
    + `<button class="zed-add" id="zcAdd">+ ${tr('zoneEd.addCustomZone')}</button>`;
  zedWireCustom(root);
}
function zedWireCustom(root){
  root.querySelectorAll('.zc-row').forEach(rowEl=>{
    const i=+rowEl.dataset.i; const z=ZED.custom[i];
    rowEl.querySelectorAll('[data-zc]').forEach(inp=>{
      const f=inp.dataset.zc;
      inp.addEventListener(f==='ref'?'change':'input', ()=>{
        if(f==='name') z.name=inp.value;
        else if(f==='ref'){ z.ref=inp.value; const tgt=rowEl.querySelector('.zc-tgt'); if(tgt) tgt.textContent=zcTargetHint(z.ref,z.lo,z.hi); }
        else { z[f]=Math.max(0,Math.min(200,+inp.value||0)); const tgt=rowEl.querySelector('.zc-tgt'); if(tgt) tgt.textContent=zcTargetHint(z.ref,z.lo,z.hi); }
      });
    });
    rowEl.querySelector('[data-zcdel]').onclick=()=>{ ZED.custom.splice(i,1); zedRenderCustom(root); };
  });
  const add=root.querySelector('#zcAdd');
  if(add) add.onclick=()=>{ ZED.custom.push({name:tr('zoneEd.newZone'), ref:'ftp', lo:88, hi:95}); zedRenderCustom(root); };
}

function openZoneEditor(){
  const aid=zoneAthleteId();
  const name=(typeof ROSTER!=='undefined' && ROSTER[selectedAthleteIdx] && ROSTER[selectedAthleteIdx].name)
    || (typeof ATHLETE_NAME!=='undefined'?ATHLETE_NAME:tr('zoneEd.thisAthlete'));
  const models=editableZoneModels();
  ZED={ aid, name, models:{}, custom: JSON.parse(JSON.stringify(customZones(aid))) };
  models.forEach(k=> ZED.models[k]=JSON.parse(JSON.stringify(zonesFor(k, aid))));
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML=`<div class="adh-modal zed-modal" role="dialog" aria-label="${tr('zoneEd.workZones')}">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>${tr('zoneEd.workZones')} · ${dispoSafe(name)}</h3>
    <p class="adh-sub">${tr('zoneEd.subtitle')}</p>
    <div class="zed-tabs">
      <button class="zed-tab on" data-ztab="ref">${tr('zoneEd.byReference')}</button>
      <button class="zed-tab" data-ztab="custom">${tr('zoneEd.customZones')}</button>
    </div>
    <div class="zed-panel" id="zedPanelRef">
      <div id="zedModels">${models.map(zedModelHTML).join('')}</div>
      <p class="zed-note">${tr('zoneEd.lowBoundNote')}</p>
    </div>
    <div class="zed-panel" id="zedPanelCustom" hidden></div>
    <button class="btn asg-go" id="zedSave" style="margin-top:16px">${tr('zoneEd.saveZones')}</button>
  </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const root=el.querySelector('#zedModels');
  models.forEach(k=> zedWireModel(k, root));
  const customRoot=el.querySelector('#zedPanelCustom');
  zedRenderCustom(customRoot);
  el.querySelectorAll('.zed-tab').forEach(tab=> tab.onclick=()=>{
    el.querySelectorAll('.zed-tab').forEach(t=>t.classList.toggle('on', t===tab));
    el.querySelector('#zedPanelRef').hidden = tab.dataset.ztab!=='ref';
    el.querySelector('#zedPanelCustom').hidden = tab.dataset.ztab!=='custom';
  });
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click', e=>{ if(e.target===el) close(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
  el.querySelector('#zedSave').onclick=()=>{
    CUSTOM_ZONES[aid] = CUSTOM_ZONES[aid] || {};
    models.forEach(k=>{
      const z=zedNormalize(ZED.models[k]);
      // identique au défaut → on ne stocke rien (reste "standard")
      const def=JSON.stringify(INTENSITY_MODELS[k].zones);
      if(JSON.stringify(z)===def) delete CUSTOM_ZONES[aid][k];
      else CUSTOM_ZONES[aid][k]=z;
    });
    // zones perso libres : nettoyées (nom + bornes cohérentes) puis stockées
    const clean = ZED.custom.map(z=>({ name:(z.name||tr('zoneEd.zone')).trim()||tr('zoneEd.zone'), ref:z.ref||'ftp',
      lo:Math.max(0,Math.min(200,+z.lo||0)), hi:Math.max(0,Math.min(200,+z.hi||0)) }))
      .map(z=> (z.hi<z.lo?{...z,lo:z.hi,hi:z.lo}:z));
    if(clean.length) CUSTOM_ZONES[aid]._custom = clean; else delete CUSTOM_ZONES[aid]._custom;
    if(!Object.keys(CUSTOM_ZONES[aid]).length) delete CUSTOM_ZONES[aid];
    persistCustomZones(aid);
    // rafraîchir le builder seulement s'il est réellement ouvert (builderState posé)
    if(typeof renderBlocks==='function' && typeof builderState!=='undefined' && builderState && document.getElementById('bBlocks') && document.getElementById('bBlocks').children.length) renderBlocks();
    toast(tr('toast.zonesTravailEnregistrees'));
    close();
  };
}

/* libellé court d'un intervalle pour situer un commentaire (vue athlète) */
function lineLabel(ln){
  if(ln.type==='station'){ const st=hyroxStation(ln.station)||HYROX_STATIONS[0]; return st.name; }
  const T=LINE_TYPES[ln.type];
  // metric==='reps' (renfo) n'a pas de ln.dur — retombait sur "0'" avant ce
  // correctif (14/10/2026, trouvé en ajoutant le déroulé minuté côté athlète).
  const amt = (ln.metric==='dist') ? `${ln.dist||0} m`
    : (ln.metric==='reps') ? `${ln.reps||0} ${tr('builder.repsUnit')}${ln.weight?` @ ${ln.weight}kg`:''}`
    : fmtLineDur(ln.dur);
  const nage = (ln.nage && NAGE_LABEL[ln.nage]) ? ` ${NAGE_LABEL[ln.nage]}` : '';
  const dep = (ln.sendoff && (ln.sendoff.m||ln.sendoff.s)) ? ` ${tr('builder.sendoffAbbr')} ${fmtMS(ln.sendoff)}` : '';
  return `${T?T.l:tr('lineType.interval')} · ${amt}${nage}${dep}`;
}
/* section "Consignes du coach par intervalle" : liste les intervalles porteurs
   d'une note. Additif — n'apparaît que si au moins un commentaire existe. */
const OBJECTIF_META = {
  endurance:{get l(){return tr('objectif.endurance.l')}, ic:'ic-mountain',
    get why(){return tr('objectif.endurance.why')}},
  seuil:{get l(){return tr('objectif.seuil.l')}, ic:'ic-zap',
    get why(){return tr('objectif.seuil.why')}},
  vo2:{get l(){return tr('objectif.vo2.l')}, ic:'ic-chart',
    get why(){return tr('objectif.vo2.why')}},
  recup:{get l(){return tr('objectif.recup.l')}, ic:'ic-moon',
    get why(){return tr('objectif.recup.why')}},
  hyrox:{get l(){return tr('objectif.hyrox.l')}, ic:'ic-dumbbell',
    get why(){return tr('objectif.hyrox.why')}}
};
/* Note du coach sur CETTE séance (traçabilité d'un ajustement : décalage,
   allègement, changement de contenu…) — posée via le bouton 💬 de la carte,
   distincte des consignes par intervalle (sessionNotesHTML) et du texte
   pédagogique générique (sessionWhyHTML). */
function sessionCoachNoteHTML(s){
  if(!s.coachNote) return '';
  return `<div class="sn-block"><div class="sn-head"><i class="ic ic-message-circle"></i> ${tr('session.coachNoteOnSession')}</div><div class="sn-item"><div class="sn-txt">${dispoSafe(s.coachNote)}</div></div></div>`;
}
function sessionWhyHTML(s){
  const type = (s.objectif&&s.objectif.type) || sessionType(s);
  const m = OBJECTIF_META[type]; if(!m) return '';
  return `<div class="sn-block"><div class="sn-head"><i class="ic ${m.ic}"></i> ${tr('session.whyThisSession')}</div><div class="sn-item"><div class="sn-txt">${m.why}</div></div></div>`;
}
function sessionNotesHTML(s){
  if(!s.blocksV2 || !s.blocksV2.blocks) return '';
  const items=[];
  s.blocksV2.blocks.forEach((blk,bi)=>{
    blk.lines.forEach(ln=>{
      if(ln.note && ln.note.trim()){
        const lbl = lineLabel(ln);
        const pre = (blk.series>1?`${blk.series}× `:'') + (blk.title && !lbl.startsWith(blk.title) ? blk.title+' · ' : '');
        items.push(`<div class="sn-item"><div class="sn-when">${dispoSafe(pre+lbl)}</div><div class="sn-txt">${dispoSafe(ln.note.trim())}</div></div>`);
      }
    });
  });
  if(!items.length) return '';
  return `<div class="sn-block"><div class="sn-head"><i class="ic ic-message-circle"></i> ${tr('session.coachInstructionsPerInterval')}</div>${items.join('')}</div>`;
}

/* Déroulé texte de la séance, en minutes par bloc — sessionProfileHTML()
   juste au-dessus ne trace qu'un graphique d'intensité relative (barres
   colorées, aucun chiffre) : sans ça, un athlète ne peut pas savoir combien
   de temps dure chaque partie de sa séance (retour club Muret Triathlon,
   14/10/2026 — "inutile pour eux d'avoir juste un graphique"). Réutilise
   lineLabel()/lineMinutesFor(), déjà utilisés par le graphique et les
   consignes par intervalle, pour rester cohérent avec ce que montre déjà
   le builder.
   wrap dans une liste : nécessaire si une ligne peut dépasser */
function sessionBreakdownHTML(s){
  if(!s.blocksV2 || !s.blocksV2.blocks || !s.blocksV2.blocks.length) return '';
  const disc = s.disc;
  // Hyrox : les stations ne sont pas chronométrées ligne par ligne (cf.
  // lineMinutesFor, "largeur symbolique") — afficher des minutes inventées
  // serait faux. On montre la cible (distance/reps, + charge) à la place,
  // sans minutage de bloc.
  const rows = s.blocksV2.blocks.map(blk=>{
    const nSeries = Math.max(1, blk.series||1);
    const lines = blk.lines||[];
    const head = (nSeries>1 ? `${nSeries}× ` : '') + (blk.title ? dispoSafe(blk.title) : tr('modal.block'));
    if(disc==='hyrox'){
      const txt = lines.map(ln=>{
        const st = hyroxStation(ln.station)||HYROX_STATIONS[0];
        const unit = st.unit==='m' ? 'm' : tr('builder.repsUnit');
        return `${st.name} (${ln.target||0}${unit}${ln.weight?` @ ${ln.weight}kg`:''})`;
      }).join(' + ');
      return `<div class="sn-item"><div class="sn-when">${head}</div><div class="sn-txt">${dispoSafe(txt)}</div></div>`;
    }
    const lineTxt = lines.map(ln=> `${lineLabel(ln)} (${fmtDur(Math.round(lineMinutesFor(ln, disc)))})`).join(' + ');
    const blockMin = lines.reduce((a,ln)=> a+lineMinutesFor(ln, disc), 0) * nSeries;
    return `<div class="sn-item"><div class="sn-when">${head}</div><div class="sn-txt">${dispoSafe(lineTxt)} — ${fmtDur(Math.round(blockMin))}</div></div>`;
  }).join('');
  if(!rows) return '';
  return `<div class="sn-block"><div class="sn-head"><i class="ic ic-list"></i> ${tr('modal.breakdown')}</div>${rows}</div>`;
}

/* Carnet de musculation (30/10/2026) : l'athlète (ou son coach) saisit les
   séries réellement faites ; comparées au prévu par sillance-strength.js.
   Le verdict est aussi stocké dans session_compliance → « Qui a besoin de toi ». */
/* Fichier .FIT pour montres Garmin (30/10/2026) : Garmin n'autorise pas
   l'envoi direct d'une séance par une app tierce sans partenariat ; le .FIT
   « workout » officiel se copie sur la montre en USB (dossier GARMIN/NewFiles).
   Cibles en zone converties avec les références de l'athlète affiché. */
function downloadGarminFit(s){
  if(!window.PF?.user){ toast(tr('fit.needAccount')); return; }
  const blocks=(s.blocksV2&&s.blocksV2.blocks)||[];
  if(!blocks.length){ toast(tr('fit.empty')); return; }
  const R=(typeof ATHLETE_REF!=='undefined' && ATHLETE_REF) || {};
  const refs={ftp:R.ftp, pma:R.pma, cpBike:R.cpBike, vma:R.vma, cv:R.cv, seuilRun:R.seuilRun, fcMax:R.fcMax, fcRepos:R.fcRepos};
  toast(tr('fit.preparing'));
  PF.fitWorkoutBlob({ title:s.title, disc:s.disc, blocks }, refs).then(blob=>{
    const name=(String(s.title||'seance').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-zA-Z0-9-_]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40)||'seance')+'.fit';
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click();
    setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    openGarminHowTo(name);
  }).catch(e=>{ console.warn('[PF] fit', e); toast(tr('fit.failed'), 'error'); });
}
function openGarminHowTo(name){
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML=`<div class="adh-modal" role="dialog" aria-label="${tr('fit.howTitle')}">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>${tr('fit.howTitle')}</h3>
    <p class="adh-sub">${tr('fit.howSub', {name: dispoSafe(name)})}</p>
    <ol class="fit-steps">
      <li>${tr('fit.step1')}</li><li>${tr('fit.step2')}</li><li>${tr('fit.step3')}</li><li>${tr('fit.step4')}</li>
    </ol>
    <p class="cr-note">${tr('fit.macNote')}</p>
    <p class="cr-note">${tr('fit.phoneNote')}</p>
  </div>`;
  document.body.appendChild(el); requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close; el.addEventListener('click', e=>{ if(e.target===el) close(); });
}
function strengthLoggable(s){
  return s && s.disc==='strength' && window.SilStrength && SilStrength.plannedExercises((s.blocksV2&&s.blocksV2.blocks)||[]).length>0;
}
function openStrengthLogger(s, after){
  SilStrength.openLogger({ session:s, onSave:(log)=>{
    s.strengthLog=log;
    if(!window.PF?.user || !s.id) { if(after) after(); return Promise.resolve(); }
    return PF.saveStrengthLog(s.id, log).then(()=>{
      const c=SilStrength.compare((s.blocksV2&&s.blocksV2.blocks)||[], log);
      const aid = mode==='coach' ? (typeof currentAthleteId!=='undefined' && currentAthleteId) || PF.user.id : PF.user.id;
      if(c.verdict && PF.saveCompliance) PF.saveCompliance({ scheduled_session_id:s.id, athlete_id:aid, activity_id:null, verdict:c.verdict,
        summary:String(((c.constats||[])[0]||{}).texte||'').slice(0,300), issues:(c.constats||[]).slice(0,6) }).catch(e=>console.warn('[muscu] compliance', e));
      if(after) after();
    });
  }});
}
function openModal(s, dateKey){
  const D = DISC[s.disc];
  modal.style.setProperty('--c', D.color);
  // Envoi vers la montre : bouton toujours visible pour une séance pas
  // encore faite (pousser une séance déjà réalisée n'a pas de sens) — ne
  // préjuge plus de la discipline/connexion COROS (08/10/2026) : le clic
  // tente le push réel, et retombe sur l'export .tcx en cas d'échec
  // (pushSingleSessionToWatch), couvrant Garmin/Polar/discipline non
  // poussable sans faire disparaître le bouton pour ces cas-là.
  const canShowWatchBtn = !s.done;
  modal.innerHTML = `
    <button class="close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <span class="badge">${discIcon(D)} ${D.label}</span>
    <h3>${s.title}</h3>
    <div class="grid">
      <div class="cell"><div class="k">${tr('modal.duration')}</div><div class="v">${s.dur}'</div></div>
      <div class="cell"><div class="k">${tr('modal.load')}</div><div class="v">${s.tss} TSS</div></div>
      <div class="cell"><div class="k">${tr('modal.intensity')}</div><div class="v">${s.zone}</div></div>
    </div>
    ${sessionProfileHTML(s)}
    ${sessionBreakdownHTML(s)}
    <p class="desc">${(s.desc||tr('modal.plannedSession')).replace(/\n/g,'<br>')}</p>
    ${sessionCoachNoteHTML(s)}
    ${sessionWhyHTML(s)}
    ${sessionNotesHTML(s)}
    ${(()=>{ const n=nutritionForSession(s); if(!n.pre&&!n.during) return ''; return `
      <div class="nutri-block nutri-pre">
        <div class="nutri-head"><i class="ic ic-utensils"></i> ${tr('modal.beforeSession')}</div>
        <div class="nutri-txt">${n.pre}</div>
        ${n.during?`<div class="nutri-during">⏱ ${tr('modal.during')} ${n.during}</div>`:''}
      </div>`; })()}
    ${s.done&&s.rpe?`<div class="fb-block"><div class="k">${tr('modal.athleteFeedback')}</div>${tr('modal.cardio')} <b style="color:${rpeColor(s.rpe)}">RPE ${s.rpe}/10</b>${s.rpeMuscle?` · ${tr('modal.muscular')} <b style="color:${rpeColor(s.rpeMuscle)}">${s.rpeMuscle}/10</b>`:''}${s.note?` — «&nbsp;${s.note}&nbsp;»`:''}</div>`:''}
    ${(()=>{ const n=nutritionForSession(s); if(!n.post) return ''; return `
      <div class="nutri-block nutri-post">
        <div class="nutri-head"><i class="ic ic-utensils"></i> ${tr('modal.afterSession')}</div>
        <div class="nutri-txt">${n.post}</div>
      </div>`; })()}
    ${strengthLoggable(s)&&s.strengthLog?SilStrength.renderCompare((s.blocksV2&&s.blocksV2.blocks)||[], s.strengthLog):''}
    ${strengthLoggable(s)?`<button class="btn" id="modalStrengthLog" style="width:100%;margin-bottom:9px;background:transparent;border:1px solid var(--line-strong);color:var(--text)"><i class="ic ic-clipboard"></i> ${SilStrength.t(s.strengthLog?'editLog':'openLog')}</button>`:''}
    ${s.done?`<button class="btn" id="openAnalysis" style="width:100%;margin-bottom:9px;background:var(--swim)"><i class="ic ic-chart"></i> ${tr('modal.detailedAnalysis')}</button>`:''}
    ${(s.blocksV2&&s.blocksV2.blocks&&s.blocksV2.blocks.length)?`<button class="btn" id="modalFit" style="width:100%;margin-bottom:9px;background:transparent;border:1px solid var(--line-strong);color:var(--text)"><i class="ic ic-download"></i> ${tr('fit.btn')}</button>`:''}
    ${(window.SilSheet&&SilSheet.canShow(s))?`<button class="btn" id="modalSheet" style="width:100%;margin-bottom:9px;background:transparent;border:1px solid var(--line-strong);color:var(--text)"><i class="ic ic-download"></i> ${SilSheet.t('btn')}</button>`:''}
    ${canShowWatchBtn?`<button class="btn" id="modalSendWatch" style="width:100%;margin-bottom:9px;background:transparent;border:1px solid var(--line-strong);color:var(--text)"><i class="ic ic-send"></i> ${tr('watch.sendToMyWatch')}</button>`:''}
    ${!s.done?`<button class="btn" id="modalMove" style="width:100%;margin-bottom:9px;background:transparent;border:1px solid var(--line-strong);color:var(--text)"><i class="ic ic-calendar"></i> ${tr('builder.moveSession') || 'Déplacer la séance'}</button>`:''}
    <button class="btn" style="${s.done?'width:100%;background:transparent;border:1px solid var(--line-strong);color:var(--text)':''}">${s.done?tr('common.close'):tr('modal.gotItCoach')}</button>`;
  overlay.classList.add('open');
  modal.querySelector('.close').onclick = closeModal;
  modal.querySelectorAll('.btn').forEach(btn=>{ if(btn.id!=='openAnalysis' && btn.id!=='modalSendWatch' && btn.id!=='modalMove' && btn.id!=='modalStrengthLog' && btn.id!=='modalFit' && btn.id!=='modalSheet') btn.onclick = closeModal; });
  const msh = modal.querySelector('#modalSheet');
  if(msh) msh.onclick = ()=>{
    // Fiche séance imprimable (10/12/2026, sillance-session-sheet.js)
    const hx = ln=>hyroxStation(ln.station)||{};
    const kg = ln=>ln.weight?` @ ${ln.weight} kg`:'';
    closeModal();
    SilSheet.open(s, {
      discLabel: (DISC[s.disc]||{}).label||'',
      coachName: (window.PF&&PF.profile&&PF.profile.full_name)||'',
      lineName: ln=> ln.type==='station' ? (hx(ln).name||'') : ((ln.exercise&&String(ln.exercise).trim()) || (LINE_TYPES[ln.type]?LINE_TYPES[ln.type].l:'')),
      lineAmount: ln=> ln.type==='station' ? `${ln.target||0} ${hx(ln).unit==='reps'?tr('builder.repsUnit'):'m'}${kg(ln)}`
        : ln.metric==='reps' ? `${ln.reps||0} ${tr('builder.repsUnit')}${kg(ln)}`
        : ln.metric==='dist' ? `${ln.dist||0} m`
        : (typeof fmtLineDur==='function' ? fmtLineDur(ln.dur) : `${(ln.dur&&ln.dur.m)||0}'`)
    });
  };
  const mf = modal.querySelector('#modalFit');
  if(mf) mf.onclick = ()=>{ downloadGarminFit(s); };
  const sl = modal.querySelector('#modalStrengthLog');
  if(sl) sl.onclick = ()=>{ closeModal(); openStrengthLogger(s, ()=>{ render(); openModal(s, dateKey); }); };
  const an = modal.querySelector('#openAnalysis');
  if(an) an.onclick = ()=>{ closeModal(); openSessionAnalysis(s, dateKey); };
  const sw = modal.querySelector('#modalSendWatch');
  if(sw) sw.onclick = ()=>{ pushSingleSessionToWatch(s, dateKey); };
  const mv = modal.querySelector('#modalMove');
  if(mv) mv.onclick = ()=>{ closeModal(); openMoveDatePicker(s, dateKey); };
}
function closeModal(){ overlay.classList.remove('open') }
overlay.addEventListener('click', e=>{ if(e.target===overlay) closeModal() });
document.addEventListener('keydown', e=>{ if(e.key==='Escape') closeModal() });

/* ---- verrouillage des vues selon le rôle réel du compte connecté ----
   En démo (pas connecté) : les 3 portes restent librement explorables, c'est
   voulu (aperçu marketing). Une fois VRAIMENT connecté, le compte a un seul
   rôle réel (coach/athlete/club_admin) : les deux autres vues sont grisées
   et bloquées — cliquer dessus n'y donne pas accès, juste un message vers
   le support si un changement de rôle est vraiment nécessaire. */
function realRoleMode(){
  const r = window.PF?.profile?.role;
  if(!r) return null;
  return r==='club_admin' ? 'club' : r;
}
// Auto-coaching (25/08) : un coach qui s'est ajouté à son propre roster
// (coach_athlete self-référent, PF.enableSelfCoaching) débloque en plus la
// vue Athlète pour gérer son propre entraînement — les autres comptes
// restent limités à leur unique rôle réel.
function guardModeSwitch(target){
  const real = realRoleMode();
  const selfCoachAllowed = real==='coach' && target==='athlete' && window.__pf_selfCoached;
  const ownsClubAllowed = real==='coach' && target==='club' && window.__pf_ownsClub;
  if(real && real!==target && !selfCoachAllowed && !ownsClubAllowed){
    toast(tr('mode.notAvailable'));
    return false;
  }
  return true;
}
// 09/10/2026 : la porte Club n'est plus seulement grisée pour un compte sans
// lien club (coach/athlète sans club géré ni cumul) — elle est retirée du
// menu. Avant ça, les 3 portes restaient TOUJOURS visibles pour tout compte
// réel, juste verrouillées visuellement ; confusion inutile pour un compte
// qui n'aura jamais accès au mode Club (retour Rowan 09/10/2026). Coach/
// Athlète restent inchangés (toujours visibles, verrouillés selon le rôle).
window.__pf_lockModes = function(realMode){
  const map = {coach:mc, athlete:ma, club:mcl};
  const selfCoachUnlock = realMode==='coach' && window.__pf_selfCoached;
  // Un coach qui possède aussi un club (clubs.owner_id) garde la vue Club
  // accessible en plus de la sienne — cumul coach + gérant de club (ex.
  // Quentin Salmon, 22/09/2026), même logique que l'auto-coaching ci-dessus.
  const ownsClubUnlock = realMode==='coach' && window.__pf_ownsClub;
  const canSeeClub = realMode==='club' || ownsClubUnlock;
  mcl.hidden = !canSeeClub;
  Object.entries(map).forEach(([k,btn])=>{
    if(k==='club' && !canSeeClub) return;
    const locked = k!==realMode && !(selfCoachUnlock && k==='athlete') && !(ownsClubUnlock && k==='club');
    btn.classList.toggle('mode-locked', locked);
    btn.title = locked ? tr('mode.reservedOther') : '';
  });
  const target = map[realMode];
  if(target && !target.classList.contains('active')) target.click();
};

/* ---- navigation & modes ---- */
document.getElementById('prevWeek').onclick = ()=>{
  if(calViewMode==='day'){ dayIndex--; if(dayIndex<0){ dayIndex=6; weekOffset--; } }
  else weekOffset--;
  render();
};
document.getElementById('nextWeek').onclick = ()=>{
  if(calViewMode==='day'){ dayIndex++; if(dayIndex>6){ dayIndex=0; weekOffset++; } }
  else weekOffset++;
  render();
};
document.querySelectorAll('#calViewToggle .cvt-btn').forEach(b=>{
  const on = b.dataset.view===calViewMode;
  b.classList.toggle('active', on);
  b.setAttribute('aria-selected', on ? 'true':'false');
  b.addEventListener('click', ()=>{
    if(b.dataset.view===calViewMode) return;
    calViewMode = b.dataset.view;
    localStorage.setItem('sil_cal_view', calViewMode);
    document.querySelectorAll('#calViewToggle .cvt-btn').forEach(x=>{
      x.classList.toggle('active', x===b);
      x.setAttribute('aria-selected', x===b ? 'true':'false');
    });
    syncWeeksSelectVisibility();
    window.silHaptic?.('light');
    render();
  });
});
/* sélecteur "1/3/5/10 semaines" — n'a de sens qu'en vue Semaine (masqué en
   vue Jour, qui affiche toujours un seul jour). */
const calWeeksSelect = document.getElementById('calWeeksSelect');
function syncWeeksSelectVisibility(){
  if(calWeeksSelect) calWeeksSelect.hidden = (calViewMode==='day');
}
if(calWeeksSelect){
  calWeeksSelect.value = String(weeksShown);
  syncWeeksSelectVisibility();
  calWeeksSelect.addEventListener('change', ()=>{
    weeksShown = WEEKS_SHOWN_OPTIONS.includes(+calWeeksSelect.value) ? +calWeeksSelect.value : 1;
    localStorage.setItem('sil_cal_weeks', String(weeksShown));
    render();
  });
}
/* "Envoyer la semaine" (29/09/2026) : pousse chaque séance course/vélo
   PRÉVUE de la semaine affichée (celle de tête si plusieurs sont visibles —
   le bouton dit "la semaine", pas "les semaines", volontairement borné pour
   ne pas surprendre en poussant 10 semaines d'un coup) vers la montre COROS
   de l'athlète. Visible seulement si COROS est connecté (comme le bouton
   par séance dans la fiche athlète). */
const sendWeekWatchBtn = document.getElementById('sendWeekWatchBtn');
/* Copier la semaine affichée vers d'autres athlètes et/ou une autre semaine
   (29/10/2026) : réutilise la fenêtre d'attribution multi-athlètes. */
const copyWeekBtn = document.getElementById('copyWeekBtn');
function openCopyWeek(){
  const mon = mondayOf(weekOffset), sessions=[];
  for(let d=0; d<7; d++){
    (planning[iso(addDays(mon,d))]||[]).forEach(s=>{
      if(s.creneau || s.isRace) return;
      sessions.push({dow:d, t:{disc:s.disc, title:s.title, dur:s.dur, dist:s.dist||0, tss:s.tss, zone:s.zone, desc:s.desc, blocksV2:s.blocksV2}});
    });
  }
  if(!sessions.length){ toast(tr('copyWeek.empty')); return; }
  const cur = ROSTER.find(a=>a.id===(rosterIsReal ? currentAthleteId : ROSTER[selectedAthleteIdx]?.id));
  openAssign('week', {monday:mon, sessions, fromName: cur ? cur.name : ''});
}
copyWeekBtn?.addEventListener('click', openCopyWeek);
function syncSendWeekButtonVisibility(){
  if(copyWeekBtn) copyWeekBtn.hidden = (calViewMode==='day') || mode!=='coach';
  if(!sendWeekWatchBtn) return;
  const hasCoros = Array.isArray(window.__pf_providers) && window.__pf_providers.includes('coros');
  // __pf_providers = les montres de l'UTILISATEUR connecté : côté coach, c'est
  // la montre de l'athlète qui compte (le serveur vérifie et explique) →
  // bouton visible pour le coach, masqué pour un athlète sans COROS.
  sendWeekWatchBtn.hidden = (calViewMode==='day') || !window.PF?.user || (mode!=='coach' && !hasCoros);
}
async function pushWeekToWatch(){
  if(!window.PF?.user) return;
  const mon = mondayOf(weekOffset);
  const targets=[];
  for(let i=0;i<7;i++){
    const key = iso(addDays(mon,i));
    (planning[key]||[]).forEach(s=>{ if(!s.done && s.id && ['run','bike'].includes(s.disc)) targets.push({s, key}); });
  }
  if(!targets.length){ toast(tr('watch.weekNothingToSend')); return; }
  toast(tr('watch.sendingWeek', {n:targets.length}));
  let sent=0, failed=0, skipped=0, firstErr=null;
  const changed=[];
  const pushOne = async ({s,key}, force)=>{
    try{ await PF.pushSessionToWatch(s.id, key, {force}); sent++; return true; }
    catch(e){
      // déjà sur la montre (anti-doublon 08/11/2026) : intacte → on saute ;
      // modifiée depuis → on demandera une fois à la fin
      if(e?.code==='already_sent' && !force){ if(e.changed) changed.push({s,key}); else skipped++; return true; }
      failed++; firstErr = firstErr || e; console.warn('[PF] pushSessionToWatch (semaine)', s.id, e);
      // pas de COROS / Polar / connexion expirée : inutile d'insister
      return !['no_coros','polar_unsupported','coros_auth'].includes(e?.code);
    }
  };
  for(const t of targets){
    // séances passées : COROS les refuse, on ne les tente même pas
    if(t.key < iso(new Date())){ continue; }
    if(!(await pushOne(t, false))) break;
  }
  if(changed.length && confirm(tr('watch.weekResendChangedConfirm', {n: changed.length}))){
    for(const t of changed){ if(!(await pushOne(t, true))) break; }
  } else skipped += changed.length;
  if(!sent && !failed){ toast(skipped ? tr('watch.weekAlreadySent') : tr('watch.weekNothingToSend')); return; }
  const skipTxt = skipped ? ' · ' + tr('watch.weekSkipped', {n: skipped}) : '';
  toast(failed
    ? tr('watch.weekSentWithFailures', {sent, failed}) + skipTxt + ' · ' + watchErrMsg(firstErr)
    : tr(sent>1?'watch.weekSentPlural':'watch.weekSentSingular', {n:sent}) + skipTxt, failed?'error':undefined);
}
sendWeekWatchBtn?.addEventListener('click', pushWeekToWatch);
/* Navigation du calendrier club (onglet Calendrier), indépendante du
   calendrier coach/athlète ci-dessus (mêmes options de semaines). */
document.getElementById('clubCalPrev')?.addEventListener('click', ()=>{ clubCalWeekOffset--; renderClubCalendar(); });
document.getElementById('clubCalNext')?.addEventListener('click', ()=>{ clubCalWeekOffset++; renderClubCalendar(); });
const clubCalWeeksSelect = document.getElementById('clubCalWeeksSelect');
if(clubCalWeeksSelect){
  clubCalWeeksSelect.value = String(clubCalWeeksShown);
  clubCalWeeksSelect.addEventListener('change', ()=>{
    clubCalWeeksShown = WEEKS_SHOWN_OPTIONS.includes(+clubCalWeeksSelect.value) ? +clubCalWeeksSelect.value : 3;
    localStorage.setItem('sil_club_cal_weeks', String(clubCalWeeksShown));
    renderClubCalendar();
  });
}
const mc = document.getElementById('modeCoach'), ma = document.getElementById('modeAthlete'), mcl = document.getElementById('modeClub');
function setActiveMode(btn){
  [mc,ma,mcl].forEach(b=>b.classList.remove('active')); btn.classList.add('active');
  moveModeHl(btn);
  // mobile (colonnes empilées) : le panneau latéral est AU-DESSUS du calendrier
  // → on y amène l'utilisateur au changement de mode, sinon il ne le voit jamais
  if(window.innerWidth<=980) setTimeout(()=>{
    // athlète/club : on amène au panneau (sous le calendrier) — coach : en haut du calendrier
    const cible = (mode==='coach') ? document.querySelector('.planner') : document.getElementById('library');
    if(cible) cible.scrollIntoView({behavior:'smooth', block:'start'});
  }, 120);
}
// Pilule glissante des onglets Coach/Athlète/Club (07/10/2026). Repositionnée
// au clic (setActiveMode) ET une fois au chargement, le layout n'étant pas
// forcément stable au moment où ce script s'exécute (polices/icônes).
function moveModeHl(btn){
  const hl = document.querySelector('.mode .nav-hl');
  if(!hl || !btn) return;
  hl.classList.add('on');
  hl.style.left = btn.offsetLeft+'px';
  hl.style.width = btn.offsetWidth+'px';
}
(function initModeHl(){
  const active = document.querySelector('.mode button.active');
  if(!active) return;
  moveModeHl(active);
  setTimeout(()=> moveModeHl(document.querySelector('.mode button.active')), 0);
  window.addEventListener('resize', ()=> moveModeHl(document.querySelector('.mode button.active')));
})();
mc.onclick = ()=>{
  if(!guardModeSwitch('coach')) return;
  // auto-coaching réel : en revenant de la vue Athlète (où le planning affiché
  // était le SIEN), il faut recharger celui de l'athlète du roster sélectionné,
  // sinon le calendrier coach afficherait par erreur son propre planning perso.
  const cameFromSelfAthlete = mode==='athlete' && rosterIsReal && window.__pf_selfCoached;
  mode='coach'; setActiveMode(mc);
  if(cameFromSelfAthlete && currentAthleteId && typeof window.__pf_loadPlanningFor==='function'){
    window.__pf_loadPlanningFor(currentAthleteId);
  }
  renderSidebar(); render(); updateVideolibVisibility(); updatePlanAthleteVisibility(); if(typeof renderCoachBand==='function') renderCoachBand(); if(typeof renderGear==='function') renderGear();
};
ma.onclick = ()=>{
  if(!guardModeSwitch('athlete')) return;
  // symétrique : en venant de la vue Coach (roster d'un AUTRE athlète chargé),
  // il faut recharger SON PROPRE planning avant d'afficher la vue Athlète —
  // sinon un coach en auto-coaching verrait par erreur le planning de l'athlète
  // qu'il suivait juste avant, dans son propre espace personnel.
  const cameFromCoachOther = mode==='coach' && rosterIsReal && window.__pf_selfCoached
    && window.PF?.user && currentAthleteId!==window.PF.user.id;
  mode='athlete'; setActiveMode(ma);
  // la vue Athlète = SON espace : on restaure les données de l'athlète démo (roster[0])
  if(!rosterIsReal && selectedAthleteIdx!==0){ selectedAthleteIdx=0; applyDemoAthlete(0); renderAthPicker(); }
  else if(cameFromCoachOther && typeof window.__pf_loadPlanningFor==='function'){
    window.__pf_loadPlanningFor(window.PF.user.id);
  }
  else if(typeof renderGear==='function') renderGear();
  renderSidebar(); render(); updateVideolibVisibility(); updatePlanAthleteVisibility();
};
mcl.onclick = ()=>{ if(!guardModeSwitch('club')) return; mode='club'; setActiveMode(mcl); updateVideolibVisibility(); renderClub(); updatePlanAthleteVisibility(); };
/* ---- Sélecteur d'athlète : rendu + bascule ---- */
let BASE_PLANNING = null;   // plan de référence (celui de l'athlète 1), figé au 1er changement
function mulberry(seed){ return function(){ seed|=0; seed=seed+0x6D2B79F5|0; let t=Math.imul(seed^seed>>>15,1|seed); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }

function apRowHtml(a, i){
  const forme = athForme(a), fc = athFormeColor(forme);
  const sub = a.race ? `${a.race.name} · J–${a.race.days}` : tr('athPicker.trackedAthlete');
  const dk = athDispo(a);
  const dchip = dk && dk!=='ok' ? `<span class="ap-dispo" style="--fc:${DISPO_META[dk].c}"><i class="ic ${DISPO_META[dk].ic}"></i>${DISPO_META[dk].l}</span>` : '';
  return `<button class="ap-row ${i===selectedAthleteIdx?'sel':''}" data-idx="${i}" role="option" aria-selected="${i===selectedAthleteIdx}">
    <span class="ap-av" style="--ac:${a.color}">${a.ini}</span>
    <span><span class="ap-n">${a.name}</span><span class="ap-sub" style="display:block">${sub}</span></span>
    <span class="ap-right">
      <span class="ap-forme" style="--fc:${fc}">${forme==null?'—':forme+'%'}</span>
      ${dchip || (forme!=null?`<span class="ap-note" style="--fc:${fc}">${athNote(forme)}</span>`:'')}
    </span>
  </button>`;
}
function openAdherence(){
  const rows = ROSTER.length ? ROSTER.map(a=>{
    const forme=athForme(a);
    const comp = (a.comp!=null ? Math.round(a.comp*100) : null);
    const cc = comp==null?'var(--muted)': comp>=85?'var(--good)': comp>=60?'var(--bike)':'var(--run)';
    const status = comp==null?'—': comp>=85?tr('adherence.upToDate'): comp>=60?tr('adherence.toWatch'):tr('adherence.fallingBehind');
    const race = a.race ? `${a.race.name} · J–${a.race.days}` : '—';
    const dk = athDispo(a); const dm = dk ? DISPO_META[dk] : null;
    const dcell = dm ? `<span class="adh-pill" style="color:${dm.c};border-color:${dm.c}" ${a.checkin.dispoNote?`title="${dispoSafe(a.checkin.dispoNote)}"`:''}>${dm.l}</span>${dk!=='ok'&&a.checkin.dispoNote?`<div style="font-size:10px;color:var(--muted);margin-top:3px;max-width:150px">${dispoSafe(a.checkin.dispoNote)}</div>`:''}` : '—';
    return `<tr>
      <td><span class="adh-av" style="--ac:${a.color||'var(--accent)'}">${a.ini||initials(a.name)}</span>${a.name}</td>
      <td style="color:${athFormeColor(forme)}">${forme==null?'—':forme+'%'}</td>
      <td>${dcell}</td>
      <td><span class="adh-bar"><i style="width:${comp==null?0:comp}%;background:${cc}"></i></span><span style="color:${cc}">${comp==null?'—':comp+'%'}</span></td>
      <td>${race}</td>
      <td><span class="adh-pill" style="color:${cc};border-color:${cc}">${status}</span></td>
    </tr>`;
  }).join('') : `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:22px">${tr('adherence.noAthleteYet')}</td></tr>`;
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML=`<div class="adh-modal" role="dialog" aria-label="${tr('sidebar.myAthletesTracking')}">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>${tr('sidebar.myAthletesTracking')}</h3>
    <p class="adh-sub">${tr('adherence.subtitle')}</p>
    <div class="adh-scroll"><table class="adh-tbl">
      <thead><tr><th>${tr('adherence.athlete')}</th><th>${tr('adherence.form')}</th><th>${tr('adherence.avail')}</th><th>${tr('adherence.adherence')}</th><th>${tr('adherence.nextRace')}</th><th>${tr('adherence.status')}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click', e=>{ if(e.target===el) close(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
}
/* Factures Stripe des athlètes qui paient ce coach (montant, part Sillance, PDF).
   Réel = relit l'API Stripe via l'edge function coach-invoices (rien stocké côté
   app) ; démo = 3 lignes fictives pour montrer le rendu. */
function openCoachInvoices(){
  const renderRows=(invoices)=> invoices.length ? invoices.map(inv=>`<tr>
      <td>${new Date(inv.created).toLocaleDateString(localeStr(),{day:'2-digit',month:'short',year:'numeric'})}</td>
      <td>${inv.athlete_name}</td>
      <td>${inv.offer_name}</td>
      <td>${inv.amount_paid.toFixed(2)} €</td>
      <td style="color:var(--muted)">${inv.fee_amount!=null ? inv.fee_amount.toFixed(2)+' €' : '~'+(inv.amount_paid*inv.fee_percent/100).toFixed(2)+' €'} <small>(${inv.fee_percent}%)</small></td>
      <td>${inv.invoice_pdf ? `<a href="${inv.invoice_pdf}" target="_blank" rel="noopener">PDF</a>` : '—'}</td>
    </tr>`).join('') : `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:22px">${tr('invoices.noneYet')}</td></tr>`;
  const shell=(rowsHtml)=>`<div class="adh-modal" role="dialog" aria-label="${tr('invoices.myInvoices')}">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>${tr('invoices.myInvoices')}</h3>
    <p class="adh-sub">${tr('invoices.subtitle')}</p>
    <div class="adh-scroll"><table class="adh-tbl">
      <thead><tr><th>${tr('invoices.date')}</th><th>${tr('adherence.athlete')}</th><th>${tr('invoices.offer')}</th><th>${tr('invoices.amount')}</th><th>${tr('invoices.sillanceShare')}</th><th>${tr('invoices.invoice')}</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table></div>
  </div>`;
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML=shell(`<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:22px">${tr('common.loading')}</td></tr>`);
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  const wire=()=>{
    el.querySelector('.adh-close').onclick=close;
    el.addEventListener('click', e=>{ if(e.target===el) close(); });
    document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
  };
  wire();
  if(window.PF?.user){
    PF.getCoachInvoices().then(({invoices})=>{
      el.querySelector('.adh-modal').outerHTML=shell(renderRows(invoices||[]));
      wire();
    }).catch(e=>{ console.warn('[PF] coach-invoices:',e); el.querySelector('.adh-modal').outerHTML=shell(`<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:22px">${tr('invoices.unavailable')}</td></tr>`); wire(); });
  } else {
    const demo=[0,1,2].map(i=>({
      created:new Date(Date.now()-i*30*86400000).toISOString(),
      athlete_name:COACH_ROSTER[i%COACH_ROSTER.length].name,
      offer_name:COACH_OFFER.name,
      amount_paid:COACH_OFFER.price,
      fee_amount:null,
      fee_percent:2,
      invoice_pdf:null,
    }));
    el.querySelector('.adh-modal').outerHTML=shell(renderRows(demo));
    wire();
  }
}
/* Invite un athlète par lien (copie / WhatsApp / email si Resend configuré).
   Backend déjà en place (invite-athlete + accept-invite, token dans l'URL
   ?invite=...) — ceci est l'UI qui le déclenche, elle manquait totalement. */
function openInviteAthlete(){
  const formHTML=()=>`<div class="adh-modal" role="dialog" aria-label="${tr('sidebar.inviteAthlete')}">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>${tr('sidebar.inviteAthlete')}</h3>
    ${window.PF?.user ? `<div class="join-box">
      <b>${tr('join.teamLinkTitle')}</b>
      <p class="adh-sub" style="margin:4px 0 8px">${tr('join.teamLinkSub')}</p>
      <div class="invite-linkrow"><input type="text" id="joinLink" readonly value="${tr('join.loading')}"></div>
      <div class="invite-share">
        <button class="invite-copy cc-btn" id="joinCopy" disabled>${tr('invite.copyLinkBtn')}</button>
        <button class="invite-wa" id="joinWa" disabled>WhatsApp</button>
        <button class="join-regen" id="joinRegen" disabled>${tr('join.regen')}</button>
      </div>
    </div>
    <p class="adh-sub" style="margin-top:14px">${tr('join.orEmail')}</p>` : ''}
    <p class="adh-sub">${tr('invite.subtitle')}</p>
    <div class="invite-linkrow">
      <input type="email" id="invAthEmail" placeholder="${tr('invite.emailPh')}" autocomplete="email">
      <button class="cc-btn" id="invAthSend">${tr('invite.send')}</button>
    </div>
    <div id="invAthResult"></div>
  </div>`;
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML=formHTML();
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  const wireClose=()=>{
    el.querySelector('.adh-close').onclick=close;
    el.addEventListener('click', e=>{ if(e.target===el) close(); });
    document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
  };
  wireClose();
  // Lien d'équipe (0083) : le même pour tous, chacun s'inscrit avec son nom.
  if(window.PF?.user && PF.getMyJoinLink){
    const inp=el.querySelector('#joinLink'), cp=el.querySelector('#joinCopy'), wa=el.querySelector('#joinWa'), rg=el.querySelector('#joinRegen');
    const show=(url)=>{ inp.value=url; [cp,wa,rg].forEach(b=>b.disabled=false); };
    PF.getMyJoinLink().then(show).catch(e=>{ console.warn('[PF] join link', e); inp.value=tr('join.loadError'); });
    cp.onclick=()=>{ inp.select(); try{ navigator.clipboard.writeText(inp.value); }catch(e){ document.execCommand && document.execCommand('copy'); } toast(tr('toast.lienCopie')); };
    wa.onclick=()=> window.open(`https://wa.me/?text=${encodeURIComponent(tr('join.waMessage', {url:inp.value}))}`, '_blank');
    rg.onclick=()=>{
      if(!confirm(tr('join.regenConfirm'))) return;
      [cp,wa,rg].forEach(b=>b.disabled=true);
      PF.regenerateJoinLink().then(url=>{ show(url); toast(tr('join.regenDone')); }).catch(e=>{ console.warn('[PF] regen', e); toast(tr('join.loadError'), 'error'); [cp,wa,rg].forEach(b=>b.disabled=false); });
    };
  }
  const showResult=(inviteUrl, emailed, email)=>{
    const msg = emailed
      ? `<div class="cc-s" style="color:#39e6a3;margin-bottom:8px"><i class="ic ic-check"></i> ${tr('invite.emailSentTo', {email})}</div>`
      : `<div class="cc-s" style="margin-bottom:8px">${tr('invite.copyLink')}</div>`;
    document.getElementById('invAthResult').innerHTML = `${msg}
      <div class="invite-linkrow"><input type="text" id="invAthLink" readonly value="${inviteUrl}"></div>
      <div class="invite-share">
        <button class="invite-copy cc-btn" id="invAthCopy">${tr('invite.copyLinkBtn')}</button>
        <button class="invite-wa" id="invAthWa">WhatsApp</button>
      </div>
      <p class="cr-note" style="margin-top:10px">${tr('invite.afterJoinNote')}</p>`;
    document.getElementById('invAthCopy').onclick=()=>{
      const inp=document.getElementById('invAthLink'); inp.select();
      try{ navigator.clipboard.writeText(inp.value); }catch(e){ document.execCommand && document.execCommand('copy'); }
      toast(tr('toast.lienCopie'));
    };
    document.getElementById('invAthWa').onclick=()=>{
      const msgWa=tr('invite.waMessage', {url:inviteUrl});
      window.open(`https://wa.me/?text=${encodeURIComponent(msgWa)}`, '_blank');
    };
  };
  document.getElementById('invAthSend').onclick=async ()=>{
    const email=document.getElementById('invAthEmail').value.trim();
    if(!email || !email.includes('@')){ toast(tr('toast.entreEMailValide')); return; }
    if(window.PF?.user){
      try{
        const {inviteUrl, emailed} = await PF.inviteAthlete(email);
        showResult(inviteUrl, emailed, email);
      }catch(e){ console.warn('[PF] inviteAthlete:',e); toast(tr('toast.invitationImpossiblePourMoment'), 'error'); }
    } else {
      const demoUrl = `${location.origin}${location.pathname}?invite=demo-${Date.now()}`;
      showResult(demoUrl, false, email);
      toast(tr('toast.demoConnecteToiPourEnvoyer'));
    }
  };
}

/* Point d'entrée unique "Ajouter un athlète" depuis le sélecteur : propose
   plusieurs façons de l'ajouter plutôt que de sauter direct sur l'email — un
   coach qui gère un club (window.__pf_ownsClub) veut souvent piocher parmi
   ses membres déjà inscrits sur Sillance plutôt que leur renvoyer un lien. */
function openAddAthleteChoice(){
  const el=document.createElement('div'); el.className='adh-overlay';
  const hasClub = !!window.__pf_ownsClub;
  el.innerHTML = `<div class="adh-modal" role="dialog" aria-label="Ajouter un athlète" style="max-width:480px">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>Ajouter un athlète</h3>
    <p class="adh-sub">Choisis comment tu veux l'ajouter à ton suivi.</p>
    <div class="addath-choices">
      <button class="addath-choice" id="addathEmail" type="button">
        <i class="ic ic-send"></i>
        <span><span class="addath-t">Inviter par email</span><span class="addath-s" style="display:block">Il reçoit un lien, voit son plan une fois inscrit.</span></span>
      </button>
      ${hasClub?`<button class="addath-choice" id="addathClub" type="button">
        <i class="ic ic-users"></i>
        <span><span class="addath-t">Depuis mon club</span><span class="addath-s" style="display:block">Ajoute un membre déjà inscrit sur Sillance.</span></span>
      </button>`:''}
      ${hasClub?`<button class="addath-choice" id="addathClubInvite" type="button">
        <i class="ic ic-send"></i>
        <span><span class="addath-t">Nouveau membre du club</span><span class="addath-s" style="display:block">Génère un lien à lui envoyer toi-même (pas encore inscrit sur Sillance).</span></span>
      </button>`:''}
    </div>
  </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click', e=>{ if(e.target===el) close(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
  document.getElementById('addathEmail').onclick=()=>{ close(); openInviteAthlete(); };
  const clubBtn=document.getElementById('addathClub');
  if(clubBtn) clubBtn.onclick=()=>{ close(); openAddFromClub(); };
  const clubInviteBtn=document.getElementById('addathClubInvite');
  if(clubInviteBtn) clubInviteBtn.onclick=()=>{ close(); openInviteClubMember(); };
}

/* Liste les membres du club (inscrits sur Sillance, pas encore dans le
   roster de ce coach) et les rattache en un clic via PF.linkAthlete
   (coach_athlete) — évite de réinviter par email quelqu'un déjà présent. */
async function openAddFromClub(){
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML = `<div class="adh-modal" role="dialog" aria-label="Ajouter depuis mon club" style="max-width:480px">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>Depuis mon club</h3>
    <p class="adh-sub">Membres inscrits sur Sillance, pas encore dans ton suivi.</p>
    <div class="addath-memberlist" id="addathMemberList"><div class="addath-empty">Chargement…</div></div>
  </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click', e=>{ if(e.target===el) close(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });

  const listEl=document.getElementById('addathMemberList');
  try{
    const clubs = await PF.myClubs();
    const club = clubs[0];
    if(!club){ listEl.innerHTML=`<div class="addath-empty">Aucun club trouvé.</div>`; return; }
    const { data: members, error } = await PF.sb.from('club_members')
      .select('id, athlete_id, display_name, profiles:athlete_id(full_name,email)')
      .eq('club_id', club.id);
    if(error) throw error;
    const already = new Set(ROSTER.map(a=>a.id));
    const linkable = (members||[]).filter(m=>m.athlete_id && !already.has(m.athlete_id));
    if(!linkable.length){ listEl.innerHTML=`<div class="addath-empty">Tous les membres inscrits sont déjà dans ton suivi.</div>`; return; }
    listEl.innerHTML = linkable.map(m=>{
      const name = dispoSafe(m.profiles?.full_name || m.display_name || '—');
      const email = dispoSafe(m.profiles?.email || '');
      return `<div class="addath-member">
        <span><span class="addath-mname">${name}</span>${email?`<span class="addath-memail" style="display:block">${email}</span>`:''}</span>
        <button class="btn sm cy-ghost" data-add="${m.athlete_id}" type="button">+ Ajouter</button>
      </div>`;
    }).join('');
    listEl.querySelectorAll('[data-add]').forEach(btn=>{
      btn.onclick=async ()=>{
        btn.disabled=true; btn.textContent='…';
        try{
          await PF.linkAthlete(btn.dataset.add);
          toast('Athlète ajouté à ton suivi.');
          setTimeout(()=>location.reload(), 700);
        }catch(e){
          console.warn('[PF] linkAthlete:',e);
          toast("Impossible d'ajouter cet athlète.", 'error');
          btn.disabled=false; btn.textContent='+ Ajouter';
        }
      };
    });
  }catch(e){ console.warn('[PF] openAddFromClub:',e); listEl.innerHTML=`<div class="addath-empty">Erreur de chargement.</div>`; }
}

/* Invite un NOUVEAU membre (pas encore inscrit sur Sillance) à rejoindre le
   club — distinct d'openInviteAthlete() : celui-là ne crée qu'un lien
   coach_athlete perso, jamais une ligne club_members, donc le lien "inviter
   dans le club" ne faisait jamais rejoindre le club (bug remonté 28/09/2026).
   Email uniquement (pas de WhatsApp ici) — toujours envoyé depuis
   contact@sillance.app côté edge function invite-club-member. */
async function openInviteClubMember(){
  const clubs = await PF.myClubs().catch(()=>[]);
  const club = clubs[0];
  if(!club){ toast('Aucun club trouvé.', 'error'); return; }
  const formHTML=()=>`<div class="adh-modal" role="dialog" aria-label="Inviter dans le club">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>Inviter dans ${dispoSafe(club.name)}</h3>
    <p class="adh-sub">Génère un lien pour cette personne, tu l'envoies toi-même par le canal de ton choix (email, SMS, WhatsApp…).</p>
    <div class="invite-linkrow">
      <input type="email" id="clubInvEmail" placeholder="${tr('invite.emailPh')}" autocomplete="email">
      <button class="cc-btn" id="clubInvSend">Générer le lien</button>
    </div>
    <div id="clubInvResult"></div>
  </div>`;
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML=formHTML();
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click', e=>{ if(e.target===el) close(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
  document.getElementById('clubInvSend').onclick=async ()=>{
    const email=document.getElementById('clubInvEmail').value.trim();
    if(!email || !email.includes('@')){ toast(tr('toast.entreEMailValide')); return; }
    const btn=document.getElementById('clubInvSend'); btn.disabled=true;
    try{
      // Aucun envoi automatique (ni email ni WhatsApp) : on génère juste le
      // lien, le coach le partage lui-même par le canal de son choix
      // (décision produit 28/09/2026).
      const {inviteUrl} = await PF.inviteClubMember(club.id, email);
      document.getElementById('clubInvResult').innerHTML =
        `<div class="invite-linkrow" style="margin-top:8px"><input type="text" id="clubInvLink" readonly value="${inviteUrl}"></div>
         <button class="invite-copy cc-btn" id="clubInvCopy" style="margin-top:6px">${tr('invite.copyLinkBtn')}</button>`;
      const copyBtn = document.getElementById('clubInvCopy');
      if(copyBtn) copyBtn.onclick=()=>{
        const inp=document.getElementById('clubInvLink'); inp.select();
        try{ navigator.clipboard.writeText(inp.value); }catch(err){ document.execCommand && document.execCommand('copy'); }
        toast(tr('toast.lienCopie'));
      };
    }catch(e){
      console.warn('[PF] inviteClubMember:', e);
      document.getElementById('clubInvResult').innerHTML = `<div class="cc-s" style="color:#e5484d;margin-top:8px">Invitation impossible (déjà membre, ou erreur temporaire).</div>`;
    }finally{ btn.disabled=false; }
  };
}

const ADD_ATH_ROW = `<div class="ap-row-add" id="apAddAthlete"><i class="ic ic-send"></i> + Ajouter un athlète</div>`;
function renderAthPicker(){
  const btn=document.getElementById('apBtn'), menu=document.getElementById('apMenu');
  if(!btn || !menu) return;
  if(!ROSTER.length){
    btn.innerHTML = `<span>Aucun athlète</span><span class="ap-chev"></span>`;
    menu.innerHTML = `<div class="ap-head">Aucun athlète lié pour l'instant.</div>` + ADD_ATH_ROW;
    document.getElementById('apAddAthlete').onclick=openAddAthleteChoice;
    return;
  }
  const a = ROSTER[selectedAthleteIdx];
  const forme = athForme(a);
  btn.innerHTML = `<span class="ap-av" style="--ac:${a.color}">${a.ini}</span>
    <span>${a.name}</span>
    <span class="ap-forme" style="--fc:${athFormeColor(forme)}">${forme==null?'—':forme+'%'}</span>
    <span class="ap-chev"></span>`;
  menu.innerHTML = `<div class="ap-head">Mes athlètes · forme du check-in de ce matin</div>` +
    ROSTER.map((x,i)=>apRowHtml(x,i)).join('') + ADD_ATH_ROW;
  menu.querySelectorAll('.ap-row').forEach(r=> r.onclick=()=>selectAthlete(+r.dataset.idx));
  document.getElementById('apAddAthlete').onclick=openAddAthleteChoice;
}
function selectAthlete(i){
  selectedAthleteIdx = i;
  PLAN_CTX = { kind:'coach', clubId:null, athleteId:null };   // son effectif à lui = coach perso
  const a = ROSTER[i];
  document.getElementById('apMenu').hidden = true;
  document.getElementById('apBtn').setAttribute('aria-expanded','false');
  if(rosterIsReal){
    currentAthleteId = a.id;
    if(typeof window.__pf_loadPlanningFor==='function') window.__pf_loadPlanningFor(currentAthleteId);
  } else {
    applyDemoAthlete(i);
  }
  renderAthPicker();
  renderCoachBand();
}
/* Reconstruit le planning affiché pour l'athlète démo i : même trame que le
   plan de base, mais assiduité (done/rpe) et volume propres à chacun. */
function applyDemoAthlete(i){
  const a = COACH_ROSTER[i];
  if(!BASE_PLANNING) BASE_PLANNING = JSON.parse(JSON.stringify(planning));
  for(const k of Object.keys(planning)) delete planning[k];
  const rnd = mulberry(1000 + i*77);
  const todayK = iso(new Date());
  for(const k of Object.keys(BASE_PLANNING)){
    for(const s of BASE_PLANNING[k]){
      if(i>0 && rnd() < a.drop) continue;
      const c = {...s};
      if(i>0 && k < todayK && c.done){
        c.done = rnd() < a.comp;
        if(c.done){
          c.rpe = Math.max(2, Math.min(10, (s.rpe||5) + Math.round((rnd()-0.5)*2)));
          // effort musculaire : plus marqué en course/renfo/Hyrox qu'à vélo/nat
          const musBias = (c.disc==='run'||c.disc==='strength'||c.disc==='hyrox') ? 1 : -1;
          c.rpeMuscle = Math.max(2, Math.min(10, c.rpe + musBias + Math.round((rnd()-0.5)*2)));
        } else { c.rpe = null; c.rpeMuscle = null; }
      }
      (planning[k] ||= []).push(c);
    }
  }
  // séances/cycles attribués en masse à CET athlète (openAssign) : réappliqués
  // après la reconstruction, sinon ils disparaîtraient à chaque bascule
  const extra = ASSIGN_EXTRA[a.id];
  if(extra) for(const k of Object.keys(extra)) (planning[k] ||= []).push(...extra[k]);
  Object.assign(checkin, a.checkin);
  // dispo : ne pas laisser traîner celle de l'athlète précédent si absente
  checkin.dispo = a.checkin.dispo || 'ok';
  checkin.dispoNote = a.checkin.dispoNote || '';
  syncLegacyRace(a);
  updateRaceBanner();
  // matériel : celui que CET athlète a renseigné (vide = vide, on n'invente rien)
  if(typeof GEAR!=='undefined'){ GEAR = JSON.parse(JSON.stringify(a.gear||[])); renderGear(); }
  renderSidebar(); render();
  if(typeof renderCoachBand==='function') renderCoachBand();
}
/* Bandeau coach : identité de l'athlète suivi, forme du matin en anneau,
   détail du check-in et alertes actionnables (usure matériel, course proche,
   assiduité faible). C'est le cockpit "quel athlète je regarde, où il en est". */
/* Bilan d'entraînement d'un athlète, exportable en PDF (impression navigateur).
   Rassemble charge (CTL/ATL/TSB), semaine, records, références, séances
   récentes et matériel dans un document A4 clair et brandé. */
function exportBilan(name){
  try{
    name = name || (typeof ATHLETE_NAME!=='undefined'?ATHLETE_NAME:tr('bilan.athlete'));
    const ref = (typeof ATHLETE_REF!=='undefined')?ATHLETE_REF:{};
    const recs = (typeof RECORDS!=='undefined')?RECORDS:[];
    let gear=[]; try{ gear=(GEAR||[]).filter(g=>g.type==='shoe'); }catch(e){}
    let ctl=null,atl=null,tsb=null;
    try{ const last=buildLoadDaily(new Date(),364).at(-1); ctl=Math.round(last.ctl); atl=Math.round(last.atl); tsb=Math.round(last.tsb); }catch(e){}
    let done=0,tot=0,wtss=0,recent=[];
    try{ const mon=mondayOf(0);
      for(let i=0;i<7;i++){ (planning[iso(addDays(mon,i))]||[]).forEach(s=>{ tot++; wtss+=(s.tss||0); if(s.done)done++; }); }
      for(let i=-7;i<7;i++){ const d=iso(addDays(mon,i)); (planning[d]||[]).forEach(s=>recent.push({date:d,s})); }
    }catch(e){}
    const comp = tot?Math.round(done/tot*100):null;
    recent = recent.slice(-10);
    let race=null; try{ race=UPCOMING_RACES&&UPCOMING_RACES[0]; }catch(e){}
    const REFL={ftp:['FTP','W'],pma:[tr('refs.map'),'W'],cpBike:[tr('refs.bikeCp'),'W'],vma:[tr('refs.vVo2max'),'km/h'],cv:['CV','km/h'],seuilRun:[tr('refs.threshold'),'s/km'],css:['CSS','s/100m'],fcMax:[tr('refs.maxHr'),'bpm'],fcRepos:[tr('refs.restHr'),'bpm']};
    const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
    const dfmt=d=>{ try{ return new Date(d).toLocaleDateString(localeStr(),{weekday:'short',day:'numeric',month:'short'}); }catch(e){ return d; } };
    const today=new Date().toLocaleDateString(localeStr(),{day:'numeric',month:'long',year:'numeric'});
    const tsbCls = tsb==null?'':tsb>=5?'good':tsb>-15?'warn':'bad';
    const compCls = comp==null?'':comp>=85?'good':comp>=60?'warn':'bad';
    const refRows = Object.keys(REFL).filter(k=>ref[k]!=null&&ref[k]!=='').map(k=>`<div class="row"><span class="l">${REFL[k][0]}</span><span class="v">${esc(ref[k])} <em>${REFL[k][1]}</em></span></div>`).join('');
    const recRows = recs.length?recs.map(r=>`<div class="row"><span class="l">${esc(r.d)}</span><span class="v">${esc(r.v)}${r.isNew?` <span class="tag" style="background:#e6f7ef;color:#0a9b6a">${tr('bilan.record')}</span>`:''}</span></div>`).join(''):`<div class="row"><span class="l">${tr('bilan.noRecord')}</span></div>`;
    const sessRows = recent.length?recent.map(({date,s})=>`<tr><td>${dfmt(date)}</td><td>${esc(s.title||s.disc||tr('bilan.session'))}</td><td>${s.tss?esc(s.tss)+' TSS':'—'}</td><td>${s.done?(s.rpe?'RPE '+esc(s.rpe):`<i class="ic ic-check"></i> ${tr('bilan.done')}`):tr('bilan.upcoming')}</td></tr>`).join(''):`<tr><td colspan="4">${tr('bilan.noSessionPeriod')}</td></tr>`;
    const gearRows = gear.length?gear.map(g=>{const p=g.max?Math.round(g.km/g.max*100):0;const c=p>=100?'bad':p>=85?'warn':'good';return `<div class="row"><span class="l">${esc(g.name)}</span><span class="v ${c}">${esc(g.km)} / ${esc(g.max||'?')} km · ${p}%</span></div>`;}).join(''):'';
    const lg=(window.SilI18n?SilI18n.getLang():'fr');
    const html=`<!doctype html><html lang="${lg}"><head><meta charset="utf-8"><title>${tr('bilan.title')} · ${esc(name)}</title><style>
@page{size:A4;margin:13mm}*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:13px/1.5 -apple-system,system-ui,'Segoe UI',Roboto,sans-serif;color:#12203a}
.hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0B1120;padding-bottom:12px}
.wm{font:800 20px/1 system-ui;letter-spacing:.05em;color:#0B1120}.wm b{color:#0F9FBF}
.hd .r{text-align:right;font-size:11px;color:#5a6a86}
h1{font-size:23px;font-weight:800;margin:16px 0 1px;color:#0B1120}.sub{color:#5a6a86;font-size:12px;margin-bottom:14px}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:14px 0 4px}
.kpi{border:1px solid #d8dfec;border-radius:9px;padding:11px 13px}.kpi .v{font:800 21px/1 system-ui;font-variant-numeric:tabular-nums}.kpi .k{font-size:9.5px;text-transform:uppercase;letter-spacing:.06em;color:#5a6a86;margin-top:6px}
.good{color:#0a9b6a}.warn{color:#c67b1b}.bad{color:#c2453f}.acc{color:#0F9FBF}
h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#0B1120;border-bottom:1px solid #d8dfec;padding-bottom:5px;margin:18px 0 8px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:0 30px}.grid2{display:grid;grid-template-columns:1fr 1fr;gap:0 22px}
.row{display:flex;justify-content:space-between;border-bottom:1px dotted #e6ebf3;padding:3px 0;font-size:12px}.row .l{color:#5a6a86}.row .v{font-weight:700}.row em{font-style:normal;color:#8593ad;font-weight:400;font-size:10px}
table{width:100%;border-collapse:collapse;font-size:11.5px}td,th{text-align:left;padding:5px 6px;border-bottom:1px solid #eef1f7}th{font-size:9.5px;text-transform:uppercase;letter-spacing:.05em;color:#5a6a86}
.tag{font-size:9px;font-weight:800;padding:1px 6px;border-radius:99px}
.foot{margin-top:20px;border-top:1px solid #d8dfec;padding-top:9px;font-size:10px;color:#8593ad;display:flex;justify-content:space-between}
.note{font-size:10px;color:#8593ad;margin-top:3px}
</style></head><body>
<div class="hd"><span class="wm">SILL<b>ANCE</b></span><div class="r">${tr('bilan.title')}<br>${today}</div></div>
<h1>${esc(name)}</h1>
<div class="sub">${race?(tr('bilan.goal')+' : '+esc(race.name)+' · J–'+esc(race.inDays!=null?race.inDays:race.days)):tr('bilan.training')}</div>
<div class="kpis">
  <div class="kpi"><div class="v ${tsbCls}">${tsb==null?'—':(tsb>0?'+':'')+tsb}</div><div class="k">${tr('bilan.form')}</div></div>
  <div class="kpi"><div class="v">${ctl==null?'—':ctl}</div><div class="k">${tr('bilan.fitness')}</div></div>
  <div class="kpi"><div class="v">${atl==null?'—':atl}</div><div class="k">${tr('bilan.fatigue')}</div></div>
  <div class="kpi"><div class="v ${compCls}">${comp==null?'—':comp+'%'}</div><div class="k">${tr('bilan.doneWeek')}</div></div>
</div>
<div class="note">${tr('bilan.currentWeek', {done, tot, wtss})}</div>
<div class="cols">
  <div><h2>${tr('records.title')}</h2>${recRows}</div>
  <div><h2>${tr('refs.title')}</h2><div>${refRows||`<div class="row"><span class="l">${tr('bilan.notEntered')}</span></div>`}</div></div>
</div>
<h2>${tr('bilan.recentSessions')}</h2>
<table><thead><tr><th>${tr('invoices.date')}</th><th>${tr('bilan.session')}</th><th>${tr('modal.load')}</th><th>${tr('adherence.status')}</th></tr></thead><tbody>${sessRows}</tbody></table>
${gearRows?(`<h2>${tr('bilan.gearWear')}</h2>`+gearRows):''}
<div class="foot"><span>${tr('bilan.generatedBy')} : ${today}</span><span>sillance.app</span></div>
</body></html>`;
    const w=window.open('','_blank');
    if(!w){ if(typeof toast==='function') toast(tr('toast.autorisePopUpsPourExporter')); return; }
    w.document.write(html); w.document.close();
    const go=()=>{ try{ w.focus(); w.print(); }catch(e){} };
    if(w.document.readyState==='complete') setTimeout(go,300); else w.onload=()=>setTimeout(go,300);
  }catch(e){ console.error('exportBilan',e); if(typeof toast==='function') toast(tr('toast.exportBilanIndisponible'), 'error'); }
}

/* Fiche de progression partageable ("case study") : ce que le coach peut
   montrer à un prospect. Contrairement au Bilan (état des lieux du jour),
   celle-ci raconte un AVANT/APRÈS sur la période — records améliorés
   (déjà détectés via isNew), delta de charge (CTL réel via buildLoadWeeks,
   calculé sur l'historique du planning donc valable en démo ET en réel),
   adhérence, + une citation courte que le coach écrit lui-même. */
function exportCaseStudy(name){
  try{
    name = name || (typeof ATHLETE_NAME!=='undefined'?ATHLETE_NAME:tr('bilan.thisAthlete'));
    const coachName = (window.PF?.profile?.full_name) || tr('bilan.yourCoach');
    const recs = (typeof RECORDS!=='undefined')?RECORDS:[];
    const newRecs = recs.filter(r=>r.isNew);
    const weeks = (typeof buildLoadWeeks==='function') ? buildLoadWeeks() : [];
    const now = weeks.length ? weeks[weeks.length-1] : null;
    const before = weeks.length>12 ? weeks[weeks.length-13] : null;
    const ctlDeltaPct = (now && before && before.ctl) ? Math.round((now.ctl-before.ctl)/before.ctl*100) : null;
    let done=0, tot=0;
    for(let i=0;i<84;i++){ const d=iso(addDays(new Date(),-i)); (planning[d]||[]).forEach(s=>{ tot++; if(s.done) done++; }); }
    const adherence = tot ? Math.round(done/tot*100) : null;
    openMiniPrompt({title:tr('bilan.quotePrompt', {name}), value:'', textarea:true, onSave:(qraw)=>{
    try{
    const quote = (qraw || '').trim();
    const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
    const today=new Date().toLocaleDateString(localeStr(),{day:'numeric',month:'long',year:'numeric'});
    const recRows = newRecs.length ? newRecs.map(r=>`<div class="row"><span class="l">${esc(r.d)}</span><span class="v acc">${esc(r.v)}</span></div>`).join('') : '';
    const lg=(window.SilI18n?SilI18n.getLang():'fr');
    const html=`<!doctype html><html lang="${lg}"><head><meta charset="utf-8"><title>${tr('bilan.progressTitle')} · ${esc(name)}</title><style>
@page{size:A4;margin:13mm}*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font:13px/1.5 -apple-system,system-ui,'Segoe UI',Roboto,sans-serif;color:#12203a}
.hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0B1120;padding-bottom:12px}
.wm{font:800 20px/1 system-ui;letter-spacing:.05em;color:#0B1120}.wm b{color:#0F9FBF}
.hd .r{text-align:right;font-size:11px;color:#5a6a86}
.kicker{font-size:10.5px;text-transform:uppercase;letter-spacing:.1em;color:#0F9FBF;font-weight:800;margin-top:18px}
h1{font-size:26px;font-weight:800;margin:4px 0 14px;color:#0B1120}
.hero{border:1px solid #d8dfec;border-radius:var(--radius);padding:22px;background:#f3fbfd;text-align:center;margin-bottom:16px}
.hero .v{font:800 40px/1 system-ui;color:#0F9FBF}.hero .k{font-size:12px;color:#5a6a86;margin-top:8px}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}
.kpi{border:1px solid #d8dfec;border-radius:9px;padding:12px 13px;text-align:center}.kpi .v{font:800 22px/1 system-ui}.kpi .k{font-size:9.5px;text-transform:uppercase;letter-spacing:.06em;color:#5a6a86;margin-top:6px}
.acc{color:#0F9FBF}
h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#0B1120;border-bottom:1px solid #d8dfec;padding-bottom:5px;margin:18px 0 8px}
.row{display:flex;justify-content:space-between;border-bottom:1px dotted #e6ebf3;padding:4px 0;font-size:12.5px}.row .l{color:#5a6a86}.row .v{font-weight:700}
.quote{font-size:14px;font-style:italic;color:#0B1120;border-left:3px solid #0F9FBF;padding:4px 0 4px 14px;margin-top:16px}
.foot{margin-top:22px;border-top:1px solid #d8dfec;padding-top:9px;font-size:10px;color:#8593ad;display:flex;justify-content:space-between}
</style></head><body>
<div class="hd"><span class="wm">SILL<b>ANCE</b></span><div class="r">${tr('bilan.progressTitle')}<br>${today}</div></div>
<div class="kicker">${tr('bilan.coachingBy', {coachName:esc(coachName)})}</div>
<h1>${esc(name)}</h1>
${ctlDeltaPct!=null ? `<div class="hero"><div class="v">${ctlDeltaPct>0?'+':''}${ctlDeltaPct}%</div><div class="k">${tr('bilan.loadAbsorbed12w')}</div></div>` : ''}
<div class="kpis">
  <div class="kpi"><div class="v acc">${newRecs.length}</div><div class="k">${tr(newRecs.length>1?'bilan.recordsImprovedPlural':'bilan.recordsImprovedSingular', {n:newRecs.length})}</div></div>
  <div class="kpi"><div class="v">${adherence==null?'—':adherence+'%'}</div><div class="k">${tr('bilan.planAdherence')}</div></div>
  <div class="kpi"><div class="v">${now?now.ctl:'—'}</div><div class="k">${tr('bilan.currentFitness')}</div></div>
</div>
${recRows?(`<h2>${tr('bilan.recordsBeaten')}</h2>${recRows}`):''}
${quote?(`<div class="quote">« ${esc(quote)} »<br><span style="font-style:normal;font-size:11px;color:#5a6a86">— ${esc(coachName)}</span></div>`):''}
<div class="foot"><span>${tr('bilan.generatedBy')} : ${today}</span><span>sillance.app</span></div>
</body></html>`;
    const w=window.open('','_blank');
    if(!w){ if(typeof toast==='function') toast(tr('toast.autorisePopUpsPourExporter2')); return; }
    w.document.write(html); w.document.close();
    const go=()=>{ try{ w.focus(); w.print(); }catch(e){} };
    if(w.document.readyState==='complete') setTimeout(go,300); else w.onload=()=>setTimeout(go,300);
    }catch(e){ console.error('exportCaseStudy',e); if(typeof toast==='function') toast(tr('toast.exportIndisponible'), 'error'); }
    }});
  }catch(e){ console.error('exportCaseStudy',e); if(typeof toast==='function') toast(tr('toast.exportIndisponible'), 'error'); }
}

function renderCoachBand(){
  const band = document.getElementById('coachBand'); if(!band) return;
  const a = ROSTER[selectedAthleteIdx]; if(!a){ band.innerHTML=''; return; }
  const forme = athForme(a), fc = athFormeColor(forme);
  const C = 2*Math.PI*30;
  const dash = forme==null ? 0 : C*forme/100;
  // GEAR est déclaré (let) plus bas dans le script : au premier rendu il est
  // encore en zone morte temporelle -> on lit via try/catch plutôt que typeof.
  let gearList = []; try{ gearList = GEAR || []; }catch(e){}
  const worn = gearList.filter(g=>g.type==='shoe' && g.max>0 && g.km/g.max>=0.85);
  let done=0, tot=0;
  const mon = mondayOf(0);
  for(let i=0;i<7;i++){ (planning[iso(addDays(mon,i))]||[]).forEach(s=>{ tot++; if(s.done) done++; }); }
  const compPct = tot ? Math.round(done/tot*100) : null;
  const flags = [];
  worn.slice(0,2).forEach(g=>{ const p=Math.round(g.km/g.max*100);
    flags.push(`<span class="cb-flag ${p>=100?'danger':'warn'}"><i class="ic ic-shoe"></i>${tr('coachBand.wearPct', {name:g.name, p})}</span>`); });
  if(a.race && a.race.days<=14) flags.push(`<span class="cb-flag warn"><i class="ic ic-flag"></i>${tr('coachBand.raceInDays', {days:a.race.days})}</span>`);
  if(compPct!=null && compPct<60) flags.push(`<span class="cb-flag danger"><i class="ic ic-alert-triangle"></i>${tr('coachBand.lowCompletion', {pct:compPct})}</span>`);
  const dk = athDispo(a);
  if(dk && dk!=='ok'){
    const d = DISPO_META[dk];
    flags.unshift(`<span class="cb-flag ${dk==='fatigue'?'warn':'danger'}"><i class="ic ${d.ic}"></i>${d.l}${a.checkin.dispoNote?' · '+dispoSafe(a.checkin.dispoNote):''}</span>`);
  }
  const hs = a.checkin && hrvStatus(a.checkin.hrv, ATHLETE_REF.hrvBase);
  if(hs && (hs.level==='low'||hs.level==='warn')){
    flags.unshift(`<span class="cb-flag ${hs.level==='low'?'danger':'warn'}"><i class="ic ic-refresh"></i>${hs.txt} : ${a.checkin.hrv} ms (${hs.pct}% vs base)</span>`);
  }
  const cp = athCycle(a);
  if(cp && (cp==='menstrual' || cp==='luteal' || cp==='ovulation')){
    const cm = CYCLE_META[cp];
    flags.push(`<span class="cb-flag" style="border-color:color-mix(in srgb,${cm.c} 45%,var(--line));color:${cm.c}"><i class="ic ${cm.ic}"></i>${tr('coachBand.cycle')} · ${cm.l} : ${cm.tip}</span>`);
  }
  if(a.refsUpdatedAt){
    const refsAge = Math.floor((Date.now()-new Date(a.refsUpdatedAt).getTime())/86400000);
    if(refsAge>=90) flags.push(`<span class="cb-flag warn"><i class="ic ic-target"></i>${tr('coachBand.refsNotRetested', {days:refsAge})}</span>`);
  }
  if(!flags.length) flags.push(`<span class="cb-flag ok"><i class="ic ic-check"></i>${tr('coachBand.nothingToReport')}</span>`);
  // semaine SUIVANTE planifiée pour cet athlète (pas la semaine en cours) :
  // la case "prévenir" n'a de sens que s'il y a déjà quelque chose à annoncer.
  const nextMon = mondayOf(1);
  let nextTot=0; for(let i=0;i<7;i++){ (planning[iso(addDays(nextMon,i))]||[]).forEach(()=>nextTot++); }
  const ck = a.checkin;
  band.style.setProperty('--cbc', a.color);
  band.innerHTML = `
    <div class="cb-id">
      <span class="cb-av">${a.ini}</span>
      <div>
        <div class="cb-kicker">${tr('athPicker.trackedAthlete')}</div>
        <div class="cb-name">${a.name}</div>
        ${a.race?`<div class="cb-race"><i class="ic ic-flag"></i>${a.race.name} <b>J–${a.race.days}</b></div>`:''}
        <button class="cb-bilan" id="bilanBtn" title="${tr('coachBand.exportBilanPdf')}"><i class="ic ic-download"></i> ${tr('coachBand.bilanPdf')}</button>
        <button class="cb-bilan" id="caseStudyBtn" title="${tr('coachBand.caseStudyTitle')}"><i class="ic ic-sparkles"></i> ${tr('coachBand.caseStudy')}</button>
        ${a.race?`<button class="cb-bilan" id="shareSpecBtn" title="${tr('coachBand.shareRaceLinkTitle')}"><i class="ic ic-link"></i> ${tr('coachBand.shareRace')}</button>`:''}
        <button class="cb-bilan" id="zonesBtn" title="${tr('coachBand.customizeZonesTitle')}"><i class="ic ic-target"></i> ${tr('coachBand.zones')}</button>
        <button class="cb-bilan" id="profilBtn" title="Profil de performance : vitesse ou endurance, sport par sport"><i class="ic ic-chart"></i> Profil</button>
        <button class="cb-bilan" id="profileBtn" title="${tr('coachBand.athleteProfileTitle')}"><i class="ic ic-user"></i> ${tr('coachBand.athleteProfile')}</button>
        <button class="cb-bilan" id="seasonBtn" title="${tr('season.title')}"><i class="ic ic-calendar"></i> ${tr('season.btn')}</button>
        <button class="cb-bilan" id="gearBtn" title="${tr('gear.coachAccessTitle')}"><i class="ic ic-shoe"></i> ${tr('nav.materiel')}</button>
      </div>
    </div>
    <div class="cb-forme">
      <div class="cb-ring">
        <svg width="72" height="72" viewBox="0 0 72 72">
          <circle cx="36" cy="36" r="30" fill="none" stroke="var(--line-strong)" stroke-width="5"/>
          <circle cx="36" cy="36" r="30" fill="none" stroke="${fc}" stroke-width="5" stroke-linecap="round"
            stroke-dasharray="${dash.toFixed(1)} ${C.toFixed(1)}"/>
        </svg>
        <span class="pct" style="color:${fc}">${forme==null?'—':forme+'%'}</span>
      </div>
      <div class="cb-fdetail">
        <div class="cb-kicker">${tr('coachBand.thisMorningCheckin')}</div>
        <div class="cb-note" style="color:${fc}">${forme==null?tr('coachBand.noCheckinYet'):athNote(forme)}</div>
        ${ck?`<div class="cb-checkin">
          <span><i class="ic ic-moon"></i>${ck.sommeil}/10</span>
          <span><i class="ic ic-battery"></i>${ck.fatigue}/10</span>
          <span><i class="ic ic-zap"></i>${ck.motivation}/10</span>
          ${(()=>{ const hs=hrvStatus(ck.hrv, ATHLETE_REF.hrvBase); return hs?`<span class="cb-hrv" style="color:${hs.c}" title="${hs.txt} (${ck.hrv} ms)"><i class="ic ic-refresh"></i>HRV ${ck.hrv}</span>`:''; })()}
          ${(()=>{ const cp=athCycle(a); return cp?`<span class="cb-cycle" style="color:${CYCLE_META[cp].c}" title="${CYCLE_META[cp].tip}"><i class="ic ${CYCLE_META[cp].ic}"></i>${CYCLE_META[cp].l}</span>`:''; })()}
        </div>`:''}
      </div>
    </div>
    <div class="cb-flags">${flags.join('')}</div>
    ${nextTot>0 ? `<label class="cb-notify">
      <input type="checkbox" id="cbNotifyReady">
      ${tr('coachBand.notifyReady', {name:a.name})}
    </label>` : ''}`;
  const _bb=document.getElementById('bilanBtn'); if(_bb) _bb.onclick=()=>exportBilan(a.name);
  const _csb=document.getElementById('caseStudyBtn'); if(_csb) _csb.onclick=()=>exportCaseStudy(a.name);
  const _ssb=document.getElementById('shareSpecBtn'); if(_ssb) _ssb.onclick=()=>openSpectatorShare(a.id);
  const _zb=document.getElementById('zonesBtn'); if(_zb) _zb.onclick=()=>openZoneEditor();
  // Profil de performance (démo 15/11/2026) : vitesse ↔ endurance par sport, forces et points à travailler
  const _pfb=document.getElementById('profilBtn'); if(_pfb) _pfb.onclick=()=>{ if(!window.SilProfil) return;
    window.SilProfil.open(ATHLETE_REF, { name: a&&a.name, both:true, durability: window.PF?.user ? (ATHLETE_REF.durability||[]) : [3.4,4.9,6.1,4.2] }); };
  const _pb=document.getElementById('profileBtn'); if(_pb) _pb.onclick=()=>openAthleteProfile(a.id);
  const _seb=document.getElementById('seasonBtn'); if(_seb) _seb.onclick=()=>openSeasonCalendar(a);
  // Accès direct au matériel de l'athlète suivi (07/10/2026, demandé par
  // Rowan) : avant, le coach ne voyait le matériel qu'en ouvrant l'analyse
  // d'UNE séance précise — ce bouton y amène directement, pour conseiller
  // une paire sans dépendre d'avoir une séance déjà ouverte.
  const _gb=document.getElementById('gearBtn');
  if(_gb) _gb.onclick=()=>{
    revealAnalysis();
    setTimeout(()=>{ const el=document.getElementById('gear'); if(el) el.scrollIntoView({behavior:'smooth', block:'start'}); }, 100);
  };
  const _cbn=document.getElementById('cbNotifyReady');
  if(_cbn) _cbn.onchange=(ev)=>{
    if(!ev.target.checked) return;
    const done=()=>toast(tr('toast.athleteNotifiedReady', {name:a.name}));
    if(window.PF?.user && PF.notifyWeekReady){
      PF.notifyWeekReady(a.id, iso(nextMon)).then(done).catch(e=>{ console.warn('[PF] notifyWeekReady:', e); toast(tr('toast.portailIndisponible'), 'error'); ev.target.checked=false; });
    } else { done(); ev.target.checked=false; }
  };
}

/* ---- Fiche athlète (coach) : VO2max, parcours, records, blessures, habitudes ---- */
let profileAthId = null;
function profRowHTML(kind, i, a, b){
  if(kind==='record'){
    return `<div class="prof-row" data-i="${i}">
      <input type="text" placeholder="${tr('profile.eg10km')}" data-f="d" value="${dispoSafe(a||'')}">
      <input type="text" placeholder="${tr('profile.eg3820')}" data-f="v" value="${dispoSafe(b||'')}">
      <button class="prof-row-del" type="button" data-act="delrow" title="${tr('common.delete')}"><i class="ic ic-x"></i></button>
    </div>`;
  }
  return `<div class="prof-row" data-i="${i}">
    <input type="date" data-f="date" value="${a||''}" style="flex:0 0 150px">
    <input type="text" placeholder="${tr('profile.egInjury')}" data-f="desc" value="${dispoSafe(b||'')}">
    <button class="prof-row-del" type="button" data-act="delrow" title="${tr('common.delete')}"><i class="ic ic-x"></i></button>
  </div>`;
}
function wireProfRows(boxId, list, rerender){
  document.getElementById(boxId).querySelectorAll('[data-act="delrow"]').forEach(btn=>{
    btn.onclick=()=>{ const i=+btn.closest('.prof-row').dataset.i; list.splice(i,1); rerender(list); };
  });
}
function renderProfRecords(list){
  document.getElementById('profRecords').innerHTML = list.map((r,i)=>profRowHTML('record',i,r.d,r.v)).join('') || `<p class="club-hint">${tr('profile.noRecordEntered')}</p>`;
  wireProfRows('profRecords', list, renderProfRecords);
}
function renderProfInjuries(list){
  document.getElementById('profInjuries').innerHTML = list.map((r,i)=>profRowHTML('injury',i,r.date,r.desc)).join('') || `<p class="club-hint">${tr('profile.noInjuryEntered')}</p>`;
  wireProfRows('profInjuries', list, renderProfInjuries);
}
function renderProfDebriefs(aid){
  const el = document.getElementById('profDebriefs'); if(!el) return;
  el.innerHTML = debriefsBlockHTML(debriefsFor(aid), tr('profile.noDebriefFromAthlete'));
}
function renderProfCoTeam(aid){
  const el = document.getElementById('profCoTeam'); if(!el) return;
  el.innerHTML = coTeamBlockHTML(aid, 'coach');
  wireCoTeamActions(el);
}
function openAthleteProfile(aid){
  const a = ROSTER.find(x=>x.id===aid); if(!a) return;
  profileAthId = aid;
  const p = athleteProfile(aid);
  document.getElementById('profileAthName').textContent = a.name;
  document.getElementById('profVo2max').value = p.vo2max ?? '';
  document.getElementById('profBackground').value = p.background || '';
  document.getElementById('profDiet').value = p.diet || '';
  document.getElementById('profWork').value = p.work || '';
  renderProfRecords(p.records);
  renderProfInjuries(p.injuries);
  renderProfDebriefs(aid);
  renderProfCoTeam(aid);
  if(window.PF?.user && rosterIsReal){
    PF.getRaceDebriefs(aid).then(list=>{ RACE_DEBRIEFS[aid]=list; renderProfDebriefs(aid); })
      .catch(e=> console.warn('[PF] getRaceDebriefs :', e));
    Promise.all([PF.getCoTeam(aid), PF.getPendingCoCoachRequests(aid)]).then(([team, pending])=>{
      CO_TEAM[aid] = team.map(t=>({ id:t.id, coachId:t.coach_id, roleLabel:t.role_label, coach:t.coach }));
      CO_PENDING[aid] = pending.map(p=>({ id:p.id, coachEmail:p.coach_email, roleLabel:p.role_label, requestedByRole:p.requested_by_role }));
      renderProfCoTeam(aid);
    }).catch(e=> console.warn('[PF] getCoTeam/getPendingCoCoachRequests :', e));
  }
  document.getElementById('profileOverlay').classList.add('open');
}
/* ---- débrief de course (athlète) ---- */
function openDebrief(){
  ['dbRace','dbResult','dbFelt','dbWeather','dbGood','dbBad'].forEach(id=> document.getElementById(id).value='');
  document.getElementById('dbDate').value = iso(new Date());
  document.getElementById('dbNutrition').value = 'oui';
  document.getElementById('debriefOverlay').classList.add('open');
}
function saveDebrief(){
  const race = document.getElementById('dbRace').value.trim();
  const date = document.getElementById('dbDate').value;
  if(!race || !date){ toast(tr('toast.renseigneMoinsNomCourseEt')); return; }
  const d = { race, date,
    result: document.getElementById('dbResult').value.trim(),
    felt: document.getElementById('dbFelt').value.trim(),
    nutrition: document.getElementById('dbNutrition').value,
    weather: document.getElementById('dbWeather').value.trim(),
    good: document.getElementById('dbGood').value.trim(),
    bad: document.getElementById('dbBad').value.trim() };
  const key = myDebriefKey();
  const list = debriefsFor(key);
  const dup = list.findIndex(x=>x.race===d.race && x.date===d.date);
  if(dup>-1) list[dup]=d; else list.push(d);
  if(window.PF?.user){
    PF.saveRaceDebrief({ raceName:d.race, raceDate:d.date, result:d.result, felt:d.felt,
      nutrition:d.nutrition, weather:d.weather, good:d.good, bad:d.bad })
      .catch(e=> console.warn('[PF] saveRaceDebrief échoué :', e));
  }
  document.getElementById('debriefOverlay').classList.remove('open');
  renderSidebar();
  toast(tr('toast.debriefEnregistre'));
}
(function initDebrief(){
  const ov=document.getElementById('debriefOverlay'); if(!ov) return;
  document.getElementById('debriefSave').addEventListener('click', saveDebrief);
  document.getElementById('debriefClose').addEventListener('click', ()=> ov.classList.remove('open'));
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
})();

/* ---- mode spectateur : lien public (sans compte) pour une course ---- */
let spectatorTargetAthleteId = null;
function openSpectatorShare(athleteId){
  const race = currentRace();
  if(!race){ toast(tr('spectator.noUpcomingRace')); return; }
  spectatorTargetAthleteId = athleteId;
  document.getElementById('specRaceName').textContent = race.name;
  document.getElementById('specNotes').value = '';
  document.getElementById('specLinkResult').innerHTML = '';
  document.getElementById('spectatorOverlay').classList.add('open');
}
async function generateSpectatorLink(){
  const race = currentRace(); if(!race) return;
  const notes = document.getElementById('specNotes').value.trim();
  const resEl = document.getElementById('specLinkResult');
  if(!window.PF?.user){
    resEl.innerHTML = `<p class="club-hint">${tr('spectator.availableOnceConnected')}</p>`;
    return;
  }
  try{
    const row = await PF.getOrCreateSpectatorLink(spectatorTargetAthleteId, race.name, race.date, notes);
    const base = location.href.replace(/[^/]*$/, '');
    const url = `${base}spectateur.html?token=${row.token}`;
    resEl.innerHTML = `<input type="text" readonly value="${url}" id="specUrl" style="width:100%;box-sizing:border-box;margin-bottom:6px">
      <button class="btn btn-secondary" id="specCopy" type="button" style="width:100%">${tr('invite.copyLinkBtn')}</button>`;
    document.getElementById('specUrl').onclick = function(){ this.select(); };
    document.getElementById('specCopy').onclick = ()=>{ navigator.clipboard.writeText(url).then(()=> toast(tr('toast.lienCopie'))); };
  }catch(e){ console.warn('[PF] getOrCreateSpectatorLink :', e); resEl.innerHTML = `<p class="club-hint">${tr('spectator.linkUnavailable')}</p>`; }
}
(function initSpectator(){
  const ov=document.getElementById('spectatorOverlay'); if(!ov) return;
  document.getElementById('specGenerate').addEventListener('click', generateSpectatorLink);
  document.getElementById('spectatorClose').addEventListener('click', ()=> ov.classList.remove('open'));
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
})();
function saveAthleteProfile(){
  if(!profileAthId) return;
  const a = ROSTER.find(x=>x.id===profileAthId);
  const p = athleteProfile(profileAthId);
  const vo2 = document.getElementById('profVo2max').value;
  p.vo2max = vo2==='' ? null : +vo2;
  p.background = document.getElementById('profBackground').value.trim();
  p.diet = document.getElementById('profDiet').value.trim();
  p.work = document.getElementById('profWork').value.trim();
  p.records = [...document.querySelectorAll('#profRecords .prof-row')].map(row=>({
    d: row.querySelector('[data-f="d"]').value.trim(),
    v: row.querySelector('[data-f="v"]').value.trim()
  })).filter(r=>r.d || r.v);
  p.injuries = [...document.querySelectorAll('#profInjuries .prof-row')].map(row=>({
    date: row.querySelector('[data-f="date"]').value,
    desc: row.querySelector('[data-f="desc"]').value.trim()
  })).filter(r=>r.date || r.desc);
  document.getElementById('profileOverlay').classList.remove('open');
  toast(tr('profile.updatedFor', {name:a?a.name:tr('bilan.thisAthlete')}));
}
(function initAthleteProfile(){
  const ov=document.getElementById('profileOverlay'); if(!ov) return;
  document.getElementById('profileSave').addEventListener('click', saveAthleteProfile);
  document.getElementById('profileClose').addEventListener('click', ()=> ov.classList.remove('open'));
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
  document.getElementById('profAddRecord').addEventListener('click', ()=>{
    const p = athleteProfile(profileAthId);
    p.records.push({d:'', v:''});
    renderProfRecords(p.records);
  });
  document.getElementById('profAddInjury').addEventListener('click', ()=>{
    const p = athleteProfile(profileAthId);
    p.injuries.push({date:'', desc:''});
    renderProfInjuries(p.injuries);
  });
})();

(function initAthPicker(){
  const btn=document.getElementById('apBtn'), menu=document.getElementById('apMenu');
  if(!btn) return;
  btn.addEventListener('click', e=>{
    e.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', e=>{
    if(!menu.hidden && !menu.contains(e.target)){ menu.hidden = true; btn.setAttribute('aria-expanded','false'); }
  });
  renderAthPicker();
  updatePlanAthleteVisibility();
  renderCoachBand();
})();
// Onglet d'arrivée côté athlète : « Forme & courses », pour qu'il remplisse son check-in du jour tout de suite (13/11/2026, demande Rowan).
let athView = 'forme';
function updateVideolibVisibility(){
  // mode club : panneau club via attribut body ; sinon onglets athlète
  document.body.removeAttribute('data-clubview');
  document.body.removeAttribute('data-athview');
  if(mode==='club'){
    document.body.setAttribute('data-clubview', '1');
  } else if(mode==='athlete'){
    document.body.setAttribute('data-athview', athView);
  }
  document.querySelectorAll('.ath-tab').forEach(b=> b.classList.toggle('active', b.dataset.tab===athView));
  // Matériel : côté coach, c'est celui que l'athlète a renseigné (lecture seule)
  const gt=document.getElementById('gearTitle'), gs=document.getElementById('gearSub');
  if(gt) gt.innerHTML = mode==='coach' ? tr('gear.titleCoach') : tr('gear.titleAthlete');
  if(gs) gs.textContent = mode==='coach'
    ? tr('gear.subCoach')
    : tr('gear.subAthlete');
  // inventaire (sillance-equipment.js) : lecture seule côté coach
  window.SilEquip?.setReadOnly(mode==='coach');
}
// branchement des onglets
document.querySelectorAll('.ath-tab').forEach(b=>{
  b.addEventListener('click', ()=>{
    athView = b.dataset.tab;
    updateVideolibVisibility();
    window.scrollTo({top:0, behavior:'smooth'});
  });
});

/* ---------- Thème clair / sombre ----------
   Interrupteur façon switch (07/10/2026, même composant que la landing) :
   l'icône soleil/lune visible est gérée en CSS (body.light .tt-sun/.tt-moon),
   ce bloc ne pose plus que la classe + la persistance. Préférence mémorisée
   (clé sil_theme, PARTAGÉE avec la landing — un choix fait d'un côté du site
   s'applique à l'autre) ; à défaut, auto selon l'heure comme avant. */
(function themeInit(){
  const btn=document.getElementById('themeBtn');
  const THEME_KEY='sil_theme';
  function apply(light, persist){
    document.body.classList.toggle('light', light);
    if(btn) btn.setAttribute('aria-pressed', light?'true':'false');
    if(btn) btn.title = light ? tr('theme.switchDark') : tr('theme.switchLight');
    if(typeof rebuildCharts==='function') setTimeout(rebuildCharts, 0);
    if(persist){ try{ localStorage.setItem(THEME_KEY, light?'light':'dark'); }catch(e){} }
  }
  let saved=null; try{ saved=localStorage.getItem(THEME_KEY); }catch(e){}
  if(saved==='light'||saved==='dark') apply(saved==='light', false);
  else { const h = new Date().getHours(); apply(h>=7 && h<19, false); }
  if(btn) btn.addEventListener('click', ()=> apply(!document.body.classList.contains('light'), true));
})();

/* ============================================================
   INTERFACE CLUB — créneaux collectifs, athlètes, présences
   ------------------------------------------------------------
   Le gestionnaire crée des créneaux ; les athlètes du club s'y
   inscrivent (démo : on simule l'inscription de "moi"). Sert aux
   clubs de sport d'endurance : triathlon, course à pied, natation, cyclisme.
   Backend : persister clubs, athlètes, créneaux et inscriptions ;
   brancher un paiement pour les créneaux tarifés.
   ============================================================ */
const CLUB_ATHLETES = [
  {id:'a1', name:'Romain Dubois', disc:'tri', since:'2023', group:'g3', offer:'coach', coach:'Éric', level:'confirme', licence:{fed:'FFTri', num:'4501234', medCertUntil:'2027-02-10'}},
  {id:'a2', name:'Léa Martin', disc:'tri', since:'2024', group:'g4', offer:'sub', minor:true, level:'debutant', licence:{fed:'FFTri', num:'4509876', medCertUntil:'2026-09-10'}},
  {id:'a3', name:'Karim Benali', disc:'bike', since:'2025', group:'g6', offer:'coach', coach:'Karim', level:'competition', licence:{fed:'FFC', num:'1122334', medCertUntil:'2027-01-20'}},
  {id:'a4', name:'Sophie Laurent', disc:'tri', since:'2022', group:'g5', offer:'sub', level:'confirme', licence:{fed:'FFTri', num:'4498765', medCertUntil:'2026-05-30'}},
  {id:'a5', name:'Tom Variable', disc:'bike', since:'2025', group:'g6', offer:'sub', level:'debutant'},
  {id:'a6', name:'Inès Rousseau', disc:'tri', since:'2024', group:'g1', offer:'sub', minor:true, level:'debutant', youthTracked:true, guardian:{name:'Claire Rousseau', email:'claire.rousseau@example.com'}, consentAt:'2026-01-12', licence:{fed:'FFTri', num:'4587654', medCertUntil:'2027-04-01'}},
  {id:'a7', name:'Lucas Petit', disc:'tri', since:'2023', group:'g2', offer:'coach', coach:'Julie', level:'competition', youthTracked:true, licence:{fed:'FFTri', num:'4523456', medCertUntil:'2026-12-15'}},
  {id:'a8', name:'Marie Girard', disc:'bike', since:'2025', group:'g6', offer:'sub', level:'confirme'},
  {id:'a9', name:'Nolan Faure', disc:'tri', since:'2025', group:'g2', offer:'sub', minor:true, level:'debutant', youthTracked:true, guardian:{name:'Sabrina Faure', email:'sabrina.faure@example.com'}, consentAt:'2026-02-03', licence:{fed:'FFTri', num:'4591122', medCertUntil:'2027-03-05'}}
];
const CLUB_LEVELS = [
  {id:'debutant', get name(){return tr('level.debutant')}},
  {id:'confirme', get name(){return tr('level.confirme')}},
  {id:'competition', get name(){return tr('level.competition')}},
];
/* groupes du club : le gestionnaire les crée et y affecte des athlètes.
   Sert à cibler les créneaux (ex. un créneau réservé au groupe Compétition). */
let CLUB_GROUPS = [
  {id:'g1', get name(){return tr('grp.g1.name')}, color:'#2FD9FF', get desc(){return tr('grp.g1.desc')}},
  {id:'g2', get name(){return tr('grp.g2.name')}, color:'#FF5470', get desc(){return tr('grp.g2.desc')}},
  {id:'g3', get name(){return tr('grp.g3.name')}, color:'#FFB13D', get desc(){return tr('grp.g3.desc')}},
  {id:'g4', get name(){return tr('grp.g4.name')}, color:'#9D7BFF', get desc(){return tr('grp.g4.desc')}},
  {id:'g5', get name(){return tr('grp.g5.name')}, color:'#39E6A3', get desc(){return tr('grp.g5.desc')}},
  {id:'g6', get name(){return tr('grp.g6.name')}, color:'#FF8A3D', get desc(){return tr('grp.g6.desc')}}
];
function clubGroup(id){ return CLUB_GROUPS.find(g=>g.id===id); }
/* Un créneau cible 0 (tout le club), 1 ou plusieurs groupes (0059 —
   avant, un seul groupe possible ou aucun). Deux helpers pour ne pas
   répéter cette logique partout où un créneau est affiché/filtré. */
function creneauGroups(c){ return (c.groups||[]).map(clubGroup).filter(Boolean); }
function creneauCanSee(c, member){
  if(!c.groups || !c.groups.length) return true;
  return !!(member && member.group && c.groups.includes(member.group));
}
const CLUB_DAYS = [tr('day.mon'),tr('day.tue'),tr('day.wed'),tr('day.thu'),tr('day.fri'),tr('day.sat'),tr('day.sun')];
let CRENEAUX = [
  {id:'c1', disc:'run', get title(){return tr('cre.c1.title')}, day:1, time:'18:30', dur:90, place:'Stade Nelson Paillou, Muret', cap:24, coach:'Éric', price:0, attendees:['a1','a2','a4','a7'], declined:['a3'], groups:['g2','g3']},
  {id:'c2', disc:'swim', get title(){return tr('cre.c2.title')}, day:2, time:'12:15', dur:60, place:'Piscine Nakache, Muret', cap:16, coach:'Julie', price:0, attendees:['a2','a6'], groups:[]},
  {id:'c3', disc:'bike', get title(){return tr('cre.c3.title')}, day:5, time:'19:00', dur:150, place:'Départ Vélodrome, Muret', cap:12, coach:'Karim', price:0, attendees:['a3','a5','a8'], groups:['g6']},
  {id:'c4', disc:'bike', get title(){return tr('cre.c4.title')}, day:6, time:'08:00', dur:180, place:'Départ Base de loisirs, Muret', cap:30, coach:'Éric', price:0, attendees:['a1','a4','a7'], groups:[]}
];
/* ============================================================
   SUIVI JEUNE — chronos de référence (natation / course à pied)
   ------------------------------------------------------------
   Prototype front uniquement (pas de table backend pour l'instant).
   Épreuves fixes volontairement : ce sont les tests que les clubs
   font vraiment passer à leurs jeunes (100/200/400m nage libre,
   1km/2km course à pied). backend réel plus tard : PF.saveTestTime(...).
   ============================================================ */
const TEST_EVENTS = {
  swim: ['100m NL','200m NL','400m NL'],
  run: ['1 km','2 km']
};
let TEST_TIMES = [
  {id:'tt1', athleteId:'a6', date:'2026-01-20', disc:'swim', event:'100m NL', time:'1:38.40'},
  {id:'tt2', athleteId:'a6', date:'2026-04-14', disc:'swim', event:'100m NL', time:'1:32.10'},
  {id:'tt3', athleteId:'a6', date:'2026-06-09', disc:'swim', event:'100m NL', time:'1:28.75'},
  {id:'tt4', athleteId:'a6', date:'2026-04-14', disc:'run', event:'1 km', time:'4:52'},
  {id:'tt5', athleteId:'a6', date:'2026-06-09', disc:'run', event:'1 km', time:'4:37'},
  {id:'tt6', athleteId:'a9', date:'2026-02-10', disc:'swim', event:'200m NL', time:'3:25.00'},
  {id:'tt7', athleteId:'a9', date:'2026-05-18', disc:'swim', event:'200m NL', time:'3:11.60'},
  {id:'tt8', athleteId:'a9', date:'2026-05-18', disc:'run', event:'2 km', time:'10:48'}
];

/* ============================================================
   COMPÉTITIONS OBJECTIF — le coach fixe des compétitions dans
   l'année (départemental → régional → France si qualifié), les
   jeunes (ou leurs parents) confirment ou déclinent leur
   participation. Prototype front : le coach simule la réponse
   athlète/parent pendant la démo. Backend réel plus tard : table
   proche de `races` (0049_races.sql) + une table de réponses,
   RLS coach écrit / athlète répond / lien public pour le parent
   d'un mineur, sur le modèle de spectateur.html.
   ============================================================ */
let COMPETITIONS = [
  {id:'cp1', name:'Sélectif départemental CAP', date:'2026-10-18', level:'departemental', targetGroupId:'g1'},
  {id:'cp2', name:'Championnat régional triathlon jeunes', date:'2026-11-22', level:'regional', targetGroupId:'g2'},
  {id:'cp3', name:'Duathlon de Muret', date:'2026-12-06', level:'departemental', targetGroupId:'g3'}
];
/* clé "compId:athleteId" -> {status:'pending'|'confirmed'|'declined'} */
let COMPETITION_RESPONSES = {
  'cp1:a6': {status:'confirmed'},
  'cp2:a7': {status:'pending'},
  'cp2:a9': {status:'pending'}
};
function compResponseKey(compId, athleteId){ return compId+':'+athleteId; }
function competitionTargets(comp){ return CLUB_ATHLETES.filter(a=>a.group===comp.targetGroupId); }

// l'athlète "moi" dans CLUB_ATHLETES — 'a1' en démo ; réassigné (setMeClubId,
// hydrate club) à ma propre ligne club_members quand je suis connecté, sinon
// TOUT le module d'auto-inscription au créneau (join/confirm) restait câblé
// en dur sur le compte démo pour n'importe quel utilisateur réel (audit
// 29/09/2026 — jusque-là aucune inscription réelle n'était même possible).
let ME_CLUB_ID = 'a1';
let clubView = 'dash';

/* demandes d'adhésion en attente (arrivées via le lien d'invitation) */
let JOIN_REQUESTS = [
  {id:'r1', name:'Hugo Mercier', disc:'tri', get msg(){return tr('joinReq.r1')}},
  {id:'r2', name:'Camille Faure', disc:'bike', get msg(){return tr('joinReq.r2')}}
];
/* noms fictifs pour simuler de nouvelles demandes (démo) */
const DEMO_NAMES = ['Antoine Roche','Julie Vasseur','Nadia Lefort','Paul Chevalier','Emma Bonnet','Yanis Khelifi'];
let demoNameIdx = 0;

function initials(name){ return name.split(' ').map(w=>w[0]).slice(0,2).join('').toUpperCase(); }
const CLUB_DISC_LABEL = {get tri(){return tr('clubDisc.tri')}, get run(){return tr('clubDisc.run')}, get swim(){return tr('clubDisc.swim')}, get bike(){return tr('clubDisc.bike')}};

function renderClubStats(){
  const el = document.getElementById('clubStats'); if(!el) return; // bandeau retiré : no-op
  const totalSpots = CRENEAUX.reduce((a,c)=>a+c.attendees.length,0);
  const paid = CRENEAUX.filter(c=>c.price>0).length;
  el.innerHTML = [
    {v:CLUB_ATHLETES.length, k:tr('club.athletes')},
    {v:CRENEAUX.length, k:tr('club.slots')},
    {v:totalSpots, k:tr('club.registrations')},
    {v:paid, k:tr('club.aLaCarte')}
  ].map(s=>`<div class="club-stat"><div class="v">${s.v}</div><div class="k">${s.k}</div></div>`).join('');
}

/* ===========================================================
   REFONTE CLUB — Tableau de bord / Facturation / Offres
   (ops + argent, zéro analyse : la data reste côté coach)
   =========================================================== */
const CLUB_OFFERS = [
  {id:'sub', get name(){return tr('clubOffer.sub.name')}, price:59, unit:'/ mois', feature:false,
   get pitch(){return tr('clubOffer.sub.pitch')},
   get inc(){return [tr('clubOffer.sub.inc1'),tr('clubOffer.sub.inc2'),tr('clubOffer.sub.inc3')]},
   get who(){return tr('clubOffer.sub.who')}},
  {id:'coach', get name(){return tr('clubOffer.coach.name')}, price:119, unit:'/ mois', feature:true,
   get pitch(){return tr('clubOffer.coach.pitch')},
   get inc(){return [tr('clubOffer.coach.inc1'),tr('clubOffer.coach.inc2'),tr('clubOffer.coach.inc3'),tr('clubOffer.coach.inc4')]},
   get who(){return tr('clubOffer.coach.who')}}
];
const clubOffer = id => CLUB_OFFERS.find(o=>o.id===id) || CLUB_OFFERS[0];
const COACH_OFFER = { get name(){return tr('coachOffer.name')}, price:99 };

/* Abonnement Sillance du COACH (SaaS pour utiliser l'app) : prix unique et plat
   (décision 10/09/2026 — fin des 3 paliers par nb d'athlètes). L'array garde 1
   entrée pour ne rien casser en aval (settings, checkout, subscriptions.tier). */
const COACH_TIERS = [
  {id:1, get name(){return tr('coachTier.base')}, price:19},
];
let selectedCoachTier = 1;
function coachTiersHTML(){
  if(COACH_TIERS.length <= 1){
    const t = COACH_TIERS[0];
    return `<div class="csub-one"><span class="csub-price">${t.price} €<small>/${tr('sidebar.perMonth')}</small></span></div>`;
  }
  return `<div class="csub-tiers">
    ${COACH_TIERS.map(t=>`<div class="csub-tier ${t.id===selectedCoachTier?'cur':''}" data-tier="${t.id}" role="button" tabindex="0">
      ${t.id===selectedCoachTier?`<span class="csub-badge">${tr('tier.selected')}</span>`:''}
      <div class="csub-name">${t.name}</div>
      <div class="csub-price">${t.price} €<small>/${tr('sidebar.perMonth')}</small></div>
    </div>`).join('')}
  </div>`;
}
function wireCoachTiers(root, onSelect){
  const rerender = onSelect || renderSidebar;
  root.querySelectorAll('.csub-tier').forEach(el=>{
    el.onclick=()=>{ selectedCoachTier=+el.dataset.tier; rerender(); };
    el.onkeydown=e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); el.click(); } };
  });
}

/* Abonnement Sillance du CLUB (ce que le club paie à la plateforme).
   Assiette = « athlètes activés » = adhérents placés dans un groupe.
   Abonnement MENSUEL (engagement minimum 3 mois, essai 14 jours comme le
   coach), par virement ou carte → cette carte est informative + retient la
   formule ; l'encaissement réel se fait hors app. Prix fondateurs donnés en
   dur (pas de division à la volée) pour éviter tout arrondi sur le palier
   Grand club (112,50 € / 2 = 56,25 €, non entier). */
const CLUB_TIERS = [
  {id:'club',  get name(){return tr('clubTier.club.name')},          get cap(){return tr('clubTier.club.cap')},  max:50,       price:50,    priceFounder:25,    perM:'0,99 €'},
  {id:'grand', get name(){return tr('clubTier.grand.name')},    get cap(){return tr('clubTier.grand.cap')}, max:150,      price:112.5, priceFounder:56.25, perM:'0,75 €'},
  {id:'illim', get name(){return tr('clubTier.illim.name')}, get cap(){return tr('clubTier.illim.cap')},   max:Infinity, price:150,   priceFounder:75,    perM:'0,50 €'}
];
let clubFounder = true; // démo : on présente le tarif « club fondateur » (−50 %)
function clubActivated(){ return CLUB_ATHLETES.filter(a=>a.group).length; }
function clubTierFor(n){ return CLUB_TIERS.find(t=>n<=t.max) || CLUB_TIERS[CLUB_TIERS.length-1]; }
function clubTierPrice(t){ return clubFounder ? t.priceFounder : t.price; }
/* formate un montant club (peut être décimal, ex. 56.25 → "56,25") */
function fmtEuroClub(n){ return Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.',','); }

function clubSillanceCardHTML(){
  const n=clubActivated(), tier=clubTierFor(n);
  return `
  <div class="csub">
    <div class="csub-head">
      <div>
        <div class="csub-t"><i class="ic ic-star"></i> ${tr('sidebar.sillanceSub')}</div>
        <div class="csub-s">${tr('clubSub.subtitle')}</div>
      </div>
      <label class="csub-toggle"><input type="checkbox" id="clubFounderTgl" ${clubFounder?'checked':''}> ${tr('clubSub.founderRate')} <b>−50 %</b></label>
    </div>
    <div class="csub-body">
      <div class="csub-count">
        <div class="csub-n">${n}</div>
        <div class="csub-nl">${tr('clubSub.activatedAthletes')}<span>${tr('clubSub.placedInGroup')}</span></div>
      </div>
      <div class="csub-tiers">
        ${CLUB_TIERS.map(t=>{
          const cur=t.id===tier.id;
          return `<div class="csub-tier ${cur?'cur':''}">
            ${cur?`<span class="csub-badge">${tr('clubSub.yourPlan')}</span>`:''}
            <div class="csub-name">${t.name}</div>
            <div class="csub-cap">${t.cap}</div>
            <div class="csub-price">${clubFounder?`<s>${fmtEuroClub(t.price)} €</s> ${fmtEuroClub(t.priceFounder)} €`:`${fmtEuroClub(t.price)} €`}<small>/${tr('sidebar.perMonth')}</small></div>
            <div class="csub-per">${t.perM} /${tr('sidebar.perMonth')}/${tr('adherence.athlete').toLowerCase()}</div>
          </div>`;
        }).join('')}
      </div>
    </div>
    <div class="csub-foot">
      <div class="csub-terms"><i class="ic ic-calendar"></i><span>${tr('clubSub.terms')}</span></div>
      <button class="cc-btn" id="clubChooseBtn">${tr('clubSub.choosePlan', {name:tier.name})}</button>
    </div>
  </div>`;
}
function wireClubSillance(){
  const tgl=document.getElementById('clubFounderTgl');
  if(tgl) tgl.onchange=()=>{ clubFounder=tgl.checked; renderClubBill(); };
  const btn=document.getElementById('clubChooseBtn');
  if(btn) btn.onclick=()=>{
    if(window.PF?.user && window.__pf_clubId) PF.subscribeClubPremium(window.__pf_clubId).catch(e=>{console.warn('subscribeClubPremium',e);toast(tr('toast.stripeIndisponible'), 'error');});
    else toast(tr('toast.connecteEspaceClubPourRelier'));
  };
}

/* facturation dérivée de l'état réel (formules + à la carte) — reste cohérente
   quand on change la formule d'un adhérent ou un tarif de créneau. */
function clubBills(){
  const bills=[];
  CLUB_ATHLETES.forEach(a=>{
    if(a.offer==='coach') bills.push({m:a.id, why:tr('billing.coachPlusJune'), type:'sub', amt:clubOffer('coach').price, ok:true});
    else if(a.offer==='sub') bills.push({m:a.id, why:tr('billing.clubSubJune'), type:'sub', amt:clubOffer('sub').price, ok:true});
  });
  CRENEAUX.filter(c=>c.price>0).forEach(c=>{
    c.attendees.forEach(id=>{
      if(!CLUB_ATHLETES.find(x=>x.id===id)) return;
      bills.push({m:id, why:`${c.title} · ${tr('club.aLaCarte')}`, type:'card', amt:c.price, ok:true});
    });
  });
  if(bills[2]) bills[2].ok=false;   // démo : 2 paiements en attente
  if(bills[5]) bills[5].ok=false;
  return bills;
}

// Pas de CA/tarifs ici (club de triathlon, pas Hyrox pour l'instant — demande
// du 22/09/2026) : l'encaissement par formule ne s'applique pas à un club qui
// fonctionne à la licence FFTri, ça n'aurait été qu'une info parasite pour le
// gérant et ses adhérents.
function renderClubDash(){
  const box=document.getElementById('clubViewDash'); if(!box) return;
  const fills=CRENEAUX.map(c=>Math.round(100*c.attendees.length/c.cap));
  const avgFill=fills.length?Math.round(fills.reduce((a,b)=>a+b,0)/fills.length):0;
  const totalIns=CRENEAUX.reduce((a,c)=>a+c.attendees.length,0);
  const kpis=[
    {v:avgFill+'%', k:tr('clubDash.avgFill'), c:'acc'},
    {v:totalIns, k:tr('clubDash.activeRegistrations'), c:''},
    {v:CLUB_ATHLETES.length, k:tr('clubDash.members'), c:'str'}
  ];
  const top=CRENEAUX.slice().sort((a,b)=>(b.attendees.length/b.cap)-(a.attendees.length/a.cap)).slice(0,4);
  box.innerHTML=`
    <div class="cdash-kpis cols3">${kpis.map(k=>`<div class="cdash-kpi"><div class="v ${k.c}">${k.v}</div><div class="k">${k.k}</div>${k.d?`<div class="d">${k.d}</div>`:''}</div>`).join('')}</div>
    <div class="cdash-card">
      <h4>${tr('clubDash.fullestSlots')}</h4>
      ${top.map(c=>{const D=DISC[c.disc];const pct=Math.round(100*c.attendees.length/c.cap);return `<div class="cdash-slot"><span class="ci" style="color:${D.color}">${discIcon(D)}</span><div class="cs-b"><div class="cs-t">${c.title}</div><div class="cs-m">${CLUB_DAYS[c.day]} ${c.time} · ${tr('clubDash.nRegistered', {n:c.attendees.length, cap:c.cap})}</div><div class="cs-fill ${pct>=85?'hot':''}"><i style="width:${pct}%"></i></div></div></div>`;}).join('')}
    </div>`;
}

function renderClubBill(){
  const box=document.getElementById('clubViewBill'); if(!box) return;
  const bills=clubBills();
  const tot=bills.filter(b=>b.ok).reduce((a,b)=>a+b.amt,0);
  const wait=bills.filter(b=>!b.ok).reduce((a,b)=>a+b.amt,0);
  const rec=bills.filter(b=>b.type==='sub'&&b.ok).length;
  box.innerHTML=clubSillanceCardHTML()+`
    <p class="club-hint" style="margin:0 0 12px"><b>${tr('clubBill.memberRevenue')}</b> : ${tr('clubBill.memberRevenueNote')}</p>
    <div class="cdash-kpis cols3">
      <div class="cdash-kpi"><div class="v good">${tot} €</div><div class="k">${tr('clubBill.collectedThisMonth')}</div></div>
      <div class="cdash-kpi"><div class="v" style="color:var(--bike)">${wait} €</div><div class="k">${tr('clubBill.pending')}</div></div>
      <div class="cdash-kpi"><div class="v acc">${rec}</div><div class="k">${tr('clubBill.activeSubs')}</div></div>
    </div>
    <p class="club-hint" style="margin:4px 0 12px">${tr('clubBill.stripeNote')}</p>
    <div class="cbill-wrap"><table class="cbill"><thead><tr><th>${tr('clubBill.member')}</th><th>${tr('clubBill.reason')}</th><th>${tr('clubBill.type')}</th><th>${tr('invoices.amount')}</th><th>${tr('adherence.status')}</th></tr></thead><tbody>
    ${bills.map(b=>{const a=CLUB_ATHLETES.find(x=>x.id===b.m);return `<tr><td><span class="cbav">${a?initials(a.name):'?'}</span>${a?a.name:'—'}</td><td>${b.why}</td><td>${b.type==='sub'?tr('sidebar.subscribe'):tr('club.aLaCarte')}</td><td><b>${b.amt} €</b></td><td>${b.ok?`<span class="cpay ok">${tr('clubBill.paid')}</span>`:`<span class="cpay wait">${tr('clubBill.waiting')}</span>`}</td></tr>`;}).join('')}
    </tbody></table></div>`;
  wireClubSillance();
}

function renderClubOffres(){
  const box=document.getElementById('clubViewOffres'); if(!box) return;
  box.innerHTML=`
  <div class="cconnect">
    <div><b><i class="ic ic-credit-card"></i> ${tr('clubOffres.collectFromMembers')}</b><div class="cconnect-s">${tr('clubOffres.connectStripeNote')}</div></div>
    <button class="co-edit" id="clubConnectBtn" style="border-color:var(--accent);color:var(--accent)">${tr('sidebar.connectStripe')}</button>
  </div>
  <p class="club-hint" style="margin-bottom:14px">${tr('clubOffres.valueScale')}</p>
  <div class="coffers">${CLUB_OFFERS.map(o=>`
    <div class="coffer ${o.feature?'feat':''}">
      ${o.feature?`<span class="cribbon"><i class="ic ic-star"></i> ${tr('clubOffres.premiumMargin')}</span>`:''}
      <div class="co-name">${o.name}</div>
      <div class="co-pitch">${o.pitch}</div>
      <div class="co-price">${o.price} €<small> ${o.unit}</small></div>
      <button class="co-edit" data-o="${o.id}"><i class="ic ic-edit"></i> ${tr('clubOffres.editPrice')}</button>
      <ul>${o.inc.map(i=>`<li>${i}</li>`).join('')}</ul>
      <div class="co-who">${o.who}</div>
    </div>`).join('')}</div>`;
  box.querySelectorAll('.co-edit[data-o]').forEach(btn=>btn.onclick=()=>{
    const o=clubOffer(btn.dataset.o);
    openMiniPrompt({title:tr('clubOffres.editPrice'), label:tr('clubOffres.pricePrompt', {name:o.name}), value:o.price, inputType:'number', onSave:(v)=>{
    if(v!==null && !isNaN(+v) && v!==''){
      o.price=+v; renderClubOffres(); toast(tr('toast.tarifMisAJour'));
      if(window.PF?.user && window.__pf_clubId) PF.saveClubOffer(window.__pf_clubId, o.id, o.price).catch(e=>console.warn('saveClubOffer',e));
    }
    }});
  });
  const cc=document.getElementById('clubConnectBtn');
  if(cc) cc.onclick=()=>{
    if(window.PF?.user && window.__pf_clubId) PF.connectClubStripe(window.__pf_clubId).catch(e=>{console.warn(e);toast(tr('toast.stripeIndisponible'), 'error');});
    else toast(tr('toast.connecteEspaceClubPourRelier'));
  };
}

/* ---- Rappel de séance à venir (le licencié confirme ou annule sa présence) ---- */
let reminderStatus = null; // null | 'confirmed' | 'cancelled'
function nextCreneauForMe(){
  // le prochain créneau où "moi" est inscrit (démo : on prend le 1er trouvé)
  return CRENEAUX.find(c=>c.attendees.includes(ME_CLUB_ID));
}
function renderSessionReminder(){
  const box=document.getElementById('sessionReminder'); if(!box) return;
  const c=nextCreneauForMe();
  if(!c){ box.innerHTML=''; return; }
  const D=DISC[c.disc];
  box.innerHTML=`<div class="sess-reminder">
    <span class="sr-icon">⏰</span>
    <div class="sr-body">
      <div class="sr-title">${tr('reminder.title', {day:CLUB_DAYS[c.day], time:c.time, title:c.title})}</div>
      <div class="sr-meta">${discIcon(D)} ${D.label} · <i class="ic ic-pin"></i> ${c.place} · ${fmtDur(c.dur)}${c.price>0?` · ${c.price}€`:''}</div>
    </div>
    <div class="sr-actions">
      <button class="sr-confirm ${reminderStatus==='confirmed'?'done':''}" data-act="confirm">${reminderStatus==='confirmed'?`<i class="ic ic-check"></i> ${tr('reminder.confirmed')}`:tr('reminder.iConfirm')}</button>
      <button class="sr-cancel ${reminderStatus==='cancelled'?'done':''}" data-act="cancel">${reminderStatus==='cancelled'?tr('reminder.absentNoted'):tr('reminder.iCancel')}</button>
    </div>
  </div>`;
  box.querySelector('[data-act="confirm"]').onclick=()=>{
    reminderStatus='confirmed';
    if(!c.attendees.includes(ME_CLUB_ID)) c.attendees.push(ME_CLUB_ID);
    renderCreneaux(); renderClubStats();
    toast(tr('toast.presenceConfirmeeCoachEstPrevenu'));
  };
  box.querySelector('[data-act="cancel"]').onclick=()=>{
    reminderStatus='cancelled';
    const i=c.attendees.indexOf(ME_CLUB_ID); if(i>-1) c.attendees.splice(i,1);
    renderCreneaux(); renderClubStats();
    toast(tr('toast.absenceNoteeTuPeuxFaire'));
  };
}

/* ---- Historique perso du licencié (récap motivant + séances payantes) ---- */
const CLUB_HISTORY = {
  trimestre: 23,            // séances club ce trimestre (démo)
  heures: 31,               // heures cumulées
  presence: 88,             // % de présence
  paid: []                  // séances payantes consommées (démo : aucune — clubs d'endurance = adhésion, pas de drop-in)
};
function renderClubHistory(){
  const box=document.getElementById('clubHistory'); if(!box) return;
  // 17/11/2026 : ces chiffres (23 séances, 31 h, 88 %) sont ceux de la DÉMO, en dur — ils
  // s'affichaient aussi sur les vrais comptes. Pas de chiffre inventé : masqué hors démo.
  if(window.PF?.user){ box.innerHTML=''; return; }
  const h=CLUB_HISTORY;
  const totalPaid=h.paid.reduce((a,p)=>a+p.amount,0);
  const paidHtml = h.paid.length? `
    <div class="ch-paid-title">${tr('clubHist.aLaCarteConsumed')}</div>
    <div class="ch-paid-list">${h.paid.map(p=>`<div class="ch-paid"><span>${p.label} · <span style="color:var(--muted)">${p.date}</span></span><span class="amt">${p.amount} €</span></div>`).join('')}</div>
    <div class="ch-total"><span>${tr('clubHist.totalPaidQuarter')}</span><span>${totalPaid} €</span></div>` : '';
  box.innerHTML=`<div class="club-hist">
    <div class="ch-top">
      <span class="ch-badge"><i class="ic ic-trophy"></i></span>
      <div>
        <div class="ch-headline">${tr('clubHist.headline', {n:h.trimestre})}</div>
        <div class="ch-sub">${tr('clubHist.keepGoing')}</div>
      </div>
    </div>
    <div class="ch-stats">
      <div class="ch-stat"><div class="v">${h.trimestre}</div><div class="k">${tr('bilan.session').toLowerCase()}s</div></div>
      <div class="ch-stat"><div class="v">${h.heures}<span style="font-size:13px">h</span></div><div class="k">${tr('clubHist.accumulated')}</div></div>
      <div class="ch-stat"><div class="v">${h.presence}<span style="font-size:13px">%</span></div><div class="k">${tr('clubHist.attendance')}</div></div>
    </div>
    ${paidHtml}
  </div>`;
}

let crMemberView=false;
/* Prochaine occurrence d'un créneau à partir d'aujourd'hui : sa date propre
   s'il est ponctuel (recur==='once'), sinon le prochain jour de semaine
   correspondant (aujourd'hui inclus). Sert à matérialiser sa séance-type
   sur un calendrier (F/E) sans que le coach ait à choisir une date. */
/* ============================================================
   MON CLUB — vue de l'athlète MEMBRE d'un club (05/11/2026)
   ------------------------------------------------------------
   Avant : l'adhérent n'avait aucun accès aux créneaux de son club
   (la vue « adhérent » n'existait que dans l'espace club, réservé
   au gérant) ni aux compétitions (seul le coach simulait la réponse).
   Carte dans l'espace athlète : sorties de son groupe avec « Je viens »
   (copie la séance du créneau sur son calendrier, comme côté club) et
   compétitions du club avec « Je participe / Pas cette fois ».
   Réel : MY_CLUB posé par l'intégration (PF.myClubOverview). Démo :
   le club de démonstration vu par « moi » (ME_CLUB_ID).
   ============================================================ */
let MY_CLUB = null;
function setMyClub(ov){ MY_CLUB = ov; renderMyClubCard(); }
function myClubData(){
  if(MY_CLUB) return MY_CLUB;
  if(window.PF?.user) return null;
  const me = CLUB_ATHLETES.find(a=>a.id===ME_CLUB_ID);
  const resp = {}; COMPETITIONS.forEach(c=>{ const r=COMPETITION_RESPONSES[compResponseKey(c.id, ME_CLUB_ID)]; if(r) resp[c.id]=r.status; });
  return { demo:true, name: document.getElementById('clubName')?.textContent || tr('myClub.title'), memberId: ME_CLUB_ID,
    group: me?.group || null, creneaux: CRENEAUX, comps: COMPETITIONS, resp,
    ans: Object.fromEntries(CRENEAUX.map(c=>[c.id, (c.attendees||[]).includes(ME_CLUB_ID)?'yes':((c.declined||[]).includes(ME_CLUB_ID)?'no':null)]).filter(([,v])=>v)) };
}
function renderMyClubCard(){
  const box=document.getElementById('myClubCard'); if(!box) return;
  const d = (mode==='athlete') ? myClubData() : null;
  if(!d){ box.hidden=true; box.innerHTML=''; return; }
  box.hidden=false;
  const todayIso = iso(new Date());
  const fmt = (isoD)=> new Date(isoD+'T00:00:00').toLocaleDateString(localeStr(), {weekday:'short', day:'numeric', month:'short'});
  const sorties = d.creneaux
    .filter(c=> !(c.groups&&c.groups.length) || (d.group && c.groups.includes(d.group)))
    .map(c=>({c, date: nextCreneauDate(c)}))
    .filter(x=> x.date >= todayIso)
    .sort((a,b)=> (a.date+a.c.time).localeCompare(b.date+b.c.time)).slice(0,5);
  const comps = d.comps
    .filter(c=> c.date >= todayIso && (!c.targetGroupId || !d.group || c.targetGroupId===d.group))
    .sort((a,b)=> a.date.localeCompare(b.date)).slice(0,4);
  box.innerHTML = `
    <div class="rec-head"><h3><i class="ic ic-users"></i> ${tr('myClub.title')} · ${d.name}</h3></div>
    <div class="mc-sub">${tr('myClub.sorties')}</div>
    ${sorties.length ? sorties.map(({c,date})=>{ const D=DISC[c.disc]; const a=d.ans[c.id]||null; return `
      <div class="mc-row" data-cr="${c.id}">
        <span class="mc-ic" style="color:${D?D.color:'var(--accent)'}">${D?discIcon(D):''}</span>
        <div class="mc-b"><b>${c.title}</b><span>${fmt(date)} · ${c.time||''}${c.place?' · '+c.place:''}</span></div>
        <div class="mc-duo">
          <button class="mc-btn ${a==='yes'?'on':''}" data-ans="yes" type="button">${a==='yes'?`<i class="ic ic-check"></i> `:''}${c.price>0?tr('myClub.joinPrice',{price:c.price}):tr('myClub.join')}</button>
          <button class="mc-btn ghost ${a==='no'?'off':''}" data-ans="no" type="button">${tr('myClub.no')}</button>
        </div>
      </div>`; }).join('') : `<p class="mc-empty">${tr('myClub.noSorties')}</p>`}
    <div class="mc-sub">${tr('myClub.comps')}</div>
    ${comps.length ? comps.map(c=>{ const st=d.resp[c.id]||'pending'; return `
      <div class="mc-row" data-cp="${c.id}">
        <span class="mc-ic"><i class="ic ic-flag"></i></span>
        <div class="mc-b"><b>${c.name}</b><span>${fmt(c.date)}</span></div>
        <div class="mc-duo">
          <button class="mc-btn ${st==='confirmed'?'on':''}" data-st="confirmed" type="button">${tr('myClub.yes')}</button>
          <button class="mc-btn ghost ${st==='declined'?'off':''}" data-st="declined" type="button">${tr('myClub.no')}</button>
        </div>
      </div>`; }).join('') : `<p class="mc-empty">${tr('myClub.noComps')}</p>`}`;
  // Sorties : « Je viens » / « Pas cette fois » pour la PROCHAINE séance ;
  // re-cliquer la réponse active la retire (présence non confirmée).
  box.querySelectorAll('[data-cr]').forEach(row=>{
    const c = d.creneaux.find(x=>x.id===row.dataset.cr);
    row.querySelectorAll('[data-ans]').forEach(b=> b.onclick = ()=>{
      const date = nextCreneauDate(c), prev = d.ans[c.id]||null;
      const next = (prev===b.dataset.ans) ? null : b.dataset.ans;
      if(next==='yes' && prev!=='yes' && d.demo && c.cap && (c.attendees||[]).length>=c.cap){ toast(tr('toast.creneauComplet')); return; }
      if(next) d.ans[c.id]=next; else delete d.ans[c.id];
      if(d.demo){
        c.attendees=(c.attendees||[]).filter(x=>x!==d.memberId); c.declined=(c.declined||[]).filter(x=>x!==d.memberId);
        if(next==='yes') c.attendees.push(d.memberId); else if(next==='no') c.declined.push(d.memberId);
      } else {
        const undo = e=>{ console.warn('[PF] réponse créneau :', e); if(prev) d.ans[c.id]=prev; else delete d.ans[c.id]; renderMyClubCard(); toast(tr('myClub.saveFailed'),'error'); };
        (next ? PF.answerCreneau(c.id, d.memberId, next, date) : PF.leaveCreneau(c.id, d.memberId)).catch(undo);
        if(c.sessionTemplate){
          if(next==='yes' && prev!=='yes') PF.scheduleSessionFromCreneau(PF.user.id, date, c.sessionTemplate, c.id).catch(e=>console.warn('[PF] scheduleSessionFromCreneau :', e));
          if(prev==='yes' && next!=='yes') PF.unscheduleFromCreneau(PF.user.id, c.id, date).catch(e=>console.warn('[PF] unscheduleFromCreneau :', e));
        }
      }
      toast(next==='yes' ? (c.price>0 ? tr('creneau.registeredPricePay', {price:c.price}) : (c.sessionTemplate ? tr('myClub.joinedWithSession') : tr('myClub.comingToast')))
        : next==='no' ? tr('myClub.absentToast') : tr('myClub.unansweredToast'));
      renderMyClubCard();
    });
  });
  box.querySelectorAll('[data-cp]').forEach(row=>{
    row.querySelectorAll('[data-st]').forEach(b=> b.onclick = ()=>{
      const st=b.dataset.st, id=row.dataset.cp, prev=d.resp[id];
      d.resp[id]=st;
      if(d.demo) COMPETITION_RESPONSES[compResponseKey(id, d.memberId)] = {status:st};
      else PF.respondToClubCompetition(id, st).catch(e=>{ console.warn('[PF] respondToClubCompetition :', e); d.resp[id]=prev; renderMyClubCard(); toast(tr('myClub.saveFailed'),'error'); });
      toast(st==='confirmed' ? tr('myClub.confirmedToast') : tr('myClub.declinedToast'));
      renderMyClubCard();
    });
  });
}
function nextCreneauDate(c){
  if(c.recur==='once' && c.date) return c.date;
  const today = new Date();
  const todayIdx = (today.getDay()+6)%7; // 0=lundi..6=dimanche, même convention que c.day
  const delta = ((c.day - todayIdx) % 7 + 7) % 7;
  return iso(addDays(today, delta));
}
function renderCreneaux(){
  renderSessionReminder();
  renderClubHistory();
  const box=document.getElementById('creneauList');
  // bandeau de bascule : ce que voit le coach (tout) vs un adhérent (uniquement
  // les créneaux ouverts à tous ou à SON groupe — les autres n'existent pas pour lui)
  const me=CLUB_ATHLETES.find(a=>a.id===ME_CLUB_ID);
  const seen = crMemberView
    ? CRENEAUX.filter(c=>creneauCanSee(c, me))
    : CRENEAUX;
  const hidden = CRENEAUX.length - seen.length;
  box.innerHTML = `<div class="cr-viewbar">
      <span>${tr('creneau.display')}</span>
      <button class="cr-viewbtn ${!crMemberView?'on':''}" data-v="coach">${tr('creneau.coachViewAll')}</button>
      <button class="cr-viewbtn ${crMemberView?'on':''}" data-v="member">${tr('creneau.memberView')}${me?` (${me.name.split(' ')[0]} · ${me.group?clubGroup(me.group).name:tr('creneau.noGroup')})`:''}</button>
      ${crMemberView&&hidden?`<em>${tr(hidden>1?'creneau.hiddenSlotsPlural':'creneau.hiddenSlotsSingular', {n:hidden})}</em>`:''}
    </div>` + seen.slice().sort((a,b)=>a.day-b.day||a.time.localeCompare(b.time)).map(c=>{
    const D=DISC[c.disc];
    const inIt = c.attendees.includes(ME_CLUB_ID);
    const fillPct = Math.min(100, c.attendees.length/c.cap*100);
    const avatars = c.attendees.slice(0,6).map(id=>{ const a=CLUB_ATHLETES.find(x=>x.id===id); return `<div class="cr-att" title="${a?a.name:''}">${a?initials(a.name):'?'}</div>`; }).join('')
      + (c.attendees.length>6?`<div class="cr-att more">+${c.attendees.length-6}</div>`:'');
    return `<div class="creneau-card" data-id="${c.id}" style="--cc:${D.color}">
      <div class="cr-top">
        <span class="cr-disc"><span class="ci">${discIcon(D)}</span>${c.title}</span>
        <span class="cr-price ${c.price>0?'paid':'free'}">${c.price>0?c.price+' €':tr('clubDash.included')}</span>
      </div>
      <div class="cr-meta">
        <span><b>${c.recur==='once'&&c.date?new Date(c.date+'T00:00:00').toLocaleDateString(localeStr(),{day:'numeric',month:'short'}):CLUB_DAYS[c.day]}</b> ${c.time}</span>
        ${c.recur==='once'?`<span title="${tr('creneau.oneTimeTitle')}">${tr('creneau.oneTime')}</span>`:`<span title="${tr('creneau.weeklyTitle')}"><i class="ic ic-refresh"></i> ${tr('creneau.weekly')}</span>`}
        <span>${fmtDur(c.dur)}</span>
        <span><i class="ic ic-pin"></i> ${c.place}</span>
        <span><i class="ic ic-user"></i> ${c.coach}</span>
      </div>
      ${(()=>{ const groups=creneauGroups(c);
        const me=CLUB_ATHLETES.find(a=>a.id===ME_CLUB_ID);
        const canSee=creneauCanSee(c, me);
        const groupNames=groups.map(g=>g.name).join(', ');
        const chips=groups.map(g=>`<span class="cr-grp" style="--gc:${g.color}">${g.name}</span>`).join('');
        const body=c.desc ? (canSee?`<div class="cr-desc">${c.desc}</div>`
          :`<div class="cr-desc locked"><i class="ic ic-lock"></i> ${tr('creneau.groupOnlyContent', {name:groupNames})}</div>`) : '';
        const pend=(c.invited&&c.invited.length)?`<div class="cr-pending">${tr(c.invited.length>1?'creneau.invitedPendingPlural':'creneau.invitedPendingSingular', {n:c.invited.length})}</div>`:'';
        return chips+body+pend; })()}
      <div class="cr-fill"><i style="width:${fillPct}%"></i></div>
      <div class="cr-fillrow"><span>${tr('clubDash.nRegistered', {n:c.attendees.length, cap:c.cap})}</span><span>${tr('creneau.spotsLeft', {n:c.cap-c.attendees.length})}</span></div>
      ${(()=>{ const sm=crAnswerSummary(c); return `<div class="cr-answers"><span class="ok">${tr(sm.yes.length===1?'crd.sumComingOne':'crd.sumComing',{n:sm.yes.length})}</span><span class="no">${tr(sm.no.length===1?'crd.sumAbsentOne':'crd.sumAbsent',{n:sm.no.length})}</span><span class="pend">${tr(sm.pending.length===1?'crd.sumUnconfirmedOne':'crd.sumUnconfirmed',{n:sm.pending.length})}</span></div>`; })()}
      <div class="cr-attendees">${avatars||`<span class="cr-roster">${tr('creneau.noOneRegistered')}</span>`}</div>
      <div class="cr-cta">
        ${(c.invited||[]).includes(ME_CLUB_ID)
          ? `<button class="cr-join" data-act="confirm"><i class="ic ic-check"></i> ${tr('creneau.confirmMyAttendance')}</button>`
          : `<button class="cr-join ${inIt?'in':''}" data-act="join">${inIt?`<i class="ic ic-check"></i> ${tr('creneau.registered')}`:(c.price>0?tr('creneau.registerPrice', {price:c.price}):tr('creneau.register'))}</button>`}
        <button data-act="roster">${tr('creneau.list')}</button>
        ${(!crMemberView && c.disc==='run') ? `<button data-act="mksession">${c.sessionTemplate?tr('creneau.editSession'):tr('creneau.createSession')}</button>` : ''}
      </div>
    </div>`;
  }).join('') + (seen.length?'':`<p class="club-hint">${tr('creneau.noneVisible')}</p>`);
  // wiring
  box.querySelectorAll('.cr-viewbtn').forEach(b=>b.onclick=()=>{ crMemberView=b.dataset.v==='member'; renderCreneaux(); });
  box.querySelectorAll('.creneau-card').forEach(card=>{
    const c=CRENEAUX.find(x=>x.id===card.dataset.id);
    // Matérialise la séance-type du créneau (si le coach en a attaché une,
    // cf. saveCreneauSessionTemplate) sur MON calendrier au moment où je
    // rejoins — c'est la demande "je m'inscris, je reçois la séance prévue".
    const materializeForMe = ()=>{
      if(window.PF?.user && c.sessionTemplate){
        PF.scheduleSessionFromCreneau(PF.user.id, nextCreneauDate(c), c.sessionTemplate, c.id)
          .catch(e=> console.warn('[PF] scheduleSessionFromCreneau (rejoint) échoué :', e));
      }
    };
    const cf=card.querySelector('[data-act="confirm"]');
    if(cf) cf.onclick=()=>{
      const i=(c.invited||[]).indexOf(ME_CLUB_ID);
      if(i>-1){ c.invited.splice(i,1); if(!c.attendees.includes(ME_CLUB_ID)) c.attendees.push(ME_CLUB_ID); }
      if(window.PF?.user) PF.joinCreneau(c.id, ME_CLUB_ID).catch(e=> console.warn('[PF] joinCreneau échoué :', e));
      materializeForMe();
      toast(tr('toast.presenceConfirmee'));
      renderCreneaux(); renderClubStats(); if(typeof renderPresence==='function') renderPresence();
    };
    const jb=card.querySelector('[data-act="join"]');
    if(jb) jb.onclick=()=>{
      const i=c.attendees.indexOf(ME_CLUB_ID);
      if(i>-1){
        c.attendees.splice(i,1); toast(tr('toast.inscriptionAnnulee'));
        if(window.PF?.user){
          PF.leaveCreneau(c.id, ME_CLUB_ID).catch(e=> console.warn('[PF] leaveCreneau échoué :', e));
          if(c.sessionTemplate) PF.unscheduleFromCreneau(PF.user.id, c.id, nextCreneauDate(c)).catch(e=> console.warn('[PF] unscheduleFromCreneau échoué :', e));
        }
      } else {
        if(c.attendees.length>=c.cap){ toast(tr('toast.creneauComplet')); return; }
        c.attendees.push(ME_CLUB_ID);
        toast(c.price>0?tr('creneau.registeredPricePay', {price:c.price}):tr('creneau.registeredToSlot'));
        if(window.PF?.user) PF.joinCreneau(c.id, ME_CLUB_ID).catch(e=> console.warn('[PF] joinCreneau échoué :', e));
        materializeForMe();
      }
      renderCreneaux(); renderClubStats(); renderPresence();
    };
    card.querySelector('[data-act="roster"]').onclick=(e)=>{ e.stopPropagation(); openCreneauDetail(c,'participants'); };
    const mk=card.querySelector('[data-act="mksession"]');
    if(mk) mk.onclick=(e)=>{ e.stopPropagation(); openBuilderForCreneau(c); };
    card.addEventListener('click', e=>{ if(!e.target.closest('button')) openCreneauDetail(c,'desc'); });
    card.style.cursor='pointer';
  });
}

/* ============================================================
   SÉANCE ATTACHÉE À UN CRÉNEAU (demande Rowan 28-29/09/2026)
   ------------------------------------------------------------
   Le coach ouvre LE MÊME builder que sur l'onglet Coach, mais depuis
   la carte d'un créneau piste (disc==='run') ; à l'enregistrement, ça
   ne pose pas la séance sur SON calendrier — ça la range sur le
   créneau (session_template) puis ouvre l'attribution manuelle
   (un athlète du club ou un groupe entier). Distingué du flux normal
   via builderState.creneauId, testé en premier par le handler bSaveCal.
   ============================================================ */
function openBuilderForCreneau(c){
  const hasTemplate = c.sessionTemplate && Array.isArray(c.sessionTemplate.blocks) && c.sessionTemplate.blocks.length;
  const existing = hasTemplate
    ? { disc:c.sessionTemplate.disc||c.disc, title:c.sessionTemplate.title||'',
        blocksV2:{ blocks:c.sessionTemplate.blocks, title:c.sessionTemplate.title||'', disc:c.sessionTemplate.disc||c.disc } }
    : { disc:c.disc };
  openBuilder(null, existing);
  builderState.creneauId = c.id;
  builderState.targetDate = null;
  document.getElementById('builderBadge').textContent = tr('creneau.builderBadge', {title:c.title});
  // le créneau se répète déjà chaque semaine par nature (CRENEAUX.recur) —
  // pas de récurrence supplémentaire à poser ici.
  const recurBar = document.getElementById('builderRecurBar');
  if(recurBar) recurBar.style.display = 'none';
}
function saveCreneauSessionTemplate(creneauId){
  const c = CRENEAUX.find(x=>x.id===creneauId);
  if(!c) return;
  const s = builderToSession();
  c.sessionTemplate = { disc:s.disc, title:s.title, dur:s.dur, dist:s.dist||0, tss:s.tss, zone:s.zone, blocks:(s.blocksV2&&s.blocksV2.blocks)||[] };
  if(window.PF?.user){
    PF.setCreneauSessionTemplate(creneauId, c.sessionTemplate).catch(e=> console.warn('[PF] setCreneauSessionTemplate échoué :', e));
  }
  builderState.creneauId = null;
  closeBuilder();
  // "Sync complète" (29/09/2026) : pousse tout de suite à TOUS ceux déjà
  // inscrits sur ce créneau, peu importe leur groupe — pas seulement les
  // futurs inscrits. scheduleSessionFromCreneau remplace proprement une
  // éventuelle version précédente (re-enregistrer le contenu ne duplique pas).
  const already = c.attendees.map(id=>CLUB_ATHLETES.find(a=>a.id===id)).filter(Boolean);
  const date = nextCreneauDate(c);
  let pushed=0;
  if(window.PF?.user){
    already.forEach(a=>{
      if(!a.athleteUid) return;
      pushed++;
      PF.scheduleSessionFromCreneau(a.athleteUid, date, c.sessionTemplate, c.id)
        .catch(e=> console.warn('[PF] scheduleSessionFromCreneau (auto) échoué :', e));
    });
  }
  toast(pushed ? tr('creneauAssign.templateSavedAndPushed', {n:pushed}) : tr('creneauAssign.templateSaved'));
  if(typeof renderCreneaux==='function' && clubView==='creneaux') renderCreneaux();
  if(typeof renderClubCalendar==='function' && clubView==='calendrier') renderClubCalendar();
  // La fenêtre d'attribution manuelle sert à ajouter d'AUTRES athlètes/
  // groupes — ceux déjà inscrits viennent d'être servis ci-dessus, les
  // ré-inclure ici les repousserait juste une seconde fois pour rien.
  openClubAssign(c, already.map(a=>a.id));
}
/* Pose la séance-type d'un créneau sur le calendrier d'athlètes du CLUB
   choisis à la main (roster CLUB_ATHLETES, pas ROSTER coach perso — un
   adhérent n'est pas forcément le client personnel du coach) ou d'un
   groupe entier. Repris de openAssign (même CSS .adh-overlay/.asg-*),
   version allégée : pas de notion de cycle, cible = CLUB_ATHLETES. */
function openClubAssign(c, excludeIds){
  excludeIds = excludeIds || [];
  const defDate = nextCreneauDate(c);
  const pickable = CLUB_ATHLETES.map((a,i)=>({a,i})).filter(({a})=> !excludeIds.includes(a.id));
  const groups = CLUB_GROUPS.filter(g=> pickable.some(({a})=>a.group===g.id));
  const rows = pickable.map(({a,i})=>{
    const g = a.group ? clubGroup(a.group) : null;
    return `<label class="asg-row"><input type="checkbox" data-idx="${i}" ${a.group?`data-grp="${a.group}"`:''}>
      <span class="ap-av" style="--ac:var(--muted)">${initials(a.name)}</span><span>${a.name}</span>
      ${g?`<span class="asg-grp" style="color:${g.color}">${g.name}</span>`:''}</label>`;
  }).join('');
  const el=document.createElement('div'); el.className='adh-overlay';
  el.innerHTML=`<div class="adh-modal asg-modal" role="dialog" aria-label="${tr('creneauAssign.dialogAria')}">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <h3>${tr('creneauAssign.title', {title:c.title})}</h3>
    <p class="adh-sub">${tr('creneauAssign.sub')}</p>
    <div class="asg-date"><span>${tr('assign.onDate')}</span><input type="date" id="ccaDate" value="${defDate}"></div>
    ${groups.length?`<div class="asg-groups">${groups.map(g=>{
      const n=pickable.filter(({a})=>a.group===g.id).length;
      return `<button class="asg-chip" data-g="${g.id}" style="--gc:${g.color}"><span class="dotc"></span>${g.name} · ${n}</button>`;
    }).join('')}</div>`:''}
    <div class="asg-list">${rows || `<div style="padding:18px;text-align:center;color:var(--muted);font-size:12.5px">${tr('assign.noAthlete')}</div>`}</div>
    ${rows?`<label class="asg-all"><input type="checkbox" id="ccaAll"> ${tr('assign.selectAll')}</label>
    <button class="btn asg-go" id="ccaGo" disabled>${tr('assign.assign')}</button>`:''}
  </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click', e=>{ if(e.target===el) close(); });
  document.addEventListener('keydown', function esc(ev){ if(ev.key==='Escape'){ close(); document.removeEventListener('keydown',esc); } });
  if(!rows) return;
  const boxes=[...el.querySelectorAll('.asg-row input')];
  const go=el.querySelector('#ccaGo'), all=el.querySelector('#ccaAll');
  const sync=()=>{
    const n=boxes.filter(b=>b.checked).length;
    go.disabled=!n;
    go.textContent = n ? tr(n>1?'assign.assignToNPlural':'assign.assignToNSingular', {n}) : tr('assign.assign');
    all.checked = n===boxes.length;
    el.querySelectorAll('.asg-chip').forEach(ch=>{
      const m=boxes.filter(b=>b.dataset.grp===ch.dataset.g);
      ch.classList.toggle('on', m.length>0 && m.every(b=>b.checked));
    });
  };
  boxes.forEach(b=> b.addEventListener('change', sync));
  all.addEventListener('change', ()=>{ boxes.forEach(b=> b.checked=all.checked); sync(); });
  el.querySelectorAll('.asg-chip').forEach(ch=> ch.onclick=()=>{
    const m=boxes.filter(b=>b.dataset.grp===ch.dataset.g);
    const allOn=m.length && m.every(b=>b.checked);
    m.forEach(b=> b.checked=!allOn);
    sync();
  });
  go.onclick=()=>{
    const date = el.querySelector('#ccaDate').value || defDate;
    const targets=boxes.filter(b=>b.checked).map(b=>CLUB_ATHLETES[+b.dataset.idx]);
    let skipped=0;
    if(window.PF?.user){
      targets.forEach(a=>{
        if(!a.athleteUid){ skipped++; return; }
        PF.scheduleSessionFromCreneau(a.athleteUid, date, c.sessionTemplate, c.id)
          .catch(e=> console.warn('[PF] scheduleSessionFromCreneau (attribution) échoué :', e));
      });
    }
    close();
    toast(skipped
      ? tr('creneauAssign.doneWithSkipped', {n:targets.length-skipped, skipped})
      : tr(targets.length>1?'creneauAssign.donePlural':'creneauAssign.doneSingular', {n:targets.length}));
  };
}

/* Ouvre le calendrier d'entraînement d'un adhérent du club (vue coach).
   Démo : plan dérivé stable propre à ce membre ; connecté : nécessitera le
   lien coach_athlete réel (les ids du roster réel remplaceront la dérivation). */
function openClubAthleteCalendar(a){
  mode='coach'; setActiveMode(mc);
  if(!rosterIsReal){
    const idx = Math.abs(String(a.id).split('').reduce((x,c)=>x+c.charCodeAt(0),0)) % COACH_ROSTER.length;
    selectedAthleteIdx = idx; applyDemoAthlete(idx); renderAthPicker();
  } else if(a.athleteUid){
    PLAN_CTX = { kind:'club', clubId: window.__pf_clubId||null, athleteId: a.athleteUid };
    // Lien coach_athlete réel désormais posé (RLS 0058 club_coach_manages) :
    // on charge SON planning par id, qu'il soit ou non dans ROSTER (athlète
    // personnel du coach) — avant ce fix, un adhérent club hors ROSTER
    // continuait d'afficher le planning déjà chargé, jamais le sien.
    currentAthleteId = a.athleteUid;
    const idx = ROSTER.findIndex(r=>r.id===a.athleteUid);
    if(idx>-1){ selectedAthleteIdx = idx; renderAthPicker(); }
    if(typeof window.__pf_loadPlanningFor==='function') window.__pf_loadPlanningFor(a.athleteUid);
  } else {
    toast(tr('clubAth.noAccountYet'));
    return;
  }
  renderSidebar(); render(); updateVideolibVisibility(); updatePlanAthleteVisibility();
  if(typeof renderCoachBand==='function') renderCoachBand();
  if(typeof renderGear==='function') renderGear();
  window.scrollTo({top:0, behavior:'smooth'});
  toast(tr('clubAth.calendarOf', {name:a.name}) + (rosterIsReal?'':tr('clubAth.demoTypicalPlan')));
}

/* ============================================================
   CALENDRIER CLUB (onglet Calendrier, demande Rowan 28-29/09/2026)
   ------------------------------------------------------------
   Vue unifiée : créneaux (récurrents par jour de semaine, ou ponctuels
   datés) + compétitions du club, empilée sur plusieurs semaines comme
   le calendrier coach/athlète (buildWeekRow). Chaque créneau affiche
   les inscrits en bulles — clic = ouvre le calendrier de CET athlète
   (openClubAthleteCalendar), survol = son nom (attribut title natif).
   ============================================================ */
/* Filtre "un groupe à la fois" au-dessus du calendrier club — un créneau
   ouvert à plusieurs groupes (0059) reste visible tant que le groupe filtré
   en fait partie, ou qu'il est ouvert à tout le club (c.groups vide). */
function renderClubCalGroupFilter(){
  const el = document.getElementById('clubCalGroupFilter');
  if(!el) return;
  if(!CLUB_GROUPS.length){ el.innerHTML=''; return; }
  el.innerHTML = `<button class="asg-chip ${clubCalGroupFilter===null?'on':''}" data-g="">${tr('clubCal.allGroups')}</button>`
    + CLUB_GROUPS.map(g=>`<button class="asg-chip ${clubCalGroupFilter===g.id?'on':''}" data-g="${g.id}" style="--gc:${g.color}"><span class="dotc"></span>${g.name}</button>`).join('');
  el.querySelectorAll('.asg-chip').forEach(ch=> ch.onclick=()=>{
    clubCalGroupFilter = ch.dataset.g || null;
    renderClubCalGroupFilter();
    renderClubCalendar();
  });
}
/* Séances INDIVIDUELLES (coach → un seul athlète, posées depuis SON
   calendrier perso, sans lien avec un créneau) affichées sur le calendrier
   club (demande Rowan 29/09/2026 : distinguer club/groupe/individuel).
   source_creneau_id is null les distingue des séances matérialisées depuis
   un créneau (déjà montrées via les cartes créneau, pas à dupliquer ici).
   Chargées une fois par fenêtre visible (clubIndivFetchKey), pas à chaque
   frappe — re-render déclenché quand la réponse arrive. */
/* 17/11/2026 (demande Rowan) : une séance « perso » (posée par l'athlète lui-même ou par un
   coach hors club) n'est PLUS affichée par défaut sur le calendrier club — seules les séances
   posées par le staff du club (gérant, coachs, admins) pour un adhérent le sont. Le coach peut
   afficher les séances perso d'un athlète précis via le filtre « Séances perso » (mémorisé). */
let clubIndivSessions = {};
let clubIndivFetchKey = '';
function clubStaffUids(){
  const s = new Set(); if(window.__pf_clubOwner) s.add(window.__pf_clubOwner);
  CLUB_ATHLETES.forEach(a=>{ if(a.athleteUid && (a.role==='coach'||a.role==='admin')) s.add(a.athleteUid); });
  return s;
}
let clubPersoOpen = false;
const clubPersoKey = ()=> 'sil_clubcal_perso_'+(window.__pf_clubId||'demo');
function clubPersoShown(){ try{ return new Set(JSON.parse(localStorage.getItem(clubPersoKey())||'[]')); }catch(_){ return new Set(); } }
function setClubPersoShown(set){ try{ localStorage.setItem(clubPersoKey(), JSON.stringify([...set])); }catch(_){} }
function renderClubCalPersoFilter(){
  const el = document.getElementById('clubCalPersoFilter');
  if(!el) return;
  const withAccount = CLUB_ATHLETES.filter(a=>a.athleteUid);
  if(!window.PF?.user || !withAccount.length){ el.innerHTML=''; return; }
  const shown = clubPersoShown(), n = withAccount.filter(a=>shown.has(a.id)).length;
  el.innerHTML = `<button type="button" class="asg-chip ccp-toggle ${clubPersoOpen?'on':''}" aria-expanded="${clubPersoOpen}">${tr('clubCal.persoLabel')}${n?` · ${n}`:''}</button>`
    + (clubPersoOpen ? `<div class="ccp-panel"><p class="ccp-hint">${tr('clubCal.persoHint')}</p>`
      + withAccount.map(a=>`<label class="ccp-row"><input type="checkbox" data-m="${a.id}" ${shown.has(a.id)?'checked':''}> ${dispoSafe(a.name)}</label>`).join('') + `</div>` : '');
  el.querySelector('.ccp-toggle').onclick=()=>{ clubPersoOpen=!clubPersoOpen; renderClubCalPersoFilter(); };
  el.querySelectorAll('[data-m]').forEach(cb=> cb.onchange=()=>{ const s=clubPersoShown(); cb.checked?s.add(cb.dataset.m):s.delete(cb.dataset.m); setClubPersoShown(s); renderClubCalendar(); });
}
function fetchClubIndividualSessions(fromIso, toIso){
  if(!(window.PF?.user && window.__pf_clubId)) return;
  const key = fromIso+'|'+toIso;
  if(clubIndivFetchKey===key) return;
  clubIndivFetchKey = key;
  const uids = CLUB_ATHLETES.map(a=>a.athleteUid).filter(Boolean);
  if(!uids.length) return;
  PF.getClubIndividualSchedule(uids, fromIso, toIso).then(rows=>{
    const byDate = {}, staff = clubStaffUids();
    rows.forEach(r=>{
      const member = CLUB_ATHLETES.find(a=>a.athleteUid===r.athlete_id);
      // séance du club = posée par le staff POUR un autre que lui ; tout le reste est perso
      const isClub = ('club_id' in r) ? !!r.club_id : !!(r.created_by && staff.has(r.created_by) && r.created_by!==r.athlete_id);
      const origin = isClub ? 'club' : (r.created_by===r.athlete_id ? 'self' : 'coach');
      (byDate[r.date] ||= []).push({ id:r.id, memberId: member?member.id:null, memberName: member?member.name:'?', title:r.title, dur:r.dur, perso: !isClub, origin });
    });
    clubIndivSessions = byDate;
    if(clubView==='calendrier') renderClubCalendar();
  }).catch(e=> console.warn('[PF] getClubIndividualSchedule échoué :', e));
}
function renderClubCalendar(){
  const grid = document.getElementById('clubCalGrid');
  if(!grid) return;
  renderClubCalGroupFilter();
  renderClubCalPersoFilter();
  const persoShown = clubPersoShown();
  const label = document.getElementById('clubCalLabel');
  const mon0 = mondayOf(clubCalWeekOffset);
  const nWeeks = clubCalWeeksShown;
  const sun = addDays(mon0, nWeeks*7-1);
  if(label) label.textContent = `${fmt.format(mon0)} → ${fmt.format(sun)} ${sun.getFullYear()}`;
  grid.classList.toggle('cal-grid-multi', nWeeks>1);
  grid.innerHTML='';
  const todayIso = iso(new Date());
  const matchesFilter = (groups)=> !clubCalGroupFilter || !(groups&&groups.length) || groups.includes(clubCalGroupFilter);
  fetchClubIndividualSessions(iso(mon0), iso(sun));

  for(let w=0; w<nWeeks; w++){
    const wMon = addDays(mon0, w*7);
    if(nWeeks>1){
      const lbl=document.createElement('div'); lbl.className='week-row-label';
      lbl.textContent = `${fmt.format(wMon)} → ${fmt.format(addDays(wMon,6))}`;
      grid.appendChild(lbl);
    }
    const row=document.createElement('div'); row.className='week-row';
    for(let i=0;i<7;i++){
      const date = addDays(wMon,i);
      const key = iso(date);
      const slots = CRENEAUX.filter(c=> (c.recur==='once' ? c.date===key : c.day===i) && matchesFilter(c.groups))
        .sort((a,b)=>(a.time||'').localeCompare(b.time||''));
      const comps = COMPETITIONS.filter(comp=>comp.date===key && (!clubCalGroupFilter || comp.targetGroupId===clubCalGroupFilter));
      const indiv = clubCalGroupFilter ? [] : (clubIndivSessions[key]||[]).filter(s=> !s.perso || persoShown.has(s.memberId));
      const day=document.createElement('div');
      day.className='day'+(key===todayIso?' today':'');
      day.innerHTML = `
        <div class="day-head"><span class="dname">${DAYS[i]}</span><span class="dnum">${date.getDate()}</span></div>
        <div class="day-body">
          ${comps.map(comp=>`<div class="club-cal-comp"><i class="ic ic-flag"></i>${comp.name}</div>`).join('')}
          ${slots.map(c=>{
            const D=DISC[c.disc]||{color:'var(--muted)'};
            const groups=creneauGroups(c);
            const recipBadge = groups.length
              ? groups.map(g=>`<span class="club-cal-badge" style="background:color-mix(in srgb,${g.color} 18%,transparent);border:1px solid color-mix(in srgb,${g.color} 55%,transparent);color:${g.color}">${g.name}</span>`).join('')
              : `<span class="club-cal-badge type-club"><i class="ic ic-landmark"></i>${tr('clubCal.legendClub')}</span>`;
            const avatars = c.attendees.slice(0,5).map(id=>{
              const a=CLUB_ATHLETES.find(x=>x.id===id);
              return `<div class="cr-att" data-open-ath="${id}" title="${a?a.name:''}">${a?initials(a.name):'?'}</div>`;
            }).join('') + (c.attendees.length>5?`<div class="cr-att more">+${c.attendees.length-5}</div>`:'');
            return `<div class="club-cal-slot" style="--c:${D.color}" data-creneau="${c.id}">
              <div class="ccs-t">${c.time||''} · ${c.title}</div>
              ${c.place?`<div class="ccs-m">${c.place}</div>`:''}
              <div>${recipBadge}</div>
              ${avatars?`<div class="ccs-att">${avatars}</div>`:''}
              ${(c.disc==='run')?`<button class="ccs-mk" data-mk="${c.id}">${c.sessionTemplate?tr('creneau.editSession'):tr('creneau.createSession')}</button>`:''}
            </div>`;
          }).join('')}
          ${indiv.map(s=>`<div class="club-cal-indiv${s.perso?' perso':''}" data-open-ath="${s.memberId||''}">
            <span class="origin-tag o-${s.origin}">${tr('origin.'+s.origin)}</span>
            <div class="ccs-t">${dispoSafe(s.title)}</div>
            <div class="ccs-m">${dispoSafe(s.memberName)} · ${fmtDur(s.dur||0)}</div>
          </div>`).join('')}
        </div>`;
      row.appendChild(day);
    }
    grid.appendChild(row);
  }

  grid.querySelectorAll('[data-open-ath]').forEach(el=> el.addEventListener('click', e=>{
    e.stopPropagation();
    const a = CLUB_ATHLETES.find(x=>x.id===el.dataset.openAth);
    if(a) openClubAthleteCalendar(a);
  }));
  grid.querySelectorAll('[data-mk]').forEach(el=> el.addEventListener('click', e=>{
    e.stopPropagation();
    const c = CRENEAUX.find(x=>x.id===el.dataset.mk);
    if(c) openBuilderForCreneau(c);
  }));
  grid.querySelectorAll('.club-cal-slot').forEach(el=> el.addEventListener('click', ()=>{
    const c = CRENEAUX.find(x=>x.id===el.dataset.creneau);
    if(c) openCreneauDetail(c,'desc');
  }));
}
let clubOnlyUnassigned = false;
/* Segmentation croisée du roster (#7 audit) : sport × groupe (objectif) ×
   niveau, combinables simultanément avec la recherche texte. Pas de critère
   « âge » — aucune date de naissance dans le modèle de données actuel,
   en ajouter un factice aurait été trompeur plutôt qu'utile. */
let clubFilterDisc='', clubFilterGroup='', clubFilterLevel='';
function initClubFilters(){
  const discSel=document.getElementById('clubFilterDisc');
  if(discSel && !discSel.dataset.init){
    discSel.dataset.init='1';
    discSel.innerHTML = `<option value="">${tr('clubFilter.allSports')}</option>` +
      Object.keys(CLUB_DISC_LABEL).map(k=>`<option value="${k}">${CLUB_DISC_LABEL[k]}</option>`).join('');
    discSel.onchange=()=>{ clubFilterDisc=discSel.value; renderClubAthletes(document.getElementById('clubAthleteSearch').value); };
  }
  const grpSel=document.getElementById('clubFilterGroup');
  if(grpSel){
    grpSel.innerHTML = `<option value="">${tr('clubFilter.allGroups')}</option>` +
      CLUB_GROUPS.map(g=>`<option value="${g.id}" ${clubFilterGroup===g.id?'selected':''}>${g.name}</option>`).join('');
    if(!grpSel.dataset.init){ grpSel.dataset.init='1';
      grpSel.onchange=()=>{ clubFilterGroup=grpSel.value; renderClubAthletes(document.getElementById('clubAthleteSearch').value); }; }
  }
  const lvlSel=document.getElementById('clubFilterLevel');
  if(lvlSel && !lvlSel.dataset.init){
    lvlSel.dataset.init='1';
    lvlSel.innerHTML = `<option value="">${tr('clubFilter.allLevels')}</option>` +
      CLUB_LEVELS.map(l=>`<option value="${l.id}">${l.name}</option>`).join('');
    lvlSel.onchange=()=>{ clubFilterLevel=lvlSel.value; renderClubAthletes(document.getElementById('clubAthleteSearch').value); };
  }
}
function renderClubAthletes(filter){
  loadRealClubJoinData();
  renderJoinRequests();
  renderLicenceAlert();
  initClubFilters();
  const box=document.getElementById('clubAthletesList');
  const q=(filter||'').toLowerCase();
  let list=CLUB_ATHLETES.filter(a=>!q||a.name.toLowerCase().includes(q));
  if(clubFilterDisc) list=list.filter(a=>a.disc===clubFilterDisc);
  if(clubFilterGroup) list=list.filter(a=>a.group===clubFilterGroup);
  if(clubFilterLevel) list=list.filter(a=>a.level===clubFilterLevel);
  if(clubOnlyUnassigned) list=list.filter(a=>!a.group);
  if(clubLicenceOnly) list=list.filter(a=>licenceStatus(a)!=='ok');
  const banner = clubOnlyUnassigned
    ? `<div class="grp-unassigned-banner" id="clubUnassignedClear"><span>${tr('clubAthList.filteredNoGroup')}</span><span><i class="ic ic-x"></i> ${tr('clubAthList.showAll')}</span></div>` : '';
  const rows = list.map(a=>{
    const nbInscr = CRENEAUX.filter(c=>c.attendees.includes(a.id)).length;
    const g = a.group ? clubGroup(a.group) : null;
    const grpOptions = `<option value="">${tr('clubAthList.noGroup')}</option>` + CLUB_GROUPS.map(gr=>`<option value="${gr.id}" ${a.group===gr.id?'selected':''}>${gr.name}</option>`).join('');
    return `<div class="club-ath">
      <div class="club-ath-head">
        <div class="club-ath-av">${initials(a.name)}</div>
        <div class="club-ath-i">
          <div class="club-ath-n">${a.name}</div>
          <div class="club-ath-m">${tr('clubAthList.memberSince', {since:a.since})} · ${tr(nbInscr>1?'clubAthList.nSlotsPlural':'clubAthList.nSlotsSingular', {n:nbInscr})}</div>
        </div>
        <span class="club-ath-tag">${CLUB_DISC_LABEL[a.disc]||tr('clubDisc.tri')}</span>
      </div>
      <div class="club-ath-badges">
        <select class="club-ath-grp-sel ${g?'':'none'}" data-aid="${a.id}" style="${g?`--gc:${g.color}`:''}" title="${tr('clubAthList.changeGroup')}">${grpOptions}</select>
        <span class="club-ath-offer co-${a.offer}" data-aid="${a.id}" title="${tr('clubAthList.clickToChangePlan')}">${clubOffer(a.offer).name}${a.offer==='coach'&&a.coach?` · ${a.coach}`:''}</span>
        <span class="club-ath-cal" data-caid="${a.id}" title="${tr('clubAthList.openCalendarTitle')}"><i class="ic ic-calendar"></i> ${tr('clubAthList.calendar')}</span>
        ${minorChip(a)}
        ${licenceChip(a)}
        ${youthChip(a)}
      </div>
    </div>`;
  }).join('') || `<p class="club-hint">${tr('clubAthList.noAthleteFound')}</p>`;
  box.innerHTML = banner + rows;
  const clearBtn = document.getElementById('clubUnassignedClear');
  if(clearBtn) clearBtn.onclick=()=>{ clubOnlyUnassigned=false; renderClubAthletes(document.getElementById('clubAthleteSearch').value); };
  box.querySelectorAll('.club-ath-grp-sel').forEach(sel=>sel.onchange=()=>{
    const a=CLUB_ATHLETES.find(x=>x.id===sel.dataset.aid); if(!a) return;
    a.group = sel.value || null;
    renderClubAthletes(filter);
    renderClubStats();
    toast(`${a.name} → ${a.group?clubGroup(a.group).name:tr('clubAthList.noGroup')}`);
    if(window.PF?.user && window.__pf_clubId){
      PF.assignMemberGroup(a.id, a.group).catch(e=>console.warn('[PF] assignMemberGroup échoué :',e));
    }
  });
  box.querySelectorAll('.club-ath-offer').forEach(el=>el.onclick=()=>{
    const a=CLUB_ATHLETES.find(x=>x.id===el.dataset.aid); if(!a) return;
    const order=['sub','coach']; a.offer=order[(order.indexOf(a.offer)+1)%order.length];
    if(a.offer==='coach' && !a.coach) a.coach='Karim';
    renderClubAthletes(filter); renderClubStats();
    toast(`${a.name} → ${clubOffer(a.offer).name}`);
    if(window.PF?.user && window.__pf_clubId && (a.offer==='sub'||a.offer==='coach')){
      PF.subscribeToClubOffer(window.__pf_clubId, a.id, a.offer).catch(e=>{console.warn('subscribe',e);toast(tr('toast.paiementIndisponibleDemo'), 'error');});
    }
  });
  box.querySelectorAll('.club-ath-minor').forEach(el=>el.onclick=()=> openConsent(el.dataset.maid, filter));
  box.querySelectorAll('.club-ath-licence').forEach(el=>el.onclick=()=> openLicence(el.dataset.lid, filter));
  box.querySelectorAll('.club-ath-youth').forEach(el=>el.onclick=()=> toggleYouthTracking(el.dataset.yid, filter));
  box.querySelectorAll('.club-ath-cal').forEach(el=>el.onclick=()=>{
    const a=CLUB_ATHLETES.find(x=>x.id===el.dataset.caid); if(a) openClubAthleteCalendar(a);
  });
}
let clubLicenceOnly = false;
function licenceStatus(a){
  if(!a.licence || !a.licence.medCertUntil) return 'missing';
  const days = Math.round((new Date(a.licence.medCertUntil) - new Date())/86400000);
  if(days<0) return 'expired';
  if(days<=60) return 'soon';
  return 'ok';
}
function renderLicenceAlert(){
  const box=document.getElementById('licenceAlert'); if(!box) return;
  const n = CLUB_ATHLETES.filter(a=>licenceStatus(a)!=='ok').length;
  if(!n){ box.innerHTML=''; return; }
  box.innerHTML = `<div class="grp-unassigned-banner" id="licenceAlertBanner"><span>${tr(n>1?'licence.toHandlePlural':'licence.toHandleSingular', {n})}</span><span>${clubLicenceOnly?`<i class="ic ic-x"></i> ${tr('clubAthList.showAll')}`:tr('licence.see')}</span></div>`;
  const bn=document.getElementById('licenceAlertBanner');
  if(bn) bn.onclick=()=>{ clubLicenceOnly=!clubLicenceOnly; renderClubAthletes(document.getElementById('clubAthleteSearch').value); };
}

/* Chip « licence fédérale / certificat médical » sur chaque fiche athlète club. */
function licenceChip(a){
  const st = licenceStatus(a);
  const fed = a.licence?.fed || '';
  if(st==='ok') return `<span class="club-ath-licence ok" data-lid="${a.id}" title="${tr('licence.upToDateTitle', {fed})}"><i class="ic ic-check"></i> ${fed} · ${tr('licence.upToDate')}</span>`;
  if(st==='soon') return `<span class="club-ath-licence soon" data-lid="${a.id}" title="${tr('licence.toRenewTitle', {fed})}"><i class="ic ic-alert-triangle"></i> ${fed} · ${tr('licence.toRenew')}</span>`;
  if(st==='expired') return `<span class="club-ath-licence warn" data-lid="${a.id}" title="${tr('licence.expiredTitle', {fed})}"><i class="ic ic-alert-triangle"></i> ${fed} · ${tr('licence.expired')}</span>`;
  return `<span class="club-ath-licence" data-lid="${a.id}" title="${tr('licence.noneRegisteredTitle')}">${tr('licence.questionMark')}</span>`;
}

/* ---- Modal licence & certificat médical ---- */
let licenceAthId = null, licenceFilter = null;
function openLicence(aid, filter){
  const a = CLUB_ATHLETES.find(x=>x.id===aid); if(!a) return;
  licenceAthId = aid; licenceFilter = filter;
  document.getElementById('licenceAthName').textContent = a.name;
  document.getElementById('licFed').value = a.licence?.fed || (a.disc==='bike'?'FFC':'FFTri');
  document.getElementById('licNum').value = a.licence?.num || '';
  document.getElementById('licCert').value = a.licence?.medCertUntil || '';
  document.getElementById('licenceOverlay').classList.add('open');
}
function saveLicence(){
  const a = CLUB_ATHLETES.find(x=>x.id===licenceAthId); if(!a) return;
  const fed = document.getElementById('licFed').value;
  const num = document.getElementById('licNum').value.trim();
  const cert = document.getElementById('licCert').value;
  if(!num && !cert){ delete a.licence; }
  else { a.licence = {fed, num, medCertUntil: cert||null}; }
  document.getElementById('licenceOverlay').classList.remove('open');
  renderClubAthletes(licenceFilter);
  toast(tr('licence.updatedFor', {name:a.name}));
}
(function initLicence(){
  const ov=document.getElementById('licenceOverlay'); if(!ov) return;
  document.getElementById('licSave').addEventListener('click', saveLicence);
  document.getElementById('licenceClose').addEventListener('click', ()=> ov.classList.remove('open'));
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
})();

/* ============================================================
   SUIVI JEUNE — rendu + modale d'ajout de chrono
   ============================================================ */
function parseTimeToSeconds(str){
  const m = String(str||'').trim().match(/^(\d+):([0-5]?\d)(?:\.(\d{1,2}))?$/);
  if(!m) return null;
  const min=+m[1], sec=+m[2], cent=m[3]?+((m[3]+'00').slice(0,2)):0;
  return min*60+sec+cent/100;
}
function formatSecondsDelta(sec){
  const sign = sec<0 ? '-' : '+';
  return sign+Math.abs(sec).toFixed(2)+'s';
}
let suiviFilterGroup = 'all';
function initSuiviFilter(){
  const sel=document.getElementById('suiviFilterGroup');
  if(sel && !sel.dataset.init){
    sel.dataset.init='1';
    sel.innerHTML = `<option value="all">${tr('suivi.allTracked')}</option>`
      + CLUB_GROUPS.map(g=>`<option value="${g.id}">${g.name}</option>`).join('');
    sel.onchange=()=>{ suiviFilterGroup=sel.value; renderSuivi(); };
  }
  // Sélecteur d'ajout (07/10/2026) : reconstruit à chaque passage — la liste
  // des athlètes PAS ENCORE suivis change au fil des ajouts/retraits.
  const addSel=document.getElementById('suiviAddAthlete');
  if(addSel){
    const notTracked = CLUB_ATHLETES.filter(a=>!a.youthTracked);
    addSel.innerHTML = notTracked.length
      ? notTracked.map(a=>`<option value="${a.id}">${a.name}</option>`).join('')
      : `<option value="">${tr('youth.allAlreadyTracked')}</option>`;
    addSel.disabled = !notTracked.length;
    const addBtn=document.getElementById('suiviAddBtn');
    if(addBtn && !addBtn.dataset.init){
      addBtn.dataset.init='1';
      addBtn.onclick=()=>{
        const aid=addSel.value; if(!aid) return;
        const a=CLUB_ATHLETES.find(x=>x.id===aid); if(!a) return;
        a.youthTracked=true;
        toast(tr('youth.addedFor', {name:a.name}));
        renderSuivi();
      };
    }
  }
}
/* Pas de graphique ici volontairement (retour Rowan 27/09) : une courbe de
   temps qui descend quand l'athlète progresse se lit comme une dégradation
   au premier coup d'œil. On préfère des chiffres explicites : meilleur temps,
   gain vs le test précédent, gain total depuis le premier test. */
function renderSuivi(){
  initSuiviFilter();
  const athletes = CLUB_ATHLETES.filter(a=> a.youthTracked && (suiviFilterGroup==='all' || a.group===suiviFilterGroup));
  const box = document.getElementById('suiviList');
  box.innerHTML = athletes.length ? athletes.map(a=>{
    const g = a.group ? clubGroup(a.group) : null;
    const tests = TEST_TIMES.filter(t=>t.athleteId===a.id);
    const events = [...new Set(tests.map(t=>t.event))];
    const eventsHtml = events.length ? events.map(ev=>{
      const list = tests.filter(t=>t.event===ev).sort((x,y)=> x.date.localeCompare(y.date));
      const best = list.reduce((b,t)=> (parseTimeToSeconds(t.time) < parseTimeToSeconds(b.time) ? t : b), list[0]);
      const first = list[0];
      const last = list.at(-1);
      const prev = list.length>1 ? list.at(-2) : null;
      const delta = prev ? parseTimeToSeconds(last.time) - parseTimeToSeconds(prev.time) : null;
      const totalGain = list.length>1 ? parseTimeToSeconds(last.time) - parseTimeToSeconds(first.time) : null;
      const detail = list.length>1
        ? `<span class="suivi-event-delta ${delta<0?'better':'worse'}">${formatSecondsDelta(delta)} ${tr('suivi.vsLastTest')}</span>`
          + ` · <span class="suivi-event-total ${totalGain<0?'better':'worse'}">${formatSecondsDelta(totalGain)} ${tr('suivi.sinceFirstTest', {date:fmtDateFr(new Date(first.date+'T12:00:00')), n:list.length})}</span>`
        : `<span class="club-hint">${tr('suivi.firstTestRecorded')}</span>`;
      return `<div class="suivi-event">
        <div class="suivi-event-top">
          <span class="suivi-event-name">${ev}</span>
          <span class="suivi-event-best" title="${tr('suivi.bestLabel')}">${best.time}</span>
        </div>
        <div class="suivi-event-detail">${detail}</div>
      </div>`;
    }).join('') : `<p class="club-hint">${tr('suivi.noTest')}</p>`;
    return `<div class="suivi-card">
      <div class="club-ath-head">
        <div class="club-ath-av">${initials(a.name)}</div>
        <div class="club-ath-i">
          <div class="club-ath-n">${a.name}</div>
          <div class="club-ath-m">${g?g.name:''}</div>
        </div>
      </div>
      <p class="club-hint" style="margin:6px 0 0" data-i18n="suivi.lowerIsBetter">Plus bas = plus rapide ; un gain négatif = progrès</p>
      <div class="suivi-events">${eventsHtml}</div>
      <button class="btn" style="padding:6px 12px;font-size:11.5px;margin-top:4px" data-suivi-add="${a.id}">${tr('suivi.addTest')}</button>
    </div>`;
  }).join('') : `<p class="club-hint">${tr('clubAthList.noAthleteFound')}</p>`;
  box.querySelectorAll('[data-suivi-add]').forEach(b=> b.onclick=()=> openTestTime(b.dataset.suiviAdd));
}
let testTimeAthleteId = null;
function refreshTestTimeEventOptions(){
  const disc = document.getElementById('ttDisc').value;
  document.getElementById('ttEvent').innerHTML = TEST_EVENTS[disc].map(ev=>`<option value="${ev}">${ev}</option>`).join('');
}
function openTestTime(athleteId){
  testTimeAthleteId = athleteId;
  const a = CLUB_ATHLETES.find(x=>x.id===athleteId); if(!a) return;
  document.getElementById('testTimeAthName').textContent = a.name;
  document.getElementById('ttDate').value = new Date().toISOString().slice(0,10);
  document.getElementById('ttDisc').value = 'swim';
  refreshTestTimeEventOptions();
  document.getElementById('ttTime').value = '';
  document.getElementById('ttNote').value = '';
  document.getElementById('testTimeOverlay').classList.add('open');
}
function saveTestTime(){
  const date = document.getElementById('ttDate').value;
  const disc = document.getElementById('ttDisc').value;
  const event = document.getElementById('ttEvent').value;
  const time = document.getElementById('ttTime').value.trim();
  if(parseTimeToSeconds(time)==null){ toast(tr('testTime.invalidTime')); return; }
  TEST_TIMES.push({id:'tt'+Date.now(), athleteId:testTimeAthleteId, date, disc, event, time});
  /* backend réel plus tard : PF.saveTestTime({athleteId:testTimeAthleteId, date, disc, event, time}) */
  document.getElementById('testTimeOverlay').classList.remove('open');
  const a = CLUB_ATHLETES.find(x=>x.id===testTimeAthleteId);
  toast(tr('testTime.savedFor', {name:a?a.name:''}));
  renderSuivi();
}
(function initTestTime(){
  const ov=document.getElementById('testTimeOverlay'); if(!ov) return;
  document.getElementById('ttDisc').addEventListener('change', refreshTestTimeEventOptions);
  document.getElementById('ttSave').addEventListener('click', saveTestTime);
  document.getElementById('testTimeClose').addEventListener('click', ()=> ov.classList.remove('open'));
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
})();

/* ============================================================
   COMPÉTITIONS OBJECTIF — rendu + modale de création + réponses
   ============================================================ */
const COMP_LEVEL_LABEL = {
  get departemental(){return tr('competition.level.departemental')},
  get regional(){return tr('competition.level.regional')},
  get france(){return tr('competition.level.france')}
};
function renderCompetitions(){
  const box = document.getElementById('competitionsList');
  box.innerHTML = COMPETITIONS.length ? COMPETITIONS.map(comp=>{
    const targets = competitionTargets(comp);
    const rows = targets.map(a=>{
      const key = compResponseKey(comp.id, a.id);
      const resp = COMPETITION_RESPONSES[key] || {status:'pending'};
      const statusLabel = resp.status==='confirmed' ? tr('competition.statusConfirmed')
        : resp.status==='declined' ? tr('competition.statusDeclined') : tr('competition.statusPending');
      const pendingActions = resp.status==='pending' ? `
        <button class="btn" style="padding:5px 12px;font-size:11.5px" data-comp-confirm="${comp.id}" data-aid="${a.id}">${tr('competition.confirm')}</button>
        <button class="group-edit" style="padding:5px 12px;font-size:11.5px" data-comp-decline="${comp.id}" data-aid="${a.id}">${tr('competition.decline')}</button>
        <span class="comp-simulate">${tr('competition.simulateNote')}</span>` : '';
      const guardianNote = (resp.status==='pending' && a.minor && a.guardian?.email)
        ? `<span class="club-hint">${tr('competition.waitingGuardian', {email:a.guardian.email})}</span>` : '';
      return `<div class="comp-row">
        <span class="club-ath-av">${initials(a.name)}</span>
        <span>${a.name}</span>
        <span class="comp-status ${resp.status}">${statusLabel}</span>
        ${guardianNote}
        ${pendingActions}
      </div>`;
    }).join('') || `<p class="club-hint">${tr('clubAthList.noAthleteFound')}</p>`;
    return `<div class="comp-card">
      <div class="comp-head">
        <span class="comp-name">${comp.name}</span>
        <span class="comp-date">${fmtDateFr(new Date(comp.date+'T12:00:00'))}</span>
        <span class="comp-level ${comp.level}">${COMP_LEVEL_LABEL[comp.level]}</span>
      </div>
      ${rows}
    </div>`;
  }).join('') : `<p class="club-hint">${tr('competition.noComp')}</p>`;
  box.querySelectorAll('[data-comp-confirm]').forEach(b=> b.onclick=()=> respondCompetition(b.dataset.compConfirm, b.dataset.aid, 'confirmed'));
  box.querySelectorAll('[data-comp-decline]').forEach(b=> b.onclick=()=> respondCompetition(b.dataset.compDecline, b.dataset.aid, 'declined'));
}
function respondCompetition(compId, athleteId, decision){
  COMPETITION_RESPONSES[compResponseKey(compId, athleteId)] = {status:decision};
  /* backend réel plus tard : PF.respondToCompetition(compId, {athleteId, status:decision}) */
  const a = CLUB_ATHLETES.find(x=>x.id===athleteId);
  toast(tr(decision==='confirmed'?'competition.respondedConfirmed':'competition.respondedDeclined', {name:a?a.name:''}));
  renderCompetitions();
}
function openCompetition(){
  document.getElementById('cpName').value = '';
  document.getElementById('cpDate').value = '';
  document.getElementById('cpLevel').value = 'departemental';
  document.getElementById('cpGroup').innerHTML = CLUB_GROUPS.map(g=>`<option value="${g.id}">${g.name}</option>`).join('');
  document.getElementById('competitionOverlay').classList.add('open');
}
function saveCompetition(){
  const name = document.getElementById('cpName').value.trim();
  const date = document.getElementById('cpDate').value;
  const level = document.getElementById('cpLevel').value;
  const targetGroupId = document.getElementById('cpGroup').value;
  if(!name || !date){ toast(tr('competition.missingFields')); return; }
  const comp = {id:'cp'+Date.now(), name, date, level, targetGroupId};
  COMPETITIONS.push(comp);
  if(window.PF?.user && window.__pf_clubId){
    PF.saveClubCompetition({ club_id:window.__pf_clubId, name, date, level, target_group_id:targetGroupId||null })
      .then(saved=>{ if(saved) comp.id = saved.id; })
      .catch(e=> console.warn('[PF] saveClubCompetition échoué :', e));
  }
  CLUB_ATHLETES.filter(a=>a.group===targetGroupId).forEach(a=>{
    COMPETITION_RESPONSES[compResponseKey(comp.id, a.id)] = {status:'pending'};
  });
  document.getElementById('competitionOverlay').classList.remove('open');
  toast(tr('competition.savedToast'));
  renderCompetitions();
}
(function initCompetition(){
  const ov=document.getElementById('competitionOverlay'); if(!ov) return;
  document.getElementById('cpSave').addEventListener('click', saveCompetition);
  document.getElementById('competitionClose').addEventListener('click', ()=> ov.classList.remove('open'));
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
  const addBtn = document.getElementById('clubAddCompetition');
  if(addBtn) addBtn.addEventListener('click', openCompetition);
})();

/* ---- Modale générique de saisie rapide (remplace les prompt() natifs) ---- */
let _miniPromptCb=null, _miniPromptIsArea=false;
function openMiniPrompt({title, label, value, textarea, inputType, onSave}){
  _miniPromptCb = onSave; _miniPromptIsArea = !!textarea;
  const badge=document.getElementById('miniPromptBadge'); if(badge) badge.textContent = plainText(title)||tr('sidebar.edit');
  const lbl=document.getElementById('miniPromptLabel'); if(lbl) lbl.textContent = label||'';
  const inp=document.getElementById('miniPromptInput');
  const ta=document.getElementById('miniPromptTextarea');
  if(_miniPromptIsArea){ ta.hidden=false; ta.value=value??''; inp.hidden=true; }
  else { inp.hidden=false; inp.type=inputType||'text'; inp.value=value??''; ta.hidden=true; }
  document.getElementById('miniPromptOverlay').classList.add('open');
  setTimeout(()=>(_miniPromptIsArea?ta:inp).focus(), 30);
}
(function initMiniPrompt(){
  const ov=document.getElementById('miniPromptOverlay'); if(!ov) return;
  const close=()=> ov.classList.remove('open');
  document.getElementById('miniPromptClose').addEventListener('click', close);
  ov.addEventListener('click', e=>{ if(e.target===ov) close(); });
  document.getElementById('miniPromptSave').addEventListener('click', ()=>{
    const v = _miniPromptIsArea ? document.getElementById('miniPromptTextarea').value : document.getElementById('miniPromptInput').value;
    const cb=_miniPromptCb; _miniPromptCb=null;
    close();
    if(cb) cb(v);
  });
})();

/* ============================================================
   CALENDRIER DE SAISON — #8 de l'audit concurrentiel (suivi athlètes)
   ------------------------------------------------------------
   Toutes les courses de l'athlète sur la saison, priorité A/B/C,
   lieu, et résultat pour les courses passées (édité inline via
   openMiniPrompt). `a.races` alimente ; à défaut, on retombe sur le
   simple `a.race` déjà utilisé partout ailleurs (compat).
   Persisté réellement (table `races`, migration 0049, 21/09/2026) — avant
   ça, tout vivait uniquement dans ce ROSTER en mémoire et disparaissait au
   rechargement, ce qui rendait aussi impossible le partage coach/athlète
   pourtant demandé dès le départ. `race_date` (absolue) est convertie en
   `days` (relatif à aujourd'hui) à CHAQUE chargement plutôt que figée une
   fois pour toutes : elle ne dérive plus avec le temps qui passe.
   ============================================================ */
let _seasonAth=null;
function raceRowToObj(row){
  const days = Math.round((new Date(row.race_date+'T00:00:00') - new Date(new Date().toDateString()))/86400000);
  return { id:row.id, name:row.name, location:row.location, days, priority:row.priority, type:row.type, result:row.result, recap:row.recap||null };
}
async function ensureRacesLoaded(a){
  if(a._racesLoaded) return;
  if(!(window.PF && PF.user)){ a._racesLoaded = true; return; } // démo : garde le comportement mémoire existant
  try{
    const rows = await PF.getRaces(a.id);
    a.races = rows.map(raceRowToObj);
  }catch(e){ console.warn('[PF] getRaces:', e); }
  a._racesLoaded = true;
}
let _recapSaveTimers = {};
function scheduleRecapSave(race){
  if(!race.id || !(window.PF && PF.user)) return; // course sans id serveur (démo/legacy) : rien à persister
  clearTimeout(_recapSaveTimers[race.id]);
  _recapSaveTimers[race.id] = setTimeout(()=>{
    PF.updateRace(race.id, {recap: race.recap}).catch(e=>console.warn('[PF] updateRace (recap):', e));
  }, 800);
}
function athRaces(a){
  if(Array.isArray(a.races) && a.races.length) return a.races;
  // Promotion unique de l'ancien champ singulier a.race vers a.races (une
  // seule fois, mémoïsé) — pour que l'édition/suppression (07/10/2026)
  // n'ait qu'UN seul endroit à manipuler, jamais à distinguer les deux cas.
  if(a.race && !Array.isArray(a.races)){
    a.races = [{name:a.race.name, days:a.race.days, priority:'A', type:'run', location:null}];
    return a.races;
  }
  return [];
}
const SEASON_PRIO_COLOR = {A:'var(--run)', B:'var(--bike)', C:'var(--muted)'};
const RACE_TYPE_ICON = {run:'ic-run', tri:'ic-waves', hyrox:'ic-zap'};
function raceTypeLabel(t){ return {run:tr('recap.typeRun'), tri:tr('recap.typeTri'), hyrox:tr('recap.typeHyrox')}[t] || tr('recap.typeRun'); }
function fmtRaceDate(days){
  const d=addDays(new Date(), days);
  return d.toLocaleDateString(localeStr(),{day:'numeric',month:'short',year:'numeric'});
}
let _seasonEditing=null; // référence directe vers l'objet course en cours d'édition (ou null)
function renderSeasonList(){
  const a=_seasonAth; if(!a) return;
  const box=document.getElementById('seasonList');
  const races=athRaces(a).slice().sort((x,y)=>x.days-y.days);
  if(!races.length){ box.innerHTML=`<p class="club-hint">${tr('season.empty')}</p>`; return; }
  box.innerHTML = races.map((r,i)=>{
    const past = r.days<0;
    const type = r.type||'run';
    return `<div class="season-row ${past?'past':''}">
      <span class="season-prio" style="background:${SEASON_PRIO_COLOR[r.priority]||SEASON_PRIO_COLOR.C}">${r.priority||'C'}</span>
      <div class="season-info">
        <div class="season-name"><i class="ic ${RACE_TYPE_ICON[type]}" style="width:12px;height:12px;vertical-align:-1px;margin-right:3px;opacity:.7"></i>${r.name}${r.location?` <small>· ${r.location}</small>`:''}</div>
        <div class="season-date">${fmtRaceDate(r.days)} ${past?'':`· J–${r.days}`}</div>
        ${past?`<a class="season-recap-link" data-i="${i}" href="#">${r.recap?tr('recap.editLink'):tr('recap.addLink')}</a>`:''}
      </div>
      <div class="season-result" data-i="${i}">${r.result ? r.result : (past ? `<span class="season-add-result">${tr('season.addResult')}</span>` : '')}</div>
      <button type="button" class="season-edit" data-i="${i}" title="${tr('season.editRace')}"><i class="ic ic-edit"></i></button>
      <button type="button" class="season-del" data-i="${i}" title="${tr('season.deleteRace')}"><i class="ic ic-x"></i></button>
    </div>`;
  }).join('');
  box.querySelectorAll('.season-row').forEach((row,i)=>{
    const races2=athRaces(a).slice().sort((x,y)=>x.days-y.days);
    const r=races2[i];
    row.querySelector('.season-edit').onclick=()=> startEditRace(r);
    row.querySelector('.season-del').onclick=()=> deleteRace(a, r);
    if(r.days>=0) return; // résultat/analyse éditables seulement pour le passé
    row.querySelector('.season-result').style.cursor='pointer';
    row.querySelector('.season-result').onclick=()=>{
      openMiniPrompt({title:tr('season.resultFor', {name:r.name}), value:r.result||'', onSave:(v)=>{
        // retrouve l'entrée réelle dans a.races (ou la crée si on venait de a.race)
        if(!Array.isArray(a.races)) a.races = athRaces(a);
        const target = r.id ? a.races.find(x=>x.id===r.id) : a.races.find(x=>x.name===r.name && x.days===r.days);
        if(target){
          target.result=v||null;
          if(target.id && window.PF && PF.user) PF.updateRace(target.id, {result: target.result}).catch(e=>console.warn('[PF] updateRace (result):', e));
        }
        renderSeasonList();
      }});
    };
    const rl=row.querySelector('.season-recap-link');
    if(rl) rl.onclick=(ev)=>{ ev.preventDefault(); openRaceRecap(a, r); };
  });
}
// Pré-remplit le formulaire du bas avec la course cliquée, bascule son
// bouton en mode "Enregistrer" (07/10/2026 — avant ça, le J-22 par défaut
// affiché partout n'était JAMAIS corrigeable, seulement remplaçable en en
// ajoutant une autre à côté).
function startEditRace(r){
  _seasonEditing = r;
  document.getElementById('seaName').value = r.name||'';
  document.getElementById('seaLoc').value = r.location||'';
  document.getElementById('seaDate').value = iso(addDays(new Date(), r.days));
  document.getElementById('seaType').value = r.type||'run';
  document.getElementById('seaPrio').value = r.priority||'C';
  const btn=document.getElementById('seaAdd'); if(btn) btn.textContent=tr('season.saveEdit');
  const cancel=document.getElementById('seaCancelEdit'); if(cancel) cancel.hidden=false;
  document.getElementById('seaName').focus();
}
function cancelEditRace(){
  _seasonEditing=null;
  document.getElementById('seaName').value=''; document.getElementById('seaLoc').value=''; document.getElementById('seaDate').value='';
  document.getElementById('seaType').value='run'; document.getElementById('seaPrio').value='C';
  const btn=document.getElementById('seaAdd'); if(btn) btn.textContent=tr('season.add');
  const cancel=document.getElementById('seaCancelEdit'); if(cancel) cancel.hidden=true;
}
function deleteRace(a, r){
  if(!Array.isArray(a.races)) a.races = athRaces(a);
  const idx = r.id ? a.races.findIndex(x=>x.id===r.id) : a.races.findIndex(x=>x.name===r.name && x.days===r.days);
  if(idx<0) return;
  a.races.splice(idx,1);
  if(r.id && window.PF && PF.user) PF.deleteRace(r.id).catch(e=>console.warn('[PF] deleteRace:', e));
  if(_seasonEditing===r) cancelEditRace();
  renderSeasonList();
  syncLegacyRace(a);
  if(typeof render==='function') render();
  if(typeof renderCoachBand==='function') renderCoachBand();
  updateRaceBanner();
}
async function openSeasonCalendar(a){
  _seasonAth=a;
  document.getElementById('seasonAthName').textContent=a.name;
  renderSeasonList();
  document.getElementById('seasonOverlay').classList.add('open');
  await ensureRacesLoaded(a);
  if(_seasonAth===a) renderSeasonList();
}
// Self-service athlète : jusqu'ici le calendrier de saison n'était ouvrable
// que depuis la fiche coach (bandeau ROSTER[selectedAthleteIdx], masqué en
// vue Athlète) — un athlète seul (avec ou sans coach) n'avait donc AUCUN
// moyen d'ouvrir SON PROPRE calendrier. `myRacesBtn` (onglet Forme & courses)
// corrige ça avec un objet athlète minimal construit depuis PF.user/profile,
// mis en cache pour garder le même flag `_racesLoaded` d'un clic à l'autre.
let _selfRaceAthlete=null;
function selfRaceAthlete(){
  if(!(window.PF && PF.user)) return null;
  if(!_selfRaceAthlete || _selfRaceAthlete.id!==PF.user.id){
    _selfRaceAthlete = { id: PF.user.id, name: (window.PF.profile && PF.profile.full_name) || tr('mode.athlete') };
  }
  return _selfRaceAthlete;
}
function myRacesAthlete(){
  if(window.PF && PF.user) return selfRaceAthlete();
  return ROSTER[selectedAthleteIdx] || null; // démo : même athlète que la vue Athlète démo
}
(function initSeasonCalendar(){
  const ov=document.getElementById('seasonOverlay'); if(!ov) return;
  const close=()=>ov.classList.remove('open');
  document.getElementById('seasonClose').addEventListener('click', close);
  ov.addEventListener('click', e=>{ if(e.target===ov) close(); });
  const _mrb=document.getElementById('myRacesBtn');
  if(_mrb) _mrb.onclick=()=>{ const a=myRacesAthlete(); if(a) openSeasonCalendar(a); };
  // Bandeau "PROCHAINE COURSE" (07/10/2026) : même calendrier de saison,
  // résolu selon le mode affiché — l'athlète suivi en vue Coach, soi-même
  // en vue Athlète (myRacesAthlete gère déjà ce 2e cas pour myRacesBtn).
  const _rsb=document.getElementById('raceStatBlock');
  if(_rsb){
    const openForCurrent=()=>{
      const a=(typeof mode!=='undefined' && mode==='coach') ? ROSTER[selectedAthleteIdx] : myRacesAthlete();
      if(a) openSeasonCalendar(a);
    };
    _rsb.addEventListener('click', openForCurrent);
    _rsb.addEventListener('keydown', e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); openForCurrent(); } });
  }
  document.getElementById('seaAdd').addEventListener('click', async ()=>{
    const a=_seasonAth; if(!a) return;
    const name=document.getElementById('seaName').value.trim();
    const loc=document.getElementById('seaLoc').value.trim();
    const dateVal=document.getElementById('seaDate').value;
    const type=document.getElementById('seaType').value;
    const prio=document.getElementById('seaPrio').value;
    if(!name || !dateVal){ toast(tr('season.fillNameDate'), 'error'); return; }
    if(!Array.isArray(a.races)) a.races = athRaces(a);
    const days=Math.round((new Date(dateVal+'T00:00:00')-new Date(new Date().toDateString()))/86400000);
    if(_seasonEditing){
      const r=_seasonEditing;
      r.name=name; r.location=loc||null; r.days=days; r.type=type; r.priority=prio;
      if(r.id && window.PF && PF.user){
        PF.updateRace(r.id, {name, location:loc||null, race_date:dateVal, type, priority:prio})
          .catch(e=>console.warn('[PF] updateRace:', e));
      }
      cancelEditRace();
      renderSeasonList();
      syncLegacyRace(a);
      if(typeof render==='function') render();
      if(typeof renderCoachBand==='function') renderCoachBand();
      updateRaceBanner();
      toast(tr('season.updated'));
      return;
    }
    if(window.PF && PF.user){
      const row = await PF.addRace({athleteId:a.id, name, location:loc||null, raceDate:dateVal, type, priority:prio});
      if(!row){ toast(tr('season.saveError'), 'error'); return; }
      a.races.push(raceRowToObj(row));
    } else {
      a.races.push({name, location:loc||null, days, priority:prio, type});
    }
    document.getElementById('seaName').value=''; document.getElementById('seaLoc').value=''; document.getElementById('seaDate').value='';
    renderSeasonList();
    syncLegacyRace(a);
    if(typeof render==='function') render();
    if(typeof renderCoachBand==='function') renderCoachBand();
    updateRaceBanner();
    toast(tr('season.added'));
  });
  const _sce=document.getElementById('seaCancelEdit');
  if(_sce) _sce.addEventListener('click', cancelEditRace);
})();

/* ============================================================
   ANALYSE DE COURSE — recap manuel temps/FC/watts, par km (course à
   pied), par segment (triathlon) ou par run+atelier (Hyrox) — demande
   utilisateur 25/08/2026. Saisie par l'athlète OU le coach, sur les
   courses passées du calendrier de saison. Stocké sur race.recap ;
   AUCUN capteur requis, pensé pour les athlètes sans montre connectée
   ou pour compléter une course sans structure de lap (chrono officiel
   + splits relevés à la main).
   ============================================================ */
function parseClock(str){
  if(!str) return null;
  const parts=String(str).trim().split(':').map(s=>+s);
  if(!parts.length || parts.some(isNaN)) return null;
  if(parts.length===3) return parts[0]*3600+parts[1]*60+parts[2];
  if(parts.length===2) return parts[0]*60+parts[1];
  return parts[0];
}
function fmtSecClock(sec){
  if(sec==null || isNaN(sec)) return '—';
  sec=Math.round(sec);
  const h=Math.floor(sec/3600), m=Math.floor((sec%3600)/60), s=sec%60;
  return h>0 ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`;
}
function defaultRecap(type){
  if(type==='hyrox'){
    const segs=[];
    HYROX_STATIONS.forEach((st,i)=>{
      segs.push({n:i+1, kind:'run', label:tr('recap.runN', {n:i+1}), time:'', hr:''});
      segs.push({n:i+1, kind:'station', label:st.name, time:'', hr:''});
    });
    return {segments:segs, roxzone:{time:'', hr:''}};
  }
  if(type==='tri') return {
    swim:{time:'', pace:'', hr:''}, t1:'',
    bike:{time:'', watts:'', np:'', hr:'', hrMax:''}, t2:'',
    splits:[{km:1,time:'',hr:''}], runHrMax:'',
    rank:{scratch:'', total:'', cat:'', catLabel:''},
    cond:{temp:'', wind:'', dplusBike:'', dplusRun:''},
    nutrition:{pre:{carbs:'',liquid:'',note:''}, swim:{note:''}, bike:{carbs:'',liquid:'',note:''}, run:{carbs:'',liquid:'',note:''}},
  };
  return {splits:[{km:1,time:'',hr:''}]};
}
function ensureRecap(race){
  if(!race.recap) race.recap = defaultRecap(race.type||'run');
  // Rétro-compatibilité : un recap tri créé avant l'ajout de T1/T2/nutrition/
  // classement/conditions n'a pas ces clés — on les complète sans écraser ce
  // qui existe déjà, pour ne pas perdre les recaps déjà saisis.
  if((race.type||'run')==='tri'){
    const r=race.recap, d=defaultRecap('tri');
    r.swim = Object.assign({}, d.swim, r.swim);
    r.bike = Object.assign({}, d.bike, r.bike);
    r.t1 = r.t1||''; r.t2 = r.t2||''; r.runHrMax = r.runHrMax||'';
    r.rank = Object.assign({}, d.rank, r.rank);
    r.cond = Object.assign({}, d.cond, r.cond);
    r.nutrition = r.nutrition||{};
    r.nutrition.pre = Object.assign({}, d.nutrition.pre, r.nutrition.pre);
    r.nutrition.swim = Object.assign({}, d.nutrition.swim, r.nutrition.swim);
    r.nutrition.bike = Object.assign({}, d.nutrition.bike, r.nutrition.bike);
    r.nutrition.run = Object.assign({}, d.nutrition.run, r.nutrition.run);
  }
  return race.recap;
}
function recapAllTimes(recap){
  const times=[];
  if(recap.splits) recap.splits.forEach(s=>{ const t=parseClock(s.time); if(t) times.push(t); });
  if(recap.swim && recap.swim.time){ const t=parseClock(recap.swim.time); if(t) times.push(t); }
  if(recap.bike && recap.bike.time){ const t=parseClock(recap.bike.time); if(t) times.push(t); }
  if(recap.segments) recap.segments.forEach(s=>{ const t=parseClock(s.time); if(t) times.push(t); });
  if(recap.roxzone && recap.roxzone.time){ const t=parseClock(recap.roxzone.time); if(t) times.push(t); }
  if(recap.t1){ const t=parseClock(recap.t1); if(t) times.push(t); }
  if(recap.t2){ const t=parseClock(recap.t2); if(t) times.push(t); }
  return times;
}
function recapAllHr(recap){
  const hrs=[];
  if(recap.splits) recap.splits.forEach(s=>{ if(s.hr) hrs.push(+s.hr); });
  if(recap.swim && recap.swim.hr) hrs.push(+recap.swim.hr);
  if(recap.bike && recap.bike.hr) hrs.push(+recap.bike.hr);
  if(recap.segments) recap.segments.forEach(s=>{ if(s.hr) hrs.push(+s.hr); });
  if(recap.roxzone && recap.roxzone.hr) hrs.push(+recap.roxzone.hr);
  return hrs;
}
function renderRecapSummary(race){
  const recap=ensureRecap(race);
  const times=recapAllTimes(recap), hrs=recapAllHr(recap);
  const total=times.reduce((a,b)=>a+b,0);
  const avgHr=hrs.length?Math.round(hrs.reduce((a,b)=>a+b,0)/hrs.length):null;
  let avgPace=null;
  if(recap.splits){
    const valid=recap.splits.map(s=>parseClock(s.time)).filter(Boolean);
    if(valid.length) avgPace=valid.reduce((a,b)=>a+b,0)/valid.length;
  }
  const stats=[{k:tr('recap.totalTime'), v: times.length?fmtSecClock(total):'—'}];
  if(avgPace!=null) stats.push({k:tr('recap.avgPace'), v:`${fmtSecClock(avgPace)}<small>/km</small>`});
  if(avgHr!=null) stats.push({k:tr('recap.avgHr'), v:`${avgHr}<small> bpm</small>`});
  const box=document.getElementById('recapSummary'); if(box) box.innerHTML = stats.map(s=>`<div class="recap-stat"><div class="k">${s.k}</div><div class="v">${s.v}</div></div>`).join('');
}
function splitsSectionHTML(splits, titleKey, iconClass){
  return `<div class="recap-section">
    <h4><i class="ic ${iconClass}"></i> ${tr(titleKey)}</h4>
    ${splits.map((s,i)=>`<div class="recap-row" style="grid-template-columns:34px 1fr 1fr auto" data-split-i="${i}">
      <span class="rr-n">${i+1}</span>
      <label><span>${tr('recap.pace')}</span><input type="text" placeholder="4:30" data-f="time" value="${s.time||''}"></label>
      <label><span>${tr('recap.hr')}</span><input type="number" min="0" max="230" placeholder="—" data-f="hr" value="${s.hr||''}"></label>
      <button class="recap-del" data-del-split="${i}" title="${tr('common.delete')}"><i class="ic ic-x"></i></button>
    </div>`).join('')}
    <button class="btn cy-ghost recap-add" data-add-split="1">+ ${tr('recap.addKm')}</button>
  </div>`;
}
function renderRecapBody(race){
  const recap=ensureRecap(race);
  const box=document.getElementById('recapBody');
  const type=race.type||'run';
  let html='';
  if(type==='tri'){
    html += `<div class="recap-section">
      <h4><i class="ic ic-flag"></i> ${tr('recap.raceInfo')}</h4>
      <div class="recap-row" style="grid-template-columns:1fr 1fr 1fr 1fr">
        <label><span>${tr('recap.rankScratch')}</span><input type="number" min="0" placeholder="—" data-tri="rankScratch" value="${recap.rank.scratch}"></label>
        <label><span>${tr('recap.rankTotal')}</span><input type="number" min="0" placeholder="—" data-tri="rankTotal" value="${recap.rank.total}"></label>
        <label><span>${tr('recap.rankCat')}</span><input type="number" min="0" placeholder="—" data-tri="rankCat" value="${recap.rank.cat}"></label>
        <label><span>${tr('recap.catLabel')}</span><input type="text" placeholder="V2H" data-tri="catLabel" value="${recap.rank.catLabel}"></label>
      </div>
      <div class="recap-row" style="grid-template-columns:1fr 1fr 1fr 1fr">
        <label><span>${tr('recap.temp')}</span><input type="number" placeholder="—" data-tri="temp" value="${recap.cond.temp}"></label>
        <label><span>${tr('recap.wind')}</span><input type="number" min="0" placeholder="—" data-tri="wind" value="${recap.cond.wind}"></label>
        <label><span>${tr('recap.dplusBike')}</span><input type="number" min="0" placeholder="—" data-tri="dplusBike" value="${recap.cond.dplusBike}"></label>
        <label><span>${tr('recap.dplusRun')}</span><input type="number" min="0" placeholder="—" data-tri="dplusRun" value="${recap.cond.dplusRun}"></label>
      </div>
    </div>`;
    html += `<div class="recap-section">
      <h4><i class="ic ic-utensils"></i> ${tr('recap.preRaceNutrition')}</h4>
      <div class="recap-row" style="grid-template-columns:1fr 1fr 2fr">
        <label><span>${tr('recap.carbs')}</span><input type="number" min="0" placeholder="90" data-tri="preCarbs" value="${recap.nutrition.pre.carbs}"></label>
        <label><span>${tr('recap.liquid')}</span><input type="number" min="0" step="0.1" placeholder="0.5" data-tri="preLiquid" value="${recap.nutrition.pre.liquid}"></label>
        <label><span>${tr('recap.note')}</span><input type="text" placeholder="${tr('recap.notePh')}" data-tri="preNote" value="${recap.nutrition.pre.note}"></label>
      </div>
    </div>`;
    html += `<div class="recap-section">
      <h4><i class="ic ic-waves"></i> ${tr('recap.swim')}</h4>
      <div class="recap-row" style="grid-template-columns:1fr 1fr 1fr">
        <label><span>${tr('recap.time')}</span><input type="text" placeholder="12:34" data-tri="swimTime" value="${recap.swim.time}"></label>
        <label><span>${tr('recap.pace100')}</span><input type="text" placeholder="1:40" data-tri="swimPace" value="${recap.swim.pace}"></label>
        <label><span>${tr('recap.hr')}</span><input type="number" min="0" max="230" placeholder="—" data-tri="swimHr" value="${recap.swim.hr}"></label>
      </div>
      <div class="recap-row" style="grid-template-columns:2fr 1fr">
        <label><span>${tr('recap.nutritionNote')}</span><input type="text" placeholder="${tr('recap.notePh')}" data-tri="swimNote" value="${recap.nutrition.swim.note}"></label>
        <label><span>T1</span><input type="text" placeholder="1:48" data-tri="t1" value="${recap.t1}"></label>
      </div>
    </div>`;
    html += `<div class="recap-section">
      <h4><i class="ic ic-bike"></i> ${tr('recap.bike')}</h4>
      <div class="recap-row" style="grid-template-columns:1fr 1fr 1fr 1fr 1fr">
        <label><span>${tr('recap.time')}</span><input type="text" placeholder="33:12" data-tri="bikeTime" value="${(recap.bike&&recap.bike.time)||''}"></label>
        <label><span>${tr('recap.watts')}</span><input type="number" min="0" placeholder="—" data-tri="bikeWatts" value="${(recap.bike&&recap.bike.watts)||''}"></label>
        <label><span>NP</span><input type="number" min="0" placeholder="—" data-tri="bikeNp" value="${recap.bike.np}"></label>
        <label><span>${tr('recap.hr')}</span><input type="number" min="0" max="230" placeholder="—" data-tri="bikeHr" value="${(recap.bike&&recap.bike.hr)||''}"></label>
        <label><span>${tr('recap.hrMax')}</span><input type="number" min="0" max="230" placeholder="—" data-tri="bikeHrMax" value="${recap.bike.hrMax}"></label>
      </div>
      <div class="recap-row" style="grid-template-columns:1fr 1fr 2fr">
        <label><span>${tr('recap.carbs')}</span><input type="number" min="0" placeholder="45" data-tri="bikeCarbs" value="${recap.nutrition.bike.carbs}"></label>
        <label><span>${tr('recap.liquid')}</span><input type="number" min="0" step="0.1" placeholder="0.4" data-tri="bikeLiquid" value="${recap.nutrition.bike.liquid}"></label>
        <label><span>${tr('recap.note')}</span><input type="text" placeholder="${tr('recap.notePh')}" data-tri="bikeNote" value="${recap.nutrition.bike.note}"></label>
      </div>
      <div class="recap-row" style="grid-template-columns:1fr">
        <label><span>T2</span><input type="text" placeholder="0:52" data-tri="t2" value="${recap.t2}"></label>
      </div>
    </div>`;
    html += splitsSectionHTML(recap.splits, 'recap.run', 'ic-run');
    html += `<div class="recap-section">
      <div class="recap-row" style="grid-template-columns:1fr 1fr 2fr 2fr">
        <label><span>${tr('recap.hrMax')}</span><input type="number" min="0" max="230" placeholder="—" data-tri="runHrMax" value="${recap.runHrMax}"></label>
        <label><span>${tr('recap.carbs')}</span><input type="number" min="0" placeholder="20" data-tri="runCarbs" value="${recap.nutrition.run.carbs}"></label>
        <label><span>${tr('recap.liquid')}</span><input type="number" min="0" step="0.1" placeholder="0.15" data-tri="runLiquid" value="${recap.nutrition.run.liquid}"></label>
        <label><span>${tr('recap.note')}</span><input type="text" placeholder="${tr('recap.notePh')}" data-tri="runNote" value="${recap.nutrition.run.note}"></label>
      </div>
    </div>`;
  } else if(type==='hyrox'){
    html += `<div class="recap-section">
      <h4><i class="ic ic-shoe"></i> ${tr('recap.roxzone')}</h4>
      <div class="recap-row" style="grid-template-columns:1fr 1fr">
        <label><span>${tr('recap.time')}</span><input type="text" placeholder="6:40" data-rox="time" value="${(recap.roxzone&&recap.roxzone.time)||''}"></label>
        <label><span>${tr('recap.hr')}</span><input type="number" min="0" max="230" placeholder="—" data-rox="hr" value="${(recap.roxzone&&recap.roxzone.hr)||''}"></label>
      </div>
    </div>`;
    html += `<div class="recap-section">
      <h4><i class="ic ic-zap"></i> ${tr('recap.hyroxSegments')}</h4>
      ${recap.segments.map((s,i)=>`<div class="recap-row" style="grid-template-columns:26px 1fr 1fr 1fr" data-seg-i="${i}">
        <span class="rr-n">${s.kind==='run'?`<i class="ic ic-run"></i>`:s.n}</span>
        <span class="rr-lbl">${s.label}${s.kind==='run'?`<small>${tr('recap.runLeg')}</small>`:''}</span>
        <label><span>${tr('recap.time')}</span><input type="text" placeholder="3:45" data-f="time" value="${s.time||''}"></label>
        <label><span>${tr('recap.hr')}</span><input type="number" min="0" max="230" placeholder="—" data-f="hr" value="${s.hr||''}"></label>
      </div>`).join('')}
    </div>`;
  } else {
    html += splitsSectionHTML(recap.splits, 'recap.splitsHeading', 'ic-run');
  }
  box.innerHTML = html;
  wireRecapBody(race);
  renderRecapSummary(race);
}
function wireRecapBody(race){
  const recap=ensureRecap(race);
  const box=document.getElementById('recapBody');
  const TRI_FIELDS = {
    swimTime:['swim','time'], swimPace:['swim','pace'], swimHr:['swim','hr'],
    bikeTime:['bike','time'], bikeWatts:['bike','watts'], bikeNp:['bike','np'],
    bikeHr:['bike','hr'], bikeHrMax:['bike','hrMax'],
    t1:null, t2:null, runHrMax:null,
    rankScratch:['rank','scratch'], rankTotal:['rank','total'], rankCat:['rank','cat'], catLabel:['rank','catLabel'],
    temp:['cond','temp'], wind:['cond','wind'], dplusBike:['cond','dplusBike'], dplusRun:['cond','dplusRun'],
    preCarbs:['nutrition','pre','carbs'], preLiquid:['nutrition','pre','liquid'], preNote:['nutrition','pre','note'],
    swimNote:['nutrition','swim','note'],
    bikeCarbs:['nutrition','bike','carbs'], bikeLiquid:['nutrition','bike','liquid'], bikeNote:['nutrition','bike','note'],
    runCarbs:['nutrition','run','carbs'], runLiquid:['nutrition','run','liquid'], runNote:['nutrition','run','note'],
  };
  box.querySelectorAll('[data-tri]').forEach(inp=>inp.addEventListener('input',()=>{
    const f=inp.dataset.tri;
    const path=TRI_FIELDS[f];
    if(path===undefined){ /* champ inconnu, ignoré */ }
    else if(path===null){ recap[f]=inp.value; }
    else{
      let node=recap;
      for(let i=0;i<path.length-1;i++){ node[path[i]]=node[path[i]]||{}; node=node[path[i]]; }
      node[path[path.length-1]]=inp.value;
    }
    renderRecapSummary(race); scheduleRecapSave(race);
  }));
  box.querySelectorAll('[data-rox]').forEach(inp=>inp.addEventListener('input',()=>{
    recap.roxzone=recap.roxzone||{};
    recap.roxzone[inp.dataset.rox]=inp.value;
    renderRecapSummary(race); scheduleRecapSave(race);
  }));
  box.querySelectorAll('[data-seg-i]').forEach(row=>{
    const seg=recap.segments[+row.dataset.segI];
    row.querySelectorAll('[data-f]').forEach(inp=>inp.addEventListener('input',()=>{
      seg[inp.dataset.f]=inp.value; renderRecapSummary(race); scheduleRecapSave(race);
    }));
  });
  box.querySelectorAll('[data-split-i]').forEach(row=>{
    const s=recap.splits[+row.dataset.splitI];
    row.querySelectorAll('[data-f]').forEach(inp=>inp.addEventListener('input',()=>{
      s[inp.dataset.f]=inp.value; renderRecapSummary(race); scheduleRecapSave(race);
    }));
  });
  box.querySelectorAll('[data-del-split]').forEach(b=>b.onclick=()=>{
    recap.splits.splice(+b.dataset.delSplit,1);
    renderRecapBody(race); scheduleRecapSave(race);
  });
  box.querySelectorAll('[data-add-split]').forEach(b=>b.onclick=()=>{
    recap.splits.push({km:recap.splits.length+1, time:'', hr:''});
    renderRecapBody(race); scheduleRecapSave(race);
  });
}
/* Temps passé dans chaque zone (FC ou puissance) sur un segment, pondéré par
   la durée RÉELLE entre points (pts[i].t en minutes, comme produit par
   PFFit.buildData / _realData) — pas un comptage de points comme aiHrZone()
   pour le bilan IA, qui fausserait la répartition avec un échantillonnage
   irrégulier. Réutilise EXACTEMENT le référentiel de zones du reste de
   l'app (zonesFor/INTENSITY_MODELS/ATHLETE_REF), donc respecte les zones
   personnalisées d'un athlète si le coach en a défini.
   N'invente rien : un intervalle sans hr/pw (capteur absent) est ignoré —
   totalSec reste à 0 si aucune donnée valide, pour ne jamais deviner. */
function zoneTimeDistribution(pts, modelKey, aid){
  const model = INTENSITY_MODELS[modelKey];
  const field = (modelKey==='ftp'||modelKey==='pma'||modelKey==='cpBike') ? 'pw' : 'hr';
  const ref = model && model.ref ? model.ref() : null;
  const zones = zonesFor(modelKey, aid);
  const order = zones.map(z=>z[0]);
  const seconds = {}; order.forEach(n=> seconds[n]=0);
  let totalSec = 0;
  if(ref && zones.length && Array.isArray(pts) && pts.length>1){
    for(let i=0;i<pts.length-1;i++){
      const a=pts[i], b=pts[i+1];
      const dt=(b.t-a.t)*60; // minutes -> secondes
      if(!(dt>0)) continue;
      const va=a[field], vb=b[field];
      if(!va || !vb) continue; // segment sans capteur : on ne devine pas
      const pct = ((va+vb)/2)/ref*100;
      for(const [name,lo,hi] of zones){
        const zlo=Math.min(lo,hi), zhi=Math.max(lo,hi);
        if(pct>=zlo && pct<=zhi){ seconds[name]+=dt; break; }
      }
      totalSec += dt;
    }
  }
  const pct = {}; order.forEach(n=> pct[n] = totalSec ? Math.round(seconds[n]/totalSec*1000)/10 : 0);
  return { seconds, pct, totalSec, order };
}
const RC_ZCOLORS = ['var(--z1)','var(--z2)','var(--z3)','var(--z4)','var(--z5)','var(--z6)'];
function rcZoneBarHTML(pts, modelKey, aid, label){
  if(!Array.isArray(pts) || !pts.length) return '';
  const dist = zoneTimeDistribution(pts, modelKey, aid);
  if(!dist.totalSec) return '';
  const bars = dist.order.map((n,i)=>`<span style="width:${dist.pct[n]}%;background:${RC_ZCOLORS[i]||'var(--z6)'}"></span>`).join('');
  const lbls = dist.order.map(n=>{
    const m=Math.round(dist.seconds[n]/60);
    return `<span>${n.replace(/^Z(\d)[^,]*/,'Z$1')}<b>${dist.pct[n]}%</b> · ${m} min</span>`;
  }).join('');
  return `<div class="rc-zblock"><div class="rc-zttl">${label}</div><div class="rc-zones">${bars}</div><div class="rc-zlbl">${lbls}</div></div>`;
}

/* Fiche de course en lecture seule ("vue Cockpit", DA validée 18-20/09/2026),
   construite à partir des MÊMES données que le formulaire de saisie
   (race.recap) — aucune saisie séparée à maintenir. Les barres de zones
   n'apparaissent que si race._linkedActivities fournit un flux de points
   réel pour le segment (branché quand l'association d'activité existera —
   volontairement absent tant qu'aucune activité n'est liée, cf. principe
   "on n'invente rien"). */
function renderRecapCockpit(a, race){
  const recap = ensureRecap(race);
  const box = document.getElementById('recapCockpit');
  const type = race.type||'run';
  if(type!=='tri'){ box.innerHTML = `<p class="rc-empty">${tr('recap.cockpitTriOnly')}</p>`; return; }
  const esc = s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const times = recapAllTimes(recap);
  const total = times.length ? times.reduce((x,y)=>x+y,0) : null;
  const runValid = (recap.splits||[]).map(s=>parseClock(s.time)).filter(Boolean);
  const runTotal = runValid.length ? runValid.reduce((x,y)=>x+y,0) : null;
  const runAvgPace = runValid.length ? runTotal/runValid.length : null;
  const runHrs = (recap.splits||[]).map(s=>+s.hr).filter(Boolean);
  const runHrAvg = runHrs.length ? Math.round(runHrs.reduce((x,y)=>x+y,0)/runHrs.length) : null;
  const aid = a && a.id;
  const linked = (race._linkedActivities)||{};

  const telemetryCells = [];
  if(recap.rank.scratch) telemetryCells.push({k:tr('recap.rankScratch'), v:recap.rank.scratch, s:recap.rank.total?`/${recap.rank.total}`:''});
  if(recap.rank.cat) telemetryCells.push({k:tr('recap.rankCat'), v:recap.rank.cat, s:esc(recap.rank.catLabel)});
  if(recap.cond.temp) telemetryCells.push({k:tr('recap.temp'), v:recap.cond.temp, s:'°C'});
  if(recap.cond.wind) telemetryCells.push({k:tr('recap.wind'), v:recap.cond.wind, s:'km/h'});
  const dplusTotal = (Number(recap.cond.dplusBike)||0)+(Number(recap.cond.dplusRun)||0);
  if(dplusTotal) telemetryCells.push({k:tr('recap.dplusTotal'), v:dplusTotal, s:'m'});

  let html = `<div class="rc-telemetry">${telemetryCells.length ? telemetryCells.map(c=>
    `<div class="rc-tcell"><div class="tk">${c.k}</div><div class="tv rc-mono">${c.v}<small>${c.s}</small></div></div>`).join('')
    : `<div class="rc-tcell" style="grid-column:1/-1"><span class="rc-note" style="margin:0">${tr('recap.noRankYet')}</span></div>`}</div>`;

  html += `<div class="rc-route">
    <div class="rc-leg" style="--c:var(--swim)"><div class="lk">${tr('recap.swim')}</div><div class="lv rc-mono">${esc(recap.swim.time)||'—'}</div><div class="ls rc-mono">${recap.swim.pace?tr('recap.pace100')+' '+esc(recap.swim.pace):''}${recap.swim.hr?' · FC '+recap.swim.hr:''}</div></div>
    <div class="rc-trans"><div class="tk">T1</div><div class="tv rc-mono">${esc(recap.t1)||'—'}</div></div>
    <div class="rc-leg" style="--c:var(--bike)"><div class="lk">${tr('recap.bike')}</div><div class="lv rc-mono">${esc(recap.bike.time)||'—'}</div><div class="ls rc-mono">${recap.bike.watts?recap.bike.watts+' W':''}${recap.bike.hr?' · FC '+recap.bike.hr:''}</div></div>
    <div class="rc-trans"><div class="tk">T2</div><div class="tv rc-mono">${esc(recap.t2)||'—'}</div></div>
    <div class="rc-leg" style="--c:var(--run)"><div class="lk">${tr('recap.run')}</div><div class="lv rc-mono">${runTotal!=null?fmtSecClock(runTotal):'—'}</div><div class="ls rc-mono">${runAvgPace!=null?fmtSecClock(runAvgPace)+'/km':''}${runHrAvg!=null?' · FC '+runHrAvg:''}</div></div>
  </div>`;

  if(recap.nutrition.pre.carbs || recap.nutrition.pre.liquid || recap.nutrition.pre.note){
    html += `<div class="rc-panel"><h4><i class="ic ic-utensils"></i> ${tr('recap.preRaceNutrition')}</h4>
      <div>${recap.nutrition.pre.carbs?`<span class="rc-pill">${recap.nutrition.pre.carbs} g</span>`:''}${recap.nutrition.pre.liquid?`<span class="rc-pill">${recap.nutrition.pre.liquid} L</span>`:''}</div>
      ${recap.nutrition.pre.note?`<span class="rc-note">« ${esc(recap.nutrition.pre.note)} »</span>`:''}
    </div>`;
  }

  const legPanel = (dotVar, title, rows, nut, zoneHtml) => `<div class="rc-panel">
    <h4><span class="dot" style="background:var(${dotVar})"></span>${title}</h4>
    ${rows.map(r=>`<div class="rc-row"><span class="k">${r.k}</span><span class="v rc-mono">${r.v}</span></div>`).join('')}
    ${zoneHtml||''}
    ${(nut.carbs||nut.liquid||nut.note)?`<div class="rc-fuel"><div class="fk">${tr('recap.nutritionNote')}</div>
      ${nut.carbs?`<span class="rc-pill">${nut.carbs} g</span>`:''}${nut.liquid?`<span class="rc-pill">${nut.liquid} L</span>`:''}
      ${nut.note?`<span class="rc-note">« ${esc(nut.note)} »</span>`:''}</div>`:''}
  </div>`;

  html += `<div class="rc-grid3">
    ${legPanel('--swim', tr('recap.swim'), [
      {k:tr('recap.time'), v:esc(recap.swim.time)||'—'},
      {k:tr('recap.pace100'), v:esc(recap.swim.pace)||'—'},
      {k:tr('recap.hr'), v:recap.swim.hr||'—'},
    ], recap.nutrition.swim, rcZoneBarHTML(linked.swim, 'fc', aid, tr('recap.zoneHr')))}
    ${legPanel('--bike', tr('recap.bike'), [
      {k:tr('recap.time'), v:esc(recap.bike.time)||'—'},
      {k:tr('recap.watts')+' / NP', v:`${recap.bike.watts||'—'} / ${recap.bike.np||'—'}`},
      {k:tr('recap.hr')+' / '+tr('recap.hrMax'), v:`${recap.bike.hr||'—'} / ${recap.bike.hrMax||'—'}`},
    ], recap.nutrition.bike, rcZoneBarHTML(linked.bike,'fc',aid,tr('recap.zoneHr')) + rcZoneBarHTML(linked.bike,'ftp',aid,tr('recap.zonePower')))}
    ${legPanel('--run', tr('recap.run'), [
      {k:tr('recap.time'), v:runTotal!=null?fmtSecClock(runTotal):'—'},
      {k:tr('recap.avgPace'), v:runAvgPace!=null?fmtSecClock(runAvgPace)+'/km':'—'},
      {k:tr('recap.hr')+' / '+tr('recap.hrMax'), v:`${runHrAvg??'—'} / ${recap.runHrMax||'—'}`},
    ], recap.nutrition.run, rcZoneBarHTML(linked.run,'fc',aid,tr('recap.zoneHr')))}
  </div>`;

  html += `<div class="rc-cta"><button class="btn cy-ghost" id="rcCompareBtn">${tr('recap.compareBtn')}</button></div>`;

  box.innerHTML = html;
  const cmpBtn = document.getElementById('rcCompareBtn');
  if(cmpBtn) cmpBtn.onclick = ()=>{ document.getElementById('raceRecapOverlay').classList.remove('open'); openRaceCompare(a, race); };
}

let _recapCurrentA=null, _recapCurrentRace=null;
function setRecapView(view){
  document.querySelectorAll('#recapViewToggle .rvt-btn').forEach(b=> b.classList.toggle('active', b.dataset.recapView===view));
  document.getElementById('recapSummary').hidden = view!=='edit';
  document.getElementById('recapBody').hidden = view!=='edit';
  document.getElementById('recapCockpit').hidden = view!=='cockpit';
  document.querySelector('.recap-modal').classList.toggle('recap-wide', view==='cockpit');
  // La fiche visuelle est en lecture seule : la reconstruire à chaque bascule
  // depuis race.recap (au lieu de la garder statique depuis l'ouverture)
  // pour refléter les champs modifiés dans l'onglet Saisie entre-temps.
  if(view==='cockpit' && _recapCurrentRace) renderRecapCockpit(_recapCurrentA, _recapCurrentRace);
}
function openRaceRecap(a, race){
  _recapCurrentA=a; _recapCurrentRace=race;
  document.getElementById('recapRaceName').textContent = race.name;
  renderRecapBody(race);
  setRecapView('edit');
  document.getElementById('raceRecapOverlay').classList.add('open');
}
(function initRaceRecap(){
  const ov=document.getElementById('raceRecapOverlay'); if(!ov) return;
  const close=()=>{ ov.classList.remove('open'); if(typeof renderSeasonList==='function') renderSeasonList(); };
  document.getElementById('raceRecapClose').addEventListener('click', close);
  ov.addEventListener('click', e=>{ if(e.target===ov) close(); });
  document.querySelectorAll('#recapViewToggle .rvt-btn').forEach(b=> b.addEventListener('click', ()=> setRecapView(b.dataset.recapView)));
})();

/* ============================================================
   COMPARATEUR DE COURSES — demande Rowan 18-20/09/2026. Compare 2 courses
   tri passées d'un même athlète (recap déjà rempli), écarts calculés en
   vrai depuis race.recap (jamais posés à la main). ============ */
function rcDeltaHTML(now, before, unit, lowerIsBetter){
  if(now==null || before==null || isNaN(now) || isNaN(before)) return '';
  const diff = now-before;
  if(!diff) return '';
  const good = lowerIsBetter ? diff<0 : diff>0;
  const sign = diff>0?'+':'';
  return `<span class="rc-delta ${good?'good':'bad'}">${sign}${unit==='clock'?fmtSecClock(Math.abs(diff)):Math.round(diff*10)/10}${unit==='clock'?'':unit}</span>`;
}
function rcCmpRow(label, a, b, unit, lowerIsBetter){
  if(a==null && b==null) return '';
  const fmt = v=> v==null?'—':(unit==='clock'?fmtSecClock(v):(Math.round(v*10)/10)+unit);
  return `<tr><td>${label}</td><td class="num rc-mono">${fmt(a)}</td><td class="num rc-mono">${fmt(b)} ${rcDeltaHTML(b,a,unit,lowerIsBetter)}</td></tr>`;
}
function renderRaceCompareBody(a, raceA, raceB){
  const box = document.getElementById('raceCompareBody');
  const races = athRaces(a).filter(r=> r.days<0 && r.type==='tri' && r.recap);
  const opts = (selId, selectedName)=> races.map(r=>`<option value="${r.name}" ${r.name===selectedName?'selected':''}>${r.name} · ${fmtRaceDate(r.days)}</option>`).join('');
  let html = `<div class="rc-cmp-pick">
    <select id="rcPickA">${opts('rcPickA', raceA && raceA.name)}</select>
    <select id="rcPickB">${opts('rcPickB', raceB && raceB.name)}</select>
  </div>`;
  if(!raceA || !raceB || raceA===raceB){
    html += `<p class="rc-empty">${tr('recap.pickTwoRaces')}</p>`;
    box.innerHTML = html;
    wireCompareSelects(a);
    return;
  }
  const rA=ensureRecap(raceA), rB=ensureRecap(raceB);
  const runTimeOf = r=>{ const v=(r.splits||[]).map(s=>parseClock(s.time)).filter(Boolean); return v.length?v.reduce((x,y)=>x+y,0):null; };
  const runPaceOf = r=>{ const v=(r.splits||[]).map(s=>parseClock(s.time)).filter(Boolean); return v.length?v.reduce((x,y)=>x+y,0)/v.length:null; };
  const totalOf = r=>{ const t=recapAllTimes(r); return t.length?t.reduce((x,y)=>x+y,0):null; };

  html += `<div class="rc-cmp-head">
    <div class="rc-cmp-card a"><h5>${raceA.name}</h5><div class="d">${fmtRaceDate(raceA.days)}${rA.rank.scratch?' · '+rA.rank.scratch+'e':''}</div></div>
    <div class="rc-cmp-vs">${tr('common.vs')}</div>
    <div class="rc-cmp-card"><h5>${raceB.name}</h5><div class="d">${fmtRaceDate(raceB.days)}${rB.rank.scratch?' · '+rB.rank.scratch+'e':''}</div></div>
  </div>`;
  html += `<div class="rc-cmp-sec">${tr('recap.swim')}</div><table class="rc-cmp">
    ${rcCmpRow(tr('recap.time'), parseClock(rA.swim.time), parseClock(rB.swim.time), 'clock', true)}
    ${rcCmpRow(tr('recap.hr'), +rA.swim.hr||null, +rB.swim.hr||null, '', true)}
  </table>`;
  html += `<div class="rc-cmp-sec">${tr('recap.bike')}</div><table class="rc-cmp">
    ${rcCmpRow(tr('recap.time'), parseClock(rA.bike.time), parseClock(rB.bike.time), 'clock', true)}
    ${rcCmpRow(tr('recap.watts'), +rA.bike.watts||null, +rB.bike.watts||null, 'W', false)}
  </table>`;
  html += `<div class="rc-cmp-sec">${tr('recap.run')}</div><table class="rc-cmp">
    ${rcCmpRow(tr('recap.time'), runTimeOf(rA), runTimeOf(rB), 'clock', true)}
    ${rcCmpRow(tr('recap.avgPace'), runPaceOf(rA), runPaceOf(rB), 'clock', true)}
  </table>`;
  html += `<div class="rc-cmp-sec">${tr('recap.transitions')}</div><table class="rc-cmp">
    ${rcCmpRow('T1 + T2', (parseClock(rA.t1)||0)+(parseClock(rA.t2)||0)||null, (parseClock(rB.t1)||0)+(parseClock(rB.t2)||0)||null, 'clock', true)}
  </table>`;
  html += `<div class="rc-cmp-sec">${tr('recap.raceInfo')}</div><table class="rc-cmp">
    ${rcCmpRow(tr('recap.rankScratch'), +rA.rank.scratch||null, +rB.rank.scratch||null, '', true)}
    ${rcCmpRow(tr('recap.totalTime'), totalOf(rA), totalOf(rB), 'clock', true)}
  </table>`;
  box.innerHTML = html;
  wireCompareSelects(a);
}
function wireCompareSelects(a){
  const races = athRaces(a).filter(r=> r.days<0 && r.type==='tri' && r.recap);
  const selA=document.getElementById('rcPickA'), selB=document.getElementById('rcPickB');
  const byName = n=> races.find(r=>r.name===n);
  const onChange=()=> renderRaceCompareBody(a, byName(selA.value), byName(selB.value));
  if(selA) selA.onchange=onChange;
  if(selB) selB.onchange=onChange;
}
function openRaceCompare(a, race){
  const races = athRaces(a).filter(r=> r.days<0 && r.type==='tri' && r.recap);
  const other = races.find(r=>r!==race);
  renderRaceCompareBody(a, race, other||null);
  document.getElementById('raceCompareOverlay').classList.add('open');
}
(function initRaceCompare(){
  const ov=document.getElementById('raceCompareOverlay'); if(!ov) return;
  const close=()=> ov.classList.remove('open');
  document.getElementById('raceCompareClose').addEventListener('click', close);
  ov.addEventListener('click', e=>{ if(e.target===ov) close(); });
})();

/* ============================================================
   COMPARAISON DIRECTE ENTRE DEUX ATHLÈTES — #10 de l'audit
   ------------------------------------------------------------
   Courbes/barres superposées + classement dans le roster, sur les
   signaux déjà fiables ailleurs dans l'app (forme, HRV, découplage,
   jours avant course) — même prudence que le radar « qui a besoin
   de toi » : pas l'adhérence a.comp (démo-only).
   ============================================================ */
const COMPARE_METRICS = [
  {key:'forme', get label(){return tr('compareAth.forme')}, get:a=>athForme(a), unit:'%', max:100, better:'high'},
  {key:'hrv',   get label(){return tr('compareAth.hrv')}, get:a=>(a.checkin&&a.checkin.hrv)??null, unit:'ms', max:80, better:'high'},
  {key:'drop',  get label(){return tr('compareAth.drop')}, get:a=>a.drop!=null?Math.round(a.drop*100):null, unit:'%', max:30, better:'low'},
  {key:'racedays', get label(){return tr('compareAth.racedays')}, get:a=>(a.race?a.race.days:null), unit:'j', max:120, better:null},
];
function rankAmongRoster(metric, aid){
  const vals = ROSTER.map(x=>({id:x.id, v:metric.get(x)})).filter(x=>x.v!=null);
  if(metric.better) vals.sort((x,y)=> metric.better==='high' ? y.v-x.v : x.v-y.v);
  const idx = vals.findIndex(x=>x.id===aid);
  return idx===-1 ? null : {rank:idx+1, total:vals.length};
}
function renderCompareAthletes(){
  const selA=document.getElementById('cmpAthA'), selB=document.getElementById('cmpAthB');
  const a=ROSTER.find(x=>x.id===selA.value), b=ROSTER.find(x=>x.id===selB.value);
  const box=document.getElementById('cmpAthBody');
  if(!a||!b||a.id===b.id){ box.innerHTML=`<p class="club-hint">${tr('compareAth.pickTwo')}</p>`; return; }
  box.innerHTML = COMPARE_METRICS.map(m=>{
    const va=m.get(a), vb=m.get(b);
    if(va==null && vb==null) return '';
    const wa = va!=null ? Math.max(4,Math.min(100, va/m.max*100)) : 0;
    const wb = vb!=null ? Math.max(4,Math.min(100, vb/m.max*100)) : 0;
    const rkA=rankAmongRoster(m,a.id), rkB=rankAmongRoster(m,b.id);
    return `<div class="cmp-metric">
      <div class="cmp-metric-lbl">${m.label}</div>
      <div class="cmp-bar-row">
        <span class="cmp-bar-val">${va!=null?va+m.unit:'—'}${rkA?` <small>(${rkA.rank}/${rkA.total})</small>`:''}</span>
        <div class="cmp-bar-track"><i style="width:${wa}%;background:${a.color}"></i></div>
      </div>
      <div class="cmp-bar-row">
        <span class="cmp-bar-val">${vb!=null?vb+m.unit:'—'}${rkB?` <small>(${rkB.rank}/${rkB.total})</small>`:''}</span>
        <div class="cmp-bar-track"><i style="width:${wb}%;background:${b.color}"></i></div>
      </div>
    </div>`;
  }).join('') || `<p class="club-hint">${tr('compareAth.noData')}</p>`;
}
function injectCompareAthCss(){
  if(document.getElementById('pf-cmpath-css')) return;
  const st=document.createElement('style'); st.id='pf-cmpath-css';
  st.textContent=`
  .cmp-ath-pickers{display:grid;grid-template-columns:1fr auto 1fr;gap:10px;align-items:center;margin-bottom:18px}
  .cmp-ath-vs{font-family:var(--font-display);font-weight:700;color:var(--muted)}
  .cmp-metric{margin-bottom:16px}
  .cmp-metric-lbl{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:700;margin-bottom:6px}
  .cmp-bar-row{display:flex;align-items:center;gap:10px;margin-bottom:4px}
  .cmp-bar-val{width:90px;flex:none;font-family:var(--font-data);font-size:12px;text-align:right}
  .cmp-bar-val small{color:var(--muted)}
  .cmp-bar-track{flex:1;height:9px;border-radius:99px;background:var(--panel-2);overflow:hidden}
  .cmp-bar-track i{display:block;height:100%;border-radius:99px;transition:width .3s}`;
  document.head.appendChild(st);
}
function openCompareAthletes(){
  injectCompareAthCss();
  const opts = ROSTER.map(a=>`<option value="${a.id}">${a.name}</option>`).join('');
  document.getElementById('cmpAthA').innerHTML=opts;
  document.getElementById('cmpAthB').innerHTML=opts;
  if(ROSTER[1]) document.getElementById('cmpAthB').value=ROSTER[1].id;
  renderCompareAthletes();
  document.getElementById('compareAthOverlay').classList.add('open');
}
(function initCompareAthletes(){
  const ov=document.getElementById('compareAthOverlay'); if(!ov) return;
  const close=()=>ov.classList.remove('open');
  document.getElementById('compareAthClose').addEventListener('click', close);
  ov.addEventListener('click', e=>{ if(e.target===ov) close(); });
  document.getElementById('cmpAthA').addEventListener('change', renderCompareAthletes);
  document.getElementById('cmpAthB').addEventListener('change', renderCompareAthletes);
})();

/* Chip « mineur / consentement parental » sur chaque fiche athlète club. */
function minorConsentOk(a){ return !!(a.consentAt || a.guardian_consent_at); }
/* Puce "Suivi jeunes" (07/10/2026, demandé par Rowan) : indépendante du
   groupe — un clic depuis Adhérents ajoute/retire l'athlète du Suivi jeune
   sans toucher à son groupe habituel (ciblage des créneaux). */
function youthChip(a){
  return a.youthTracked
    ? `<span class="club-ath-youth on" data-yid="${a.id}" title="${tr('youth.trackedTitle')}"><i class="ic ic-chart"></i> ${tr('youth.tracked')}</span>`
    : `<span class="club-ath-youth" data-yid="${a.id}" title="${tr('youth.addTitle')}">${tr('youth.add')}</span>`;
}
function toggleYouthTracking(aid, filter){
  const a = CLUB_ATHLETES.find(x=>x.id===aid); if(!a) return;
  a.youthTracked = !a.youthTracked;
  renderClubAthletes(filter);
  toast(a.youthTracked ? tr('youth.addedFor', {name:a.name}) : tr('youth.removedFor', {name:a.name}));
  /* backend réel plus tard : PF.setYouthTracking(aid, a.youthTracked) */
}
function minorChip(a){
  if(a.minor){
    return minorConsentOk(a)
      ? `<span class="club-ath-minor ok" data-maid="${a.id}" title="${tr('minor.consentCollectedTitle')}"><i class="ic ic-check"></i> ${tr('minor.consentOk')}</span>`
      : `<span class="club-ath-minor warn" data-maid="${a.id}" title="${tr('minor.consentNeededTitle')}"><i class="ic ic-alert-triangle"></i> ${tr('minor.consentRequired')}</span>`;
  }
  return `<span class="club-ath-minor" data-maid="${a.id}" title="${tr('minor.markAsMinorTitle')}">${tr('minor.questionMark')}</span>`;
}

/* ---- Modal de consentement parental ---- */
let consentAthId = null, consentFilter = null;
function openConsent(aid, filter){
  const a = CLUB_ATHLETES.find(x=>x.id===aid); if(!a) return;
  consentAthId = aid; consentFilter = filter;
  const ov=document.getElementById('consentOverlay');
  document.getElementById('consentAthName').textContent = a.name;
  const isMinor=document.getElementById('consentIsMinor');
  const gName=document.getElementById('consentGuardianName');
  const gMail=document.getElementById('consentGuardianEmail');
  const attest=document.getElementById('consentAttest');
  isMinor.checked = !!a.minor;
  gName.value = a.guardian?.name || '';
  gMail.value = a.guardian?.email || '';
  attest.checked = minorConsentOk(a);
  updateConsentUI();
  ov.classList.add('open');
}
function updateConsentUI(){
  const on=document.getElementById('consentIsMinor').checked;
  document.getElementById('consentFields').hidden = !on;
  const attest=document.getElementById('consentAttest').checked;
  const gName=document.getElementById('consentGuardianName').value.trim();
  const gMail=document.getElementById('consentGuardianEmail').value.trim();
  // enregistrable si : pas mineur, OU mineur + tuteur renseigné + attestation cochée
  document.getElementById('consentSave').disabled = on && !(gName && gMail && attest);
}
function saveConsent(){
  const a = CLUB_ATHLETES.find(x=>x.id===consentAthId); if(!a) return;
  const on=document.getElementById('consentIsMinor').checked;
  const gName=document.getElementById('consentGuardianName').value.trim();
  const gMail=document.getElementById('consentGuardianEmail').value.trim();
  const attest=document.getElementById('consentAttest').checked;
  a.minor = on;
  if(on){ a.guardian={name:gName,email:gMail}; a.consentAt = attest ? new Date().toISOString().slice(0,10) : null; }
  else { delete a.guardian; delete a.consentAt; }
  document.getElementById('consentOverlay').classList.remove('open');
  renderClubAthletes(consentFilter);
  toast(on ? (attest?tr('minor.consentSavedFor', {name:a.name}):tr('minor.markedAsMinor', {name:a.name})) : tr('minor.statusRemoved', {name:a.name}));
  if(window.PF?.user){
    PF.setParentalConsent(a.id, {is_minor:on, guardian_name:gName, guardian_email:gMail, consent:attest})
      .catch(e=>{console.warn('consent',e); toast(tr('toast.enregistrementIndisponibleDemo'), 'error');});
  }
}
(function initConsent(){
  const ov=document.getElementById('consentOverlay'); if(!ov) return;
  document.getElementById('consentIsMinor').addEventListener('change', updateConsentUI);
  document.getElementById('consentAttest').addEventListener('change', updateConsentUI);
  document.getElementById('consentGuardianName').addEventListener('input', updateConsentUI);
  document.getElementById('consentGuardianEmail').addEventListener('input', updateConsentUI);
  document.getElementById('consentSave').addEventListener('click', saveConsent);
  document.getElementById('consentClose').addEventListener('click', ()=> ov.classList.remove('open'));
  ov.addEventListener('click', e=>{ if(e.target===ov) ov.classList.remove('open'); });
})();

/* ---- Lien d'invitation du club + demandes reçues : RÉEL une fois connecté ----
   Ce widget existait déjà (inviteLink/inviteWhatsapp/inviteSimulate) mais
   tournait à 100% en local : lien codé en dur dans le HTML, "demandes"
   simulées dans un tableau JS jamais persisté (bug remonté 28/09/2026,
   capture d'écran montrant /rejoindre/muret-goat-squad — une route qui n'a
   jamais existé). REAL_CLUB reste null en démo : tout le comportement local
   ci-dessous (JOIN_REQUESTS de démo, bouton Simuler) est inchangé. */
let REAL_CLUB=null, _clubJoinLoading=false;
async function loadRealClubJoinData(){
  if(!window.PF?.user || _clubJoinLoading) return;
  _clubJoinLoading=true;
  try{
    if(!REAL_CLUB){
      const clubs=await PF.myClubs();
      REAL_CLUB=clubs[0]||null;
    }
    if(!REAL_CLUB) return;
    const linkInput=document.getElementById('inviteLink');
    if(linkInput) linkInput.value=`${location.origin}${location.pathname}?join=${REAL_CLUB.join_token}`;
    const simBtn=document.getElementById('inviteSimulate');
    if(simBtn) simBtn.style.display='none';
    const reqs=await PF.myClubJoinRequests(REAL_CLUB.id);
    JOIN_REQUESTS=reqs.map(r=>({
      id:r.id, athleteId:r.athlete_id, disc:r.disc||'tri',
      name:r.profiles?.full_name || r.profiles?.email || 'Athlète',
      msg:r.message || tr('join.wantsToJoinViaLink'),
    }));
    renderJoinRequests();
  }catch(e){ console.warn('[PF] loadRealClubJoinData:', e); }
  finally{ _clubJoinLoading=false; }
}

/* ---- Demandes d'adhésion (via le lien d'invitation) ---- */
function renderJoinRequests(){
  const box=document.getElementById('joinRequests'); if(!box) return;
  if(!JOIN_REQUESTS.length){ box.innerHTML=''; return; }
  box.innerHTML=`<div class="join-block">
    <div class="join-head">⏳ ${tr(JOIN_REQUESTS.length>1?'join.pendingPlural':'join.pendingSingular', {n:JOIN_REQUESTS.length})}</div>
    <div class="join-list">${JOIN_REQUESTS.map(r=>`
      <div class="join-req" data-id="${r.id}">
        <div class="join-av">${initials(r.name)}</div>
        <div class="join-i">
          <div class="join-n">${dispoSafe(r.name)} <span class="club-ath-tag" style="margin-left:5px">${CLUB_DISC_LABEL[r.disc]||tr('clubDisc.tri')}</span></div>
          <div class="join-m">${dispoSafe(r.msg)||tr('join.wantsToJoin')}</div>
        </div>
        <div class="join-acts">
          <button class="join-accept" data-act="accept">${tr('join.accept')}</button>
          <button class="join-reject" data-act="reject">${tr('join.reject')}</button>
        </div>
      </div>`).join('')}</div>
  </div>`;
  box.querySelectorAll('.join-req').forEach(row=>{
    const r=JOIN_REQUESTS.find(x=>x.id===row.dataset.id);
    row.querySelector('[data-act="accept"]').onclick=()=> openAcceptModal(r);
    row.querySelector('[data-act="reject"]').onclick=async ()=>{
      if(REAL_CLUB && r.athleteId){
        try{ await PF.resolveJoinRequest(r.id, {accept:false}); }
        catch(e){ console.warn('[PF] resolveJoinRequest:', e); toast('Erreur, réessaie.', 'error'); return; }
      }
      JOIN_REQUESTS=JOIN_REQUESTS.filter(x=>x.id!==r.id);
      renderClubAthletes(); toast(tr('toast.demandeRefusee'));
    };
  });
}

/* modal : affecter le nouvel athlète à un groupe */
let acceptingReq=null, acceptGroupId=null;
const acceptOverlay=document.getElementById('acceptOverlay');
function openAcceptModal(r){
  acceptingReq=r; acceptGroupId=null;
  document.getElementById('acceptName').textContent=tr('join.acceptName', {name:r.name});
  document.getElementById('acceptGroups').innerHTML=CLUB_GROUPS.map(g=>`
    <div class="accept-grp" data-g="${g.id}">
      <span class="agdot" style="background:${g.color}"></span>
      <div><div class="agn">${g.name}</div>${g.desc?`<div class="agd">${g.desc}</div>`:''}</div>
    </div>`).join('');
  document.querySelectorAll('.accept-grp').forEach(el=> el.onclick=()=>{
    document.querySelectorAll('.accept-grp').forEach(x=>x.classList.remove('sel'));
    el.classList.add('sel'); acceptGroupId=el.dataset.g;
  });
  acceptOverlay.classList.add('open');
}
document.getElementById('acceptClose').onclick=()=> acceptOverlay.classList.remove('open');
acceptOverlay.addEventListener('click', e=>{ if(e.target===acceptOverlay) acceptOverlay.classList.remove('open'); });
document.getElementById('acceptSave').onclick=async ()=>{
  if(!acceptingReq) return;
  if(!acceptGroupId){ toast(tr('toast.choisisGroupePourCetAthlete')); return; }
  if(REAL_CLUB && acceptingReq.athleteId){
    try{
      await PF.resolveJoinRequest(acceptingReq.id, {
        accept:true, clubId:REAL_CLUB.id, athleteId:acceptingReq.athleteId, groupId:acceptGroupId,
      });
    }catch(e){ console.warn('[PF] resolveJoinRequest:', e); toast('Erreur, réessaie.', 'error'); return; }
  }
  // Liste "Adhérents" ci-dessous : encore un affichage local (CLUB_ATHLETES,
  // pas branché sur club_members) — le membre réel existe désormais en base
  // même s'il n'apparaît pas encore ici tant que cette liste n'est pas
  // rebranchée sur les vraies données.
  const newA={ id:'a'+Date.now(), name:acceptingReq.name, disc:acceptingReq.disc, since:String(new Date().getFullYear()), group:acceptGroupId };
  CLUB_ATHLETES.push(newA);
  JOIN_REQUESTS=JOIN_REQUESTS.filter(x=>x.id!==acceptingReq.id);
  acceptOverlay.classList.remove('open');
  renderClubAthletes(); renderClubStats();
  const g=clubGroup(acceptGroupId);
  toast(tr('join.addedToClub', {name:newA.name, group:g.name}));
};

/* lien d'invitation : copier, partager, simuler une demande */
document.getElementById('inviteCopy').onclick=()=>{
  const inp=document.getElementById('inviteLink');
  inp.select();
  try{ navigator.clipboard.writeText(inp.value); }catch(e){ document.execCommand && document.execCommand('copy'); }
  const btn=document.getElementById('inviteCopy'); btn.textContent=tr('common.copied'); btn.classList.add('done');
  setTimeout(()=>{ btn.textContent=tr('invite.copyLinkBtn'); btn.classList.remove('done'); }, 1600);
  toast(tr('toast.lienCopiePartageAAthletes'));
};
document.getElementById('inviteWhatsapp').onclick=()=>{
  const link=document.getElementById('inviteLink').value;
  const msg=tr('join.waJoinClub', {link});
  window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
};
document.getElementById('inviteSimulate').onclick=()=>{
  if(REAL_CLUB) return; // masqué dès que le vrai club est chargé, garde-fou au cas où
  const name=DEMO_NAMES[demoNameIdx % DEMO_NAMES.length]; demoNameIdx++;
  JOIN_REQUESTS.push({id:'r'+Date.now(), name, disc: Math.random()>0.5?'tri':'bike', msg:tr('join.wantsToJoinViaLink')});
  renderClubAthletes();
  toast(tr('join.newRequestReceived', {name}));
};

// Pointage manuel du coach (demande du 22/09/2026 : "si le membre ne le fait
// pas lui-même") — affiche TOUS les adhérents du club par créneau, pas
// seulement ceux déjà pointés, avec un clic pour bascule présent/absent.
// Écriture réelle via PF.setPresence (creneau_attendees, RLS "club owner
// all") quand un vrai club est chargé ; sinon (démo) juste en mémoire.
function togglePresenceChip(creneauId, memberId){
  const c = CRENEAUX.find(x=>x.id===creneauId); if(!c) return;
  const i = c.attendees.indexOf(memberId);
  const nowPresent = i===-1;
  if(nowPresent) c.attendees.push(memberId); else c.attendees.splice(i,1);
  renderPresence();
  if(window.PF?.user && window.__pf_clubId){
    PF.setPresence(creneauId, memberId, nowPresent).catch(e=>{
      console.warn('[PF] setPresence:', e);
      toast('Pointage impossible, réessaie.', 'error');
      // revert optimiste en cas d'échec réel
      const c2 = CRENEAUX.find(x=>x.id===creneauId); if(!c2) return;
      const j = c2.attendees.indexOf(memberId);
      if(nowPresent && j>-1) c2.attendees.splice(j,1);
      else if(!nowPresent && j===-1) c2.attendees.push(memberId);
      renderPresence();
    });
  }
}
function renderPresence(){
  const box=document.getElementById('presenceSummary');
  box.innerHTML = CRENEAUX.slice().sort((a,b)=>a.day-b.day).map(c=>{
    const D=DISC[c.disc];
    const chips = CLUB_ATHLETES.map(a=>{
      const present = c.attendees.includes(a.id);
      return `<span class="pres-chip toggle ${present?'':'off'}" data-cid="${c.id}" data-mid="${a.id}"><span class="pcdot"></span>${a.name}</span>`;
    }).join('');
    return `<div class="pres-card">
      <div class="pres-head">
        <span class="pres-title">${discIcon(D)} ${c.title} <span style="color:var(--muted);font-weight:400">· ${CLUB_DAYS[c.day]} ${c.time}</span></span>
        <span class="pres-count">${tr('presence.nPresent', {n:c.attendees.length, cap:c.cap})}</span>
      </div>
      <div class="pres-list">${chips||`<span class="pres-empty">${tr('presence.noOneYet')}</span>`}</div>
    </div>`;
  }).join('');
  box.querySelectorAll('.pres-chip.toggle').forEach(chip=>{
    chip.onclick=()=>togglePresenceChip(chip.dataset.cid, chip.dataset.mid);
  });
}

function switchClubView(){
  document.querySelectorAll('.club-tab').forEach(b=> b.classList.toggle('active', b.dataset.ct===clubView));
  document.getElementById('clubViewDash').hidden = clubView!=='dash';
  document.getElementById('clubViewCalendrier').hidden = clubView!=='calendrier';
  document.getElementById('clubViewCreneaux').hidden = clubView!=='creneaux';
  document.getElementById('clubViewGroupes').hidden = clubView!=='groupes';
  document.getElementById('clubViewAthletes').hidden = clubView!=='athletes';
  document.getElementById('clubViewSuivi').hidden = clubView!=='suivi';
  document.getElementById('clubViewCompetitions').hidden = clubView!=='competitions';
  document.getElementById('clubViewPresence').hidden = clubView!=='presence';
  document.getElementById('clubViewBill').hidden = clubView!=='bill';
  document.getElementById('clubViewOffres').hidden = clubView!=='offres';
  if(clubView==='dash') renderClubDash();
  if(clubView==='calendrier') renderClubCalendar();
  if(clubView==='creneaux') renderCreneaux();
  if(clubView==='groupes') renderGroups();
  if(clubView==='athletes') renderClubAthletes();
  if(clubView==='suivi') renderSuivi();
  if(clubView==='competitions') renderCompetitions();
  if(clubView==='presence') renderPresence();
  if(clubView==='bill') renderClubBill();
  if(clubView==='offres') renderClubOffres();
}
document.querySelectorAll('.club-tab').forEach(b=> b.addEventListener('click', ()=>{ clubView=b.dataset.ct; switchClubView(); }));
document.getElementById('clubAthleteSearch').addEventListener('input', e=> renderClubAthletes(e.target.value));

/* ---- Groupes ---- */
function renderGroups(){
  const box=document.getElementById('groupList');
  const unassigned = CLUB_ATHLETES.filter(a=>!a.group);
  const banner = unassigned.length
    ? `<div class="grp-unassigned-banner" id="grpUnassignedBanner"><span>${tr(unassigned.length>1?'group.unassignedPlural':'group.unassignedSingular', {n:unassigned.length})}</span><span>${tr('licence.see')}</span></div>` : '';
  const cards = CLUB_GROUPS.map(g=>{
    const members=CLUB_ATHLETES.filter(a=>a.group===g.id);
    const avs = members.slice(0,8).map(a=>`<div class="group-av" title="${a.name}">${initials(a.name)}</div>`).join('')
      + (members.length>8?`<div class="group-av more">+${members.length-8}</div>`:'');
    return `<div class="group-card" data-id="${g.id}" style="--gc:${g.color}">
      <div class="group-card-head">
        <span class="group-name"><span class="gdot"></span>${g.name}</span>
        <button class="group-edit" data-act="editgroup">${tr('sidebar.edit')}</button>
      </div>
      ${g.desc?`<div class="group-desc">${g.desc}</div>`:''}
      <div class="group-count">${tr(members.length>1?'group.nAthletesPlural':'group.nAthletesSingular', {n:members.length})}</div>
      <div class="group-avs">${avs||`<span class="group-desc">${tr('group.noneAssigned')}</span>`}</div>
    </div>`;
  }).join('') || `<p class="club-hint">${tr('group.noneCreateFirst')}</p>`;
  box.innerHTML = banner + cards;
  const bn = document.getElementById('grpUnassignedBanner');
  if(bn) bn.onclick=()=>{ clubOnlyUnassigned=true; clubView='athletes'; switchClubView(); };
  box.querySelectorAll('.group-card').forEach(card=>{
    card.querySelector('[data-act="editgroup"]').onclick=()=> openGroupModal(card.dataset.id);
  });
}

const GROUP_COLORS = ['#2FD9FF','#FFB13D','#FF5470','#9D7BFF','#39E6A3','#FF8A3D','#5B8DEF','#E84393'];
let editingGroupId = null;
const groupOverlay=document.getElementById('groupOverlay');

function openGroupModal(id){
  editingGroupId = id || null;
  const g = id ? clubGroup(id) : null;
  document.getElementById('groupModalTitle').textContent = g ? tr('group.editGroup') : tr('group.newGroup');
  document.getElementById('grpName').value = g?.name || '';
  document.getElementById('grpDesc').value = g?.desc || '';
  const selColor = g?.color || GROUP_COLORS[0];
  // palette de couleurs
  document.getElementById('grpColors').innerHTML = GROUP_COLORS.map(c=>
    `<div class="grp-color ${c===selColor?'sel':''}" data-c="${c}" style="background:${c}"></div>`).join('');
  document.querySelectorAll('.grp-color').forEach(el=> el.onclick=()=>{
    document.querySelectorAll('.grp-color').forEach(x=>x.classList.remove('sel')); el.classList.add('sel');
  });
  // membres (cases à cocher) — triés : ce groupe d'abord, puis sans groupe, puis autre groupe
  const bucket = a => (g && a.group===g.id) ? 0 : (!a.group ? 1 : 2);
  const sorted = [...CLUB_ATHLETES].sort((a,b)=> bucket(a)-bucket(b) || a.name.localeCompare(b.name));
  document.getElementById('grpMembers').innerHTML = sorted.map(a=>{
    const checked = g && a.group===g.id;
    const other = (a.group && (!g || a.group!==g.id)) ? clubGroup(a.group) : null;
    return `<label class="grp-mem" data-name="${a.name.toLowerCase()}"><input type="checkbox" data-aid="${a.id}" ${checked?'checked':''}>
      <span class="gm-av">${initials(a.name)}</span><span class="gm-n">${a.name}</span>
      ${other?`<span class="grp-mem-other" style="border-color:${other.color}">${tr('group.alreadyIn', {name:other.name})}</span>`:''}</label>`;
  }).join('');
  const search = document.getElementById('grpMemberSearch');
  search.value = '';
  search.oninput = ()=>{
    const q = search.value.trim().toLowerCase();
    document.querySelectorAll('#grpMembers .grp-mem').forEach(el=>{
      el.style.display = (!q || el.dataset.name.includes(q)) ? '' : 'none';
    });
  };
  groupOverlay.classList.add('open');
}
document.getElementById('clubAddGroup').onclick=()=> openGroupModal(null);
document.getElementById('groupClose').onclick=()=> groupOverlay.classList.remove('open');
groupOverlay.addEventListener('click', e=>{ if(e.target===groupOverlay) groupOverlay.classList.remove('open'); });
document.getElementById('grpSave').onclick=()=>{
  // Échappés à la saisie (écriture optimiste locale, avant tout aller-retour
  // DB) : CLUB_GROUPS est ensuite affiché à de nombreux endroits via
  // innerHTML sans ré-échapper — sans ça, un nom de groupe contenant du
  // HTML/JS s'exécuterait immédiatement dans la session de celui qui l'a tapé.
  const name=dispoSafe(document.getElementById('grpName').value.trim()||tr('group.newGroup'));
  const desc=dispoSafe(document.getElementById('grpDesc').value.trim());
  const color=(document.querySelector('.grp-color.sel')?.dataset.c)||GROUP_COLORS[0];
  const isEdit=!!editingGroupId;
  let gid=editingGroupId;
  if(gid){ const g=clubGroup(gid); g.name=name; g.desc=desc; g.color=color; }
  else { gid='g'+Date.now(); CLUB_GROUPS.push({id:gid, name, desc, color}); }
  // affecte les athlètes cochés à ce groupe ; décoche = retire du groupe (s'il y était)
  const added=[], removed=[];
  document.querySelectorAll('#grpMembers input[data-aid]').forEach(chk=>{
    const a=CLUB_ATHLETES.find(x=>x.id===chk.dataset.aid);
    if(!a) return;
    if(chk.checked){ if(a.group!==gid) added.push(a.id); a.group=gid; }
    else if(a.group===gid){ removed.push(a.id); a.group=null; }
  });
  // Persistance backend (si connecté à un club) — récupère l'id DB du groupe
  // puis affecte/retire les membres. Non bloquant, ignoré en mode démo.
  if(window.PF?.user && window.__pf_clubId){
    PF.saveGroup({ id:isEdit?gid:undefined, club_id:window.__pf_clubId,
      name, color, description:desc })
      .then(saved=>{
        if(!saved) return;
        if(!isEdit){
          const g=CLUB_GROUPS.find(x=>x.id===gid);
          if(g) g.id=saved.id;
          CLUB_ATHLETES.forEach(a=>{ if(a.group===gid) a.group=saved.id; });
        }
        added.forEach(aid=> PF.assignMemberGroup(aid, saved.id).catch(e=>console.warn('[PF] assignMemberGroup échoué :',e)));
        removed.forEach(aid=> PF.assignMemberGroup(aid, null).catch(e=>console.warn('[PF] assignMemberGroup échoué :',e)));
      })
      .catch(e=> console.warn('[PF] saveGroup échoué :', e));
  }
  groupOverlay.classList.remove('open');
  clubView='groupes'; switchClubView();
  toast(isEdit?tr('group.updated'):tr('group.created'));
};


/* ============================================================
   FICHE CRÉNEAU — clic sur la carte → description (les absents
   retrouvent le contenu), participants, paramètres (dont la
   récurrence : hebdomadaire ou séance ponctuelle datée).
   ============================================================ */
let crdCurrent=null, crdTab='desc';
/* réponses d'une sortie pour sa prochaine séance : yes / no / invited / pending */
function crAnswerSummary(c){
  const yes=[...(c.attendees||[])], no=(c.declined||[]).filter(id=>!yes.includes(id));
  const invited=(c.invited||[]).filter(id=>!yes.includes(id)&&!no.includes(id));
  const expected=(c.groups&&c.groups.length) ? CLUB_ATHLETES.filter(a=>c.groups.includes(a.group)) : CLUB_ATHLETES;
  const pending=expected.map(a=>a.id).filter(id=>!yes.includes(id)&&!no.includes(id)&&!invited.includes(id));
  return {yes, no, invited, pending};
}
function openCreneauDetail(c, tab){
  crdCurrent=c; crdTab=tab||'desc';
  const D=DISC[c.disc];
  const ov=document.getElementById('crDetailOverlay');
  ov.querySelector('.modal').style.setProperty('--c', D.color);
  document.getElementById('crdBadge').innerHTML=`${discIcon(D)} ${D.label}`;
  document.getElementById('crdTitle').textContent=plainText(c.title);
  renderCreneauDetail();
  ov.classList.add('open');
}
function crdWhen(c){
  return c.recur==='once' && c.date
    ? `${new Date(c.date+'T00:00:00').toLocaleDateString(localeStr(),{weekday:'long',day:'numeric',month:'long'})} ${c.time}`
    : `${CLUB_DAYS[c.day]} ${c.time} · ${tr('creneau.everyWeek')}`;
}
function renderCreneauDetail(){
  const c=crdCurrent; if(!c) return;
  document.getElementById('crdMeta').innerHTML=
    `<span>${crdWhen(c)}</span><span>${fmtDur(c.dur)}</span><span>${c.place}</span><span>${c.coach}</span>`;
  document.querySelectorAll('#crdTabs .crd-tab').forEach(b=>b.classList.toggle('active', b.dataset.t===crdTab));
  const body=document.getElementById('crdBody');
  const groups=creneauGroups(c);
  const groupNames=groups.map(g=>g.name).join(', ');
  if(crdTab==='desc'){
    const me=CLUB_ATHLETES.find(a=>a.id===ME_CLUB_ID);
    const canSee=creneauCanSee(c, me);
    body.innerHTML = canSee
      ? `<div class="crd-desc">${c.desc||tr('crd.noDesc')}</div>
         <div class="crd-hint">${tr('crd.visibleBy', {who: groups.length?groupNames:tr('crd.wholeClub')})}</div>`
      : `<div class="crd-desc locked"><i class="ic ic-lock"></i> ${tr('creneau.groupOnlyContentDot', {name:groupNames})}</div>`;
  }
  else if(crdTab==='participants'){
    // Réponses pour la prochaine séance (04/11/2026, demande Rowan) :
    // Je viens / Absent (« pas cette fois ») / Présence non confirmée (rien
    // répondu, parmi les adhérents des groupes visés, ou tout le club).
    const sum = crAnswerSummary(c);
    const label = {ok:tr('crd.coming'), wait:tr('crd.invitedPending'), no:tr('crd.absent'), pend:tr('crd.unconfirmed')};
    const sec = (title, ids, st)=> ids.length ? `<div class="crd-sec">${title} · ${ids.length}</div>` + ids.map(id=>{
      const a=CLUB_ATHLETES.find(x=>x.id===id);
      return `<div class="crd-p"><div class="cr-att">${a?initials(a.name):'?'}</div>${a?a.name:'?'}<span class="st ${st}">${label[st]}</span></div>`;
    }).join('') : '';
    const html = sec(tr('crd.secComing'), sum.yes, 'ok') + sec(tr('crd.secInvited'), sum.invited, 'wait')
      + sec(tr('crd.secAbsent'), sum.no, 'no') + sec(tr('crd.secUnconfirmed'), sum.pending, 'pend');
    body.innerHTML = html ? `<div class="crd-date">${tr('crd.forSession', {date:new Date(nextCreneauDate(c)+'T00:00:00').toLocaleDateString(localeStr(),{weekday:'long',day:'numeric',month:'long'})})}</div><div class="crd-list">${html}</div>` : `<p class="club-hint">${tr('crd.noOneYet')}</p>`;
  }
  else {
    body.innerHTML = `
      <div class="crd-form">
        <div class="b-fld"><label>${tr('crd.recurrence')}</label>
          <select id="crdRecur">
            <option value="weekly" ${c.recur!=='once'?'selected':''}>${tr('creneau.everyWeek')}</option>
            <option value="once" ${c.recur==='once'?'selected':''}>${tr('crd.oneTimeDated')}</option>
          </select></div>
        <div class="b-fld" id="crdWhenFld">${c.recur==='once'
          ? `<label for="crdDate">${tr('invoices.date')}</label><input type="date" id="crdDate" value="${c.date||''}">`
          : `<label for="crdDay">${tr('crd.day')}</label><select id="crdDay">${CLUB_DAYS.map((d,i)=>`<option value="${i}" ${i===c.day?'selected':''}>${d}</option>`).join('')}</select>`}</div>
        <div class="b-fld"><label for="crdTime">${tr('crd.time')}</label><input type="time" id="crdTime" value="${c.time}"></div>
        <div class="b-fld"><label for="crdDur">${tr('crd.durationMin')}</label><input type="number" id="crdDur" min="15" max="240" value="${c.dur}"></div>
        <div class="b-fld"><label for="crdPlace">${tr('crd.place')}</label><input type="text" id="crdPlace" value="${c.place}"></div>
        <div class="b-fld"><label for="crdCap">${tr('crd.maxSpots')}</label><input type="number" id="crdCap" min="1" max="200" value="${c.cap}"></div>
        <div class="b-fld full"><label>${tr('crd.groupReserved')}</label>
          <div class="asg-groups" id="crdGroupChips">${CLUB_GROUPS.map(gr=>
            `<button type="button" class="asg-chip ${c.groups.includes(gr.id)?'on':''}" data-g="${gr.id}" style="--gc:${gr.color}"><span class="dotc"></span>${gr.name}</button>`
          ).join('') || `<span class="club-hint">${tr('crd.noGroupsYet')}</span>`}</div>
          <span class="club-hint">${tr('crd.groupHint')}</span></div>
        <div class="b-fld"><label for="crdPrice">${tr('crd.price')}</label><input type="number" id="crdPrice" min="0" step="0.5" value="${c.price}"></div>
        <div class="b-fld full"><label for="crdDesc">${tr('crd.sessionContent')}</label><textarea id="crdDesc" rows="3" style="width:100%;background:var(--panel-2);border:1px solid var(--line-strong);color:var(--text);border-radius:9px;padding:8px 10px;font-family:inherit;font-size:12.5px;resize:vertical">${c.desc||''}</textarea></div>
      </div>
      <button class="btn crd-save" id="crdSave"><i class="ic ic-check"></i> ${tr('crd.saveSettings')}</button>`;
    document.getElementById('crdRecur').onchange=e=>{
      c.recur = e.target.value==='once' ? 'once' : 'weekly';
      if(c.recur==='once' && !c.date) c.date = iso(addDays(new Date(),7));
      renderCreneauDetail();
    };
    document.querySelectorAll('#crdGroupChips .asg-chip').forEach(ch=> ch.onclick=()=> ch.classList.toggle('on'));
    document.getElementById('crdSave').onclick=()=>{
      c.time=document.getElementById('crdTime').value||c.time;
      c.dur=+document.getElementById('crdDur').value||c.dur;
      c.place=document.getElementById('crdPlace').value||c.place;
      c.cap=+document.getElementById('crdCap').value||c.cap;
      c.groups=[...document.querySelectorAll('#crdGroupChips .asg-chip.on')].map(ch=>ch.dataset.g);
      c.price=+document.getElementById('crdPrice').value||0;
      c.desc=document.getElementById('crdDesc').value.trim();
      if(c.recur==='once'){ const d=document.getElementById('crdDate'); if(d&&d.value){ c.date=d.value; c.day=(new Date(d.value+'T00:00:00').getDay()+6)%7; } }
      else { const dd=document.getElementById('crdDay'); if(dd) c.day=+dd.value; c.date=null; }
      if(window.PF?.user && window.__pf_clubId && PF.saveCreneau && typeof c.id==='string' && c.id.length>20){
        PF.saveCreneau({ id:c.id, club_id:window.__pf_clubId, disc:c.disc, title:c.title, day:c.day, time:c.time,
          dur:c.dur, place:c.place, cap:c.cap, coach:c.coach, price:c.price,
          description:c.desc||'', group_ids:c.groups, group_id:c.groups[0]||null, recur:c.recur||'weekly', date:c.date||null })
          .catch(e=>console.warn('[PF] saveCreneau', e));
      }
      document.getElementById('crDetailOverlay').classList.remove('open');
      renderCreneaux(); renderClubStats();
      toast(tr('toast.creneauMisAJour'));
    };
  }
}
document.getElementById('crdClose').onclick=()=>document.getElementById('crDetailOverlay').classList.remove('open');
document.getElementById('crDetailOverlay').addEventListener('click',e=>{ if(e.target.id==='crDetailOverlay') e.target.classList.remove('open'); });
document.querySelectorAll('#crdTabs .crd-tab').forEach(b=>b.onclick=()=>{ crdTab=b.dataset.t; renderCreneauDetail(); });

// création de créneau
const creneauOverlay=document.getElementById('creneauOverlay');
// Bascule le champ Jour/Date selon la récurrence choisie, et reformule la note
// sous le formulaire en conséquence (note non traduite : FR uniquement, comme
// à l'origine).
function renderCrWhenFld(recur){
  const fld=document.getElementById('crWhenFld');
  const note=document.getElementById('crRecurNote');
  if(recur==='once'){
    fld.innerHTML=`<label for="crDate">${tr('invoices.date')}</label><input type="date" id="crDate" value="${iso(new Date())}">`;
    if(note) note.innerHTML=`Séance <b>ponctuelle</b>, à la date choisie. Avec un groupe : seul ce groupe voit le contenu de la séance, et « Inviter » pré-invite tous ses membres : ils n'ont qu'à confirmer leur présence.`;
  } else {
    fld.innerHTML=`<label for="crDay">${tr('slot.dayLabel')}</label><select id="crDay">${CLUB_DAYS.map((d,i)=>`<option value="${i}">${d}</option>`).join('')}</select>`;
    if(note) note.innerHTML=`Le créneau se répète <b>chaque semaine</b> (jour + heure). Avec un groupe : seul ce groupe voit le contenu de la séance, et « Inviter » pré-invite tous ses membres : ils n'ont qu'à confirmer leur présence.`;
  }
}
document.getElementById('clubAddCreneau').onclick=()=>{
  const recurSel=document.getElementById('crRecur'); recurSel.value='weekly';
  renderCrWhenFld('weekly');
  recurSel.onchange=()=>renderCrWhenFld(recurSel.value);
  const chipsEl=document.getElementById('crGroupChips');
  chipsEl.innerHTML = CLUB_GROUPS.map(g=>`<button type="button" class="asg-chip" data-g="${g.id}" style="--gc:${g.color}"><span class="dotc"></span>${g.name}</button>`).join('')
    || `<span class="club-hint">${tr('crd.noGroupsYet')}</span>`;
  chipsEl.querySelectorAll('.asg-chip').forEach(ch=> ch.onclick=()=> ch.classList.toggle('on'));
  creneauOverlay.classList.add('open');
};
document.getElementById('creneauClose').onclick=()=> creneauOverlay.classList.remove('open');
creneauOverlay.addEventListener('click', e=>{ if(e.target===creneauOverlay) creneauOverlay.classList.remove('open'); });
document.getElementById('crSave').onclick=()=>{
  // title/place/coach/desc échappés à la saisie : renderCreneaux() les
  // interpole ensuite tels quels dans du innerHTML (écriture optimiste
  // locale, avant tout aller-retour DB).
  const recur = document.getElementById('crRecur').value==='once' ? 'once' : 'weekly';
  let day, date=null;
  if(recur==='once'){
    const dEl=document.getElementById('crDate');
    date = (dEl && dEl.value) ? dEl.value : iso(new Date());
    day = (new Date(date+'T00:00:00').getDay()+6)%7;
  } else {
    day = +document.getElementById('crDay').value;
  }
  const c={
    id:'c'+Date.now(),
    disc:document.getElementById('crDisc').value,
    title:dispoSafe(document.getElementById('crTitle').value||tr('crd.groupSlot')),
    day, recur, date,
    time:document.getElementById('crTime').value,
    dur:+document.getElementById('crDur').value,
    place:dispoSafe(document.getElementById('crPlace').value||tr('crd.tbd')),
    cap:+document.getElementById('crCap').value,
    coach:dispoSafe(document.getElementById('crCoach').value||tr('crd.coach')),
    price:+document.getElementById('crPrice').value,
    desc:dispoSafe(document.getElementById('crDesc').value.trim()),
    groups:[...document.querySelectorAll('#crGroupChips .asg-chip.on')].map(ch=>ch.dataset.g),
    invited:[],
    attendees:[]
  };
  // « Inviter les groupes sélectionnés » : les membres de CHACUN des groupes
  // ciblés sont pré-invités, ils n'ont plus qu'à confirmer leur présence.
  if(c.groups.length && document.getElementById('crInviteGroup').checked){
    c.invited = CLUB_ATHLETES.filter(a=>a.group && c.groups.includes(a.group)).map(a=>a.id);
  }
  CRENEAUX.push(c);
  // Persistance backend (si connecté à un club) — récupère l'id DB.
  if(window.PF?.user && window.__pf_clubId){
    PF.saveCreneau({ club_id:window.__pf_clubId, disc:c.disc, title:c.title, day:c.day,
      time:c.time, dur:c.dur, place:c.place, cap:c.cap, coach:c.coach, price:c.price,
      description:c.desc||'', group_ids:c.groups, group_id:c.groups[0]||null, recur:c.recur, date:c.date })
      .then(saved=>{ if(saved) c.id = saved.id; })
      .catch(e=> console.warn('[PF] saveCreneau échoué :', e));
  }
  creneauOverlay.classList.remove('open');
  clubView='creneaux'; switchClubView(); renderClubStats();
  toast(tr('toast.creneauPublieAthletesPeuventS'));
};
function renderClub(){
  renderClubStats();
  switchClubView();
}

renderSidebar();
render();
updateVideolibVisibility();
if(typeof SillanceTour!=='undefined') SillanceTour.init();

/* ---- Hook d'intégration backend (Sillance cloud) — non destructif ----
   Expose les globales et les fonctions de rendu pour que la couche
   d'intégration (sillance-integration.js) puisse hydrater l'app depuis
   Supabase. Si rien ne se connecte, ce hook ne fait rien et l'app reste
   en mode démo avec ses données en dur. ------------------------------- */
window.__pf_app = {
  data: { RECORDS, checkin, planning, realised, ATHLETE_REF, CLUB_ATHLETES, CLUB_GROUPS, CRENEAUX, VIDEOS, COMPETITIONS, COMPETITION_RESPONSES },
  render, renderSidebar, renderClub, updateVideolibVisibility,
  refreshDevices: refreshDeviceState,
  refreshAlerts(){ refreshAlertBadge(); },   // retire l'alerte de démo dès la connexion
  getMode(){ return mode; },
  setMode(m){ mode = m; },
  replaceArray(arr, items){ arr.length = 0; for(const x of items) arr.push(x); },
  assignObj(obj, src){ for(const k in src){ if(src[k]!==undefined && src[k]!==null) obj[k]=src[k]; } },
  clearObj(obj){ for(const k of Object.keys(obj)) delete obj[k]; },
  // Remplace le matériel (démo → réel Supabase) et redessine la section.
  setGear(items){ if(typeof GEAR!=='undefined'){ GEAR = items.slice(); renderGear(); } },
  // Roster d'athlètes du coach (sélecteur "planifier pour") + athlète courant.
  setCoachAthletes,
  // Résout "moi" dans CLUB_ATHLETES (club_members.id) une fois hydraté.
  setMeClubId(id){ if(id) ME_CLUB_ID = id; },
  setMyClub,
  getCurrentAthleteId(){ return currentAthleteId; },
  // Écran Analyse (sillance-analyse.js) : série quotidienne de charge sur le réalisé.
  loadDaily(end, days){ return buildLoadDaily(end, days); },
  // Masque l'analyse/records de démo pour un compte confirmé sans activité réelle.
  setActivityState,
  // Injecte les débriefs de course d'un athlète (chargés du cloud) — sert la
  // vue Athlète (soi-même, à l'hydratation) et redessine la sidebar.
  setRaceDebriefs(athleteId, list){
    if(!athleteId) return;
    RACE_DEBRIEFS[athleteId] = list||[];
    if(typeof renderSidebar==='function') renderSidebar();
  },
  // Injecte l'équipe de coachs + les demandes en attente d'un athlète.
  setCoTeam(athleteId, team, pending){
    if(!athleteId) return;
    CO_TEAM[athleteId] = (team||[]).map(t=>({ id:t.id, coachId:t.coach_id, roleLabel:t.role_label, coach:t.coach }));
    CO_PENDING[athleteId] = (pending||[]).map(p=>({ id:p.id, coachEmail:p.coach_email, roleLabel:p.role_label, requestedByRole:p.requested_by_role }));
    if(typeof renderSidebar==='function') renderSidebar();
  },
  // Injecte les zones de travail perso d'un athlète (chargées du cloud).
  setAthleteZones(athleteId, zones){
    if(!athleteId) return;
    if(zones && Object.keys(zones).length) CUSTOM_ZONES[athleteId] = zones;
    else delete CUSTOM_ZONES[athleteId];
    if(typeof renderBlocks==='function' && typeof builderState!=='undefined' && builderState && document.getElementById('bBlocks') && document.getElementById('bBlocks').children.length) renderBlocks();
  },
};

/* Récap de la séance du jour (13/11/2026) : ouvert depuis la notification du matin
   (sillance-app.html?jour=AAAA-MM-JJ). Pas d'écran d'accueil : directement la séance, son
   déroulé, ce qu'il faut prévoir (tenue, chaussures, montre, ceinture cardio) et le mot du coach. */
function openDayRecap(dateKey){
  const list=(planning[dateKey]||[]).filter(s=>!s.done);
  const el=document.createElement('div'); el.className='adh-overlay';
  const dateTxt=new Date(dateKey+'T12:00:00').toLocaleDateString(localeStr(),{weekday:'long', day:'numeric', month:'long'});
  const body = list.length ? list.map((s,i)=>{
    const gear=gearForSession(s);
    const n=(typeof nutritionForSession==='function')?nutritionForSession(s):null;
    return `<div class="dayrecap-s" style="--c:${(DISC[s.disc]||{}).color||'var(--accent)'}">
      <div class="dayrecap-t">${dispoSafe(s.title||'')}</div>
      <div class="adh-sub">${fmtDur(s.dur)} · ${s.tss} TSS · ${s.zone||''}</div>
      ${sessionBreakdownHTML(s)}
      <div class="sn-block"><div class="sn-head"><i class="ic ic-check"></i> À prévoir</div>
        ${gear.map(g=>`<label class="dayrecap-g"><input type="checkbox" data-bag="${dispoSafe(dateKey+'|'+i+'|'+g)}"> <span>${dispoSafe(g)}</span></label>`).join('')}</div>
      ${s.coachNote?`<div class="sn-block"><div class="sn-head"><i class="ic ic-message-circle"></i> Le mot de ton coach</div><div class="sn-txt">${dispoSafe(s.coachNote)}</div></div>`:''}
      ${n&&!n.none&&(n.pre||n.during||n.post)?`<div class="sn-block"><div class="sn-head"><i class="ic ic-utensils"></i> Nutrition</div><div class="sn-txt">${[n.pre&&'Avant : '+dispoSafe(n.pre), n.during&&'Pendant : '+dispoSafe(n.during), n.post&&'Après : '+dispoSafe(n.post)].filter(Boolean).join('<br>')}</div></div>`:''}
      <button class="btn" data-recap-open="${i}" type="button" style="width:100%;margin-top:6px">Voir la séance complète</button>
    </div>`; }).join('') : `<p class="club-hint">Pas de séance prévue ce jour-là. Profite du repos.</p>`;
  el.innerHTML=`<div class="adh-modal dayrecap-modal" role="dialog" aria-label="Ta séance du jour" style="max-width:520px">
    <button class="adh-close" aria-label="${tr('common.close')}"><i class="ic ic-x"></i></button>
    <span class="dayrecap-k">${dateKey===iso(addDays(new Date(),1))?'Ta séance de demain':'Ta séance du jour'}</span><h3 style="text-transform:capitalize">${dateTxt}</h3>${body}</div>`;
  document.body.appendChild(el);
  // sac : ce qui est coché reste coché sur cet appareil (on prépare la veille, on vérifie le matin)
  let bag={}; try{ bag=JSON.parse(localStorage.getItem('sil_bag')||'{}')||{}; }catch(e){}
  el.querySelectorAll('[data-bag]').forEach(cb=>{ cb.checked=!!bag[cb.dataset.bag]; cb.onchange=()=>{ if(cb.checked) bag[cb.dataset.bag]=dateKey; else delete bag[cb.dataset.bag];
    const keep=iso(addDays(new Date(),-2)); Object.keys(bag).forEach(k=>{ if(bag[k]<keep) delete bag[k]; }); try{ localStorage.setItem('sil_bag', JSON.stringify(bag)); }catch(e){} }; });
  requestAnimationFrame(()=>el.classList.add('open'));
  const close=()=>{ el.classList.remove('open'); setTimeout(()=>el.remove(),180); };
  el.querySelector('.adh-close').onclick=close;
  el.addEventListener('click',e=>{ if(e.target===el) close(); const b=e.target.closest('[data-recap-open]'); if(b){ close(); openModal(list[+b.dataset.recapOpen], dateKey); } });
}
(function recapFromNotification(){
  const m=/[?&]jour=(\d{4}-\d{2}-\d{2})/.exec(location.search); if(!m) return;
  const day=m[1];
  const ov=document.getElementById('welcomeOverlay'); if(ov) ov.style.display='none';
  let tries=0;
  const t=setInterval(()=>{
    tries++;
    const real=window.PF?.user && (planning[day]||[]).some(s=>/-/.test(String(s.id)));
    if(real || tries>40){
      clearInterval(t);
      if(window.PF?.user && typeof mode!=='undefined' && mode!=='athlete'){ const b=document.getElementById('modeAthlete'); if(b) b.click(); }
      openDayRecap(day);
      try{ history.replaceState(null,'',location.pathname); }catch(e){}
    }
  }, 500);
})();

/* écran d'accueil testeur */
(function welcomeInit(){
  const ov=document.getElementById('welcomeOverlay');
  const start=document.getElementById('welcomeStart');
  const cv=document.getElementById('welcomeFlow');
  let flow=null;
  if(cv && window.SillanceFlow) flow=SillanceFlow.attach(cv,{src:[0.52,0.0],dim:[0,0]});
  const hide=()=>{ ov.style.display='none'; if(flow) flow.freeze(18); }; // fige le fond une fois masqué (GPU)
  if(start) start.addEventListener('click', hide);
  if(ov) ov.addEventListener('click', e=>{ if(e.target===ov) hide(); });
})();

/* ============================================================
   MESSAGERIE coach ↔ athlète / coach ↔ groupe (09/10/2026)
   ------------------------------------------------------------
   Remplace l'ancien prototype 100% front (CHAT_MSGS en mémoire, nom
   "Romain D." codé en dur, faux numéro WhatsApp, fausse réponse
   automatique après 1,4s — jamais branché à rien de réel). Vraie
   persistance (conversations/conversation_messages, migration 0065),
   vrai temps réel (Supabase Realtime, première utilisation dans
   Sillance). Périmètre : coach <-> 1 athlète ou coach <-> 1 groupe
   d'entraînement, jamais athlète <-> athlète.
   Panneau à 3 vues (liste / nouvelle conversation / fil ouvert),
   toggle par visibilité plutôt que 3 panneaux séparés — même bulle
   bas-droite qu'avant, juste plus de contenu dedans.
   ============================================================ */
let CONVERSATIONS = [];
let CONV_NAMES = {};      // {userId: fullName}, résolu à la demande
let CURRENT_CONV = null;
let unsubThread = null;
let unsubInbox = null;

const chatPanel=document.getElementById('chatPanel');
const chatBody=document.getElementById('chatBody');
const chatList=document.getElementById('chatList');
const chatNewPicker=document.getElementById('chatNewPicker');
const chatInputWrap=document.getElementById('chatInputWrap');
const chatBack=document.getElementById('chatBack');
const chatAvatar=document.getElementById('chatAvatar');
const chatPeerName=document.getElementById('chatPeerName');
const chatStatus=document.getElementById('chatStatus');
const chatNewBtn=document.getElementById('chatNewBtn');

function initials(name){ const n=(name||'?').trim(); const p=n.split(/\s+/); return ((p[0]?.[0]||'')+(p[1]?.[0]||p[0]?.[1]||'')).toUpperCase(); }
function fmtMsgTime(iso){ const d=new Date(iso); return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'); }
function convCounterpartId(c){ return c.kind==='direct' ? (mode!=='athlete' ? c.athlete_id : c.coach_id) : null; }
// Nom d'un utilisateur : roster perso du coach d'abord, sinon cache
// CONV_NAMES (membres de club hors roster perso, coach côté athlète).
function nameOf(id){ const a=ROSTER.find(x=>x.id===id); return (a&&a.name) || CONV_NAMES[id] || ''; }
function convName(c){
  if(c.kind==='group') return c.title || tr('messaging.group');
  return nameOf(convCounterpartId(c)) || tr('messaging.loading');
}
// Publications du fil du club, épinglées en tête des fils ouverts depuis
// le bouton "Discuter de ça avec le coach".
let POST_CACHE = {};
function convUnread(c){ return c.last_message_at && (!c.my_last_read_at || new Date(c.last_message_at) > new Date(c.my_last_read_at)); }

function showPanelView(view){
  // view ∈ 'list' | 'new' | 'thread'
  chatList.hidden = view!=='list';
  chatNewPicker.hidden = view!=='new';
  chatBody.hidden = view!=='thread';
  chatInputWrap.hidden = view!=='thread';
  chatBack.hidden = view==='list';
  chatAvatar.hidden = view!=='thread';
  chatNewBtn.hidden = view==='new' || mode==='athlete';
}

async function refreshChatBadge(){
  if(!window.PF?.user) return;
  const list = await PF.listConversations().catch(()=>[]);
  setChatBadges(list.filter(convUnread).length);
}

async function loadConversationsList(){
  if(!window.PF?.user){ chatList.innerHTML=`<div class="chat-list-empty">${tr('messaging.needAccount')}</div>`; return; }
  CONVERSATIONS = await PF.listConversations().catch(()=>[]);
  // Résout les noms absents du roster perso (coach côté athlète, membres de
  // club sans lien coach_athlete côté coach — cas des fils du fil du club).
  const missing = CONVERSATIONS.filter(c=>c.kind==='direct').map(convCounterpartId).filter(id=>id && !nameOf(id));
  if(missing.length){ const names = await PF.getProfilesByIds(missing); Object.assign(CONV_NAMES, names); }
  if(mode==='athlete') await loadMyCoaches();
  renderChatList();
  setChatBadges(CONVERSATIONS.filter(convUnread).length);
}
/* L'athlète peut écrire le premier (11/11/2026). Avant, seul le coach pouvait ouvrir un fil :
   un athlète sans message reçu voyait « Aucune conversation » et rien d'autre. On lui propose
   un bouton par coach relié avec qui il n'a pas encore de fil (start_coach_conversation, 0095). */
let MY_COACHES = null, MY_COACHES_FOR = null;
async function loadMyCoaches(){
  const uid = window.PF?.user?.id; if(!uid || !PF.getCoTeam) return;
  if(MY_COACHES && MY_COACHES_FOR===uid) return;
  const team = await PF.getCoTeam(uid).catch(()=>[]);
  MY_COACHES = team.map(r=>({ id:r.coach_id, name:(r.coach && (r.coach.full_name || (r.coach.email||'').split('@')[0])) || tr('crd.coach') }));
  MY_COACHES_FOR = uid;
  MY_COACHES.forEach(c=>{ if(!CONV_NAMES[c.id]) CONV_NAMES[c.id]=c.name; });
}
function chatStartHtml(){
  if(mode!=='athlete' || !window.PF?.user || !PF.startCoachConversation) return '';
  const have = new Set(CONVERSATIONS.filter(c=>c.kind==='direct' && !c.source_post_id).map(c=>c.coach_id));
  return (MY_COACHES||[]).filter(c=>!have.has(c.id))
    .map(c=>`<button class="chat-pick-row chat-start-coach" data-coach="${c.id}"><i class="ic ic-message-circle"></i> ${tr('messaging.writeTo', {name:dispoSafe(c.name)})}</button>`).join('');
}
function wireChatStart(){
  chatList.querySelectorAll('.chat-start-coach').forEach(el=>{
    el.onclick = async ()=>{
      el.disabled = true;
      try{ const id = await PF.startCoachConversation(el.dataset.coach); await loadConversationsList();
        const conv = CONVERSATIONS.find(c=>c.id===id); if(conv) openConversation(conv); }
      catch(e){ console.warn('[PF] startCoachConversation:', e); el.disabled = false; toast(tr('messaging.sendFailed')); }
    };
  });
}
function renderChatList(){
  const start = chatStartHtml();
  if(!CONVERSATIONS.length){
    const emptyKey = mode!=='athlete' ? 'messaging.emptyCoach' : start ? 'messaging.emptyAthleteStart' : (window.PF?.user && MY_COACHES && !MY_COACHES.length) ? 'messaging.noCoachYet' : 'messaging.emptyAthlete';
    chatList.innerHTML = start + `<div class="chat-list-empty">${tr(emptyKey)}</div>`;
    wireChatStart();
    return;
  }
  chatList.innerHTML = start + CONVERSATIONS.map(c=>{
    const unread = convUnread(c);
    const name = convName(c);
    const preview = c.kind==='group' ? tr('messaging.groupHint') : (c.source_post_id ? '↳ '+dispoSafe(c.title||'') : '');
    return `<button class="chat-row ${unread?'unread':''}" data-id="${c.id}">
      <div class="chat-avatar" style="${c.kind==='group'?'background:var(--run)':''}">${c.kind==='group'?'<i class="ic ic-users"></i>':dispoSafe(initials(name))}</div>
      <div class="chat-row-body">
        <div class="chat-row-top"><span class="chat-row-name">${dispoSafe(name)}</span><span class="chat-row-time">${c.last_message_at?fmtMsgTime(c.last_message_at):''}</span></div>
        <div class="chat-row-preview">${preview}</div>
      </div>
      ${unread?'<span class="chat-row-dot"></span>':''}
    </button>`;
  }).join('');
  chatList.querySelectorAll('.chat-row').forEach(el=>{
    el.onclick = ()=>{ const c=CONVERSATIONS.find(x=>x.id===el.dataset.id); if(c) openConversation(c); };
  });
  wireChatStart();
}

async function openConversation(conv){
  CURRENT_CONV = conv;
  showPanelView('thread');
  chatPeerName.textContent = convName(conv);
  chatAvatar.innerHTML = conv.kind==='group' ? '<i class="ic ic-users"></i>' : dispoSafe(initials(convName(conv)));
  chatAvatar.style.background = conv.kind==='group' ? 'var(--run)' : 'var(--swim)';
  chatStatus.textContent = conv.kind==='group' ? tr('messaging.groupHint') : (conv.source_post_id ? tr('feed.aboutPost') : '');
  if(conv.source_post_id && !POST_CACHE[conv.source_post_id]){
    const post = await PF.getClubPost(conv.source_post_id).catch(()=>null);
    if(post){ POST_CACHE[post.id]=post; if(!nameOf(post.author_id)) Object.assign(CONV_NAMES, await PF.getProfilesByIds([post.author_id])); }
  }
  chatBody.innerHTML = `<div class="chat-day">${tr('common.loading')||'…'}</div>`;
  if(unsubThread) unsubThread();
  const msgs = await PF.getMessages(conv.id).catch(()=>[]);
  renderThread(msgs);
  await PF.markConversationRead(conv.id);
  conv.my_last_read_at = new Date().toISOString();
  renderChatList(); // retire le point non-lu dans la liste en arrière-plan
  unsubThread = PF.subscribeToConversation(conv.id, (msg)=>{
    renderThread([...(CURRENT_THREAD_MSGS||[]), msg]);
    if(CURRENT_CONV?.id===conv.id){ PF.markConversationRead(conv.id); conv.my_last_read_at=new Date().toISOString(); }
  });
}
let CURRENT_THREAD_MSGS = [];
function renderThread(msgs){
  CURRENT_THREAD_MSGS = msgs;
  const uid = window.PF?.user?.id;
  const post = CURRENT_CONV?.source_post_id ? POST_CACHE[CURRENT_CONV.source_post_id] : null;
  const pinned = post ? `<div class="chat-pinned"><span class="chat-pinned-k">${tr('feed.pinnedFrom', {name:dispoSafe(nameOf(post.author_id)||tr('crd.coach'))})}</span>${dispoSafe(post.body).replace(/\n/g,'<br>')}</div>` : '';
  const items = msgs.map(m=>{
    const mine = m.sender_id===uid;
    const senderTag = (!mine && CURRENT_CONV?.kind==='group') ? `<span class="sender">${dispoSafe(nameOf(m.sender_id))}</span>` : '';
    return `<div class="chat-msg ${mine?'me':'them'}">${senderTag}${dispoSafe(m.body)}<span class="time">${fmtMsgTime(m.created_at)}</span></div>`;
  }).join('');
  chatBody.innerHTML = pinned + (items || `<div class="chat-list-empty">${post ? tr('feed.askHint') : tr('messaging.sayHi')}</div>`);
  chatBody.scrollTop = chatBody.scrollHeight;
}
async function sendChat(text){
  text=(text||'').trim(); if(!text || !CURRENT_CONV) return;
  document.getElementById('chatText').value='';
  try{ await PF.sendMessage(CURRENT_CONV.id, text); }
  catch(e){ console.warn('[PF] sendMessage:', e); toast(tr('messaging.sendFailed')); }
}

async function openNewPicker(){
  showPanelView('new');
  chatPeerName.textContent = tr('messaging.newTitle');
  const groups = window.__pf_ownsClub && typeof CLUB_GROUPS!=='undefined' ? CLUB_GROUPS : [];
  let html = '';
  if(groups.length){
    html += `<div class="chat-new-picker-head">${tr('messaging.groups')}</div>`;
    html += groups.map(g=>`<button class="chat-pick-row" data-gid="${g.id}" data-gname="${dispoSafe(g.name)}"><i class="ic ic-users"></i> ${dispoSafe(g.name)}</button>`).join('');
  }
  html += `<div class="chat-new-picker-head">${tr('messaging.athletes')}</div>`;
  html += ROSTER.map(a=>`<button class="chat-pick-row" data-aid="${a.id}">${dispoSafe(initials(a.name))} ${dispoSafe(a.name)}</button>`).join('') || `<div class="chat-list-empty">${tr('messaging.noAthletes')}</div>`;
  chatNewPicker.innerHTML = html;
  chatNewPicker.querySelectorAll('[data-aid]').forEach(el=>{
    el.onclick = async ()=>{
      if(!window.PF?.user){ toast(tr('watch.needAccount')); return; }
      try{ const conv = await PF.openDirectConversation(el.dataset.aid); await loadConversationsList(); openConversation(CONVERSATIONS.find(c=>c.id===conv.id) || {...conv, my_last_read_at:null}); }
      catch(e){ console.warn('[PF] openDirectConversation:', e); toast(tr('messaging.sendFailed')); }
    };
  });
  chatNewPicker.querySelectorAll('[data-gid]').forEach(el=>{
    el.onclick = async ()=>{
      if(!window.PF?.user){ toast(tr('watch.needAccount')); return; }
      try{ const conv = await PF.openGroupConversation(el.dataset.gid, el.dataset.gname); await loadConversationsList(); openConversation(CONVERSATIONS.find(c=>c.id===conv.id) || {...conv, my_last_read_at:null}); }
      catch(e){ console.warn('[PF] openGroupConversation:', e); toast(tr('messaging.sendFailed')); }
    };
  });
}

function openChat(athleteId){
  chatPanel.classList.add('open');
  showPanelView('list');
  loadConversationsList();
  if(window.PF?.user && unsubInbox==null){
    unsubInbox = PF.subscribeToMyConversations(()=>{ if(CURRENT_CONV==null) loadConversationsList(); else refreshChatBadge(); });
  }
  // Pont depuis l'alerte "message cette séance" (bell) : pas d'id athlète
  // fiable aujourd'hui (COACH_ALERTS est encore 100% démo, cf. commentaire
  // plus haut dans ce fichier) — on ouvre la liste plutôt que de deviner.
  if(athleteId && mode!=='athlete'){
    PF.openDirectConversation(athleteId).then(async (conv)=>{ await loadConversationsList(); openConversation(CONVERSATIONS.find(c=>c.id===conv.id)||conv); }).catch(()=>{});
  }
}
chatNewBtn.onclick = openNewPicker;
chatBack.onclick = ()=>{ CURRENT_CONV=null; if(unsubThread){ unsubThread(); unsubThread=null; } showPanelView('list'); loadConversationsList(); };
// Pastille non-lu : FAB (mobile) + bouton Conversations de la topbar.
// Pastille chiffrée (11/11/2026) : nombre de conversations avec un message non lu, à côté du
// bouton Conversations et sur la bulle. Avant : un simple point, et seulement après avoir
// ouvert la messagerie une première fois.
function setChatBadges(n){
  n = +n || 0;
  document.querySelectorAll('[data-chat-badge]').forEach(b=>{ b.hidden = !n; b.textContent = n ? (n>9 ? '9+' : n) : ''; });
  const top = document.getElementById('chatTopBtn');
  if(top) top.setAttribute('aria-label', n ? tr('messaging.unreadAria', {n}) : tr('topbar.conversations'));
}
const toggleChat = ()=>{ chatPanel.classList.contains('open')?chatPanel.classList.remove('open'):openChat(); };
document.getElementById('chatFab').onclick = toggleChat;
document.getElementById('chatTopBtn').onclick = toggleChat;
// Pilule glissante des actions de la topbar (même comportement que la nav
// de la landing : n'apparaît qu'au survol / focus).
(function(){
  const g = document.getElementById('topActions'); if(!g) return;
  const hl = g.querySelector('.nav-hl');
  g.querySelectorAll('.ta-btn').forEach(b=>{
    const go = ()=>{ hl.style.left = b.offsetLeft+'px'; hl.style.width = b.offsetWidth+'px'; hl.classList.add('on'); };
    b.addEventListener('mouseenter', go); b.addEventListener('focus', go);
  });
  g.addEventListener('mouseleave', ()=> hl.classList.remove('on'));
  g.addEventListener('focusout', e=>{ if(!g.contains(e.relatedTarget)) hl.classList.remove('on'); });
})();
document.getElementById('chatClose').onclick=()=> chatPanel.classList.remove('open');
document.getElementById('chatSend').onclick=()=> sendChat(document.getElementById('chatText').value);
document.getElementById('chatText').addEventListener('keydown', e=>{ if(e.key==='Enter') sendChat(e.target.value); });
// La connexion arrive après ce script, et la messagerie ne s'abonnait aux nouveaux messages
// qu'à l'ouverture du panneau : un message reçu restait invisible tant qu'on ne cliquait pas.
// On surveille donc la connexion (simple comparaison d'identifiant), puis : compte des non lus,
// abonnement temps réel, et un recomptage par minute en filet de sécurité.
let chatWatchUid = null, chatLastPoll = 0;
setInterval(()=>{
  const uid = window.PF?.user?.id || null;
  if(uid !== chatWatchUid){
    chatWatchUid = uid;
    if(unsubInbox){ unsubInbox(); unsubInbox = null; }
    if(!uid){ setChatBadges(0); return; }
    refreshChatBadge(); chatLastPoll = Date.now();
    if(PF.subscribeToMyConversations) unsubInbox = PF.subscribeToMyConversations((msg)=>{
      const open = chatPanel.classList.contains('open');
      if(open && CURRENT_CONV && msg && CURRENT_CONV.id===msg.conversation_id) return;   // fil déjà à l'écran : lu
      if(open && CURRENT_CONV==null) loadConversationsList(); else refreshChatBadge();
      if(msg && msg.sender_id!==uid) toast(tr('messaging.newMessageToast'));
    });
    return;
  }
  if(uid && !document.hidden && Date.now()-chatLastPoll > 60000){ chatLastPoll = Date.now(); if(!(chatPanel.classList.contains('open') && CURRENT_CONV)) refreshChatBadge(); }
}, 2000);

/* ============================================================
   ACCESSIBILITÉ — daltonisme, motifs, contraste (en 1 clic)
   ============================================================ */
const a11yBtn = document.getElementById('a11yBtn');
const a11yMenu = document.getElementById('a11yMenu');
a11yBtn.addEventListener('click', e=>{ e.stopPropagation(); a11yMenu.classList.toggle('open'); });
document.addEventListener('click', e=>{ if(!a11yMenu.contains(e.target) && e.target!==a11yBtn) a11yMenu.classList.remove('open'); });

// choix de palette daltonienne
a11yMenu.querySelectorAll('.a11y-opt').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    a11yMenu.querySelectorAll('.a11y-opt').forEach(b=>{b.classList.remove('active');b.setAttribute('aria-checked','false');});
    btn.classList.add('active'); btn.setAttribute('aria-checked','true');
    const v = btn.dataset.cvd;
    if(v==='none') document.body.removeAttribute('data-cvd');
    else document.body.setAttribute('data-cvd', v);
    redrawAllCharts();   // les graphiques à couleurs figées sont redessinés
  });
});
// motifs
const patBtn = document.getElementById('a11yPatterns');
patBtn.addEventListener('click', ()=>{
  const on = patBtn.getAttribute('aria-checked')==='true';
  patBtn.setAttribute('aria-checked', String(!on));
  if(on) document.body.removeAttribute('data-patterns');
  else document.body.setAttribute('data-patterns','1');
});
// contraste
const conBtn = document.getElementById('a11yContrast');
conBtn.addEventListener('click', ()=>{
  const on = conBtn.getAttribute('aria-checked')==='true';
  conBtn.setAttribute('aria-checked', String(!on));
  if(on) document.body.removeAttribute('data-contrast');
  else document.body.setAttribute('data-contrast','1');
});

/* Redessine les graphiques dont les couleurs sont figées en hex,
   en lisant les couleurs courantes depuis les variables CSS. */
function cssVar(name){ return getComputedStyle(document.body).getPropertyValue(name).trim(); }
function redrawAllCharts(){
  // les fonctions de tracé lisent STRAVA_DEMO ; on met à jour les hex des zones FC et lactate
  const map = {'#39E6A3':'--good','#2FD9FF':'--swim','#9D7BFF':'--strength','#FFB13D':'--bike','#FF5470':'--run'};
  // hrZones
  STRAVA_DEMO.hrZones.forEach((z,i)=>{
    const base=['--good','--swim','--strength','--bike','--run'][i];
    z.c = cssVar(base) || z.c;
  });
  try{ rebuildCharts(); }catch(e){}
}

/* ---- zones personnelles ---- */
const ZONES = [
  {z:'Z1 Endurance', c:'#39E6A3', fc:'< 145 bpm',   run:"5'00\"–4'10\"/km", bike:'< 240 W'},
  {z:'Z2 LT1',       c:'#2FD9FF', fc:'145–160 bpm', run:"4'10\"–3'50\"/km", bike:'240–255 W'},
  {z:'Z3 Tempo',     c:'#9D7BFF', fc:'160–170 bpm', run:"3'50\"–3'35\"/km", bike:'255–265 W'},
  {z:'Z4 LT2 Seuil', c:'#FFB13D', fc:'170–178 bpm', run:"3'35\"–3'25\"/km", bike:'265–275 W'},
  {z:'Z5 VO2max',    c:'#FF5470', fc:'> 178 bpm',   run:"3'20\"–3'00\"/km", bike:'> 275 W'}
];
(function zonesTable(){
  const g = document.getElementById('zonesGrid');
  if(!g) return;
  g.innerHTML = `<div class="zh">${tr('zonesTbl.zone')}</div><div class="zh">${tr('zonesTbl.hr')}</div><div class="zh">${tr('zonesTbl.runPace')}</div><div class="zh">${tr('zonesTbl.bikePower')}</div>` +
    ZONES.map(z=>`
      <div class="zn"><i style="background:${z.c}"></i>${z.z}</div>
      <div class="zv">${z.fc}</div><div class="zv">${z.run}</div><div class="zv">${z.bike}</div>`).join('');
})();

/* ============================================================
   BIBLIOTHÈQUE VIDÉO — rendu, filtres, lecteur, popover
   ============================================================ */
let vlFilter='swim', vlQuery='';
function renderVideoGrid(){
  const grid=document.getElementById('vlGrid');
  if(!grid) return;
  const q=vlQuery.trim().toLowerCase();
  const list=VIDEOS.filter(v=>{
    const okF = vlFilter==='all' || v.disc===vlFilter;
    const okQ = !q || (v.title+' '+v.desc+' '+v.tags.join(' ')).toLowerCase().includes(q);
    return okF && okQ;
  });
  // numéral (data set large) : nombre de vidéos du sport filtré
  const cEl=document.getElementById('vlCount'), dEl=document.getElementById('vlCountDisc');
  if(cEl) cEl.textContent=String(list.length).padStart(2,'0');
  if(dEl) dEl.textContent=(DISC[vlFilter]&&DISC[vlFilter].label)||tr('video.all');
  if(window.__pf_vlOptical) window.__pf_vlOptical();
  if(!list.length){ grid.innerHTML=`<div class="vl-empty">${tr('video.noMatch')}</div>`; return; }
  grid.innerHTML=list.map(v=>{
    const D=DISC[v.disc];
    const locked = v.premium && !window.__pf_subscribed;
    return `<div class="vcard${locked?' vlocked':''}" data-id="${v.id}" style="--c:${D.color}">
      <div class="thumb"><span class="disc">${discIcon(D)}</span><span class="play"></span><span class="dur">${v.dur}</span>${locked?`<span class="vlock"><i class="ic ic-lock"></i> Premium</span>`:''}</div>
      <div class="vbody">
        <div class="vt">${v.title}</div>
        <div class="vmeta"><span class="lvl">${v.level}</span><span>${D.label}</span></div>
      </div>
    </div>`;
  }).join('');
  grid.querySelectorAll('.vcard').forEach(c=>{
    c.addEventListener('click', ()=> openVideo(VIDEOS.find(v=>v.id===c.dataset.id)));
  });
}
// filtres
document.querySelectorAll('.vl-filter').forEach(b=>{
  b.addEventListener('click', ()=>{
    document.querySelectorAll('.vl-filter').forEach(x=>{x.classList.remove('active');x.setAttribute('aria-selected','false');});
    b.classList.add('active'); b.setAttribute('aria-selected','true');
    vlFilter=b.dataset.f; renderVideoGrid();
  });
});
document.getElementById('vlSearch')?.addEventListener('input', e=>{ vlQuery=e.target.value; renderVideoGrid(); });
/* ---- Müller-Brockmann : overlay de grille (même boîte que le contenu) + alignement optique ----
   Colonnes numérotées qui PROUVENT que les cartes tombent sur les lignes ;
   le numéral (display) est nudgé pour que son ENCRE soit sur la ligne, pas sa boîte. */
(function(){
  const cols=document.getElementById('vlCols');
  if(cols && !cols.children.length){
    const n=parseInt(getComputedStyle(document.documentElement).getPropertyValue('--v-cols'))||12;
    for(let i=1;i<=n;i++){ const c=document.createElement('div'); c.className='vg-col';
      const s=document.createElement('span'); s.textContent=i; c.appendChild(s); cols.appendChild(c); }
  }
  // toggle GLOBAL de la grille : un seul état body.grid-on pilote tous les overlays
  // (bibliothèque + calendrier + sections à venir). Bouton « Grille » + touche G.
  const tg=document.getElementById('vlGridToggle');
  function setGrid(on){ document.body.classList.toggle('grid-on',on); if(tg) tg.setAttribute('aria-pressed',on?'true':'false'); }
  if(tg) tg.addEventListener('click',function(){ setGrid(!document.body.classList.contains('grid-on')); });
  document.addEventListener('keydown',function(e){
    if((e.key==='g'||e.key==='G')&&!e.metaKey&&!e.ctrlKey&&!e.altKey){
      const t=e.target; if(t&&/^(input|textarea|select)$/i.test(t.tagName||'')) return;
      setGrid(!document.body.classList.contains('grid-on'));
    }
  });
  // colonnes de l'overlay calendrier (7 jours)
  const ccols=document.getElementById('calCols');
  if(ccols && !ccols.children.length){ for(let i=1;i<=7;i++){ const c=document.createElement('div'); c.className='cg-col';
    const s=document.createElement('span'); s.textContent=i; c.appendChild(s); ccols.appendChild(c); } }
  // alignement optique du numéral (Oswald, grande taille → side-bearing visible)
  const cvs=document.createElement('canvas'), ctx=cvs.getContext('2d');
  window.__pf_vlOptical=function(){
    document.querySelectorAll('.vl-count b').forEach(function(el){
      el.style.marginLeft='0px';
      const cs=getComputedStyle(el), ch=(el.textContent||'').trim().charAt(0); if(!ch) return;
      ctx.font=cs.fontStyle+' '+cs.fontWeight+' '+cs.fontSize+' '+cs.fontFamily; ctx.textAlign='left';
      const abl=ctx.measureText(ch).actualBoundingBoxLeft;
      if(isFinite(abl)&&Math.abs(abl)<24) el.style.marginLeft=abl.toFixed(2)+'px';
    });
  };
  if(document.fonts&&document.fonts.ready) document.fonts.ready.then(window.__pf_vlOptical);
  let t; window.addEventListener('resize',function(){clearTimeout(t);t=setTimeout(window.__pf_vlOptical,120);});
})();
renderVideoGrid();

// lecteur modal
const videoOverlay=document.getElementById('videoOverlay');
function openVideo(v){
  if(!v) return;
  // Gate premium : contenu payant verrouillé tant que l'utilisateur n'est pas abonné.
  if(v.premium && !window.__pf_subscribed){
    if(window.PF?.user){ toast(tr('toast.contenuPremiumRedirectionVersL')); PF.startCheckout('athlete').catch(e=>{ console.warn(e); toast(tr('toast.abonnementIndisponible'), 'error'); }); }
    else { toast(tr('toast.contenuPremiumReserveAbonnes')); }
    return;
  }
  const D=DISC[v.disc];
  document.getElementById('videoBadge').textContent=D.label;
  document.getElementById('videoBadge').style.background=D.color;
  document.getElementById('videoTitle').textContent=plainText(v.title);
  document.getElementById('videoDesc').textContent=v.desc;
  const frame=document.getElementById('videoFrame');
  if(v.src){
    // vidéo réelle (mp4 direct). Pour un embed YouTube/Vimeo, remplacer par une <iframe>.
    frame.innerHTML=`<video src="${v.src}" controls autoplay playsinline></video>`;
  } else {
    frame.innerHTML=`<div class="ph"><div class="pico"><i class="ic ic-film"></i></div>${tr('video.placeholder')}<br><small>${tr('video.placeholderHint')}</small></div>`;
  }
  videoOverlay.classList.add('open');
}
function closeVideo(){ videoOverlay.classList.remove('open'); document.getElementById('videoFrame').innerHTML=''; }
document.getElementById('videoClose').addEventListener('click', closeVideo);
videoOverlay.addEventListener('click', e=>{ if(e.target===videoOverlay) closeVideo(); });
document.getElementById('videoToLib').addEventListener('click', ()=>{
  closeVideo();
  document.getElementById('videolib').scrollIntoView({behavior:'smooth'});
});
document.addEventListener('keydown', e=>{ if(e.key==='Escape') closeVideo(); });

// popover de survol (preview)
const vpop=document.getElementById('vidPopover');
let vpopTimer=null;
function showVidPopover(e, v){
  const D=DISC[v.disc];
  vpop.style.setProperty('--vpc', D.color);
  document.getElementById('vpThumb').style.setProperty('--vpc', D.color);
  document.getElementById('vpTitle').textContent=plainText(v.title);
  document.getElementById('vpHint').textContent=`${v.dur} · ${tr('video.clickToOpen')}`;
  vpop.classList.add('show'); vpop.setAttribute('aria-hidden','false');
  positionVidPopover(e);
}
function positionVidPopover(e){
  const pad=14, w=240, h=190;
  let x=e.clientX+pad, y=e.clientY+pad;
  if(x+w>window.innerWidth) x=e.clientX-w-pad;
  if(y+h>window.innerHeight) y=e.clientY-h-pad;
  vpop.style.left=x+'px'; vpop.style.top=y+'px';
}
function hideVidPopover(){ vpop.classList.remove('show'); vpop.setAttribute('aria-hidden','true'); }

/* relie le survol/clic des séances ayant une vidéo (appelé après chaque render) */
function wireSessionVideos(){
  document.querySelectorAll('.session.has-video').forEach(card=>{
    const v=VIDEOS.find(x=>x.id===card.dataset.video);
    if(!v) return;
    card.addEventListener('mouseenter', e=>{ vpopTimer=setTimeout(()=>showVidPopover(e,v),180); });
    card.addEventListener('mousemove', positionVidPopover);
    card.addEventListener('mouseleave', ()=>{ clearTimeout(vpopTimer); hideVidPopover(); });
  });
}

/* ============================================================
   ÉDITEUR DE SÉANCE — version riche (esprit iDO)
   ------------------------------------------------------------
   Structure : séance = liste de BLOCS.
   Un bloc a un nombre de SÉRIES (×N) et contient une ou plusieurs
   LIGNES (Échauffement / Exercice / Contre-effort / Récup / Retour).
   Chaque ligne : type, durée, et une intensité exprimée sur
   PLUSIEURS références simultanées (FC, puissance/VMA, RPE…).
   Blocs réordonnables (monter/descendre).
   ============================================================ */
let builderState = null;
let builderUid = 1;
// non-null pendant l'édition d'une séance déjà planifiée : bSaveCal met à
// jour cette séance en place au lieu d'en créer une nouvelle (voir openBuilder).
let builderEditing = null;

const LINE_TYPES = {
  warmup:   {get l(){return tr('lineType.warmup')}, c:'#39E6A3'},
  exo:      {get l(){return tr('lineType.exo')},     c:'#FF5470'},
  contre:   {get l(){return tr('lineType.contre')},c:'#FFB13D'},
  educatif: {get l(){return tr('lineType.educatif')}, c:'#2FD9FF'},
  recov:    {get l(){return tr('lineType.recov')},  c:'#2FD9FF'},
  cooldown: {get l(){return tr('lineType.cooldown')}, c:'#9D7BFF'}
};
// Nage (natation uniquement) : affichée/éditable sur une ligne quand
// builderState.disc==='swim'. Stockée sur ln.nage, absente = "libre"/mixte
// (pas de mention dans le libellé, comportement historique inchangé).
const NAGE_LIST = ['crawl','dos','brasse','papillon','4n'];
const NAGE_LABEL = {
  get crawl(){return tr('nage.crawl')}, get dos(){return tr('nage.dos')},
  get brasse(){return tr('nage.brasse')}, get papillon(){return tr('nage.papillon')},
  get '4n'(){return tr('nage.4n')},
};
// "Départ toutes les" (send-off, natation) : ln.sendoff={m,s} — intervalle
// entre 2 départs d'un même effort répété (ex. 10×100 départ 1'40). Le repos
// réel = intervalle − temps de nage, affiché en aide mais jamais stocké
// séparément (calculé à la volée depuis la cible de temps de la ligne).
function fmtMS(t){ if(!t) return ''; const m=t.m||0, s=t.s||0; return `${m}'${String(s).padStart(2,'0')}"`; }

/* ============================================================
   NOTATION NATATION ABRÉGÉE → BLOCS (parseur déterministe)
   ------------------------------------------------------------
   Convertit un texte tapé façon carnet de coach (ex. "200m
   échauffement + 4x100m seuil départ 1'40") en blocs/lignes du
   builder. Segments séparés par saut de ligne, "+" ou ",". Chaque
   segment doit commencer par une distance ("Dm" ou "NxDm") — sinon il
   est signalé comme non reconnu plutôt que silencieusement perdu.
   Reconnaît : type (échauffement/récup/seuil.../éducatif/retour au
   calme), nage, repos ("20 passif"/"repos 20"/"r20") ou départ
   ("départ 1'40"). Pas de répétitions imbriquées ("2x(4x50m)") en v1.
   ============================================================ */
const SWIM_TYPE_KEYWORDS = [
  [/[ée]chauffement|warm[- ]?up/i, 'warmup'],
  [/retour\s*au\s*calme|cool[- ]?down|d[ée]contract/i, 'cooldown'],
  [/[ée]ducatif|technique|drill|gammes?/i, 'educatif'],
  [/contre[- ]?effort/i, 'contre'],
  [/r[ée]cup(?:[ée]ration)?|facile|easy|aisance/i, 'recov'],
];
// % CSS inversé (pace100) : % plus bas = nage plus vite = plus dur — donc
// l'ordre est inversé par rapport à un modèle normal type %FTP.
const SWIM_PACE_KEYWORDS = [
  [/vma|vo2|sprint|rapide|maximal/i, 88],
  [/allure\s*course|race\s*pace/i, 94],
  [/seuil|css|threshold/i, 100],
  [/soutenu|tempo/i, 105],
  [/endurance|\bef\b|aisance/i, 111],
];
const SWIM_STROKE_KEYWORDS = [
  [/papillon|\bpap\b|\bfly\b/i, 'papillon'],
  [/\bdos\b|\bback\b/i, 'dos'],
  [/brasse|breast/i, 'brasse'],
  [/4\s*nages|\b4n\b|quatre\s*nages|\bim\b/i, '4n'],
  [/crawl|nage\s*libre|freestyle/i, 'crawl'],
];
/* matériel cité dans un segment de notation (« 400 pull plaquettes ») :
   note lisible sur la ligne pour l'athlète + clés pour « Matériel demandé ». */
function shorthandGear(seg, line){
  const keys = window.SilEquip ? window.SilEquip.detect({title:seg}) : [];
  if(keys.length && line){
    const lbl = keys.map(k=>window.SilEquip.label(k)).join(' + ');
    line.note = line.note ? `${line.note} · ${lbl}` : lbl;
    line.gear = keys;
  }
  return keys;
}
function parseSwimShorthandSegment(raw){
  const txt = raw.trim();
  if(!txt) return null;
  let m = txt.match(/^(\d+)\s*[x×]\s*(\d+)\s*m\b/i);
  let reps=1, dist=0, rest='';
  if(m){ reps=Math.max(1,+m[1]); dist=+m[2]; rest=txt.slice(m[0].length); }
  else {
    m = txt.match(/^(\d+)\s*m\b/i);
    if(!m) return {unparsed:txt};
    dist=+m[1]; rest=txt.slice(m[0].length);
  }
  let type='exo';
  for(const [re,t] of SWIM_TYPE_KEYWORDS){ if(re.test(rest)){ type=t; break; } }
  let nage=null;
  for(const [re,n] of SWIM_STROKE_KEYWORDS){ if(re.test(rest)){ nage=n; break; } }
  // % CSS inversé (comme SWIM_PACE_KEYWORDS ci-dessus) : + haut = + facile.
  let pct = {warmup:112, exo:98, contre:108, recov:112, cooldown:110}[type] ?? 105;
  for(const [re,p] of SWIM_PACE_KEYWORDS){ if(re.test(rest)){ pct=p; break; } }
  // "départ toutes les X" (send-off) prioritaire sur un simple repos —
  // les deux notations sont incompatibles sur une même ligne.
  let sendoff=null;
  const dep = rest.match(/d[ée]part[^\d]*(\d{1,2})(?:['’](\d{1,2}))?/i);
  if(dep) sendoff = {m:+dep[1]||0, s:+dep[2]||0};
  let restSec = null;
  if(!sendoff){
    const rp = rest.match(/(?:repos|r[ée]cup(?:[ée]ration)?|passif)\D{0,6}(\d{1,3})|(\d{1,3})\s*(?:s|sec)?\s*(?:passif|repos)/i);
    if(rp) restSec = +(rp[1]||rp[2]);
  }
  return { reps, dist, type, nage, pct, sendoff, restSec };
}
function parseSwimShorthand(text){
  const segments = String(text||'').split(/\n|\+|,/).map(s=>s.trim()).filter(Boolean);
  const blocks=[]; const unparsed=[];
  segments.forEach(seg=>{
    const p = parseSwimShorthandSegment(seg);
    if(!p) return;
    if(p.unparsed){ unparsed.push(p.unparsed); return; }
    const work = defaultLine(p.type, 'swim');
    work.metric='dist'; work.dist=p.dist;
    work.pct=p.pct; work.rpe=rpeFromPct(p.pct, work.model);
    if(p.nage) work.nage=p.nage;
    if(p.sendoff) work.sendoff=p.sendoff;
    // Un repos court ("20 passif") ne peut PAS être représenté par le champ
    // temps générique du builder : celui-ci n'expose que les minutes à
    // l'écran (0-59), les secondes existent dans les données mais ne sont
    // ni affichées ni éditables — un repos de 20s y apparaîtrait comme
    // "0 min", trompeur. Mis en note sur la ligne plutôt que dans ce champ.
    if(p.restSec) work.note = tr('builder.shorthandRestNote', {sec:p.restSec});
    shorthandGear(seg, work);
    blocks.push({bid:'b'+(builderUid++), series:p.reps, title:'', lines:[work]});
  });
  return {blocks, unparsed};
}

/* ============================================================
   NOTATION COURSE/VÉLO ABRÉGÉE → BLOCS (parseur déterministe)
   ------------------------------------------------------------
   Même principe que la notation natation ci-dessus, adapté aux sports à
   durée : distance en km/m OU durée en minutes ("40'") voire heures
   ("1h30"), même grammaire de répétitions (Nx...). L'intensité est
   exprimée en ZONE (1 à 6, sur le modèle par défaut du sport — %VMA en
   course, %FTP à vélo) plutôt qu'en % brut : la ligne générée tombe
   automatiquement au milieu de la zone, EN RESPECTANT les zones perso de
   l'athlète si le coach en a défini (cf. zonesFor), ce qu'un % en dur
   ne pourrait pas faire.
   "footing" est traité comme un mot-clé à part : zone 2 par défaut
   (endurance fondamentale), zone 1 si "récup"/"lent" dans le même
   segment — spec donnée le 19/10/2026. Un segment sans aucun mot-clé de
   type reconnu devient "échauffement" s'il ouvre la séance, "exercice"
   sinon (un coach tape rarement le mot "échauffement" lui-même).
   ============================================================ */
const RUNBIKE_TYPE_KEYWORDS = [
  [/[ée]chauffement|warm[- ]?up/i, 'warmup'],
  [/retour\s*au\s*calme|cool[- ]?down|d[ée]contract/i, 'cooldown'],
  [/[ée]ducatifs?|technique|drill|gammes?|lignes?\s*droites?/i, 'educatif'],
  [/contre[- ]?effort/i, 'contre'],
  [/r[ée]cup(?:[ée]ration)?|facile|easy|aisance/i, 'recov'],
];
// zone 1→6 (ordre de test = ordre de priorité, le 1er qui matche gagne) —
// même échelle que les zones à 6 paliers de INTENSITY_MODELS.vma/.ftp
// (Récup/Endurance/Tempo/Seuil/VO2max/Vitesse-Anaérobie).
const RUNBIKE_ZONE_KEYWORDS = [
  [/sprint|ana[ée]robie|\bvma\b|maximal/i, 6],
  [/vo2|fractionn[ée]|intervalle/i, 5],
  [/seuil|threshold/i, 4],
  [/tempo|soutenu/i, 3],
  [/endurance|\bef\b|aisance/i, 2],
  // footing / récup / facile → Z2 ; le Z1 seulement s'il est écrit (« Z1 », « zone 1 ») — 13/11/2026
  [/\bz(?:one)?\s*1\b/i, 1],
  [/r[ée]cup(?:[ée]ration)?|facile|easy|lent|footing/i, 2],
];
// pct au milieu de la zone N du modèle (respecte les zones perso de
// l'athlète si définies) — borne basse de la 1ʳᵉ zone remontée à 40 pour
// rester dans la plage du slider d'intensité (cf. min="40" sur ln-pct).
function zoneMidPct(modelKey, zoneIdx){
  const zList = zonesFor(modelKey);
  if(!zList.length) return 70;
  const z = zList[Math.max(0, Math.min(zList.length-1, zoneIdx-1))];
  const lo = Math.max(40, Math.min(z[1],z[2])), hi = Math.max(z[1],z[2]);
  return Math.round((lo+hi)/2);
}
function parseRunBikeShorthandSegment(raw, isFirst){
  const txt = raw.trim();
  if(!txt) return null;
  // Fractionné court « 30/30 », « 10x45/15 », « 8x30"/30" » : secondes
  // d'effort / secondes de récup (03/11/2026). Intensité par défaut :
  // vitesse (zone 6), sauf mot-clé contraire dans la suite du segment.
  let ff = txt.match(/^(?:(\d+)\s*[x×]\s*)?(\d{1,3})\s*(?:"|''|s)?\s*\/\s*(\d{1,3})\s*(?:"|''|s)?(?=\s|$)(.*)$/i);
  if(ff){
    let zone=null; for(const [re,z] of RUNBIKE_ZONE_KEYWORDS){ if(re.test(ff[4])){ zone=z; break; } }
    return { reps:Math.max(1,+(ff[1]||1)), metric:'time', dist:0, h:0, mins:0, secs:+ff[2], type:'exo', zone: zone||6, restSec:+ff[3] };
  }
  // répétitions ("6x3'", "10x400m") : toujours en tête du segment.
  let reps=1, rest=txt;
  let m = txt.match(/^(\d+)\s*[x×]\s*/i);
  if(m){ reps=Math.max(1,+m[1]); rest=txt.slice(m[0].length); }

  // Clause de récupération entre répétitions, RETIRÉE du texte avant de
  // lire l'effort (03/11/2026, retour Rowan) : sinon le mot « récup » de
  // « 5x5' seuil récup 2' » faisait de tout l'effort une récupération, et
  // les 2' n'étaient qu'une note (ni sur la montre ni dans la durée).
  //   « r2' » « récup 2' » « repos 2min » = minutes ; « r1'30 » = 1 min 30 ;
  //   « repos 90 » « récup 45s » = secondes.
  let restSec=null;
  const RK = '(?:\\b(?:repos|r[ée]cup(?:[ée]ration)?|passif)\\b|\\br(?=\\s*\\d))';
  let rr = rest.match(new RegExp(RK + "\\s*:?\\s*(\\d{1,3})\\s*(?:'|min\\b|mn\\b)\\s*(\\d{1,2})?\\s*(?:\"|'')?", 'i'));
  if(rr){ restSec = (+rr[1])*60 + (+(rr[2]||0)); }
  else {
    rr = rest.match(new RegExp(RK + "\\s*:?\\s*(\\d{1,3})\\s*(?:s\\b|sec\\b|\"|'')?", 'i'));
    if(rr) restSec = +rr[1];
  }
  if(rr) rest = (rest.slice(0, rr.index) + ' ' + rest.slice(rr.index + rr[0].length)).trim();

  // distance/durée : n'importe où dans le segment, PAS forcément en tête —
  // contrairement à la natation ("200m échauffement"), le coach course/vélo
  // tape souvent le mot-clé d'abord ("footing 40'", cf. spec 19/10/2026).
  // Recherche dans l'ordre : heures composées, km, m, puis minutes/apostrophe.
  let metric=null, dist=0, h=0, mins=0, secs=0;
  let dm = rest.match(/(\d+)\s*h\s*(\d{1,2})?\b/i);            // "1h30"
  if(dm){ metric='time'; h=+dm[1]; mins=+(dm[2]||0); }
  else {
    dm = rest.match(/(\d+(?:[.,]\d+)?)\s*km\b/i);               // "10km"
    if(dm){ metric='dist'; dist=Math.round(parseFloat(dm[1].replace(',','.'))*1000); }
    else {
      dm = rest.match(/(\d+)\s*m\b(?!in)/i);                    // "400m" (pas "min")
      if(dm){ metric='dist'; dist=+dm[1]; }
      else {
        dm = rest.match(/(\d+)\s*(?:'|min(?:ute)?s?\b)\s*(\d{1,2})?/i);   // "40'" / "40min" / "3'30"
        if(dm){ metric='time'; mins=+dm[1]; secs=+(dm[2]||0); }
        else {
          dm = rest.match(/(\d{1,3})\s*(?:"|''|s\b|sec\b)/i);   // "45s" / "30''"
          if(dm){ metric='time'; secs=+dm[1]; }
        }
      }
    }
  }
  // « récup 2' » seul sur sa ligne : la clause de repos a tout absorbé →
  // c'est une récupération autonome (rattachée au bloc précédent si besoin).
  if(!metric && restSec) return { reps, metric:'time', dist:0, h:0, mins:Math.floor(restSec/60), secs:restSec%60, type:'recov', zone:2, restSec:null };
  if(!metric) return {unparsed:txt};

  let zone=null;
  for(const [re,z] of RUNBIKE_ZONE_KEYWORDS){ if(re.test(rest)){ zone=z; break; } }

  // sans mot-clé de type : échauffement seulement pour une 1ʳᵉ ligne
  // simple et facile (« 20' footing ») — « 5x5' seuil » en tête de séance
  // est un effort, pas un échauffement.
  let type=null;
  for(const [re,t] of RUNBIKE_TYPE_KEYWORDS){ if(re.test(rest)){ type=t; break; } }
  if(!type) type = (isFirst && reps===1 && (!zone || zone<=2)) ? 'warmup' : 'exo';

  if(!zone) zone = (type==='recov' || type==='cooldown') ? 1 : 2; // "footing" seul, ou aucun mot-clé d'intensité → endurance

  return { reps, metric, dist, h, mins, secs, type, zone, restSec };
}
function parseRunBikeShorthand(text, disc){
  const segments = String(text||'').split(/\n|\+|,/).map(s=>s.trim()).filter(Boolean);
  const blocks=[]; const unparsed=[];
  const def = {run:'vma', bike:'ftp'}[disc] || 'vma';
  const timeLine = (type, secsTotal, zone)=>{
    const ln = defaultLine(type, disc);
    ln.metric = 'time';
    ln.dur = {h:Math.floor(secsTotal/3600), m:Math.floor((secsTotal%3600)/60), s:secsTotal%60};
    ln.model = def; ln.pct = zoneMidPct(def, zone); ln.rpe = rpeFromPct(ln.pct, def);
    return ln;
  };
  segments.forEach((seg,i)=>{
    const p = parseRunBikeShorthandSegment(seg, i===0);
    if(!p) return;
    if(p.unparsed){ unparsed.push(p.unparsed); return; }
    const work = defaultLine(p.type, disc);
    work.metric = p.metric;
    if(p.metric==='dist') work.dist = p.dist;
    else work.dur = {h:p.h, m:p.mins, s:p.secs||0};
    work.model = def;
    work.pct = zoneMidPct(def, p.zone);
    work.rpe = rpeFromPct(work.pct, work.model);
    // « 6x1000m seuil » puis « 2' récup » sur la ligne suivante : la récup
    // rejoint le bloc de répétitions (répétée avec l'effort), au lieu de
    // devenir un bloc isolé joué une seule fois après les 6 efforts.
    shorthandGear(seg, work);
    const prev = blocks[blocks.length-1];
    if(p.type==='recov' && p.reps===1 && prev && prev.series>1 && prev.lines.length===1){
      prev.lines.push(work);
      return;
    }
    const lines = [work];
    if(p.restSec) lines.push(timeLine('recov', p.restSec, 1));
    blocks.push({bid:'b'+(builderUid++), series:p.reps, title:'', lines});
  });
  return {blocks, unparsed};
}
// point d'entrée commun au panneau "écris ta séance", quel que soit le sport.
// Muscu / cross training (10/12/2026) : SilExo.parse reconnaît les exercices FR ou EN
function strengthFromShorthand(text){
  const r=SilExo.parse(text);
  const blocks=r.blocks.map(b=>({bid:'b'+(builderUid++), series:b.series, title:b.title||'', lines:b.items.map(it=>{
    const ln=defaultLine('exo','strength');
    ln.exercise=it.exercise;
    if(it.metric==='time'){ ln.metric='time'; ln.dur={h:0,m:(it.dur&&it.dur.m)||0,s:(it.dur&&it.dur.s)||0}; ln.note=[it.exercise,it.note].filter(Boolean).join(' · '); ln.pct=75; ln.rpe=rpeFromPct(75, ln.model); }
    else { ln.reps=it.reps; ln.weight=it.weight||0; if(it.note) ln.note=it.note; }
    return ln;
  })}));
  return {blocks, unparsed:r.unparsed};
}
function parseShorthand(text, disc){
  if(disc==='strength' && window.SilExo) return strengthFromShorthand(text);
  if(disc==='swim') return parseSwimShorthand(text);
  if(disc==='run' || disc==='bike') return parseRunBikeShorthand(text, disc);
  return {blocks:[], unparsed:[]};
}

/* références activables par sport (le coach coche celles qu'il veut voir) */
function refsForDisc(disc){
  const keys = Object.entries(INTENSITY_MODELS)
    .filter(([k,m])=> m.disc===disc || m.disc==='all').map(([k])=>k);
  // ajoute RPE comme référence universelle
  return [...keys, 'rpe'];
}
const REF_LABEL = {ftp:'% FTP', pma:'% PMA', cpBike:'% PCrit', vma:'% VMA', cv:'% VCrit',
  seuilRun:'% seuil', css:'% CSS', fc:'% FC max', rpe:'RPE'};

function defaultLine(type, disc){
  if(disc==='hyrox'){
    // ligne Hyrox : une station, sa cible (m ou reps) et un poids éventuel
    const st = HYROX_STATIONS[0];
    return {lid:'l'+(builderUid++), type:'station', dur:{h:0,m:0,s:0},
            station:st.key, target:st.def, weight:st.weighted?st.wDef:0};
  }
  const def = {bike:'ftp', run:'vma', swim:'css', strength:'fc'}[disc] || 'fc';
  // % CSS natation = modèle INVERSÉ (unit pace100, invert:true) : le %
  // multiplie un TEMPS de référence, donc % plus bas = moins de temps =
  // nage plus vite. La table générique (60% = facile) donnait donc une
  // allure d'échauffement plus rapide que le seuil de l'athlète — non-sens
  // physiologique. Trouvé le 17/08/2026 en calibrant le parseur de notation
  // abrégée : 0'59"/100m calculé pour un échauffement à 60%, alors que le
  // seuil (référence ATHLETE_REF.css) est 1'38"/100m.
  const pct = disc==='swim'
    ? ({warmup:112, exo:98, contre:108, recov:112, cooldown:110}[type] ?? 105)
    // Échauffement, retour au calme et récup : Z2 par défaut (13/11/2026, Rowan). Le Z1 se choisit à la main.
    : disc==='run' ? ({warmup:62, exo:95, contre:62, recov:60, cooldown:62}[type] ?? 70)   // % VMA : Z2 = 60-75 %
    : ({warmup:65, exo:95, contre:60, recov:60, cooldown:62}[type] ?? 70);
  // métrique par défaut : la natation se planifie en distance, le renfo en
  // répétitions pour ses lignes de travail (exo/contre-effort — le vrai
  // fondamental d'une séance de muscu : séries × répétitions × charge),
  // les autres en temps.
  const metric = (disc==='swim') ? 'dist'
    : (disc==='strength' && (type==='exo'||type==='contre')) ? 'reps' : 'time';
  const dist = (disc==='swim') ? (type==='warmup'?400:(type==='cooldown'?200:100)) : 1000;
  const base = {lid:'l'+(builderUid++), type, dur:{h:0,m:type==='warmup'?15:(type==='cooldown'?10:5),s:0},
          metric, dist,
          model:def, pct, pctTol:0, rpe:rpeFromPct(pct, def),
          mode:'zone',          // 'zone' (% de référence) ou 'exact' (valeur absolue)
          exact:exactDefault(disc)};
  if(metric==='reps'){ base.exercise=''; base.reps=8; base.weight=20; base.rpe=(type==='contre'?6:8); }
  return base;
}
/* ligne Hyrox d'une station précise */
/* ligne de course dans une séance Hyrox (30/11/2026) : 1 km à allure exacte
   pour l'effort, le reste en temps et en zone comme une séance de course */
function HX_RUN_LBL(){ return ({fr:'Course',en:'Run',es:'Carrera'})[window.SilI18n?SilI18n.getLang():'fr']||'Course'; }
function hyroxRunLine(type){
  const ln=defaultLine(type, 'run');
  if(type==='exo'){ ln.metric='dist'; ln.dist=1000; ln.mode='exact'; ln.exact=exactDefault('run'); }
  return ln;
}
function hyroxLine(stationKey){
  const st=hyroxStation(stationKey)||HYROX_STATIONS[0];
  return {lid:'l'+(builderUid++), type:'station', dur:{h:0,m:0,s:0},
          station:st.key, target:st.def, weight:st.weighted?st.wDef:0};
}
/* valeur exacte par défaut selon le sport */
function exactDefault(disc){
  if(disc==='hyrox') disc='run';
  if(disc==='bike') return {kind:'power', w:250, tol:10};            // watts ± tol
  if(disc==='run')  return {kind:'pace', m:4, s:30, tol:5};          // allure ± tol (s)
  if(disc==='swim') return {kind:'time100', m:1, s:30, tol:3};       // /100m ± tol (s)
  return {kind:'rpe', rpe:6, tol:0};
}
/* options de type de cible exacte par sport */
function exactKinds(disc){
  if(disc==='hyrox') disc='run';   // seules les lignes de course d'une séance Hyrox ont une cible exacte
  // 'hr' (28/10/2026) : plage de FC en bpm saisie par le coach (ex. footing 120-150 bpm).
  if(disc==='bike') return [['power',tr('exact.watts')],['hr',tr('exact.hrBpm')],['pace',tr('exact.paceKm')],['speed','km/h'],['cadence',tr('exact.cadence')],['rpe',tr('exact.rpeNoSensor')]];
  if(disc==='run')  return [['pace',tr('exact.paceKm')],['hr',tr('exact.hrBpm')],['speed','km/h'],['time',tr('exact.totalTime')],['rpe',tr('exact.rpeNoSensor')]];
  if(disc==='swim') return [['time100',tr('exact.time100')],['pace',tr('exact.pace100')],['hr',tr('exact.hrBpm')],['time',tr('exact.totalTime')],['rpe',tr('exact.rpeNoSensor')]];
  return [['rpe','RPE']];
}
function defaultBlockNew(disc){
  return {bid:'b'+(builderUid++), series:1, title:'', lines:[defaultLine('exo',disc)]};
}
// model : pour un modèle INVERSÉ (% CSS, % allure seuil), 112 % = plus lent,
// donc plus facile. Sans conversion, un échauffement nagé à 112 % CSS sortait
// à RPE 9 (constaté 05/11/2026 en préparant la vidéo bloc-notes).
function rpeFromPct(p, model){
  const eq = model ? invertedEquivPct(model, p) : null;
  return Math.max(1,Math.min(10, Math.round((eq || p)/12)));
}

/* unité de la tolérance selon le type de cible */
function tolUnit(kind){
  if(kind==='power') return 'W';
  if(kind==='speed') return 'km/h';
  if(kind==='cadence') return 'rpm';
  if(kind==='rpe') return 'pt';
  return 's'; // pace, time100, time : tolérance en secondes
}
/* formate une valeur "centrale ± tol" en plage lisible */
function exactToText(ex){
  if(!ex) return '';
  const tol = ex.tol||0;
  const fmtPace=(tot)=>{ tot=Math.max(0,Math.round(tot)); return Math.floor(tot/60)+"'"+String(tot%60).padStart(2,'0')+'"'; };
  switch(ex.kind){
    case 'power':{ const c=ex.w||0; return tol? `${c-tol}–${c+tol} W` : c+' W'; }
    case 'speed':{ const c=ex.kmh||0; const t=(tol||0); return t? `${(c-t).toFixed(1)}–${(c+t).toFixed(1)} km/h` : c+' km/h'; }
    case 'cadence':{ const c=ex.rpm||0; return tol? `${c-tol}–${c+tol} rpm` : c+' rpm'; }
    case 'pace':{ const c=(ex.m||0)*60+(ex.s||0); const suf=(ex.per100?'/100m':'/km'); return tol? `${fmtPace(c-tol)}–${fmtPace(c+tol)}${suf}` : fmtPace(c)+suf; }
    case 'time100':{ const c=(ex.m||0)*60+(ex.s||0); return tol? `${fmtPace(c-tol)}–${fmtPace(c+tol)}/100m` : fmtPace(c)+'/100m'; }
    case 'time':{ const c=(ex.h||0)*3600+(ex.m||0)*60+(ex.s||0); const f=(s)=>{ s=Math.max(0,Math.round(s)); const h=Math.floor(s/3600); const r=s%3600; return (h?h+'h':'')+Math.floor(r/60)+"'"+String(r%60).padStart(2,'0')+'"'; }; return tol? `${f(c-tol)}–${f(c+tol)}` : f(c); }
    case 'rpe':   return 'RPE '+(ex.rpe||6);
    case 'hr':    return `${ex.lo||0}–${ex.hi||0} bpm`;
  }
  return '';
}

function openBuilder(dateKey, existing){
  builderEditing = (existing && existing.id) ? {id:existing.id, dateKey:dateKey} : null;
  // programmer pour un groupe / ranger en bibliothèque en même temps n'a de
  // sens qu'à la création d'une séance neuve, pour un coach qui gère un club.
  const hasClub = !!window.__pf_ownsClub;
  const libWrap=document.getElementById('bAlsoLibWrap'), grpBtn=document.getElementById('bSaveGroup');
  if(libWrap) libWrap.style.display = (hasClub && !builderEditing) ? 'flex' : 'none';
  if(grpBtn) grpBtn.style.display = (hasClub && !builderEditing) ? '' : 'none';
  const alsoLibBox = document.getElementById('bAlsoLib');
  if(alsoLibBox) alsoLibBox.checked = false;
  // récurrence hebdomadaire : n'a de sens qu'à la création d'une séance
  // neuve posée directement sur le calendrier d'un athlète (pas en édition,
  // pas pour un créneau club déjà récurrent par nature — masqué par
  // openBuilderForCreneau après cet appel).
  const recurBar = document.getElementById('builderRecurBar');
  const recurChk = document.getElementById('bRecurOn');
  const recurUntilWrap = document.getElementById('bRecurUntilWrap');
  const recurUntilInp = document.getElementById('bRecurUntil');
  if(recurBar) recurBar.style.display = builderEditing ? 'none' : 'flex';
  if(recurChk) recurChk.checked = false;
  if(recurUntilWrap) recurUntilWrap.style.display = 'none';
  if(recurUntilInp) recurUntilInp.value = '';
  const disc = existing?.disc || 'bike';
  if(existing && existing.blocksV2 && existing.blocksV2.blocks && existing.blocksV2.blocks.length){
    // Une séance de la bibliothèque (TEMPLATES) porte un blocksV2 déjà complet
    // (créé par builderToSession) ; une séance réelle chargée depuis
    // scheduled_sessions n'a que { blocks } (voir sillance-integration.js) —
    // titre/sport/références manquent et doivent être repris du haut niveau,
    // sinon le sélecteur de sport et les références de la séance s'ouvrent vides.
    builderState = JSON.parse(JSON.stringify(existing.blocksV2));
    builderState.title = builderState.title || existing.title || '';
    builderState.disc = builderState.disc || existing.disc || disc;
    builderState.activeRefs = builderState.activeRefs || defaultActiveRefs(builderState.disc);
    builderState.targetDate = dateKey || null;
  } else {
    builderState = {
      title: existing?.title||'', disc,
      activeRefs: defaultActiveRefs(disc),
      blocks: [
        {bid:'b'+(builderUid++), series:1, title:tr('builder.warmupTitle'), lines:[defaultLine('warmup',disc)]},
        {bid:'b'+(builderUid++), series:5, title:'', lines:[defaultLine('exo',disc), defaultLine('contre',disc)]},
        {bid:'b'+(builderUid++), series:1, title:tr('builder.cooldownTitle'), lines:[defaultLine('cooldown',disc)]}
      ],
      targetDate: dateKey||null
    };
  }
  // Séances créées hors de l'éditeur (connecteur assistant, imports) : leurs
  // lignes n'ont ni lid ni bid. renderBlocks retrouve chaque ligne par son lid
  // → sans lui, modifier une récup (30" → 60") ne trouvait aucune ligne et
  // rien ne bougeait (signalé 05/11/2026). On complète aussi les champs
  // manquants avec ceux d'une ligne par défaut du même type.
  (builderState.blocks||[]).forEach(b=>{
    if(!b.bid) b.bid='b'+(builderUid++);
    if(!(b.series>0)) b.series=1;
    b.lines=(b.lines||[]).map(l=>{
      if(l.lid && l.dur) return l;
      const d=defaultLine(l.type||'exo', builderState.disc);
      return Object.assign(d, l, {lid: l.lid || d.lid, dur: l.dur || d.dur});
    });
  });
  // objectif de séance (pour l'analyse IA) — normalisé en chaîne "type|zone"
  if(builderState.objectif && typeof builderState.objectif==='object'){ builderState.objectif = builderState.objectif.type ? builderState.objectif.type+'|'+builderState.objectif.zone : ''; }
  if(builderState.objectif==null) builderState.objectif = (existing&&existing.objectif&&existing.objectif.type) ? existing.objectif.type+'|'+existing.objectif.zone : '';
  document.getElementById('bTitle').value = plainText(builderState.title||'');
  document.getElementById('bObjectif').value = builderState.objectif||'';
  document.getElementById('builderBadge').textContent = existing ? tr('builder.editSession') : tr('builder.newSession');
  document.getElementById('bDiscPick').value = builderState.disc;
  builderState.shoeId = existing?.shoeId || null;
  builderState.gear = Array.isArray(existing?.gear) ? existing.gear.slice() : [];
  toggleShorthandPanel();
  renderShoePick();
  renderGearPick();
  renderRefs();
  renderBlocks();
  initBuilderNutrition(existing);
  document.getElementById('builderOverlay').classList.add('open');
}
/* Paire de baskets recommandée par le coach (course) — 03/11/2026.
   Liste les paires ENCORE VIVANTES de l'athlète (GEAR = matériel de
   l'athlète sélectionné en mode coach) ; « Automatique » = conseil selon le
   type de séance (recommendShoe). Masqué hors course ou sans paire. */
function renderShoePick(){
  const row = document.querySelector('#builderOverlay .builder-meta-row');
  if(!row) return;
  let sel = document.getElementById('bShoe');
  let shoes = [];
  try { shoes = GEAR.filter(g=>g.type==='shoe' && g.km < g.max); } catch(_){}
  const show = builderState.disc==='run' && shoes.length > 0;
  if(!show){ if(sel) sel.style.display='none'; return; }
  if(!sel){
    sel = document.createElement('select');
    sel.id = 'bShoe';
    sel.className = 'b-disc-select';
    // largeur : à côté du sport sur ordinateur ; sur sa propre ligne sur
    // téléphone (sinon « Course » / « Objectif » devenaient « Cou » / « Obje »).
    if(!document.getElementById('bShoeCss')){
      const st=document.createElement('style'); st.id='bShoeCss';
      st.textContent='#bShoe{min-width:260px;max-width:340px}@media(max-width:640px){#bShoe{min-width:0;max-width:none;flex:1 1 100%}}';
      document.head.appendChild(st);
    }
    sel.addEventListener('change', ()=>{ builderState.shoeId = sel.value || null; });
    row.appendChild(sel);
  }
  sel.title = tr('builder.shoeTitle');
  sel.setAttribute('aria-label', tr('builder.shoeTitle'));
  sel.innerHTML = `<option value="">${tr('builder.shoeAuto')}</option>`
    + shoes.map(g=>`<option value="${g.id}">${tr('builder.shoeOption', {name:g.name, km:Math.round(g.km), max:g.max})}</option>`).join('');
  if(builderState.shoeId && !shoes.some(g=>g.id===builderState.shoeId)) builderState.shoeId = null;
  sel.value = builderState.shoeId || '';
  sel.style.display = '';
}
/* « Matériel demandé » (03/11/2026) — sous les références du constructeur.
   Puces = matériel que l'athlète POSSÈDE (inventaire, SilEquip) pour ce
   sport + ce que la séance demande déjà. Un objet demandé mais non déclaré
   par l'athlète est signalé (⚠). Enregistré dans scheduled_sessions.gear. */
function renderGearPick(){
  const EQ = window.SilEquip;
  const refsRow = document.querySelector('#builderOverlay .b-refs-row');
  if(!EQ || !refsRow) return;
  let row = document.getElementById('bGearRow');
  if(!row){
    row = document.createElement('div');
    row.id = 'bGearRow';
    row.className = 'b-refs-row';
    refsRow.parentNode.insertBefore(row, refsRow.nextSibling);
    row.addEventListener('click', e=>{
      const chip = e.target.closest('[data-gk]'); if(!chip) return;
      const k = chip.dataset.gk, g = builderState.gear || (builderState.gear = []);
      const i = g.indexOf(k); i>-1 ? g.splice(i,1) : g.push(k);
      renderGearPick();
    });
  }
  const disc = builderState.disc;
  const GROUPS = {run:['run','sensor','mob'], bike:['bike','sensor','mob'], swim:['swim','sensor','mob'], strength:['mob','sensor'], hyrox:['mob','sensor','run']}[disc] || ['sensor','mob'];
  const wanted = builderState.gear || [];
  const owned = EQ.ownedKeys().filter(k=> GROUPS.includes(EQ.groupOf(k)) || EQ.groupOf(k)==='other');
  const keys = [...new Set([...owned, ...wanted])];
  if(!keys.length){ row.style.display='none'; return; }
  row.style.display = '';
  row.innerHTML = `<span class="b-refs-lbl">${tr('builder.gearAsked')}</span><div class="b-refs">`
    + keys.map(k=>{
        const on = wanted.includes(k), missing = on && !EQ.owns(k);
        return `<span class="b-ref-chip ${on?'on':''}" data-gk="${k}" ${missing?`title="${tr('builder.gearMissing')}" style="border-style:dashed"`:''}>${missing?'⚠ ':''}${EQ.label(k)}</span>`;
      }).join('') + `</div>`;
}
/* encadré "écris ta séance" (texte libre → blocs) — natation, course, vélo */
function toggleShorthandPanel(){
  const aside=document.getElementById('bShorthand');
  const modal=document.querySelector('.builder-modal');
  const show = ['swim','run','bike','strength'].includes(builderState.disc);
  if(aside) aside.style.display = show ? '' : 'none';
  if(modal) modal.classList.toggle('wide', show);
  if(show) updateShorthandCopy();
  // Muscu (10/12/2026) : bibliothèque d'exercices avec dessins (sillance-exo-tools.js)
  if(show && builderState.disc==='strength' && window.SilExo) ensureExoLibButton();
  const exLib=document.getElementById('bExoLib'); if(exLib) exLib.style.display = builderState.disc==='strength' ? '' : 'none';
}
function ensureExoLibButton(){
  SilExo.css();
  if(document.getElementById('bExoLib')) return;
  const go=document.getElementById('bShorthandGo'); if(!go) return;
  const b=document.createElement('button'); b.type='button'; b.id='bExoLib'; b.className='b-exlib'; b.textContent='＋ '+SilExo.t('lib');
  go.insertAdjacentElement('afterend', b);
  b.onclick=()=> SilExo.openPicker(name=>{
    let blk=builderState.blocks[builderState.blocks.length-1];
    if(!blk){ blk=defaultBlockNew('strength'); blk.lines=[]; builderState.blocks.push(blk); }
    const ln=defaultLine('exo','strength'); ln.exercise=name; ln.reps=10; ln.weight=0;
    blk.lines.push(ln); renderBlocks();
  });
}
// Libellé/placeholder du panneau : grammaire natation (distance+nage) vs
// course/vélo (durée ou distance + zone) — textes différents, cf. i18n.
function updateShorthandCopy(){
  const isSwim = builderState.disc==='swim';
  const hintEl = document.querySelector('#bShorthand .b-shorthand-hint');
  const ta = document.getElementById('bShorthandInput');
  if(builderState.disc==='strength' && window.SilExo){
    if(hintEl){ hintEl.removeAttribute('data-i18n'); hintEl.textContent = SilExo.t('hint'); }
    if(ta){ ta.removeAttribute('data-i18n-attr'); ta.placeholder = SilExo.t('ph'); }
    return;
  }
  const hintKey = isSwim ? 'builder.shorthandHint' : 'builder.shorthandHintRunBike';
  const phKey = isSwim ? 'builder.shorthandPlaceholder' : 'builder.shorthandPlaceholderRunBike';
  // on change aussi la CLÉ data-i18n : sinon la ré-application des traductions
  // (changement de langue, etc.) remet le texte natation par-dessus.
  if(hintEl){ hintEl.setAttribute('data-i18n', hintKey); hintEl.textContent = tr(hintKey); }
  if(ta){ ta.setAttribute('data-i18n-attr', 'placeholder:'+phKey); ta.placeholder = tr(phKey); }
}
function defaultActiveRefs(disc){
  const m = {bike:['ftp','fc','rpe'], run:['vma','fc','rpe'], swim:['css','rpe'], strength:['fc','rpe']}[disc];
  return m || ['fc','rpe'];
}
function closeBuilder(){ document.getElementById('builderOverlay').classList.remove('open'); }

/* — sélecteur de références multiples — */
function renderRefs(){
  const wrap=document.getElementById('bRefs');
  const row=wrap.closest('.b-refs-row');
  if(builderState.disc==='hyrox'){ if(row) row.style.display='none'; wrap.innerHTML=''; return; }
  if(row) row.style.display='';
  const rpeOnly = builderState.activeRefs.length===1 && builderState.activeRefs[0]==='rpe';
  wrap.innerHTML = refsForDisc(builderState.disc).map(k=>
    `<span class="b-ref-chip ${builderState.activeRefs.includes(k)?'on':''}" data-ref="${k}">${REF_LABEL[k]}</span>`
  ).join('') + `<span class="b-ref-chip nosensor ${rpeOnly?'on':''}" id="bNoSensor" title="${tr('builder.noSensorTitle')}">⌚ ${tr('builder.noSensorChip')}</span>`;
  wrap.querySelectorAll('.b-ref-chip').forEach(ch=>{
    ch.onclick=()=>{
      const k=ch.dataset.ref;
      const i=builderState.activeRefs.indexOf(k);
      if(i>-1){ if(builderState.activeRefs.length>1) builderState.activeRefs.splice(i,1); }
      else builderState.activeRefs.push(k);
      renderRefs(); renderBlocks();
    };
  });
  const ns=document.getElementById('bNoSensor');
  if(ns) ns.onclick=()=>{
    const on = !(builderState.activeRefs.length===1 && builderState.activeRefs[0]==='rpe');
    if(on){
      // toute la séance en RPE : références réduites à RPE et chaque ligne en cible exacte RPE
      builderState.activeRefs=['rpe'];
      builderState.blocks.forEach(blk=>blk.lines.forEach(ln=>{
        if(ln.type==='station') return;
        ln.mode='exact';
        ln.exact={kind:'rpe', rpe: ln.exact&&ln.exact.kind==='rpe'?(ln.exact.rpe||ln.rpe||6):(ln.rpe||rpeFromPct(ln.pct||70, ln.model)), tol:0};
      }));
      toast(tr('toast.seanceEnRpeUniquementParfaite'));
    } else {
      builderState.activeRefs=defaultActiveRefs(builderState.disc);
      builderState.blocks.forEach(blk=>blk.lines.forEach(ln=>{ if(ln.type!=='station') ln.mode='zone'; }));
      toast(tr('toast.retourReferencesFtpVmaCss'));
    }
    renderRefs(); renderBlocks();
  };
}

/* — rendu des blocs — */
function renderBlocks(){
  const wrap=document.getElementById('bBlocks');
  wrap.innerHTML = builderState.blocks.map((blk,bi)=>{
    const lines = blk.lines.map(ln=> lineHTML(blk,ln)).join('');
    return `<div class="bk" data-bid="${blk.bid}">
      <div class="bk-head">
        <div class="bk-move">
          <button data-mv="up" ${bi===0?'disabled style=opacity:.3':''} aria-label="${tr('builder.moveUp')}">▲</button>
          <button data-mv="down" ${bi===builderState.blocks.length-1?'disabled style=opacity:.3':''} aria-label="${tr('builder.moveDown')}">▼</button>
        </div>
        <div class="bk-series"><span class="x">×</span><input type="number" min="1" max="40" value="${blk.series}" data-f="series"><small>${tr(blk.series>1?'builder.seriesPlural':'builder.seriesSingular')}</small></div>
        <input class="bk-title-in" placeholder="${tr('builder.blockTitlePlaceholder')}" value="${blk.title||''}" data-f="btitle">
        <div class="bk-tools">
          <button data-act="dup" title="${tr('builder.duplicate')}">⧉</button>
          <button class="del" data-act="delblock" title="${tr('common.delete')}"><i class="ic ic-x"></i></button>
        </div>
      </div>
      <div class="bk-lines">${lines}</div>
      <div class="bk-addline">
        ${builderState.disc==='hyrox'
          ? `<button data-add="warmup">+ ${tr('lineType.warmup')}</button><button data-add="exo">+ ${HX_RUN_LBL()}</button><button data-add="recov">+ ${tr('lineType.recov')}</button><button data-add="cooldown">+ ${tr('lineType.cooldown')}</button><button data-addstation="">+ ${tr('builder.addStation')}</button>` + HYROX_STATIONS.map(s=>`<button data-addstation="${s.key}">${s.name}</button>`).join('')
          : `<button data-add="warmup">+ ${tr('lineType.warmup')}</button>
             <button data-add="exo">+ ${tr('lineType.exo')}</button>
             <button data-add="contre">+ ${tr('lineType.contre')}</button>
             <button data-add="recov">+ ${tr('lineType.recov')}</button>
             <button data-add="cooldown">+ ${tr('lineType.cooldown')}</button>`}
      </div>
    </div>`;
  }).join('');
  wireBlocks();
  updateBuilderSummary();
  renderProfileBar(document.getElementById('bProfile'), builderState.blocks, builderState.disc);
  const pw = document.getElementById('bProfileWrap');
  if(pw) pw.style.display = builderState.blocks.some(b=>b.lines.length) ? '' : 'none';
}

/* ===========================================================================
 *  PROFIL VISUEL DE LA SÉANCE — graphique en barres (intensité × durée),
 *  affiché au coach PENDANT qu'il construit (builder) et à l'athlète sur sa
 *  fiche séance (openModal). Même logique dans les 2 contextes pour que ce
 *  que le coach voit en construisant soit exactement ce que l'athlète voit
 *  ensuite. Standard du secteur (TrainingPeaks/TrainerRoad) : une "forme" de
 *  la séance lisible d'un coup d'œil, avant même de lire le détail texte.
 * ========================================================================= */
// Vitesse estimée (km/h) d'une ligne pour convertir distance→durée, SANS
// dépendre de builderState (utilisable aussi depuis une séance déjà
// enregistrée, hors du builder — donc disc passé en paramètre explicite).
function estimateLineSpeedFor(ln, disc){
  if(ln.mode==='exact' && ln.exact){
    const ex=ln.exact;
    if(ex.kind==='speed') return ex.kmh||0;
    if(ex.kind==='pace'){ const sPerKm=(ex.m||0)*60+(ex.s||0); return sPerKm? 3600/sPerKm : 0; }
    if(ex.kind==='time100'){ const s=(ex.m||0)*60+(ex.s||0); return s? (0.1/(s/3600)) : 0; }
    if(ex.kind==='power') return disc==='bike' && ATHLETE_REF.vma ? 30 : 28;
  }
  // Natation : allure = CSS (s/100 m) × % — modèle INVERSÉ (% > 100 = plus
  // lent). Utilisait ATHLETE_REF.cv, la vitesse critique de COURSE (km/h) :
  // 1600 m nagés « en 4 min », durée et TSS natation très sous-estimés
  // (trouvé 03/11/2026).
  if(disc==='swim'){ const sPer100 = (ATHLETE_REF.css||110) * ((ln.pct||105)/100); return 0.1/(sPer100/3600); }
  if(disc==='run'){ return (ATHLETE_REF.vma||16)*((ln.pct||70)/100); }
  // vélo : la vitesse suit ~ la racine cubique de la puissance (traînée
  // aéro), pas la puissance elle-même — 65 % FTP donnait 21 km/h (03/11/2026).
  if(disc==='bike'){ return 36*Math.cbrt((ln.pct||70)/100); }
  return 12*((ln.pct||70)/100);
}
function lineMinutesFor(ln, disc){
  if(ln.type==='station') return stationMinutes(ln);
  if(disc==='hyrox') disc='run';
  if(ln.metric==='reps') return Math.max(0.2, (ln.reps||0)*3/60); // ~3s/rep, hors repos (ligne dédiée)
  if(ln.metric==='dist'){
    const m = ln.dist||0;
    let kmh = estimateLineSpeedFor(ln, disc);
    if(!kmh || kmh<=0) kmh = 10;
    return (m/1000) / kmh * 60;
  }
  return (ln.dur&&ln.dur.h||0)*60 + (ln.dur&&ln.dur.m||0) + (ln.dur&&ln.dur.s||0)/60;
}
// Aplati blocs×séries en segments {min, pct} pour le graphique.
function computeSessionProfile(blocks, disc){
  const segs=[];
  (blocks||[]).forEach(blk=>{
    const n = Math.max(1, blk.series||1);
    for(let i=0;i<n;i++){
      (blk.lines||[]).forEach(ln=>{
        const pct = profLinePct(ln);
        const min = Math.max(0.2, lineMinutesFor(ln, disc));
        segs.push({min, pct});
      });
    }
  });
  return segs;
}
function profileBarSegHTML(segs){
  const total = segs.reduce((a,s)=>a+s.min,0) || 1;
  return segs.map(s=>{
    const w = Math.max(0.6, s.min/total*100);
    const h = Math.max(14, Math.min(100, Math.round((s.pct/125)*100)));
    const color = zoneColorAt(zoneFromPct(s.pct)-1, 5);
    return `<div class="prof-seg" style="width:${w.toFixed(2)}%;height:${h}%;background:${color}"></div>`;
  }).join('');
}
// wrap : élément conteneur (ou null si absent du DOM courant, cf. review sans builder)
function renderProfileBar(wrap, blocks, disc){
  if(!wrap) return;
  const segs = computeSessionProfile(blocks, disc);
  wrap.innerHTML = segs.length ? profileBarSegHTML(segs) : '';
}
// Même profil, côté fiche séance de l'athlète (openModal) — à partir de la
// séance déjà enregistrée (s.blocksV2), pas du builder en cours d'édition.
function sessionProfileHTML(s){
  if(!s.blocksV2 || !s.blocksV2.blocks || !s.blocksV2.blocks.length) return '';
  const segs = computeSessionProfile(s.blocksV2.blocks, s.disc);
  if(!segs.length) return '';
  return `<div class="modal-profile-wrap"><div class="prof-bar">${profileBarSegHTML(segs)}</div></div>`;
}

/* bouton commentaire + suppression, et la rangée de note repliable (coach).
   La note vit sur ln.note ; ln._noteOpen contrôle l'affichage pendant l'édition. */
function lnActionsHTML(ln, delLabel){
  // Le champ commentaire est TOUJOURS visible sous chaque intervalle (récup,
  // travail, repos…) — le coach peut y laisser une consigne pour l'athlète.
  return `<div class="ln-actions">
      <button class="ln-del" data-act="delline" aria-label="${delLabel}"><i class="ic ic-x"></i></button>
    </div>
    <div class="ln-note">
      <i class="ic ic-message-circle"></i>
      <input type="text" class="ln-note-in" data-f="note" placeholder="${tr('builder.commentPlaceholder')}" value="${dispoSafe(ln.note||'')}">
    </div>`;
}

function lineHTML(blk, ln){
  // ----- ligne HYROX (station) -----
  if(ln.type==='station'){
    const st = hyroxStation(ln.station) || HYROX_STATIONS[0];
    const unitLbl = st.unit==='m' ? 'm' : 'reps';
    const stationSel = HYROX_STATIONS.map(s=>`<option value="${s.key}" ${s.key===ln.station?'selected':''}>${s.name}</option>`).join('');
    const weightField = st.weighted
      ? `<div class="hx-weight"><input type="number" min="0" max="300" step="0.5" value="${ln.weight||0}" data-hx="weight"><span>kg</span></div>`
      : `<div class="hx-weight hx-noweight">${tr('builder.freeWeight')}</div>`;
    return `<div class="ln ln-hyrox" data-lid="${ln.lid}" style="--lc:${DISC.hyrox.color}">
      <span class="ln-grip">⠿</span>
      <select class="ln-type hx-station" data-hx="station">${stationSel}</select>
      <div class="hx-target">
        <input type="number" min="0" max="5000" value="${ln.target||0}" data-hx="target"><span>${unitLbl}</span>
      </div>
      ${weightField}
      ${lnActionsHTML(ln, tr('builder.deleteStation'))}
    </div>`;
  }

  const T=LINE_TYPES[ln.type];

  // ----- ligne RENFORCEMENT (séries × répétitions × charge) -----
  // Le fondamental du renfo n'est ni une durée ni un %FTP/VMA : c'est un
  // nombre de répétitions à une charge donnée. Le nombre de séries vient du
  // champ "séries" du bloc (déjà existant, réutilisé tel quel — un bloc à
  // 4 séries contenant une ligne "8 reps @ 60kg" EST "4×8 squats à 60kg").
  // ⇄ bascule vers une ligne chronométrée (repos, gainage tenu en temps…).
  if(builderState.disc==='strength' && ln.metric==='reps'){
    window.SilExercises?.ensure(); // suggestions d'exercices (sillance-exercises.js)
    // dessin à côté du nom (10/12/2026) : chargé une fois, puis on redessine les lignes
    if(window.SilExo){ SilExo.css(); if(!window.SilFigs && !window.__sxlWait){ window.__sxlWait=1; SilExo.ensureFigs(()=>renderBlocks()); } }
    return `<div class="ln ln-strength" data-lid="${ln.lid}" style="--lc:${T.c}">
      <span class="ln-grip">⠿</span>
      <select class="ln-type" data-f="type">${Object.entries(LINE_TYPES).map(([k,v])=>`<option value="${k}" ${k===ln.type?'selected':''}>${v.l}</option>`).join('')}</select>
      <div class="ln-exwrap">
        <button class="ln-mswitch" data-act="metricswitch" title="${tr('builder.switchRepsTime')}">⇄</button>
        <input type="text" class="ln-exercise" autocomplete="off" placeholder="${tr('builder.exercisePlaceholder')}" value="${dispoSafe(ln.exercise||'')}" data-f="exercise">
        <span class="ln-exthumb">${window.SilExo?SilExo.thumb(ln.exercise||''):''}</span>
      </div>
      <div class="hx-target"><input type="number" min="1" max="100" value="${ln.reps||1}" data-f="reps"><span>${tr('builder.repsUnit')}</span></div>
      <div class="hx-weight"><input type="number" min="0" max="500" step="0.5" value="${ln.weight||0}" data-f="weight"><span>kg</span></div>
      <div class="ln-rpe"><input type="number" min="1" max="10" value="${ln.rpe||7}" data-f="rpe"><span>RPE</span></div>
      ${lnActionsHTML(ln, tr('builder.deleteLine'))}
    </div>`;
  }

  const ld = lineDisc(ln);
  const models = refsForDisc(ld).filter(k=>k!=='rpe');
  if(!ln.mode) ln.mode='zone';
  if(!ln.exact) ln.exact=exactDefault(ld);

  // bloc intensité : soit zone (%), soit exact
  let intHTML;
  if(ln.mode==='zone'){
    if(ln.pctTol==null) ln.pctTol=0;
    const targets = builderState.activeRefs.map(r=>{
      if(r==='rpe') return `<span class="rpe">RPE ${ln.rpe}</span>`;
      const tgt = computeTargetRange(r, ln.pct, ln.pctTol);
      return tgt? `<span>${tgt}</span>`:'';
    }).join('');
    const zn = zoneForPct(ln.model, ln.pct);
    // sélecteur de zone de travail (utilise les zones perso de l'athlète) :
    // choisir une zone place le % au milieu de sa plage
    const zList = zonesFor(ln.model);
    const zIdx = zList.findIndex(z=>z[0]===zn);
    const zCol = zIdx>=0 ? zoneColorAt(zIdx, zList.length) : 'var(--muted)';
    // zones perso compatibles avec la discipline de la séance (index d'origine gardé)
    const custZ = customZones().map((z,ci)=>({z,ci}))
      .filter(({z})=>{ const m=INTENSITY_MODELS[z.ref]; return m && (m.disc===ld || m.disc==='all'); });
    const zoneSel = `<select class="ln-zonesel" data-f="zonesel" style="--lz:${zCol}" title="${tr('builder.chooseWorkZone')}">
        ${zList.map((z,i)=>`<option value="${i}" ${i===zIdx?'selected':''}>${dispoSafe(z[0])}</option>`).join('')}
        ${zIdx<0?`<option value="-1" selected>${zn||'—'}</option>`:''}
        ${custZ.length?`<optgroup label="${tr('zoneEd.customZones')}">${custZ.map(({z,ci})=>`<option value="c${ci}">${dispoSafe(z.name)} · ${REF_LABEL[z.ref]||z.ref}</option>`).join('')}</optgroup>`:''}
      </select>`;
    const pctFrac = Math.max(0,Math.min(1,(ln.pct-40)/(130-40)));
    intHTML = `
      <div class="ln-zone-row">
        <select class="ln-zone" data-f="model" title="${tr('builder.calcReference')}">${models.map(k=>`<option value="${k}" ${k===ln.model?'selected':''}>${REF_LABEL[k]}</option>`).join('')}</select>
        <div class="ln-pct">
          <input type="range" min="40" max="130" value="${ln.pct}" data-f="pct" style="background:${zoneGradientFor(ln.model,40,130)}">
          <input type="number" class="pvn" min="40" max="130" value="${ln.pct}" data-f="pctn" aria-label="${tr('builder.intensityPctAria')}"><span class="pv-unit">%</span>
          <span class="pv-tol-lbl">±</span><input type="number" class="pvtol" min="0" max="30" value="${ln.pctTol||0}" data-f="pcttol" title="${tr('builder.intensityTolTitle')}" aria-label="${tr('builder.intensityTolTitle')}">
          <div class="pct-bubble" data-bubble style="left:${(pctFrac*100).toFixed(1)}%">${pctRangeText(ln.pct,ln.pctTol)}% · ${dispoSafe(zn||'—')}</div>
        </div>
      </div>
      <div class="ln-targets">${targets}${zoneSel}</div>`;
  } else {
    intHTML = `<div class="ln-exact">${exactInputsHTML(ln.exact)}</div>`;
  }

  // champ durée OU distance selon la métrique de la ligne
  const metric = ln.metric || 'time';
  const swTitle = (builderState.disc==='strength') ? tr('builder.switchRepsTime') : tr('builder.switchTimeDist');
  const durField = metric==='dist'
    ? `<div class="ln-dur ln-metric"><button class="ln-mswitch" data-act="metricswitch" title="${swTitle}">⇄</button><input type="number" min="0" max="10000" step="25" value="${ln.dist||0}" data-f="dist"><span>m</span></div>`
    : `<div class="ln-dur ln-metric ln-dur-hms"><button class="ln-mswitch" data-act="metricswitch" title="${swTitle}">⇄</button>`
      + `<input type="number" min="0" max="23" value="${ln.dur.h||0}" data-f="durh" title="${tr('builder.hoursUnit')}"><span>h</span>`
      + `<input type="number" min="0" max="999" value="${ln.dur.m||0}" data-f="durm" title="${tr('builder.minutesUnit')}"><span>'</span>`
      + `<input type="number" min="0" max="999" value="${ln.dur.s||0}" data-f="durs" title="${tr('builder.secondsUnit')}"><span>"</span></div>`;

  // Natation uniquement : nage (tous types de ligne) + départ toutes les X
  // (uniquement pertinent en distance — un "départ" chronomètre le prochain
  // effort depuis le précédent, ça n'a pas de sens sur une ligne en durée).
  const swimExtra = (builderState.disc==='swim') ? `
    <select class="ln-nage" data-f="nage" title="${tr('builder.strokeType')}">
      <option value="" ${!ln.nage?'selected':''}>${tr('nage.libre')}</option>
      ${NAGE_LIST.map(k=>`<option value="${k}" ${ln.nage===k?'selected':''}>${NAGE_LABEL[k]}</option>`).join('')}
    </select>
    ${metric==='dist' ? `<div class="ln-sendoff" title="${tr('builder.sendoffHint')}">
      <span class="so-lbl">${tr('builder.sendoff')}</span>
      <input type="number" class="ex-n2" min="0" max="20" value="${(ln.sendoff&&ln.sendoff.m)||0}" data-f="sendoffm"><span>'</span>
      <input type="number" class="ex-n2" min="0" max="59" value="${(ln.sendoff&&ln.sendoff.s)||0}" data-f="sendoffs"><span>"</span>
    </div>` : ''}` : '';

  return `<div class="ln" data-lid="${ln.lid}" style="--lc:${T.c}">
    <span class="ln-grip">⠿</span>
    <select class="ln-type" data-f="type">${Object.entries(LINE_TYPES).map(([k,v])=>`<option value="${k}" ${k===ln.type?'selected':''}>${v.l}</option>`).join('')}</select>
    ${durField}
    <div class="ln-mid">
      ${swimExtra}
      <div class="ln-int">
        <div class="ln-mode">
          <button class="${ln.mode==='zone'?'on':''}" data-mode="zone">${tr('builder.zonePct')}</button>
          <button class="${ln.mode==='exact'?'on':''}" data-mode="exact">${tr('builder.exact')}</button>
        </div>
        ${intHTML}
      </div>
    </div>
    ${lnActionsHTML(ln, tr('builder.deleteLine'))}
  </div>`;
}

/* champs de saisie d'une cible exacte selon son kind */
function exactInputsHTML(ex){
  const kinds = exactKinds(builderState.disc);
  const sel = `<select class="ex-kind" data-x="kind">${kinds.map(([k,l])=>`<option value="${k}" ${k===ex.kind?'selected':''}>${l}</option>`).join('')}</select>`;
  let fields='';
  if(ex.kind==='power')   fields=`<input class="ex-n" type="number" min="0" max="600" value="${ex.w||0}" data-x="w"><span>W</span>`;
  else if(ex.kind==='speed') fields=`<input class="ex-n" type="number" min="0" max="60" step="0.1" value="${ex.kmh||0}" data-x="kmh"><span>km/h</span>`;
  else if(ex.kind==='cadence') fields=`<input class="ex-n" type="number" min="30" max="140" value="${ex.rpm||0}" data-x="rpm"><span>rpm</span>`;
  else if(ex.kind==='pace')  fields=`<input class="ex-n2" type="number" min="0" max="20" value="${ex.m||0}" data-x="m"><span>'</span><input class="ex-n2" type="number" min="0" max="59" value="${ex.s||0}" data-x="s"><span>"${builderState.disc==='swim'?'/100m':'/km'}</span>`;
  else if(ex.kind==='time100') fields=`<input class="ex-n2" type="number" min="0" max="20" value="${ex.m||0}" data-x="m"><span>'</span><input class="ex-n2" type="number" min="0" max="59" value="${ex.s||0}" data-x="s"><span>"/100m</span>`;
  else if(ex.kind==='time')  fields=`<input class="ex-n2" type="number" min="0" max="9" value="${ex.h||0}" data-x="h"><span>h</span><input class="ex-n2" type="number" min="0" max="59" value="${ex.m||0}" data-x="m"><span>'</span><input class="ex-n2" type="number" min="0" max="59" value="${ex.s||0}" data-x="s"><span>"</span>`;
  else if(ex.kind==='rpe')   fields=`<input class="ex-n" type="number" min="1" max="10" value="${ex.rpe||6}" data-x="rpe"><span>RPE</span>`;
  else if(ex.kind==='hr')    fields=`<input class="ex-n" type="number" min="40" max="230" value="${ex.lo||0}" data-x="lo"><span>–</span><input class="ex-n" type="number" min="40" max="230" value="${ex.hi||0}" data-x="hi"><span>bpm</span>`;
  const tolField = (ex.kind!=='rpe' && ex.kind!=='hr')
    ? `<span class="ex-tol">±<input class="ex-n2" type="number" min="0" max="120" value="${ex.tol||0}" data-x="tol"><small>${tolUnit(ex.kind)}</small></span>`
    : '';
  return `<div class="ex-row">${sel}<div class="ex-fields">${fields}</div>${tolField}<span class="ex-chip"><i class="ic ic-target"></i> ${exactToText(ex)}</span></div>`;
}

function wireBlocks(){
  const wrap=document.getElementById('bBlocks');
  wrap.querySelectorAll('.bk').forEach((bkEl,bi)=>{
    const blk=builderState.blocks[bi];
    // déplacement
    bkEl.querySelector('[data-mv="up"]').onclick=()=>{ if(bi>0){ [builderState.blocks[bi-1],builderState.blocks[bi]]=[builderState.blocks[bi],builderState.blocks[bi-1]]; renderBlocks(); } };
    bkEl.querySelector('[data-mv="down"]').onclick=()=>{ if(bi<builderState.blocks.length-1){ [builderState.blocks[bi+1],builderState.blocks[bi]]=[builderState.blocks[bi],builderState.blocks[bi+1]]; renderBlocks(); } };
    // séries + titre
    bkEl.querySelector('[data-f="series"]').oninput=e=>{ blk.series=Math.max(1,+e.target.value||1); updateBuilderSummary(); };
    bkEl.querySelector('[data-f="btitle"]').oninput=e=>{ blk.title=e.target.value; };
    // outils bloc
    bkEl.querySelector('[data-act="delblock"]').onclick=()=>{ if(builderState.blocks.length>1){ builderState.blocks=builderState.blocks.filter(x=>x.bid!==blk.bid); renderBlocks(); } };
    bkEl.querySelector('[data-act="dup"]').onclick=()=>{ const copy=JSON.parse(JSON.stringify(blk)); copy.bid='b'+(builderUid++); copy.lines.forEach(l=>l.lid='l'+(builderUid++)); builderState.blocks.splice(bi+1,0,copy); renderBlocks(); };
    // ajout de lignes (normal)
    bkEl.querySelectorAll('[data-add]').forEach(btn=> btn.onclick=()=>{ blk.lines.push(builderState.disc==='hyrox' ? hyroxRunLine(btn.dataset.add) : defaultLine(btn.dataset.add, builderState.disc)); renderBlocks(); });
    // ajout de stations Hyrox
    bkEl.querySelectorAll('[data-addstation]').forEach(btn=> btn.onclick=()=>{ blk.lines.push(hyroxLine(btn.dataset.addstation||undefined)); renderBlocks(); });
    // lignes
    bkEl.querySelectorAll('.ln').forEach(lnEl=>{
      const ln=blk.lines.find(x=>x.lid===lnEl.dataset.lid);
      lnEl.querySelector('[data-act="delline"]').onclick=()=>{ if(blk.lines.length>1){ blk.lines=blk.lines.filter(x=>x.lid!==ln.lid); renderBlocks(); } };
      // commentaire du coach : ouvre/ferme la note ; la saisie se lie à ln.note
      const cmt=lnEl.querySelector('[data-act="togglenote"]');
      if(cmt) cmt.onclick=()=>{
        const has=!!(ln.note && ln.note.trim());
        const open=(ln._noteOpen===undefined)?has:ln._noteOpen;
        ln._noteOpen=!open;   // montre/masque l'éditeur sans jamais effacer la note
        renderBlocks();
        if(ln._noteOpen){ const ta=document.querySelector(`.ln[data-lid="${ln.lid}"] [data-f="note"]`); if(ta){ ta.focus(); ta.setSelectionRange(ta.value.length,ta.value.length); } }
      };
      const nta=lnEl.querySelector('[data-f="note"]');
      if(nta) nta.addEventListener('input', ()=>{ ln.note=nta.value; });
      // bascule temps ⇄ distance (temps ⇄ répétitions en renfo)
      const msw=lnEl.querySelector('[data-act="metricswitch"]');
      if(msw) msw.onclick=()=>{
        ln.metric = (builderState.disc==='strength')
          ? ((ln.metric==='reps')?'time':'reps')
          : ((ln.metric==='dist')?'time':'dist');
        ln._metricTouched=true; renderBlocks();
      };
      // champs Hyrox (station / cible / poids)
      lnEl.querySelectorAll('[data-hx]').forEach(inp=>{
        const f=inp.dataset.hx;
        const ev=(inp.tagName==='SELECT')?'change':'input';
        inp.addEventListener(ev,()=>{
          if(f==='station'){ ln.station=inp.value; const st=hyroxStation(inp.value); ln.target=st.def; ln.weight=st.weighted?st.wDef:0; renderBlocks(); }
          else if(f==='target'){ ln.target=+inp.value||0; updateBuilderSummary(); }
          else if(f==='weight'){ ln.weight=parseFloat(inp.value)||0; }
        });
      });
      // bascule Zone% / Exact
      lnEl.querySelectorAll('[data-mode]').forEach(btn=>{
        btn.onclick=()=>{
          ln.mode=btn.dataset.mode;
          if(ln.mode==='exact'){
            // (ré)initialise si la cible n'est pas valide pour ce sport
            const validKinds = exactKinds(lineDisc(ln)).map(k=>k[0]);
            if(!ln.exact || !validKinds.includes(ln.exact.kind)) ln.exact=exactDefault(lineDisc(ln));
          }
          renderBlocks();
        };
      });
      // champs zone (select/range)
      lnEl.querySelectorAll('[data-f]').forEach(inp=>{
        const f=inp.dataset.f;
        const ev = (inp.tagName==='SELECT')?'change':'input';
        inp.addEventListener(ev,()=>{
          if(f==='type'){ ln.type=inp.value; renderBlocks(); }
          else if(f==='exercise'){ ln.exercise=inp.value; const th=inp.parentNode&&inp.parentNode.querySelector('.ln-exthumb'); if(th&&window.SilExo) th.innerHTML=SilExo.thumb(inp.value); }
          else if(f==='reps'){ ln.reps=Math.max(1,+inp.value||1); updateBuilderSummary(); }
          else if(f==='weight'){ ln.weight=parseFloat(inp.value)||0; }
          else if(f==='rpe'){ ln.rpe=Math.max(1,Math.min(10,+inp.value||1)); updateBuilderSummary(); }
          else if(f==='model'){ ln.model=inp.value; renderBlocks(); }
          else if(f==='pct'){
            // maj EN PLACE pendant le drag — re-render seulement au relâchement,
            // sinon le slider est détruit sous le doigt et le réglage fin est impossible
            ln.pct=+inp.value; ln.rpe=rpeFromPct(ln.pct, ln.model);
            const nn=lnEl.querySelector('[data-f="pctn"]'); if(nn && document.activeElement!==nn) nn.value=ln.pct;
            const bub=lnEl.querySelector('[data-bubble]');
            if(bub){
              const frac=Math.max(0,Math.min(1,(ln.pct-40)/(130-40)));
              bub.style.left=(frac*100).toFixed(1)+'%';
              bub.textContent=pctRangeText(ln.pct,ln.pctTol)+'% · '+dispoSafe(zoneForPct(ln.model, ln.pct)||'—');
            }
            updateBuilderSummary();
          }
          else if(f==='pctn'){
            ln.pct=Math.max(40,Math.min(130,+inp.value||40)); ln.rpe=rpeFromPct(ln.pct, ln.model);
            const rg=lnEl.querySelector('[data-f="pct"]'); if(rg) rg.value=ln.pct;
            updateBuilderSummary();
          }
          else if(f==='pcttol'){
            // re-render complet : la tolérance change le texte des puces de
            // cible (targets), pas seulement la bulle — pas de maj "en place"
            // possible comme pour le slider pct (cf. commentaire ci-dessus).
            ln.pctTol=Math.max(0,Math.min(30,+inp.value||0));
            renderBlocks();
          }
          else if(f==='durh'){ ln.dur.h=Math.max(0,+inp.value||0); updateBuilderSummary(); }
          else if(f==='durm'){ ln.dur.m=Math.max(0,Math.min(999,+inp.value||0)); updateBuilderSummary(); }
          else if(f==='durs'){ ln.dur.s=Math.max(0,Math.min(999,+inp.value||0)); updateBuilderSummary(); }
          else if(f==='dist'){ ln.dist=+inp.value||0; updateBuilderSummary(); }
          else if(f==='nage'){ ln.nage=inp.value||null; }
          else if(f==='sendoffm'){ if(!ln.sendoff) ln.sendoff={m:0,s:0}; ln.sendoff.m=+inp.value||0; }
          else if(f==='sendoffs'){ if(!ln.sendoff) ln.sendoff={m:0,s:0}; ln.sendoff.s=+inp.value||0; }
          else if(f==='zonesel'){
            const v=inp.value;
            if(v && v[0]==='c'){   // zone perso : change la référence + place le %
              const cz=customZones()[+v.slice(1)];
              if(cz){ ln.model=cz.ref; const mid=Math.round((cz.lo+cz.hi)/2); ln.pct=Math.max(40,Math.min(130,mid)); ln.rpe=rpeFromPct(ln.pct, ln.model); renderBlocks(); }
            } else {
              const zList=zonesFor(ln.model); const z=zList[+v];
              if(z){ const mid=Math.round((z[1]+z[2])/2); ln.pct=Math.max(40,Math.min(130,mid)); ln.rpe=rpeFromPct(ln.pct, ln.model); renderBlocks(); }
            }
          }
        });
        if(f==='pct'||f==='pctn') inp.addEventListener('change', ()=> renderBlocks());
      });
      // champs valeur exacte
      lnEl.querySelectorAll('[data-x]').forEach(inp=>{
        const x=inp.dataset.x;
        const ev=(inp.tagName==='SELECT')?'change':'input';
        inp.addEventListener(ev,()=>{
          if(x==='kind'){ // changer de type de cible exacte → réinitialise proprement
            const k=inp.value;
            ln.exact = resetExact(k);
            renderBlocks();
          } else {
            ln.exact[x] = (x==='kmh' || (x==='tol' && ln.exact.kind==='speed'))? (parseFloat(inp.value)||0) : (+inp.value||0);
            // met à jour juste le chip sans tout re-render (garde le focus)
            const chip=lnEl.querySelector('.ex-chip');
            if(chip) chip.textContent=exactToText(ln.exact);
            updateBuilderSummary();
          }
        });
      });
    });
  });
}
function resetExact(kind){
  switch(kind){
    case 'power': return {kind, w:250, tol:10};
    case 'speed': return {kind, kmh:18, tol:0.5};
    case 'cadence': return {kind, rpm:90, tol:5};
    case 'pace': return {kind, m:4, s:30, tol:5};
    case 'time100': return {kind, m:1, s:30, tol:3};
    case 'time': return {kind, h:0, m:30, s:0, tol:0};
    case 'rpe': return {kind, rpe:6, tol:0};
    case 'hr': return {kind, lo:120, hi:150, tol:0};
    default: return {kind, w:250, tol:10};
  }
}

function zoneForPct(modelKey, pct){
  const m = INTENSITY_MODELS[modelKey]; if(!m) return '';
  const zones = zonesFor(modelKey);   // perso athlète si défini, sinon défaut
  for(const z of zones){ const [name,a,bnd]=z; const lo=Math.min(a,bnd),hi=Math.max(a,bnd); if(pct>=lo&&pct<=hi) return name; }
  return pct>110?'au-dessus':'';
}
function lineMinutes(ln){
  if(ln.type==='station') return stationMinutes(ln);
  if(ln.metric==='reps') return Math.max(0.2, (ln.reps||0)*3/60); // ~3s/rep, hors repos (ligne dédiée)
  // ligne en distance : on estime la durée à partir de l'allure/vitesse cible
  if(ln.metric==='dist'){
    const m = ln.dist||0;
    let kmh = estimateLineSpeed(ln);      // km/h estimée
    if(!kmh || kmh<=0) kmh = 10;
    return (m/1000) / kmh * 60;            // minutes
  }
  return (ln.dur.h||0)*60 + (ln.dur.m||0) + (ln.dur.s||0)/60;
}
/* vitesse estimée (km/h) d'une ligne, pour convertir distance → durée */
function estimateLineSpeed(ln){
  const disc=lineDisc(ln);
  if(ln.mode==='exact' && ln.exact){
    const ex=ln.exact;
    if(ex.kind==='speed') return ex.kmh||0;
    if(ex.kind==='pace'){ const sPerKm=(ex.m||0)*60+(ex.s||0); return sPerKm? 3600/sPerKm : 0; }
    if(ex.kind==='time100'){ const s=(ex.m||0)*60+(ex.s||0); return s? (0.1/(s/3600)) : 0; } // /100m → km/h
    if(ex.kind==='power') return disc==='bike' && ATHLETE_REF.vma ? 30 : 28; // approx vélo
  }
  // mode zone : on déduit de la référence VMA/CV et du %
  if(disc==='swim'){ const sPer100 = (ATHLETE_REF.css||110) * ((ln.pct||105)/100); return 0.1/(sPer100/3600); } // CSS, pas la CV course (03/11/2026)
  if(disc==='run'){ return (ATHLETE_REF.vma||16)*(ln.pct/100); }
  if(disc==='bike'){ return 36*Math.cbrt((ln.pct||70)/100); } // racine cubique (03/11/2026)
  return 12*(ln.pct/100);
}
/* Charge (TSS) d'une ligne, 13/11/2026 : intensité rapportée au SEUIL de l'athlète (allure seuil,
   sinon 87 % de la VMA ; FTP ; FC de réserve), même calcul que le serveur (_shared/intensity.ts
   lineIF / sessionLoad). Avant, le % de VMA ou de FC max était pris comme un % du seuil. */
function lineIF(ln, disc){
  const R=(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF)||{};
  const vma=+R.vma||0, seuil=+R.seuilRun||0, ftp=+R.ftp||0, pma=+R.pma||0, fcmax=+R.fcMax||0;
  const thr = seuil ? 3600/seuil : vma ? vma*0.87 : 0;
  const hrIF = bpm => { if(!fcmax) return null; const p=fcPctOf(bpm, fcmax); return (fcRestOk(fcmax) ? p : (p-30)/0.7)/88; };
  const DEF={warmup:0.65, cooldown:0.62, recov:0.6, contre:0.7, educatif:0.7, exo:0.85};
  let v=null;
  if(ln.type==='station') v=0.95;   // station Hyrox : effort proche du seuil
  else if(ln.metric==='reps') v=Math.min(1.4,(ln.rpe||7)*0.12);
  else if(ln.mode==='exact' && ln.exact){
    const e=ln.exact;
    if(e.kind==='pace'){ const sec=(e.m||0)*60+(e.s||0); if(sec&&thr) v=(3600/sec)/thr; }
    else if(e.kind==='speed'){ if(thr&&disc==='run') v=(+e.kmh)/thr; }
    else if(e.kind==='power'){ if(ftp) v=(+e.w)/ftp; }
    else if(e.kind==='hr') v=hrIF(((+e.lo||0)+(+e.hi||+e.lo||0))/2);
    else if(e.kind==='rpe') v=0.2+(e.rpe||6)*0.1;
  } else if(ln.mode==='zone' && +ln.pct>0){
    const p=+ln.pct;
    if(ln.model==='vma') v = vma&&thr ? (vma*p/100)/thr : p/87;
    else if(ln.model==='seuilRun'||ln.model==='css') v=100/p;
    else if(ln.model==='cv'||ln.model==='cpBike'||ln.model==='ftp') v=p/100;
    else if(ln.model==='pma') v = ftp&&pma ? (p*pma/100)/ftp : p/75;
    else if(ln.model==='fc') v = fcmax ? hrIF(fcAt(p, fcmax)) : p/90;
  }
  if(v==null||!isFinite(v)) v=DEF[ln.type]??0.75;
  return Math.max(0.4, Math.min(1.4, v*(disc==='swim'?0.95:1)));
}
function estimateLineTss(ln, disc){
  const f=lineIF(ln, disc);
  return lineMinutes(ln)/60*f*f*100;
}
function builderTotals(){
  let min=0, tss=0;
  builderState.blocks.forEach(blk=>{
    const blkMin=blk.lines.reduce((a,l)=>a+lineMinutes(l),0);
    const blkTss=blk.lines.reduce((a,l)=>a+estimateLineTss(l,lineDisc(l)),0);
    min+=blkMin*blk.series; tss+=blkTss*blk.series;
  });
  return {min:Math.round(min), tss:Math.round(tss)};
}
function updateBuilderSummary(){
  const {min,tss}=builderTotals();
  // Profil muscu (30/10/2026) : force / hypertrophie / endurance, groupes
  // musculaires, tonnage — sillance-strength.js, règles de code.
  const sumEl=document.getElementById('bSummary');
  let stp=document.getElementById('bStrengthProfile');
  if(builderState.disc==='strength' && window.SilStrength && sumEl){
    // sous les blocs, dans la zone qui défile (pas dans le pied fixe de la fenêtre)
    const host=document.getElementById('bBlocks')?.parentElement;
    if(!stp && host){ stp=document.createElement('div'); stp.id='bStrengthProfile'; stp.style.marginTop='12px'; host.appendChild(stp); }
    if(stp){ stp.hidden=false; stp.innerHTML=SilStrength.renderPlan(builderState.blocks); }
  } else if(stp) stp.hidden=true;
  const nbBlocks=builderState.blocks.length;
  const nbLines=builderState.blocks.reduce((a,b)=>a+b.lines.length*b.series,0);
  document.getElementById('bSummary').innerHTML=tr('builder.summary', {dur:fmtDur(min), tss, nbBlocks:tr(nbBlocks>1?'builder.nBlocksPlural':'builder.nBlocksSingular', {n:nbBlocks}), nLines:nbLines});
}

function builderToText(){
  return builderState.blocks.map(blk=>{
    const head = (blk.series>1?`${blk.series}× `:'') + (blk.title?dispoSafe(blk.title)+' : ':'');
    const lines = blk.lines.map(ln=>{
      if(ln.type==='station'){
        const st=hyroxStation(ln.station)||HYROX_STATIONS[0];
        const tgt = st.unit==='m' ? `${ln.target} m` : `${ln.target} reps`;
        const w = (st.weighted && ln.weight) ? ` @ ${ln.weight} kg` : '';
        return `${st.name} · ${tgt}${w}`;
      }
      if(builderState.disc==='strength' && ln.metric==='reps'){
        const T=LINE_TYPES[ln.type];
        const ex = ln.exercise ? `${dispoSafe(ln.exercise)} · ` : '';
        const w = ln.weight ? ` @ ${ln.weight} kg` : '';
        return `${T.l} ${ex}${ln.reps} reps${w} → RPE ${ln.rpe}`;
      }
      const T=LINE_TYPES[ln.type];
      const tgts = (ln.mode==='exact')
        ? exactToText(ln.exact)
        : builderState.activeRefs.map(r=> r==='rpe'?`RPE ${ln.rpe}`:computeTargetRange(r,ln.pct,ln.pctTol)).filter(Boolean).join(' · ');
      const amount = (ln.metric==='dist') ? `${ln.dist} m` : fmtLineDur(ln.dur);
      const nage = (ln.nage && NAGE_LABEL[ln.nage]) ? ` ${NAGE_LABEL[ln.nage]}` : '';
      const dep = (ln.sendoff && (ln.sendoff.m||ln.sendoff.s)) ? ` (${tr('builder.sendoff')} ${fmtMS(ln.sendoff)})` : '';
      return `${T.l}${nage} ${amount}${dep} → ${tgts}`;
    }).join(builderState.disc==='hyrox' ? ' + ' : ' + ');
    return head + lines;
  }).join('\n');
}
function builderToSession(){
  const {min,tss}=builderTotals();
  // zone de la séance = la plus haute atteinte par un intervalle "exo"
  // (des intervalles Z5 dans la séance → séance classée Z5)
  let zMax=0;
  builderState.blocks.forEach(blk=>blk.lines.forEach(ln=>{
    if(ln.type==='exo') zMax=Math.max(zMax, zoneFromPct(profLinePct(ln)));
    else if(ln.type==='station') zMax=Math.max(zMax, 4);
  }));
  const domZone = zMax ? 'Z'+zMax : 'Z2';
  // nutrition : valeurs saisies par le coach (ou auto si laissé vide)
  // Échappés à la saisie (audit sécurité 04/08/2026, même raison que les
  // groupes club) : titre + consignes nutrition s'affichent ensuite via
  // innerHTML sans ré-échapper, et la nutrition est explicitement montrée à
  // l'ATHLÈTE (fiche séance) — pas juste le coach qui l'a tapée.
  const pre=dispoSafe(document.getElementById('bNutriPre').value.trim());
  const during=dispoSafe(document.getElementById('bNutriDuring').value.trim());
  const post=dispoSafe(document.getElementById('bNutriPost').value.trim());
  const s={
    disc: builderState.disc,
    title: dispoSafe(builderState.title || document.getElementById('bTitle').value || tr('builder.customSession')),
    dur: min, tss, zone: domZone,
    desc: builderToText(),
    objectif: builderState.objectif ? {type:builderState.objectif.split('|')[0], zone:builderState.objectif.split('|')[1]} : null,
    blocksV2: JSON.parse(JSON.stringify(builderState)),
    done:false, id:'s'+(uid++)
  };
  s.nutrition = (pre||post||during) ? {pre, post, during, key: detectNutriKey(s)} : null;   // null = consigne effacée (0097)
  if(builderState.disc==='run') s.shoeId = builderState.shoeId || null;
  if(builderState.gear && builderState.gear.length) s.gear = builderState.gear.slice();
  return s;
}
/* détecte le macro-clé pour la notif, à partir du contenu nutrition saisi */
function detectNutriKey(s){
  const txt=((s.nutrition?.during||'')+' '+(s.nutrition?.post||'')+' '+(s.title||'')).toLowerCase();
  if(/glucide|sucre|gel|barre/.test(txt)) return 'glucides';
  if(/prot[eé]ine/.test(txt)) return 'protéines';
  // sinon, on retombe sur l'auto
  return nutritionAuto({...s, nutrition:null}).key;
}

/* remplit les champs nutrition de l'éditeur (auto-suggestion) */
function initBuilderNutrition(existing){
  const pre=document.getElementById('bNutriPre'), during=document.getElementById('bNutriDuring'), post=document.getElementById('bNutriPost');
  const auto=document.getElementById('bNutriAuto');
  const fillAuto=()=>{
    // construit une séance provisoire pour calculer la suggestion
    const tmp={disc:builderState.disc, title:builderState.title, dur:builderTotals().min, zone:'Z3'};
    const n=nutritionAuto(tmp);
    if(window.PF?.user){ pre.placeholder=tr('builder.nutriPhPre'); post.placeholder=tr('builder.nutriPhPost'); if(typeof during!=='undefined'&&during) during.placeholder=tr('builder.nutriPhDuring');
      auto.textContent=tr('builder.nutriNoAuto'); paintNutriAi(); return; }
    pre.placeholder=n.pre; during.placeholder=n.during; post.placeholder=n.post;
    auto.textContent=tr('builder.autoSuggestion', {key:n.key});
  };
  if(existing && existing.nutrition){ pre.value=existing.nutrition.pre||''; during.value=existing.nutrition.during||''; post.value=existing.nutrition.post||''; }
  else { pre.value=''; during.value=''; post.value=''; }
  fillAuto();
  document.getElementById('bNutriReset').onclick=()=>{ pre.value=''; during.value=''; post.value=''; fillAuto(); };
  // recalcul de la suggestion quand le sport change
  builderState._refreshNutri = fillAuto;
}
/* Bouton « Proposer avec l'assistant IA » (option Assistant IA, 12/11/2026) : Grok rédige avant / pendant /
   après à partir de la séance en cours d'édition ; le coach relit et modifie avant d'enregistrer. */
function paintNutriAi(){
  const head=document.getElementById('bNutriAuto'); if(!head) return;
  let b=document.getElementById('bNutriAi');
  if(!window.PF?.user || mode!=='coach'){ if(b) b.remove(); return; }
  if(!b){ b=document.createElement('button'); b.type='button'; b.id='bNutriAi'; b.className='b-nutri-reset'; head.parentNode.parentNode.insertBefore(b, head.parentNode.nextSibling); }
  const ok=window.__pf_aiAddon===true;
  b.innerHTML=ok?`<i class="ic ic-sparkles"></i> ${tr('builder.nutriAi')}`:`<i class="ic ic-lock"></i> ${tr('builder.nutriAiLocked')}`;
  b.onclick=async()=>{
    if(!ok){ toast(tr('builder.nutriAiLockedToast')); return; }
    if(!PF.nutritionAdvice){ toast(tr('builder.nutriAiError')); return; }
    b.disabled=true; const old=b.innerHTML; b.textContent=tr('builder.nutriAiLoading');
    try{
      const blocks=JSON.parse(JSON.stringify(builderState.blocks||[]));
      const r=await PF.nutritionAdvice({ session:{ disc:builderState.disc, title:builderState.title||document.getElementById('bTitle').value, dur:builderTotals().min, zone:null, blocks }, athlete_id: (typeof currentAthleteId!=='undefined'?currentAthleteId:null) });
      if(r.error){ toast(r.message||tr(r.error==='not_configured'?'builder.nutriAiNotConfigured':r.error==='athlete_refused'?'builder.nutriAiRefused':'builder.nutriAiError'),'error'); }
      else { const set=(id,v)=>{ const e=document.getElementById(id); if(e&&v) e.value=v; }; set('bNutriPre',r.pre); set('bNutriDuring',r.during); set('bNutriPost',r.post); toast(tr('builder.nutriAiDone')); }
    }catch(e){ toast(tr('builder.nutriAiError'),'error'); }
    b.disabled=false; b.innerHTML=old;
  };
}

// — branchements UI —
document.getElementById('builderClose').addEventListener('click', closeBuilder);
document.getElementById('builderOverlay').addEventListener('click', e=>{ if(e.target.id==='builderOverlay') closeBuilder(); });
document.getElementById('bTitle').addEventListener('input', e=>{ builderState.title=e.target.value; });
document.getElementById('bObjectif').addEventListener('change', e=>{ builderState.objectif=e.target.value; });
document.getElementById('bDiscPick').addEventListener('change', e=>{
    builderState.disc=e.target.value;
    builderState.activeRefs=defaultActiveRefs(builderState.disc);
    toggleShorthandPanel();
    renderShoePick();
    renderGearPick();
    if(builderState.disc==='hyrox'){
      // 30/11/2026 : les lignes de course restent (une séance Hyrox mélange
      // course et stations) ; seules les lignes de muscu deviennent des stations.
      builderState.blocks.forEach(blk=>{
        blk.lines = blk.lines.map((ln,i)=> (ln.type==='station' || ln.metric!=='reps') ? ln : hyroxLine(HYROX_STATIONS[i%HYROX_STATIONS.length].key));
        blk.lines.forEach(ln=>{
          if(ln.type==='station') return;
          if(!refsForDisc('run').includes(ln.model)) ln.model='vma';
          const validKinds = exactKinds('run').map(k=>k[0]);
          if(ln.exact && !validKinds.includes(ln.exact.kind)) ln.exact=exactDefault('run');
        });
      });
    } else {
      // sport classique : reconvertit les stations en exercices + ajuste références et métrique
      const def={bike:'ftp',run:'vma',swim:'css',strength:'fc'}[builderState.disc]||'fc';
      builderState.blocks.forEach(blk=>{
        blk.lines = blk.lines.map(ln=> ln.type==='station' ? defaultLine('exo', builderState.disc) : ln);
        blk.lines.forEach(ln=>{
          if(!refsForDisc(builderState.disc).includes(ln.model)) ln.model=def;
          const validKinds = exactKinds(builderState.disc).map(k=>k[0]);
          if(ln.exact && !validKinds.includes(ln.exact.kind)) ln.exact=exactDefault(builderState.disc);
          // métrique par défaut selon le sport (sauf si modifiée manuellement).
          // Si le sport bascule et fait changer la métrique elle-même (ex. vélo
          // en temps → natation en distance), la distance héritée de l'AUTRE
          // sport (1000m) n'a pas de sens en natation (100m) et vice-versa —
          // on la réinitialise dans ce cas précis, jamais si l'utilisateur a
          // déjà construit la ligne dans la bonne métrique.
          if(!ln._metricTouched){
            const wasDist = ln.metric==='dist';
            ln.metric = (builderState.disc==='swim') ? 'dist'
              : (builderState.disc==='strength' && (ln.type==='exo'||ln.type==='contre')) ? 'reps' : 'time';
            if(!wasDist) ln.dist = (builderState.disc==='swim') ? 100 : 1000;
          }
          if(ln.dist===undefined) ln.dist = (builderState.disc==='swim') ? 100 : 1000;
          if(ln.metric==='reps'){
            if(ln.reps===undefined) ln.reps=8;
            if(ln.weight===undefined) ln.weight=20;
            if(ln.exercise===undefined) ln.exercise='';
          }
        });
      });
    }
    renderRefs(); renderBlocks();
    if(builderState._refreshNutri) builderState._refreshNutri();
});
document.getElementById('bAddBlock').addEventListener('click', ()=>{ builderState.blocks.push(defaultBlockNew(builderState.disc)); renderBlocks(); });
document.getElementById('bRecurOn').addEventListener('change', e=>{
  const wrap=document.getElementById('bRecurUntilWrap');
  if(wrap) wrap.style.display = e.target.checked ? 'flex' : 'none';
  if(e.target.checked){
    const inp=document.getElementById('bRecurUntil');
    const startKey = builderState.targetDate || iso(mondayOf(weekOffset));
    if(inp){
      inp.min = startKey;
      if(!inp.value || inp.value<=startKey) inp.value = iso(addDays(new Date(startKey+'T00:00:00'), 7*8));
    }
  }
});
// Rangée en bibliothèque : utilisée par le bouton dédié (bSaveLib) ET par la
// case "Aussi en bibliothèque" du bouton bSaveGroup — même logique, pas de
// fermeture/toast ici, c'est l'appelant qui gère (il peut enchaîner d'autres
// actions, ex. ouvrir l'attribution par groupe juste après).
function saveSessionToLibrary(s){
  const t={id:'tpl'+(builderUid++), disc:s.disc, title:s.title, dur:s.dur, tss:s.tss, zone:s.zone, desc:s.desc, blocksV2:s.blocksV2};
  TEMPLATES.push(t);
  if(window.PF?.user){
    PF.saveTemplate({ disc:s.disc, title:s.title, dur:s.dur, dist:s.dist||0, tss:s.tss,
      zone:s.zone, activeRefs:builderState.activeRefs, blocks:(s.blocksV2&&s.blocksV2.blocks)||builderState.blocks })
      // id de la base : c'est lui que les cycles retiennent (sinon référence
      // perdue au rechargement)
      .then(row=>{ if(row && row.id){ const old=t.id; t.id=row.id; t.mine=true;
        // …et on RÉENREGISTRE les cycles touchés : avant (bug de persistance
        // des cycles, corrigé 05/11/2026), seul l'état en mémoire changeait ;
        // la base gardait l'id temporaire « tplN » et la séance disparaissait
        // du cycle au rechargement.
        CYCLES.forEach(c=>{ let hit=false;
          Object.values(c.plan).forEach(a=>a.forEach((x,i)=>{ if(x===old){ a[i]=row.id; hit=true; } }));
          if(hit && PF.saveCycle && /^[0-9a-f-]{36}$/i.test(c.id||'')) PF.saveCycle(c).catch(e=>console.warn('[PF] saveCycle (remap) :', e));
        }); } })
      .catch(e=>{ console.warn('[PF] saveTemplate échoué :', e); toast(tr('toast.libSaveFailed'), 'error'); });
  }
  if(mode==='coach') renderSidebar();
}
document.getElementById('bSaveLib').addEventListener('click', ()=>{
  saveSessionToLibrary(builderToSession());
  closeBuilder();
  toast(tr('toast.seanceRangeeEnBibliotheque'));
});
document.getElementById('bSaveGroup').addEventListener('click', ()=>{
  const s=builderToSession();
  if(document.getElementById('bAlsoLib')?.checked) saveSessionToLibrary(s);
  closeBuilder();
  openAssign('session', s);
});
document.getElementById('bShorthandGo').addEventListener('click', ()=>{
  const input=document.getElementById('bShorthandInput');
  const warn=document.getElementById('bShorthandWarn');
  const {blocks, unparsed} = parseShorthand(input.value, builderState.disc);
  if(blocks.length){
    builderState.blocks = blocks;
    renderBlocks();
    // matériel cité dans la notation → « Matériel demandé »
    const found = blocks.flatMap(b=>b.lines.flatMap(l=>l.gear||[]));
    if(found.length){ builderState.gear = [...new Set([...(builderState.gear||[]), ...found])]; renderGearPick(); }
  }
  if(unparsed.length){
    warn.style.display='';
    warn.textContent = tr('builder.shorthandUnparsed', {list: unparsed.join(' · ')});
  } else if(!blocks.length){
    warn.style.display='';
    warn.textContent = (builderState.disc==='strength' && window.SilExo) ? SilExo.t('nothing') : tr(builderState.disc==='swim' ? 'builder.shorthandNothing' : 'builder.shorthandNothingRunBike');
  } else {
    warn.style.display='none';
  }
});

/* ===========================================================================
 *  TEXTE PRÉDICTIF — encart "écris ta séance" (natation, course, vélo).
 *  Suggère, pendant la frappe, les mots-clés que le parseur du sport actif
 *  reconnaît réellement (mêmes dictionnaires que parseSwimShorthandSegment /
 *  parseRunBikeShorthandSegment — jamais un mot inventé qui ne matcherait
 *  rien une fois validé). N'affiche des suggestions qu'une fois une
 *  distance/durée posée dans le segment en cours (avant ça, un mot-clé seul
 *  n'a rien à quoi se rattacher). Clic sur une puce = insertion en fin de
 *  segment, sans toucher au reste du texte.
 * ========================================================================= */
const SWIM_SUGGEST_TOKENS = [
  ['échauffement','échauffement'], ['éducatif','éducatif'], ['contre-effort','contre-effort'],
  ['récupération','récupération'], ['retour au calme','retour au calme'],
  ['seuil','seuil'], ['endurance','endurance'], ['soutenu','soutenu'],
  ['vma','VMA/sprint'], ['allure course','allure course'],
  ['crawl','crawl'], ['dos','dos'], ['brasse','brasse'], ['papillon','papillon'], ['4 nages','4 nages'],
  ['repos 20','repos 20s'], ["départ 1'30","départ 1'30"],
];
const RUNBIKE_SUGGEST_TOKENS = [
  ['échauffement','échauffement'], ['footing','footing'], ['récupération','récupération'],
  ['retour au calme','retour au calme'], ['éducatifs','éducatifs'],
  ['seuil','seuil'], ['tempo','tempo'], ['endurance','endurance'],
  ['vo2max','VO2max'], ['sprint','sprint'], ['lent','lent'],
  ["r2'","repos 2'"], ['repos 90',"repos 90s"],
];
// Grammaire "une distance/durée en tête de segment" commune aux suggestions
// course/vélo (distance km/m OU durée 1h30/40'/40min), séparée de la
// grammaire natation (distance en m uniquement) utilisée plus haut.
const RUNBIKE_UNIT_RE = /^(\d+\s*[x×]\s*)?(\d+\s*h\s*\d{0,2}\b|\d+(?:[.,]\d+)?\s*km\b|\d+\s*m\b(?!in)|\d+\s*(?:'|min(?:ute)?s?\b))/i;
function swimShorthandSegmentBounds(ta){
  const v = ta.value, pos = ta.selectionStart;
  let start = 0;
  for(let i=pos-1;i>=0;i--){ const c=v[i]; if(c==='\n'||c==='+'||c===','){ start=i+1; break; } }
  let end = v.length;
  for(let i=pos;i<v.length;i++){ const c=v[i]; if(c==='\n'||c==='+'||c===','){ end=i; break; } }
  return {start, end, text: v.slice(start, end)};
}
function renderShorthandSuggest(){
  const ta=document.getElementById('bShorthandInput');
  const box=document.getElementById('bShorthandSuggest');
  if(!ta || !box) return;
  if(builderState.disc==='strength'){ box.style.display='none'; box.innerHTML=''; return; }
  const isSwim = builderState.disc==='swim';
  const seg = swimShorthandSegmentBounds(ta).text.trim();
  const unitRe = isSwim ? /^\d+\s*([x×]\s*\d+)?\s*m\b/i : RUNBIKE_UNIT_RE;
  if(!seg || !unitRe.test(seg)){ box.style.display='none'; box.innerHTML=''; return; }
  // isFirst approximatif (true) : simple aperçu du segment en cours de frappe,
  // la vraie position dans le texte n'est tranchée qu'au clic sur "Générer".
  const parsed = isSwim ? parseSwimShorthandSegment(seg) : parseRunBikeShorthandSegment(seg, true);
  const tokens = isSwim ? SWIM_SUGGEST_TOKENS : RUNBIKE_SUGGEST_TOKENS;
  const chips = tokens.map(([ins,lbl])=>`<span class="bss-chip" data-ins="${dispoSafe(ins)}">+ ${dispoSafe(lbl)}</span>`).join('');
  box.style.display='flex';
  if(parsed && !parsed.unparsed){
    const bits=[tr('lineType.'+parsed.type)||parsed.type];
    if(isSwim){ if(parsed.nage) bits.push(parsed.nage); bits.push(parsed.pct+'%'); }
    else bits.push('Z'+parsed.zone);
    box.innerHTML = `<span class="bss-chip bss-ok">✓ ${dispoSafe(bits.join(' · '))}</span>${chips}`;
  } else {
    box.innerHTML = chips;
  }
  box.querySelectorAll('[data-ins]').forEach(chip=>{
    chip.onclick=()=>{
      const {end, text:segNow} = swimShorthandSegmentBounds(ta);
      const needsSpace = segNow.length>0 && !/\s$/.test(segNow);
      ta.setRangeText((needsSpace?' ':'')+chip.dataset.ins, end, end, 'end');
      ta.focus();
      renderShorthandSuggest();
    };
  });
}
(function(){
  const ta=document.getElementById('bShorthandInput');
  if(!ta) return;
  ['input','click','keyup'].forEach(ev=> ta.addEventListener(ev, renderShorthandSuggest));
})();

document.getElementById('bSaveCal').addEventListener('click', ()=>{
  if(builderState.creneauId){ saveCreneauSessionTemplate(builderState.creneauId); return; }
  const s=builderToSession();
  // Sans jour choisi (bouton générique « Créer une séance ») : aujourd'hui
  // si la semaine affichée est la semaine en cours, sinon son lundi. Avant :
  // toujours le lundi, donc souvent un jour déjà passé (constaté 27/10/2026 :
  // séance posée mardi sur le lundi de la veille, invisible pour l'athlète).
  const key=builderState.targetDate || (weekOffset===0 ? iso(new Date()) : iso(mondayOf(weekOffset)));
  if(builderEditing){
    // Édition d'une séance déjà planifiée : remplace en place plutôt que
    // d'empiler un doublon. La date ne bouge pas (le builder ne l'affiche pas
    // en édition) — seul le contenu (titre/sport/blocs/nutrition) change.
    const { id, dateKey } = builderEditing;
    s.id = id;
    const list = planning[dateKey] || [];
    const i = list.findIndex(x=>x.id===id);
    if(i>-1) list[i] = s; else list.push(s);
    if(window.PF?.user){
      PF.updateScheduled(id, { disc:s.disc, title:s.title, dur:s.dur,
        dist:s.dist||0, tss:s.tss, zone:s.zone, blocks:(s.blocksV2&&s.blocksV2.blocks)||[], shoeId:s.shoeId, gear:s.gear })
        .catch(e=> scheduleFailed(e));
    }
    builderEditing = null;
    closeBuilder(); render();
    toast('Séance modifiée');
    return;
  }
  // Récurrence hebdomadaire (même jour de semaine) : génère une séance
  // indépendante par occurrence — chacune garde son propre done/rpe/id,
  // comme une séance posée à la main chaque semaine. Plafonné à 1 an pour
  // ne jamais créer un nombre de lignes incontrôlé sur une date erronée.
  const recurOn = document.getElementById('bRecurOn')?.checked;
  const recurUntilVal = document.getElementById('bRecurUntil')?.value;
  const dateKeys = [key];
  if(recurOn && recurUntilVal && recurUntilVal>key){
    const end = new Date(recurUntilVal+'T00:00:00');
    let d = new Date(key+'T00:00:00');
    const MAX_OCC = 52;
    while(dateKeys.length<MAX_OCC){
      d = addDays(d,7);
      if(d>end) break;
      dateKeys.push(iso(d));
    }
  }
  dateKeys.forEach(k=>{
    const occ = (k===key) ? s : { ...JSON.parse(JSON.stringify(s)), id:'s'+(uid++) };
    (planning[k] ||= []).push(occ);
    // Persistance backend (si connecté) — récupère l'id DB pour les futurs done/rpe.
    if(window.PF?.user){
      PF.scheduleSession(currentAthleteId || PF.user.id, k, { disc:occ.disc, title:occ.title, dur:occ.dur,
        dist:occ.dist||0, tss:occ.tss, zone:occ.zone, blocks:(occ.blocksV2&&occ.blocksV2.blocks)||[], shoeId:occ.shoeId, gear:occ.gear })
        .then(saved=>{ if(saved){ occ.id = saved.id; if(!sgHas('session')){ sgMark('session'); if(mode==='coach') renderSidebar(); } } })
        .catch(e=> scheduleFailed(e, occ, k));
    }
  });
  closeBuilder(); render();
  // Précise le jour cible dans le toast : quand la séance est créée depuis le
  // bouton générique (pas via le "+" d'un jour précis), elle atterrit sur le
  // lundi de la semaine affichée sans que le coach l'ait choisi — sans ce
  // repère, il peut chercher sa séance sur le mauvais jour.
  const targetDayLabel = new Date(key+'T00:00:00').toLocaleDateString(localeStr(), {weekday:'long', day:'numeric', month:'long'});
  if(dateKeys.length>1){
    const weekday = new Date(key+'T00:00:00').toLocaleDateString(localeStr(), {weekday:'long'});
    toast(tr('toast.seancesRecurrentesAjoutees', {n:dateKeys.length, weekday}));
  } else {
    toast(tr('toast.seanceAjouteeCalendrier')+' : '+targetDayLabel);
  }
});

/* ============================================================
   ANALYSE DÉTAILLÉE DE SÉANCE (compte-rendu)
   ------------------------------------------------------------
   Génère un jeu de données réaliste (vitesse, FC, altitude par
   point) à partir de la séance, puis calcule :
     - D+ (dénivelé positif cumulé)
     - VAP (vitesse ajustée à la pente / grade-adjusted pace)
     - splits par lap
   Backend : remplacer genSessionData() par les vraies données
   GPS/capteurs de l'activité (Strava/Coros/Garmin .fit).
   ============================================================ */
const analysisOverlay = document.getElementById('analysisOverlay');

/* PRNG déterministe pour que la même séance donne toujours le même tracé */
function seededRand(seed){ let s=seed%2147483647; if(s<=0)s+=2147483646; return ()=>{ s=s*16807%2147483647; return (s-1)/2147483646; }; }

/* Génère le flux de points bruts d'une séance (résolution fine, indépendante
   du découpage en laps — la détection d'intervalles se fait APRÈS, sur ce
   flux continu, cf. autoDetectLaps). Factorisé pour être réutilisé par le
   comparateur (séances synthétiques comparables, cf. genComparisonPts). */
function genSessionPts(s, rnd, FTP){
  const isRun = s.disc==='run', isBike = s.disc==='bike', isSwim = s.disc==='swim';
  const baseSpeed = isBike?30: isRun?12: 3.2;            // km/h moyen plausible
  const baseHr = 130 + (s.zone==='Z4'||s.zone==='Z5'?28: s.zone==='Z3'?16:6);
  const intervalish = s.zone==='Z4'||s.zone==='Z5'||/interval|seuil|vma|vo2|fractionn/i.test(s.title||'');
  const totalMin = s.dur||60;
  // résolution ~20s/point (bornée pour rester fluide sur de très longues séances)
  const nPts = Math.max(60, Math.min(420, Math.round(totalMin/0.34)));
  const dt = totalMin/nPts;
  const blockLenMin = isSwim ? 7 : 9;
  let alt = 120 + rnd()*60;
  const pts=[];
  for(let i=0;i<nPts;i++){
    const t = (i+1)*dt;
    const blockIdx = Math.floor(t/blockLenMin);
    const hard = intervalish && (blockIdx%2===1);
    const speedBase = baseSpeed * (hard?1.18: (blockIdx===0?0.82:1));
    const grade = isSwim?0 : (Math.sin(i/7)*4 + (rnd()-0.5)*3); // % de pente
    alt += grade*0.9;
    const sp = Math.max(2, speedBase*(1 + (rnd()-0.5)*0.08) - grade*0.18); // la montée ralentit
    const hr = Math.round(baseHr*(hard?1.08:1) + (rnd()-0.5)*8 + grade*1.1 + blockIdx*0.6);
    // VAP : vitesse corrigée de la pente (modèle simplifié type Strava GAP)
    const gap = sp * (1 + 0.025*grade + 0.0018*grade*grade);
    const pw = isBike ? Math.max(40, Math.round((hard?FTP*1.05:FTP*0.70)*(1+(rnd()-0.5)*0.16)+grade*4)) : 0;
    const cad = isBike ? Math.round((hard?92:86)+(rnd()-0.5)*8) : 0;
    const pt={t, sp, hr, alt, grade, gap, pw, cad};
    if(isBike){
      // équilibre gauche/droite (léger déséquilibre plausible, borné 42-58%)
      pt.lbal = Math.max(42, Math.min(58, Math.round(49 + Math.sin(i/11)*3 + (rnd()-0.5)*3)));
      // couple estimé à partir de la puissance et de la cadence : Nm = P·60/(2π·cad)
      pt.tq = cad>0 ? +(pw*60/(2*Math.PI*cad)).toFixed(1) : 0;
    }
    pts.push(pt);
  }
  return pts;
}

/* Détection automatique d'intervalles (façon intervals.icu/Nolio) : classe
   chaque point effort/récup/neutre par rapport à la moyenne de la séance
   (puissance en vélo, vitesse sinon), regroupe les points contigus de même
   classe en segments, puis fusionne les segments trop courts (bruit) dans
   leur voisin. Repli en tranches égales si la séance est trop steady-state
   pour donner ≥3 segments exploitables (même logique que Garmin/Strava quand
   aucune vraie répétition n'est détectée). */
/* Découpage en laps : 1 km (course/vélo) ou tranches de temps régulières
   (natation) — jamais un regroupement par effort. L'ancienne version
   classait chaque point effort/récup/neutre puis fusionnait les segments
   courts : un lap de récup de 2' entre deux répétitions de 5' se faisait
   fusionner avec la répétition voisine (signalé 25/08/2026 — 5×(5'+2')
   affiché comme des blocs fourre-tout au lieu de ~10 laps distincts).
   Même principe que buildLaps() dans sillance-fit.js pour les fichiers
   réels, qui priment de toute façon sur ce découpage démo dès qu'ils
   contiennent de vrais laps (TCX <Lap> ou message FIT 19). */
function autoDetectLaps(pts, disc, FTP){
  const isBike = disc==='bike', isSwim = disc==='swim';
  const cum = computeCumDist(pts);
  let bounds=[];
  if(!isSwim && cum[cum.length-1]>=1){
    let start=0, nextKm=1;
    for(let i=0;i<pts.length;i++){
      if(cum[i]>=nextKm){ bounds.push({i0:start, i1:i}); start=i+1; nextKm++; }
    }
    if(start<pts.length) bounds.push({i0:start, i1:pts.length-1});
  } else {
    const nChunks = Math.max(3, Math.min(12, Math.round(pts.length/24)));
    for(let c=0;c<nChunks;c++){
      const i0=Math.round(c*pts.length/nChunks), i1=Math.round((c+1)*pts.length/nChunks)-1;
      bounds.push({i0, i1:Math.max(i0,i1)});
    }
  }
  const metricOf = p => isBike ? p.pw : p.sp;
  const avgAll = pts.reduce((a,p)=>a+metricOf(p),0)/pts.length;
  return bounds.map((seg,idx)=>{
    const slice = pts.slice(seg.i0, seg.i1+1);
    const n=slice.length;
    const t0 = seg.i0>0 ? pts[seg.i0-1].t : 0;
    const durMin = slice[n-1].t - t0;
    const dist = slice.reduce((a,p,k)=>{ const dtp = k===0 ? (p.t-t0) : (p.t-slice[k-1].t); return a + p.sp/60*dtp; }, 0);
    const dplus = slice.reduce((a,p,k)=>{ if(k===0) return a; const g=p.grade; return a + (g>0? g*0.9 : 0); }, 0);
    const hrSum = slice.reduce((a,p)=>a+p.hr,0), maxHr = Math.max(...slice.map(p=>p.hr));
    const spSum = slice.reduce((a,p)=>a+p.sp,0), gapSum = slice.reduce((a,p)=>a+p.gap,0);
    const pwArr = slice.map(p=>p.pw);
    const pwSum = pwArr.reduce((a,b)=>a+b,0);
    const cadSum = slice.reduce((a,p)=>a+p.cad,0);
    const np = isBike ? Math.round(Math.pow(pwArr.reduce((a,p)=>a+Math.pow(p,4),0)/n, 0.25)) : 0;
    const lbal = isBike ? Math.round(slice.reduce((a,p)=>a+p.lbal,0)/n) : 0;
    const tq = isBike ? +(slice.reduce((a,p)=>a+p.tq,0)/n).toFixed(1) : 0;
    return {
      n: idx+1,
      dist,
      durMin,
      avgSpeed: spSum/n,
      avgGap: gapSum/n,
      avgHr: Math.round(hrSum/n),
      maxHr,
      avgPower: isBike?Math.round(pwSum/n):0,
      np,
      cad: isBike?Math.round(cadSum/n):0,
      if: isBike && FTP ? +(np/FTP).toFixed(2) : 0,
      kj: isBike ? Math.round((pwSum/n)*(durMin*60)/1000) : 0,
      dplus: Math.round(dplus),
      lbal, tq,
      hard: (isBike ? (pwSum/n) : (spSum/n)) >= avgAll*1.08
    };
  });
}

function genSessionData(s){
  const rnd = seededRand(s.id.split('').reduce((a,c)=>a+c.charCodeAt(0),7)+(s.dur||60));
  const isSwim = s.disc==='swim';
  const FTP=(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF&&ATHLETE_REF.ftp)?ATHLETE_REF.ftp:(STRAVA_DEMO.ftp?STRAVA_DEMO.ftp.at(-1):270);
  const pts = genSessionPts(s, rnd, FTP);
  const laps = autoDetectLaps(pts, s.disc, FTP);
  const dplus = Math.round(laps.reduce((a,l)=>a+l.dplus,0));
  const dist = laps.reduce((a,l)=>a+l.dist,0);
  const avgHr = Math.round(pts.reduce((a,p)=>a+p.hr,0)/pts.length);
  const maxHr = Math.max(...pts.map(p=>p.hr));
  const avgSpeed = pts.reduce((a,p)=>a+p.sp,0)/pts.length;
  const avgGap = pts.reduce((a,p)=>a+p.gap,0)/pts.length;
  // conditions environnementales du jour (démo — en prod : API météo géolocalisée à l'heure de la séance)
  const cond = {
    temp: Math.round(8 + rnd()*22),         // °C : 8 à 30
    humidity: Math.round(45 + rnd()*45),    // %
    wind: Math.round(5 + rnd()*30),         // km/h
    windHead: rnd()>0.5,                    // vent de face dominant ?
  };
  return {pts, laps, dplus, dist, avgHr, maxHr, avgSpeed, avgGap, disc:s.disc, cond};
}

/* ============================================================
   IMPACT DES CONDITIONS — inspiré d'Enduraw
   ------------------------------------------------------------
   Estime le "coût" en allure de la chaleur, du vent et du D+.
   Modèles simplifiés mais fondés sur la littérature :
   - Chaleur : au-delà de ~15°C, l'allure se dégrade (~1-2%/°C
     selon l'humidité) en endurance.
   - Vent : un vent de face coûte de l'énergie (~quadratique avec
     la vitesse relative) ; un vent arrière en rend un peu.
   - D+ : chaque mètre de dénivelé positif coûte du temps.
   Tout est exprimé en secondes/km perdues + temps total estimé.
   Estimations indicatives, pas des mesures exactes.
   ============================================================ */
function computeImpact(s, data){
  const isRun = s.disc==='run', isBike = s.disc==='bike';
  if(!isRun && !isBike) return null;          // pertinent surtout course & vélo
  const c = data.cond;
  const distKm = Math.max(data.dist, 0.1);
  const basePaceSec = 3600/Math.max(data.avgSpeed,1); // s/km de référence
  const items=[];
  // Fichier réel (10/11/2026) : la montre ne donne ni température ni vent, le fichier
  // arrivait avec des conditions « neutres » inventées (15 °C, 50 %, 0 km/h) affichées comme
  // mesurées. On ne garde alors que le dénivelé, qui est réel.
  const measured = !s._realData;

  // — Chaleur —
  let heatPctPerKm = 0;
  if(c.temp > 15){
    const over = c.temp - 15;
    const humFactor = 1 + (c.humidity-50)/100*0.6;     // humidité aggrave
    heatPctPerKm = over * 0.009 * humFactor;            // ~0.9%/°C ajusté
  }
  const heatSecPerKm = basePaceSec * heatPctPerKm;
  const heatTotal = heatSecPerKm * distKm;
  if(measured) items.push({key:tr('impact.heat'), ico:'ic-thermometer', color:'var(--run)',
    cost: heatSecPerKm, total: heatTotal,
    cond:tr('impact.heatCond', {temp:c.temp, hum:c.humidity}),
    detail: c.temp>15
      ? tr('impact.heatDetailCost', {sec:heatSecPerKm.toFixed(0)})
      : tr('impact.heatDetailIdeal', {temp:c.temp})});

  // — Vent —
  let windSecPerKm = 0;
  if(isRun || isBike){
    const vKmh = data.avgSpeed;
    const rel = c.windHead ? (vKmh + c.wind) : Math.max(1, vKmh - c.wind);
    const refDrag = vKmh*vKmh;
    const drag = rel*rel;
    const windPct = (drag - refDrag)/refDrag * (isBike?0.12:0.045); // vélo plus sensible
    windSecPerKm = basePaceSec * windPct;
  }
  const windTotal = windSecPerKm * distKm;
  if(measured) items.push({key:tr('impact.wind'), ico:'ic-wind', color:'var(--swim)',
    cost: windSecPerKm, total: windTotal,
    cond:`${c.wind} km/h · ${c.windHead?tr('impact.headwind'):tr('impact.favorable')}`,
    detail: c.windHead
      ? tr('impact.windDetailHead', {sec:Math.abs(windSecPerKm).toFixed(0)})
      : tr('impact.windDetailFavorable', {sec:Math.abs(windSecPerKm).toFixed(0)})});

  // — Dénivelé (D+) —
  // Course : 3 s par mètre de D+ (décision Rowan 11/11/2026, proche de la règle « 100 m de D+ ≈ 1 km de plat » ;
  // avant : 5,5 s/m, environ deux fois trop). La descente n'est pas créditée. Vélo : 3,2 s/m, inchangé.
  const dplusSecTotal = isRun ? data.dplus*3 : data.dplus*3.2;
  const dplusSecPerKm = dplusSecTotal/distKm;
  items.push({key:tr('impact.elevation'), ico:'ic-mountain', color:'var(--bike)',
    cost: dplusSecPerKm, total: dplusSecTotal,
    cond:`${data.dplus} m D+`,
    detail: data.dplus>20
      ? tr('impact.elevDetailCost', {time:fmtMMSS(dplusSecTotal), sec:dplusSecPerKm.toFixed(0)})
      : tr('impact.elevDetailFlat')});

  const totalLost = items.reduce((a,i)=>a+Math.max(0,i.total),0);
  const totalGain = items.reduce((a,i)=>a+Math.min(0,i.total),0);
  return {items, totalLost, totalGain, basePaceSec, distKm, measured};
}
function fmtMMSS(sec){ sec=Math.round(Math.abs(sec)); const m=Math.floor(sec/60),s=sec%60; return m>0?`${m}'${String(s).padStart(2,'0')}"`:`${s}s`; }

function renderImpact(s, data){
  const wrap=document.getElementById('anImpactWrap');
  const box=document.getElementById('anImpact');
  const imp=computeImpact(s, data);
  if(!imp){ wrap.style.display='none'; return; }
  wrap.style.display='';
  const cards = imp.items.map(i=>{
    const gain = i.total<0;
    const sign = gain?'+':'−';
    return `<div class="imp-card" style="--ic:${i.color}">
      <div class="imp-top"><span class="imp-ico"><i class="ic ${i.ico}"></i></span><span class="imp-name">${i.key}</span></div>
      <div class="imp-cost">${gain?'+':'−'}${fmtMMSS(i.total)}</div>
      <div class="imp-cond">${i.cond}</div>
      <div class="imp-detail">${i.detail}</div>
    </div>`;
  }).join('');
  // synthèse : allure "corrigée" si conditions neutres
  const correctedPace = imp.basePaceSec - (imp.totalLost+imp.totalGain)/imp.distKm;
  const summary = `<div class="imp-summary">
    <div class="is-h"><i class="ic ic-chart"></i> ${tr('impact.correctedPace')}</div>
    <div class="is-txt">${tr(imp.measured ? 'impact.summaryText' : 'impact.summaryTextFlat', {
      corrected:paceFromSpeed(3600/correctedPace), actual:paceFromSpeed(data.avgSpeed),
      verb: imp.totalLost+imp.totalGain>=0?tr('impact.cost'):tr('impact.gained'),
      time: fmtMMSS(imp.totalLost+imp.totalGain)
    })}</div>
  </div>`;
  box.innerHTML = cards + summary;
}

function paceFromSpeed(kmh){ if(kmh<=0) return '—'; const s=3600/kmh; return Math.floor(s/60)+"'"+String(Math.round(s%60)).padStart(2,'0')+'"'; }

/* ============================================================
   MÉTHODE DE CALCUL DE CHARGE — Coggan (TSS/rTSS/sTSS) · TRIMP
   (Banister) · Foster (session-RPE) — #7 de l'audit concurrentiel
   (iDO propose les 3 au choix). Les 3 sont toujours calculées ; le
   coach choisit celle mise en avant, mémorisé en local.
   ============================================================ */
function chargeThresholdSpeed(disc){
  if(disc==='run') return (typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF.seuilRun) ? 3600/ATHLETE_REF.seuilRun : null;
  if(disc==='swim') return (typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF.css) ? 360/ATHLETE_REF.css : null;
  return null;
}
function computeChargeCoggan(s, data){
  const disc=s.disc; const durHr=data.pts[data.pts.length-1].t/60; if(!durHr) return null;
  if(disc==='bike'){
    const FTP=lapFTPval(); if(!FTP) return null;
    const pts=data.pts, np=Math.pow(pts.reduce((a,p)=>a+Math.pow(p.pw,4),0)/pts.length,0.25);
    const ifv=np/FTP;
    return {label:'TSS', value:Math.round(durHr*ifv*ifv*100), ifv:+ifv.toFixed(2)};
  }
  const thr=chargeThresholdSpeed(disc); if(!thr) return null;
  const ifv=data.avgGap/thr;
  return {label: disc==='run'?'rTSS':'sTSS', value:Math.round(durHr*ifv*ifv*100), ifv:+ifv.toFixed(2)};
}
function computeChargeTrimp(s, data){
  const fcMax=(typeof ATHLETE_REF!=='undefined')?ATHLETE_REF.fcMax:null, fcRest=(typeof ATHLETE_REF!=='undefined')?ATHLETE_REF.fcRepos:null;
  if(!fcMax||!fcRest||fcMax<=fcRest) return null;
  const durMin=data.pts[data.pts.length-1].t;
  const hrr=Math.max(0,Math.min(1,(data.avgHr-fcRest)/(fcMax-fcRest)));
  return {label:'TRIMP', value:Math.round(durMin*hrr*0.64*Math.exp(1.92*hrr)), hrr:+hrr.toFixed(2)};
}
function computeChargeFoster(s, data){
  const fcMax=(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF.fcMax)?ATHLETE_REF.fcMax:null;
  const estimated=!s.rpe;
  const rpe = s.rpe || (fcMax ? Math.max(1,Math.min(10, Math.round(2+(data.maxHr/fcMax)*8))) : 5);
  const durMin=data.pts[data.pts.length-1].t;
  return {label:tr('charge.foster'), value:Math.round(durMin*rpe), rpe, estimated};
}
const CHARGE_METHODS = [
  {key:'coggan', get label(){return tr('charge.coggan')}, compute:computeChargeCoggan},
  {key:'trimp',  label:'TRIMP', compute:computeChargeTrimp},
  {key:'foster', get label(){return tr('charge.foster')}, compute:computeChargeFoster},
];
function chargeMethodPref(){ try{ return localStorage.getItem('sil_charge_method')||'coggan'; }catch(e){ return 'coggan'; } }
function injectChargeCss(){
  if(document.getElementById('pf-charge-css')) return;
  const st=document.createElement('style'); st.id='pf-charge-css';
  st.textContent=`
  .charge-picks{display:flex;flex-wrap:wrap;gap:10px}
  .charge-pick{flex:1;min-width:120px;text-align:left;cursor:pointer;border:1px solid var(--line-strong);background:var(--panel-2);border-radius:12px;padding:12px 14px;font-family:inherit;color:var(--muted);transition:border-color .15s,background .15s}
  .charge-pick:hover{border-color:var(--accent)}
  .charge-pick.on{border-color:var(--accent);background:rgba(70,194,216,.1);color:var(--text)}
  .charge-pick .cp-lbl{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.06em;font-weight:700;margin-bottom:4px}
  .charge-pick.on .cp-lbl{color:var(--accent)}
  .charge-pick .cp-val{display:block;font-family:var(--font-data);font-size:22px;font-weight:700;color:var(--text)}
  .charge-pick .cp-est{display:block;font-size:10px;color:var(--muted);margin-top:3px}`;
  document.head.appendChild(st);
}
function renderCharge(s, data){
  const wrap=document.getElementById('anChargeWrap'); if(!wrap) return;
  if(s.disc==='hyrox'||s.disc==='strength'){ wrap.style.display='none'; return; }
  injectChargeCss();
  const results = CHARGE_METHODS.map(m=>({key:m.key, label:(typeof m.label==='function'?m.label():m.label), r:m.compute(s,data)})).filter(m=>m.r);
  if(!results.length){ wrap.style.display='none'; return; }
  wrap.style.display='';
  let sel=chargeMethodPref(); if(!results.some(m=>m.key===sel)) sel=results[0].key;
  const box=document.getElementById('anCharge');
  box.innerHTML = `<div class="charge-picks">${results.map(m=>`
    <button class="charge-pick ${m.key===sel?'on':''}" data-cm="${m.key}">
      <span class="cp-lbl">${m.r.label}</span>
      <span class="cp-val">${m.r.value}</span>
      ${m.r.estimated?`<span class="cp-est">${tr('charge.rpeEstimated')}</span>`:''}
    </button>`).join('')}</div>`;
  box.querySelectorAll('.charge-pick').forEach(b=>b.onclick=()=>{
    try{ localStorage.setItem('sil_charge_method', b.dataset.cm); }catch(e){}
    renderCharge(s, data);
  });
}

/* ============================================================
   RECORDS PERSONNELS — stockage local par métrique (#8 audit)
   ------------------------------------------------------------
   Clé = discipline + métrique (+ durée pour la courbe des meilleurs
   efforts). En prod : par athlète, côté serveur. `prev==null` = 1ʳᵉ
   captation (pas de notif) ; sinon dépassement → nouveau record.
   ============================================================ */
function loadPR(key){ try{ const v=localStorage.getItem('sil_pr_'+key); return v!=null?+v:null; }catch(e){ return null; } }
function savePR(key,val){ try{ localStorage.setItem('sil_pr_'+key, String(val)); }catch(e){} }

/* ============================================================
   COURBE DES MEILLEURS EFFORTS (power/pace curve) — #1 de l'audit
   ------------------------------------------------------------
   Meilleure moyenne glissante sur une série de durées standards,
   comme TrainingPeaks/intervals.icu/iDO. Vélo : puissance (NP-like,
   moyenne quadratique d'ordre 4 sur la fenêtre). Course/nat : vitesse
   moyenne (converti en allure à l'affichage).
   ============================================================ */
const BEST_EFFORT_DURS_MIN = [1,2,5,10,15,20,30,45,60,90,120,180];
function computeBestEfforts(data, disc){
  const pts=data.pts; const totalMin=pts[pts.length-1].t;
  const isBike=disc==='bike';
  const durs=BEST_EFFORT_DURS_MIN.filter(d=>d<=totalMin*0.98);
  if(durs.length<2) return [];
  return durs.map(durMin=>{
    let best=0, i0=0;
    for(let i1=0;i1<pts.length;i1++){
      while(i0<i1 && pts[i1].t-(i0>0?pts[i0-1].t:0) > durMin) i0++;
      const span = pts[i1].t-(i0>0?pts[i0-1].t:0);
      if(span < durMin*0.9) continue;
      const slice = pts.slice(i0,i1+1);
      const avg = isBike
        ? Math.pow(slice.reduce((a,p)=>a+Math.pow(p.pw,4),0)/slice.length,0.25)
        : slice.reduce((a,p)=>a+p.sp,0)/slice.length;
      if(avg>best) best=avg;
    }
    return {durMin, value:best};
  }).filter(e=>e.value>0);
}
function fmtBEDur(min){ if(min<60) return min+"'"; const h=Math.floor(min/60), m=min%60; return m?`${h}h${String(m).padStart(2,'0')}`:`${h}h`; }

/* Records ponctuels (pas liés à une durée) : FC max, pic de cadence, pic de
   couple (vélo), VAM (vitesse ascensionnelle moyenne sur les portions en
   montée). "Puissance/allure" sont déjà couverts par la courbe ci-dessus. */
function computeDiscreteRecords(s, data, disc){
  const recs=[{key:'hrmax', label:tr('records.hrMax'), value:data.maxHr, unit:'bpm'}];
  if(disc==='bike'){
    const pts=data.pts;
    recs.push({key:'cadpeak', label:tr('records.cadPeak'), value:Math.max(...pts.map(p=>p.cad)), unit:'rpm'});
    recs.push({key:'tqpeak', label:tr('records.tqPeak'), value:Math.round(Math.max(...pts.map(p=>p.tq))), unit:'Nm'});
  }
  if(disc!=='swim' && data.dplus>3){
    const climbFrac = data.pts.filter(p=>p.grade>0).length/data.pts.length;
    const durHr = data.pts[data.pts.length-1].t/60;
    const climbHr = Math.max(0.02, climbFrac*durHr);
    recs.push({key:'vam', label:'VAM', value:Math.round(data.dplus/climbHr), unit:'m/h'});
  }
  return recs;
}
function injectBestEffortsCss(){
  if(document.getElementById('pf-best-css')) return;
  const st=document.createElement('style'); st.id='pf-best-css';
  st.textContent=`
  .best-records{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-top:16px}
  .best-rec{border:1px solid var(--line);border-radius:11px;background:var(--panel-2);padding:10px 13px;position:relative}
  .best-rec.pr{border-color:var(--good)}
  .br-k{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:700;margin-bottom:4px}
  .br-v{font-family:var(--font-data);font-size:17px;font-weight:700}
  .br-v small{font-size:10.5px;color:var(--muted);font-weight:500;font-family:var(--font-ui,inherit)}
  .br-badge{position:absolute;top:8px;right:9px;font-size:9px;font-weight:700;letter-spacing:.04em;color:var(--good);background:rgba(57,230,163,.14);border:1px solid rgba(57,230,163,.4);border-radius:99px;padding:1.5px 7px}`;
  document.head.appendChild(st);
}
function renderBestEfforts(s, data){
  const wrap=document.getElementById('anBestWrap'); if(!wrap) return;
  const disc=s.disc;
  if(disc==='hyrox'||disc==='strength'){ wrap.style.display='none'; return; }
  injectBestEffortsCss();
  const efforts=computeBestEfforts(data, disc);
  const newPRs=[];
  const svg=document.getElementById('anBestCurve'); svg.innerHTML='';
  document.getElementById('anBestCurveEmpty').style.display = efforts.length<2 ? '' : 'none';
  if(efforts.length>=2){
    const W=720,H=190,P={l:54,r:16,t:16,b:26};
    const durs=efforts.map(e=>e.durMin), minD=Math.min(...durs), maxD=Math.max(...durs);
    const xs=d=>P.l+(Math.log(d)-Math.log(minD))/(Math.log(maxD)-Math.log(minD))*(W-P.l-P.r);
    const vVals=efforts.map(e=>e.value);
    const vMax=Math.max(...vVals)*1.1, vMin=Math.min(...vVals)*0.85;
    const y=v=>H-P.b-(v-vMin)/(vMax-vMin)*(H-P.t-P.b);
    for(let g=0;g<=3;g++){ const yv=P.t+g/3*(H-P.t-P.b); svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${yv}" y2="${yv}" stroke="rgba(148,163,196,.1)"/>`); }
    let path=''; efforts.forEach((e,i)=>{ path+=(i?'L':'M')+xs(e.durMin)+' '+y(e.value); });
    const area=path+`L${xs(maxD)} ${H-P.b}L${xs(minD)} ${H-P.b}Z`;
    svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="var(--strength)" opacity="0.12"/>`);
    svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--strength)" stroke-width="2"/>`);
    efforts.forEach(e=>{
      const x=xs(e.durMin), yy=y(e.value);
      const prKey=`${disc}_be_${e.durMin}`, prev=loadPR(prKey);
      const isPR = prev==null || e.value>prev*1.001;
      if(isPR){ savePR(prKey, e.value); if(prev!=null) newPRs.push(fmtBEDur(e.durMin)); }
      svg.insertAdjacentHTML('beforeend',`<circle cx="${x}" cy="${yy}" r="${isPR&&prev!=null?4.5:3}" fill="${isPR&&prev!=null?'var(--good)':'var(--strength)'}"/>`);
      svg.insertAdjacentHTML('beforeend',`<text x="${x}" y="${H-8}" fill="var(--muted)" font-size="8.5" font-family="var(--font-data)" text-anchor="middle">${fmtBEDur(e.durMin)}</text>`);
    });
    [vMin,(vMin+vMax)/2,vMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-7}" y="${y(v)+3}" fill="var(--strength)" font-size="9.5" font-family="var(--font-data)" text-anchor="end">${disc==='bike'?Math.round(v):paceFromSpeed(v)}</text>`); });
    svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${disc==='bike'?'W':'/km'}</text>`);
  }
  const drecs=computeDiscreteRecords(s, data, disc);
  document.getElementById('anBestRecords').innerHTML = drecs.map(r=>{
    const prKey=`${disc}_${r.key}`, prev=loadPR(prKey);
    const isPR = prev==null || r.value>prev*1.001;
    if(isPR){ savePR(prKey, r.value); if(prev!=null) newPRs.push(r.label); }
    return `<div class="best-rec ${isPR&&prev!=null?'pr':''}">
      <span class="br-k">${r.label}</span>
      <span class="br-v">${r.value}<small> ${r.unit}</small></span>
      ${isPR&&prev!=null?`<span class="br-badge">${tr('records.newPr')}</span>`:''}
    </div>`;
  }).join('');
  if(newPRs.length && typeof toast==='function') toast(tr(newPRs.length>1?'records.toastPlural':'records.toastSingular', {n:newPRs.length}));
}

/* ============================================================
   W'BAL — réserve anaérobie restante en temps réel (vélo) — #4 audit
   ------------------------------------------------------------
   Modèle différentiel de Skiba : décharge au-dessus de la puissance
   critique (CP), recharge exponentielle en dessous (tau variable
   selon le déficit). W' (capacité, en kJ) est estimé faute de test
   dédié dans l'app — affiché comme tel.
   ============================================================ */
function computeWbal(data, disc){
  if(disc!=='bike') return null;
  const CP=(typeof ATHLETE_REF!=='undefined')?(ATHLETE_REF.cpBike||ATHLETE_REF.ftp):null; if(!CP) return null;
  const FTP=(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF.ftp)||CP;
  const Wp=Math.max(15000, Math.min(30000, 20000+(FTP-250)*20));
  const pts=data.pts;
  let bal=Wp; const series=[];
  for(let i=0;i<pts.length;i++){
    const p=pts[i].pw;
    const dtSec=(i===0?pts[0].t:(pts[i].t-pts[i-1].t))*60;
    if(p>CP) bal -= (p-CP)*dtSec;
    else { const tau=546*Math.exp(-0.01*(CP-p))+316; bal += (Wp-bal)*(1-Math.exp(-dtSec/tau)); }
    bal=Math.max(0, Math.min(Wp, bal));
    series.push({t:pts[i].t, bal});
  }
  const minBal=Math.min(...series.map(x=>x.bal));
  return {Wp, CP, series, minPct:Math.round(minBal/Wp*100)};
}
function renderWbal(s, data){
  const wrap=document.getElementById('anWbalWrap'); if(!wrap) return;
  const wb=computeWbal(data, s.disc);
  if(!wb){ wrap.style.display='none'; return; }
  wrap.style.display='';
  const svg=document.getElementById('anWbal'); svg.innerHTML='';
  const W=720,H=170,P={l:54,r:16,t:14,b:24};
  const xs=i=>P.l+i/(wb.series.length-1)*(W-P.l-P.r);
  const y=v=>H-P.b-(v/100)*(H-P.t-P.b);
  for(let g=0;g<=3;g++){ const yv=P.t+g/3*(H-P.t-P.b); svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${yv}" y2="${yv}" stroke="rgba(148,163,196,.1)"/>`); }
  let path=''; wb.series.forEach((pt,i)=>{ const pct=pt.bal/wb.Wp*100; path+=(i?'L':'M')+xs(i)+' '+y(pct); });
  const area=path+`L${xs(wb.series.length-1)} ${H-P.b}L${P.l} ${H-P.b}Z`;
  svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="var(--accent)" opacity="0.12"/>`);
  svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/>`);
  [0,50,100].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-7}" y="${y(v)+3}" fill="var(--accent)" font-size="9.5" font-family="var(--font-data)" text-anchor="end">${v}%</text>`); });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">W'bal</text>`);
  document.getElementById('anWbalKpi').innerHTML = `<span>${tr('wbal.capacity')} <b>${(wb.Wp/1000).toFixed(1)} kJ</b> <small>(${tr('wbal.estimated')})</small></span><span>${tr('wbal.minReached')} <b style="color:${wb.minPct<15?'var(--run)':'var(--text)'}">${wb.minPct}%</b></span>`;
}

/* ============================================================
   COMPARATEUR MULTI-SÉANCES EN OVERLAY — #3 de l'audit
   ------------------------------------------------------------
   Superpose la séance en cours à 1-2 séances similaires passées
   (façon intervals.icu), axe temps ↔ distance interchangeable.
   Les séances passées n'ont pas de flux de points stocké (démo) :
   on en resynthétise un plausible via genSessionPts, avec le même
   profil (durée proche, type, discipline) — déterministe par date.
   ============================================================ */
function computeCumDist(pts){ let d=0; return pts.map((p,i)=>{ const dtp=i===0?p.t:(p.t-pts[i-1].t); d+=p.sp/60*dtp; return d; }); }
function genHistPts(h, seedExtra, FTP, refDurMin){
  const seedStr=(h.date+h.type+seedExtra);
  const seed=seedStr.split('').reduce((a,c)=>a+c.charCodeAt(0),11);
  const rnd=seededRand(seed);
  const jitter=0.85+rnd()*0.3;
  const fakeS={id:seedStr, dur:Math.max(15,Math.round(refDurMin*jitter)),
    zone: h.type==='vo2'?'Z5':h.type==='seuil'?'Z4':'Z2', title:h.type, disc:h.disc};
  return genSessionPts(fakeS, rnd, FTP);
}
let compareAxis='time';
function injectCompareCss(){
  if(document.getElementById('pf-cmp-css')) return;
  const st=document.createElement('style'); st.id='pf-cmp-css';
  st.textContent=`
  .cmp-axis{display:flex;gap:6px;margin-bottom:10px}
  .cmp-ax-btn{font-size:11px;font-weight:600;color:var(--muted);border:1px solid var(--line-strong);background:var(--panel-2);border-radius:99px;padding:5px 12px;cursor:pointer;font-family:inherit}
  .cmp-ax-btn.on{color:var(--text);border-color:var(--accent);background:rgba(70,194,216,.1)}
  .cmp-legend{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px}
  .cmp-leg-item{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;color:var(--muted)}
  .cmp-leg-item i{width:14px;height:3px;border-radius:2px;display:inline-block}`;
  document.head.appendChild(st);
}
function drawCompareChart(series, disc, axis){
  const svg=document.getElementById('anCompareChart'); svg.innerHTML='';
  const W=720,H=200,P={l:54,r:16,t:14,b:26};
  const isBike=disc==='bike';
  const metricOf=p=>isBike?p.pw:p.sp;
  const xArrs=series.map(sr=> axis==='time' ? sr.pts.map(p=>p.t) : computeCumDist(sr.pts));
  const xMax=Math.max(...xArrs.map(a=>a[a.length-1]));
  const vAll=series.flatMap(sr=>sr.pts.map(metricOf));
  const vMax=Math.max(...vAll)*1.08, vMin=Math.min(...vAll)*0.9;
  const xs=v=>P.l+v/xMax*(W-P.l-P.r);
  const y=v=>H-P.b-(v-vMin)/(vMax-vMin)*(H-P.t-P.b);
  for(let g=0;g<=3;g++){ const yv=P.t+g/3*(H-P.t-P.b); svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${yv}" y2="${yv}" stroke="rgba(148,163,196,.1)"/>`); }
  series.forEach((sr,si)=>{
    const xArr=xArrs[si]; let path='';
    sr.pts.forEach((p,i)=>{ path+=(i?'L':'M')+xs(xArr[i])+' '+y(metricOf(p)); });
    svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="${sr.color}" stroke-width="${sr.current?2.4:1.6}" ${sr.current?'':'stroke-dasharray="5 4" opacity="0.85"'}/>`);
  });
  [vMin,(vMin+vMax)/2,vMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-7}" y="${y(v)+3}" fill="var(--muted)" font-size="9.5" font-family="var(--font-data)" text-anchor="end">${isBike?Math.round(v):paceFromSpeed(v)}</text>`); });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${axis==='time'?tr('compare.minutes'):'km'}</text>`);
}
function renderCompareOverlay(s, data){
  const wrap=document.getElementById('anCompareWrap'); if(!wrap) return;
  // Compte réel (10/11/2026) : la comparaison s'appuyait sur un historique de démo (SESSION_HISTORY).
  // Tant qu'elle n'est pas branchée sur les vraies séances passées, on ne l'affiche pas.
  if(window.PF?.user){ wrap.style.display='none'; return; }
  const disc=s.disc;
  if(disc==='hyrox'||disc==='strength'||disc==='swim'){ wrap.style.display='none'; return; }
  const type=sessionType(s);
  const matches=SESSION_HISTORY.filter(h=>h.disc===disc&&h.type===type).slice(0,2);
  if(!matches.length){ wrap.style.display='none'; return; }
  wrap.style.display='';
  injectCompareCss();
  const FTP=lapFTPval();
  const refDurMin=data.pts[data.pts.length-1].t;
  const series=[{label:tr('compare.thisSession'), pts:data.pts, color:'var(--accent)', current:true}]
    .concat(matches.map((h,i)=>({label:h.date, pts:genHistPts(h,i,FTP,refDurMin), color: i===0?'#8B95AD':'var(--strength)', current:false})));
  drawCompareChart(series, disc, compareAxis);
  const box=document.getElementById('anCompareLegend');
  box.innerHTML = `<div class="cmp-axis">
      <button class="cmp-ax-btn ${compareAxis==='time'?'on':''}" data-ax="time">${tr('compare.byTime')}</button>
      <button class="cmp-ax-btn ${compareAxis==='dist'?'on':''}" data-ax="dist">${tr('compare.byDist')}</button>
    </div>
    <div class="cmp-legend">${series.map(sr=>`<span class="cmp-leg-item"><i style="background:${sr.color}"></i>${sr.label}</span>`).join('')}</div>`;
  box.querySelectorAll('.cmp-ax-btn').forEach(b=>b.onclick=()=>{ compareAxis=b.dataset.ax; renderCompareOverlay(s, data); });
}

function openAnalysis(s){
  const D=DISC[s.disc];
  document.getElementById('anBadge').textContent=D.label;
  document.getElementById('anBadge').style.background=D.color;
  document.getElementById('anTitle').textContent=plainText(s.title);
  // « Partager mon activité » : seulement sur de vraies données de montre (jamais la démo simulée) ; le tracé GPS est facultatif
  if(window.SilShare) SilShare.attach(s, s.disc==='hyrox' ? null : (s._realData||null), mode);

  // ---- cas HYROX : stations + saisie manuelle ----
  if(s.disc==='hyrox'){ openHyroxAnalysis(s); anInitTabs(); analysisOverlay.classList.add('open'); return; }

  const data=s._realData||genSessionData(s);
  const isSwim=s.disc==='swim';
  // restaure les sections (au cas où une analyse Hyrox les a masquées)
  document.getElementById('anSpeedTitle').parentElement.parentElement.style.display='';
  document.getElementById('anHr').parentElement.querySelector('h4').textContent=tr('analysis.heartRate');
  document.querySelector('#anLaps').closest('.an-section').querySelector('h4').textContent=tr('analysis.lapDetail');



  // titre vitesse selon le sport
  const spTitle = s.disc==='bike'?tr('analysis.speedKmh') : s.disc==='run'?tr('analysis.paceMinKm') : tr('analysis.pace100m');
  document.getElementById('anSpeedTitle').textContent = spTitle;
  // réinitialise le registre des graphes (curseur)
  AN_CHARTS.speed=AN_CHARTS.hr=AN_CHARTS.elev=AN_CHARTS.power=AN_CHARTS.decouple=null;
  // graphiques séparés
  drawSpeed(data);
  document.getElementById('anPowerWrap').style.display = s.disc==='bike'?'':'none';
  if(s.disc==='bike') drawPower(data);
  drawHr(data);
  // profil d'altitude (masqué en natation)
  document.getElementById('anElevWrap').style.display = isSwim?'none':'';
  if(!isSwim) drawElevation(data);
  // biomécanique (cadence/foulée) — n'affiche que si le fichier réel fournit ces champs
  drawCadence(data);
  drawStepLen(data);
  // charge de la séance (Coggan / TRIMP / Foster au choix du coach)
  renderCharge(s, data);
  // meilleurs efforts (courbe puissance/allure) + records personnels
  renderBestEfforts(s, data);
  // W'bal (réserve anaérobie, vélo) — après la courbe de puissance
  renderWbal(s, data);
  // laps
  renderLapChart(data);
  renderLaps(s, data, isSwim);
  // impact des conditions (chaleur, vent, D+) — course & vélo
  renderImpact(s, data);
  // comparateur multi-séances en overlay (temps/distance)
  renderCompareOverlay(s, data);
  // séances similaires (comparateur — vélo & course)
  renderSimilar(s.disc, sessionType(s), currentSimMetrics(s, data));
  // découplage (Pw:Hr vélo · Pa:Hr course) — coach only, endurance/seuil
  renderDecouple(s, data);
  // assistant IA (résumé + recos) — coach only, gaté par l'add-on
  renderAi(s, data);
  // récap chiffré (onglet Récap)
  renderRecapKpis(s, data);
  anInitTabs();

  analysisOverlay.classList.add('open');
}

/* ============================================================
   FENÊTRE D'ANALYSE EN 3 ONGLETS (22/11/2026)
   Récap (chiffres de la séance + charge, conditions, IA, séances
   similaires) · Graphiques (toutes les courbes à la suite) · Laps
   (graphique allure/FC par lap + tableau détaillé). L'onglet choisi
   est gardé d'une séance à l'autre pendant la visite.
   Le récap n'affiche que des valeurs mesurées : rien d'estimé ni
   d'inventé (pas de température sans capteur, pas de calories
   sans la montre). Démo (non connecté) : conditions simulées.
   ============================================================ */
let AN_PAGE='recap';
function anSetPage(page){
  AN_PAGE=page;
  document.querySelectorAll('#anTabs .an-tab').forEach(b=>{
    const on=b.dataset.page===page; b.classList.toggle('on',on); b.setAttribute('aria-selected',on?'true':'false');
  });
  document.querySelectorAll('#analysisOverlay .an-page').forEach(pg=>{ pg.hidden = pg.dataset.page!==page; });
  const m=document.querySelector('#analysisOverlay .analysis-modal'); if(m) m.scrollTop=0;
}
function anInitTabs(){
  const bar=document.getElementById('anTabs'); if(!bar) return;
  if(!bar.dataset.ready){
    bar.dataset.ready='1';
    bar.addEventListener('click',e=>{ const b=e.target.closest('.an-tab'); if(b) anSetPage(b.dataset.page); });
    bar.addEventListener('keydown',e=>{
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft') return;
      const tabs=[...bar.querySelectorAll('.an-tab')], i=tabs.findIndex(t=>t.dataset.page===AN_PAGE);
      const n=tabs[(i+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length]; anSetPage(n.dataset.page); n.focus();
    });
  }
  anSetPage(AN_PAGE);
}
// Température mesurée par la montre : résumé de l'activité, sinon moyenne des points (FIT). null si pas de capteur.
function anMeasuredTemp(data){
  if(!data) return null;
  if(data.meta && data.meta.temp!=null) return data.meta.temp;
  const t=(data.pts||[]).filter(p=>p.temp!=null&&isFinite(p.temp));
  return t.length ? Math.round(t.reduce((a,p)=>a+p.temp,0)/t.length) : null;
}
function renderRecapKpis(s, data){
  const box=document.getElementById('anKpis'); if(!box) return;
  const pts=data.pts||[], disc=s.disc, real=!!s._realData, meta=data.meta||{};
  const durMin = meta.durMin || (pts.length ? pts[pts.length-1].t : 0);
  const dist = data.dist||0;
  const cells=[];
  const add=(k,v,u)=>cells.push({k,v,u:u||''});
  if(durMin>0) add(tr('recapKpi.duration'), fmtClock(durMin));
  if(dist>0) add(tr('recapKpi.distance'), disc==='swim' ? Math.round(dist*1000) : dist.toFixed(dist<10?2:1), disc==='swim'?'m':'km');
  if(dist>0 && durMin>0){
    if(disc==='run') add(tr('recapKpi.pace'), fmtPace(durMin*60/dist), '/km');
    else if(disc==='swim') add(tr('recapKpi.pace'), fmtPace(durMin*60/(dist*10)), '/100m');
    else add(tr('recapKpi.speed'), (dist/(durMin/60)).toFixed(1), 'km/h');
  }
  if(data.avgHr>0) add(tr('recapKpi.avgHr'), data.avgHr, 'bpm');
  if(data.maxHr>0) add(tr('recapKpi.maxHr'), data.maxHr, 'bpm');
  if(disc!=='swim' && data.dplus>0) add(tr('recapKpi.dplus'), data.dplus, 'm');
  const pw=pts.filter(p=>p.pw>0);
  if(pw.length>pts.length*0.5) add(tr('recapKpi.avgPower'), Math.round(pw.reduce((a,p)=>a+p.pw,0)/pw.length), 'W');
  const cad=pts.filter(p=>p.cad>0);
  if(cad.length>pts.length*0.5){
    const c=cad.reduce((a,p)=>a+p.cad,0)/cad.length*(disc==='run'?2:1);
    add(tr('recapKpi.cadence'), Math.round(c), disc==='run'?tr('analysis.stepsPerMin'):'rpm');
  }
  if(meta.calories>0) add(tr('recapKpi.calories'), meta.calories, 'kcal');
  // température : capteur de la montre (résumé, sinon moyenne des points) ; démo : conditions simulées
  const temp = anMeasuredTemp(data) ?? (!real && data.cond ? data.cond.temp : null);
  if(temp!=null && temp!=='') add(tr('recapKpi.temp'), temp, '°C');
  if((data.laps||[]).length) add(tr('recapKpi.laps'), data.laps.length, '');
  box.innerHTML = cells.map(x=>`<div class="an-kpi"><div class="k">${x.k}</div><div class="v">${x.v}</div><div class="u">${x.u}</div></div>`).join('');
}

/* ============================================================
   ANALYSE HYROX — par station, avec saisie manuelle
   ------------------------------------------------------------
   L'athlète (ou le coach) saisit pour chaque station la distance
   ou les reps réalisés, le temps, et la FC moyenne. Le Ski et le
   Rameur se saisissent à la main (pas toujours de capteur fiable).
   Une mémoire locale (s._hyroxLog) garde les valeurs entre ouvertures.
   ============================================================ */
function defaultHyroxLog(s){
  // construit la liste des stations à partir des blocs de la séance, sinon les 8 standard
  let stations=[];
  if(s.blocksV2 && s.blocksV2.blocks){
    s.blocksV2.blocks.forEach(blk=>{
      const reps = blk.series||1;
      blk.lines.forEach(ln=>{
        if(ln.type==='station'){
          const st=hyroxStation(ln.station)||HYROX_STATIONS[0];
          stations.push({key:st.key, name:st.name, short:st.short, unit:st.unit,
            target:ln.target, weight:ln.weight||0,
            done:ln.target, hr:0, min:0, sec:0});
        }
      });
    });
  }
  if(!stations.length){ // séance sans détail → 8 stations standard
    stations = HYROX_STATIONS.map(st=>({key:st.key, name:st.name, short:st.short, unit:st.unit,
      target:st.def, weight:st.weighted?st.wDef:0, done:st.def, hr:0, min:0, sec:0}));
  }
  return stations;
}

function openHyroxAnalysis(s){
  if(!s._hyroxLog) s._hyroxLog = defaultHyroxLog(s);
  const log=s._hyroxLog;

  // KPIs
  const totalSec = log.reduce((a,st)=>a+(st.min*60+st.sec),0);
  const hrs=log.filter(st=>st.hr>0).map(st=>st.hr);
  const avgHr = hrs.length?Math.round(hrs.reduce((a,b)=>a+b,0)/hrs.length):0;
  const maxHr = hrs.length?Math.max(...hrs):0;
  const totalDist = log.filter(st=>st.unit==='m').reduce((a,st)=>a+(+st.done||0),0);
  document.getElementById('anKpis').innerHTML=[
    {k:tr('analysis.totalTime'), v:totalSec?fmtClock(totalSec/60):'—', u:''},
    {k:tr('analysis.totalDistance'), v:totalDist, u:'m'},
    {k:tr('analysis.avgHr'), v:avgHr||'—', u:'bpm'},
    {k:tr('refs.maxHr'), v:maxHr||'—', u:'bpm'},
    {k:tr('analysis.stations'), v:log.length, u:''}
  ].map(x=>`<div class="an-kpi"><div class="k">${x.k}</div><div class="v">${x.v}</div><div class="u">${x.u}</div></div>`).join('');

  // on masque les graphes vitesse/altitude, on garde la FC en barres par station
  document.getElementById('anSpeedTitle').parentElement.parentElement.style.display='none';
  document.getElementById('anElevWrap').style.display='none';
  document.getElementById('anPowerWrap').style.display='none';
  document.getElementById('anHr').parentElement.querySelector('h4').textContent=tr('analysis.hrByStation');
  drawHyroxHr(log);

  // tableau éditable des stations
  document.querySelector('#anLaps').closest('.an-section').querySelector('h4').textContent=tr('analysis.detailByStation');
  document.getElementById('anLapHint').textContent=tr('analysis.enterActualValues');
  renderHyroxStations(s);
  // comparateur Hyrox (vs simulations passées)
  const wb=log.find(st=>/wall/i.test(st.name));
  renderSimilar('hyrox','hyrox',{total:totalSec, wbtime: wb?(wb.min*60+wb.sec):0, avgHr});
}

function drawHyroxHr(log){
  const svg=document.getElementById('anHr'); svg.innerHTML='';
  const wrap=svg.parentElement; wrap.style.display='';
  const W=720,H=180,P={l:40,r:16,t:14,b:40};
  const hrs=log.map(st=>st.hr||0);
  const hrMax=Math.max(140,...hrs)+8;
  const bw=(W-P.l-P.r)/log.length*0.6, gap=(W-P.l-P.r)/log.length;
  const y=v=>H-P.b-(v/hrMax)*(H-P.t-P.b);
  for(let g=0;g<=3;g++){ const yv=P.t+g/3*(H-P.t-P.b); svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${yv}" y2="${yv}" stroke="rgba(148,163,196,.1)"/>`); }
  log.forEach((st,i)=>{
    const x=P.l+i*gap+gap*0.2;
    const h=(st.hr||0)?(H-P.b)-y(st.hr):0;
    if(st.hr){ svg.insertAdjacentHTML('beforeend',`<rect x="${x}" y="${y(st.hr)}" width="${bw}" height="${h}" rx="3" fill="var(--run)" opacity="0.85"/>`);
      svg.insertAdjacentHTML('beforeend',`<text x="${x+bw/2}" y="${y(st.hr)-4}" fill="var(--run)" font-size="9" font-family="var(--font-data)" text-anchor="middle">${st.hr}</text>`); }
    svg.insertAdjacentHTML('beforeend',`<text x="${x+bw/2}" y="${H-P.b+14}" fill="var(--muted)" font-size="10" text-anchor="middle">${st.short||st.name}</text>`);
  });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">bpm</text>`);
}

function renderHyroxStations(s){
  const log=s._hyroxLog;
  const box=document.getElementById('anLaps');
  box.innerHTML = `<div class="hx-an-head">
      <span>${tr('analysis.station')}</span><span>${tr('analysis.achieved')}</span><span>${tr('analysis.weight')}</span><span>${tr('modal.duration')}</span><span>${tr('analysis.avgHr')}</span>
    </div>` + log.map((st,i)=>`
    <div class="hx-an-row" data-i="${i}">
      <div class="hx-an-name">${st.name}</div>
      <div class="hx-an-f"><input type="number" min="0" value="${st.done}" data-hl="done"><span>${st.unit==='m'?'m':'reps'}</span></div>
      <div class="hx-an-f">${st.weight?`<input type="number" min="0" step="0.5" value="${st.weight}" data-hl="weight"><span>kg</span>`:'<span class="hx-an-na">—</span>'}</div>
      <div class="hx-an-f hx-an-time"><input type="number" min="0" max="59" value="${st.min}" data-hl="min"><span>'</span><input type="number" min="0" max="59" value="${st.sec}" data-hl="sec"><span>"</span></div>
      <div class="hx-an-f"><input type="number" min="0" max="220" value="${st.hr||''}" placeholder="—" data-hl="hr"><span>bpm</span></div>
    </div>`).join('');
  // wiring saisie
  box.querySelectorAll('.hx-an-row').forEach(row=>{
    const st=log[+row.dataset.i];
    row.querySelectorAll('[data-hl]').forEach(inp=>{
      inp.addEventListener('input',()=>{
        const f=inp.dataset.hl;
        st[f] = f==='weight' ? (parseFloat(inp.value)||0) : (+inp.value||0);
        // rafraîchit KPIs + graphe FC sans tout reconstruire
        openHyroxAnalysis(s);
      });
    });
  });
}

/* — courbe de vitesse/allure, unité selon le sport — */
/* registre des graphes pour le curseur interactif partagé */
const AN_CHARTS = {};
window.__silCharts = AN_CHARTS;   // lu par sillance-chart-zoom.js (vue agrandie + segment A–B)

function drawSpeed(data){
  const svg=document.getElementById('anSpeed'); svg.innerHTML='';
  const W=720,H=180,P={l:54,r:16,t:14,b:24};
  const pts=data.pts;
  const disc=data.disc;
  const xs=i=>P.l+i/(pts.length-1)*(W-P.l-P.r);
  const spMax=Math.max(...pts.map(p=>p.sp))*1.08, spMin=Math.min(...pts.map(p=>p.sp))*0.92;
  const y=v=>H-P.b-(v-spMin)/(spMax-spMin)*(H-P.t-P.b);
  for(let g=0;g<=3;g++){ const yv=P.t+g/3*(H-P.t-P.b); svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${yv}" y2="${yv}" stroke="rgba(148,163,196,.1)"/>`); }
  let path='',area='';
  pts.forEach((p,i)=>{ const x=xs(i),yy=y(p.sp); path+=(i?'L':'M')+x+' '+yy; });
  area=path+`L${xs(pts.length-1)} ${H-P.b}L${P.l} ${H-P.b}Z`;
  svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="var(--swim)" opacity="0.1"/>`);
  svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--swim)" stroke-width="2"/>`);
  const fmt=(v)=>{ if(disc==='bike') return v.toFixed(0); if(disc==='run') return paceFromSpeed(v); return paceFromSpeed2(v); };
  [spMin,(spMin+spMax)/2,spMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-7}" y="${y(v)+3}" fill="var(--swim)" font-size="9.5" font-family="var(--font-data)" text-anchor="end">${fmt(v)}</text>`); });
  const unit = disc==='bike'?'km/h':disc==='run'?'min/km':'/100m';
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${unit}</text>`);
  AN_CHARTS.speed = {svg, pts, W, H, P, xs, y:(p)=>y(p.sp), color:'var(--swim)',
    label:(p)=> disc==='bike'?`${p.sp.toFixed(1)} km/h`: disc==='run'?`${paceFromSpeed(p.sp)}/km`:`${paceFromSpeed2(p.sp)}/100m`};
  attachCursor('speed');
}

function drawHr(data){
  const svg=document.getElementById('anHr'); svg.innerHTML='';
  const W=720,H=180,P={l:54,r:16,t:14,b:24};
  const pts=data.pts;
  const xs=i=>P.l+i/(pts.length-1)*(W-P.l-P.r);
  // Axe gradué tous les 20 bpm (100, 120, 140…) au lieu de seulement le min et le max (13/11/2026)
  const hv=pts.map(p=>p.hr).filter(v=>v>0);
  const hrMin=Math.floor((Math.min(...hv)-4)/20)*20, hrMax=Math.ceil((Math.max(...hv)+4)/20)*20;
  const y=v=>H-P.b-(v-hrMin)/(hrMax-hrMin)*(H-P.t-P.b);
  const ticks=[]; for(let v=hrMin; v<=hrMax; v+=20) ticks.push(v);
  ticks.forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(148,163,196,.14)"/>`); });
  window.__lastHrData = data;
  // Courbe colorée par zone cardio (18/11/2026) avec les couleurs choisies dans Paramètres.
  // Sans FC max connue : courbe d'une seule couleur, comme avant (on n'invente pas de zones).
  const fz = (typeof zonesFor==='function') ? zonesFor('fc') : [];
  const canZone = !!(ATHLETE_REF && +ATHLETE_REF.fcMax > 0 && fz.length && typeof fcPctOf==='function');
  const pal = sessionPal(), zcol = i=> pal['Z'+Math.min(6, i+1)] || pal.Z5;
  const zoneIdx = hr=>{ const pc=fcPctOf(hr); for(let i=0;i<fz.length;i++){ const lo=Math.min(fz[i][1],fz[i][2]), hi=Math.max(fz[i][1],fz[i][2]); if(pc<=hi || i===fz.length-1) return pc<lo && i>0 ? i-1 : i; } return 0; };
  if(canZone){
    const secs = new Array(fz.length).fill(0);
    let seg=null;
    // fond sous la courbe d'un seul tenant (pas de bandes entre les zones), puis la ligne colorée par zone
    let full=''; pts.forEach((p,i)=>{ if(p.hr>0) full+=(full?'L':'M')+xs(i)+' '+y(p.hr); });
    if(full) svg.insertAdjacentHTML('beforeend',`<path d="${full}L${xs(pts.length-1)} ${H-P.b}L${P.l} ${H-P.b}Z" fill="${zcol(1)}" opacity="0.08"/>`);
    const flush=()=>{ if(!seg || seg.n<2) return; const c=zcol(seg.z);
      svg.insertAdjacentHTML('beforeend',`<path d="${seg.d}" fill="none" stroke="${c}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`); };
    pts.forEach((p,i)=>{
      if(!(p.hr>0)) return;
      const x=xs(i), yy=y(p.hr), z=zoneIdx(p.hr);
      if(i>0 && pts[i-1].hr>0){ const dt=(p.t-pts[i-1].t)*60; if(dt>0) secs[z]+=dt; }
      if(!seg || seg.z!==z){ const prev=seg; flush(); seg={z, d:(prev?`M${prev.lx} ${prev.ly}L`:'M')+x+' '+yy, fx:prev?prev.lx:x, lx:x, ly:yy, n:prev?2:1}; }
      else { seg.d+='L'+x+' '+yy; seg.lx=x; seg.ly=yy; seg.n++; }
    });
    flush();
    // légende : temps passé dans chaque zone
    const tot=secs.reduce((a,b)=>a+b,0)||1; let lx=P.l;
    fz.forEach((z,i)=>{ const pc=Math.round(secs[i]/tot*100); if(!pc) return;
      svg.insertAdjacentHTML('beforeend',`<rect x="${lx}" y="3" width="9" height="9" rx="2" fill="${zcol(i)}"/><text x="${lx+13}" y="11" fill="var(--muted)" font-size="9.5" font-family="var(--font-data)">${String(z[0]).replace(/^(Z\d).*/,'$1')} ${pc}%</text>`);
      lx+=70; });
  } else {
    let path='';
    pts.forEach((p,i)=>{ const x=xs(i),yy=y(p.hr); path+=(i?'L':'M')+x+' '+yy; });
    const area=path+`L${xs(pts.length-1)} ${H-P.b}L${P.l} ${H-P.b}Z`;
    svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="var(--run)" opacity="0.1"/>`);
    svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--run)" stroke-width="2"/>`);
  }
  ticks.forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-7}" y="${y(v)+3}" fill="var(--run)" font-size="9.5" font-family="var(--font-data)" text-anchor="end">${v}</text>`); });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">bpm</text>`);
  AN_CHARTS.hr = {svg, pts, W, H, P, xs, y:(p)=>y(p.hr), color:'var(--run)', label:(p)=>`${Math.round(p.hr)} bpm`};
  attachCursor('hr');
}

/* — courbe de puissance (vélo) avec ligne FTP de référence — */
function drawPower(data){
  const svg=document.getElementById('anPower'); svg.innerHTML='';
  const W=720,H=180,P={l:54,r:16,t:14,b:24};
  const pts=data.pts;
  const xs=i=>P.l+i/(pts.length-1)*(W-P.l-P.r);
  const pMax=Math.max(...pts.map(p=>p.pw))+15, pMin=Math.max(0,Math.min(...pts.map(p=>p.pw))-15);
  const y=v=>H-P.b-(v-pMin)/(pMax-pMin)*(H-P.t-P.b);
  for(let g=0;g<=3;g++){ const yv=P.t+g/3*(H-P.t-P.b); svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${yv}" y2="${yv}" stroke="rgba(148,163,196,.1)"/>`); }
  let path='';
  pts.forEach((p,i)=>{ const x=xs(i),yy=y(p.pw); path+=(i?'L':'M')+x+' '+yy; });
  const area=path+`L${xs(pts.length-1)} ${H-P.b}L${P.l} ${H-P.b}Z`;
  svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="var(--bike)" opacity="0.12"/>`);
  svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--bike)" stroke-width="2"/>`);
  const ftp=lapFTPval(); if(ftp>pMin&&ftp<pMax){ const yf=y(ftp); svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${yf}" y2="${yf}" stroke="var(--strength)" stroke-width="1" stroke-dasharray="4 3" opacity="0.75"/><text x="${W-P.r}" y="${yf-4}" fill="var(--strength)" font-size="9" font-family="var(--font-data)" text-anchor="end">FTP ${ftp}</text>`); }
  [pMin,(pMin+pMax)/2,pMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-7}" y="${y(v)+3}" fill="var(--bike)" font-size="9.5" font-family="var(--font-data)" text-anchor="end">${Math.round(v)}</text>`); });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">W</text>`);
  AN_CHARTS.power = {svg, pts, W, H, P, xs, y:(p)=>y(p.pw), raw:(p)=>p.pw, color:'var(--bike)', label:(p)=>`${Math.round(p.pw)} W`};
  attachCursor('power');
  const hit=AN_CHARTS.power.hit;
  if(hit){ hit.style.cursor='zoom-in'; hit.onclick = ()=> openChartZoom('power'); }
}

/* ===== Comparateur de séances similaires (vélo · course · Hyrox) ===== */
const SESSION_HISTORY = [
  {disc:'bike', type:'seuil', get date(){return `12 ${tr('month.may')}`}, np:262, ifv:0.95, avgHr:166, dist:38.5, dec:6.4},
  {disc:'bike', type:'seuil', get date(){return `28 ${tr('month.apr')}`}, np:255, ifv:0.92, avgHr:163, dist:41.2, dec:7.3},
  {disc:'bike', type:'vo2',   get date(){return `5 ${tr('month.may')}`},  np:288, ifv:1.06, avgHr:174, dist:33.0},
  {disc:'bike', type:'endurance', get date(){return `9 ${tr('month.may')}`}, np:198, ifv:0.72, avgHr:142, dist:92.0, dec:3.1},
  {disc:'run',  type:'seuil', get date(){return `10 ${tr('month.may')}`}, pace:228, avgHr:168, dist:12.4, dec:5.6},
  {disc:'run',  type:'seuil', get date(){return `26 ${tr('month.apr')}`}, pace:233, avgHr:166, dist:11.0, dec:6.8},
  {disc:'run',  type:'vo2',   get date(){return `3 ${tr('month.may')}`},  pace:198, avgHr:176, dist:9.5},
  {disc:'run',  type:'endurance', get date(){return `7 ${tr('month.may')}`}, pace:300, avgHr:148, dist:21.0, dec:2.7},
  {disc:'hyrox',type:'hyrox', get date(){return `15 ${tr('month.may')}`}, total:4020, wbtime:218, avgHr:165},
  {disc:'hyrox',type:'hyrox', get date(){return `1 ${tr('month.may')}`},  total:4185, wbtime:245, avgHr:162},
];
function sessionType(s){
  if(s.disc==='hyrox') return 'hyrox';
  const t=(s.title||'').toLowerCase();
  if(/vma|vo2|fractionn|interval|30\/30|400|800/.test(t)) return 'vo2';
  if(/seuil|tempo|ftp|threshold/.test(t)) return 'seuil';
  if(/endurance|longue|sortie|footing|récup/.test(t)) return 'endurance';
  return 'seuil';
}
const SIM_METRICS = {
  bike:[ {k:'np',label:'NP',fmt:v=>Math.round(v)+' W',better:'high'},
         {k:'ifv',label:'IF',fmt:v=>(+v).toFixed(2),better:'high'},
         {k:'avgHr',get label(){return tr('simMetric.avgHr')},fmt:v=>Math.round(v)+' bpm',better:'low'},
         {k:'dist',get label(){return tr('simMetric.dist')},fmt:v=>(+v).toFixed(0)+' km',better:'high'} ],
  run:[  {k:'pace',get label(){return tr('simMetric.pace')},fmt:v=>fmtPace(v)+'/km',better:'low'},
         {k:'avgHr',get label(){return tr('simMetric.avgHr')},fmt:v=>Math.round(v)+' bpm',better:'low'},
         {k:'dist',get label(){return tr('simMetric.dist2')},fmt:v=>(+v).toFixed(1)+' km',better:'high'} ],
  hyrox:[{k:'total',get label(){return tr('simMetric.total')},fmt:v=>fmtClock(v/60),better:'low'},
         {k:'wbtime',label:'Wall balls',fmt:v=>fmtClock(v/60),better:'low'},
         {k:'avgHr',get label(){return tr('simMetric.avgHr')},fmt:v=>Math.round(v)+' bpm',better:'low'} ],
};
function currentSimMetrics(s, data){
  if(s.disc==='bike'){ const ftp=lapFTPval();
    const np=Math.round(Math.pow(data.pts.reduce((a,p)=>a+Math.pow(p.pw,4),0)/data.pts.length,0.25));
    return {np, ifv:+(np/ftp).toFixed(2), avgHr:data.avgHr, dist:data.dist}; }
  if(s.disc==='run') return {pace:Math.round(3600/data.avgSpeed), avgHr:data.avgHr, dist:data.dist};
  return null;
}
function injectSimCss(){
  if(document.getElementById('pf-sim-css')) return;
  const st=document.createElement('style'); st.id='pf-sim-css';
  st.textContent=`
  .sim-table{display:flex;flex-direction:column}
  .sim-row{display:grid;grid-template-columns:1.2fr 1fr repeat(var(--ncols,1),1fr);gap:8px;align-items:center;padding:8px 6px;border-bottom:1px solid var(--line);font-size:12.5px}
  .sim-row span{text-align:right;font-family:var(--font-data);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .sim-row span:first-child{text-align:left}
  .sim-row.sim-head{border-bottom:1px solid var(--line-strong)}
  .sim-row.sim-head span{font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:700;font-family:var(--font-ui,inherit)}
  .sim-row .sim-met{color:var(--soft);font-family:var(--font-ui,inherit)}
  .sim-cur{color:var(--accent)}
  .an-sim-empty{color:var(--muted);font-size:12.5px;padding:6px 0}`;
  document.head.appendChild(st);
}
function renderSimilar(disc, type, cur){
  const wrap=document.getElementById('anSimilarWrap'); if(!wrap) return;
  // Compte réel (10/11/2026) : la comparaison s'appuyait sur un historique de démo (SESSION_HISTORY).
  // Tant qu'elle n'est pas branchée sur les vraies séances passées, on ne l'affiche pas.
  if(window.PF?.user){ wrap.style.display='none'; return; }
  if(disc==='swim'||!cur){ wrap.style.display='none'; return; }
  wrap.style.display=''; injectSimCss();
  const box=document.getElementById('anSimilar');
  const TYPELBL={seuil:tr('simType.threshold'),vo2:tr('simType.vo2'),endurance:tr('simType.endurance'),hyrox:'Hyrox'};
  const matches=SESSION_HISTORY.filter(h=>h.disc===disc&&h.type===type).slice(0,2);
  if(!matches.length){ box.innerHTML=`<p class="an-sim-empty">${tr('simType.noComparable', {type:TYPELBL[type]||type})}</p>`; return; }
  const M=SIM_METRICS[disc]||[];
  const head=`<div class="sim-row sim-head"><span>${TYPELBL[type]||type}</span><span class="sim-cur">${tr('simType.thisSession')}</span>${matches.map(m=>`<span>${m.date}</span>`).join('')}</div>`;
  const rows=M.map(met=>{
    const cv=cur[met.k], hasCur=cv!=null&&cv!==0;
    const cells=matches.map(m=>{ const pv=m[met.k]; if(pv==null) return '<span>—</span>';
      if(!hasCur) return `<span>${met.fmt(pv)}</span>`;
      const d=cv-pv, improved=met.better==='high'?d>0:d<0, arrow=Math.abs(d)<1e-6?'':(improved?'▲':'▼');
      const col=!arrow?'var(--muted)':(improved?'var(--good)':'var(--bike)');
      return `<span>${met.fmt(pv)} <em style="font-style:normal;font-size:11px;color:${col}">${arrow}</em></span>`; }).join('');
    return `<div class="sim-row"><span class="sim-met">${met.label}</span><span class="sim-cur"><b>${hasCur?met.fmt(cv):'—'}</b></span>${cells}</div>`;
  }).join('');
  box.innerHTML=`<div class="sim-table" style="--ncols:${matches.length}">${head}${rows}</div>`;
}

/* ============================================================
   DÉCOUPLAGE (aerobic decoupling — Pw:Hr vélo · Pa:Hr course)
   ------------------------------------------------------------
   Mesure la dérive du couple "effort produit / coût cardiaque"
   au fil de l'effort. On exclut l'échauffement, on coupe le
   corps de séance en 2 moitiés égales, et on compare le ratio
   d'efficacité de chaque moitié :
     vélo  : ratio = Puissance / FC          (Pw:Hr)
     course: ratio = allure corrigée pente / FC  (Pa:Hr, via gap)
   Découplage % = (ratio 1ʳᵉ moitié − ratio 2ᵉ moitié) / ratio 1ʳᵉ × 100
   < 5 % = aérobie solide ; 5-10 % = dérive modérée ; > 10 % = forte dérive.
   Affiché côté COACH uniquement, sur séances endurance/seuil.
   ============================================================ */
function decoupleRelevant(disc, type){ return (disc==='bike'||disc==='run') && (type==='endurance'||type==='seuil'); }
function effRatio(p, disc){ if(!p.hr) return 0; return disc==='bike' ? p.pw/p.hr : p.gap/p.hr; }
function computeDecouple(data, disc){
  const pts=data.pts; if(!pts||pts.length<8) return null;
  const totalT=pts[pts.length-1].t;
  const warm=Math.min(10, totalT*0.15);                 // échauffement exclu (~10 min ou 15%)
  const body=pts.filter(p=>p.t>=warm && p.hr>0 && (disc!=='bike'||p.pw>0));
  if(body.length<6) return null;
  const tStart=body[0].t, tEnd=body[body.length-1].t, mid=(tStart+tEnd)/2;
  const h1=body.filter(p=>p.t<mid), h2=body.filter(p=>p.t>=mid);
  if(h1.length<2||h2.length<2) return null;
  const avg=(arr,f)=>arr.reduce((a,p)=>a+f(p),0)/arr.length;
  const r1=avg(h1,p=>effRatio(p,disc)), r2=avg(h2,p=>effRatio(p,disc));
  if(!r1) return null;
  return {pct:(r1-r2)/r1*100, r1, r2, warm, mid};
}
function decoupleVerdict(pct){
  if(pct<5)  return {c:'var(--good)', lbl:tr('decouple.solidAerobic')};
  if(pct<=10) return {c:'var(--bike)', lbl:tr('decouple.moderateDrift')};
  return {c:'var(--run)', lbl:tr('decouple.strongDrift')};
}
function decoupleInterp(type, pct, disc){
  if(type==='endurance'){
    if(pct<5)  return tr('decouple.endLow');
    if(pct<=10) return tr('decouple.endMid');
    return tr('decouple.endHigh');
  }
  // seuil / LT1
  if(pct<5)  return tr('decouple.thrLow');
  if(pct<=10) return tr('decouple.thrMid');
  return tr('decouple.thrHigh');
}
function injectDecoupleCss(){
  if(document.getElementById('pf-dc-css')) return;
  const st=document.createElement('style'); st.id='pf-dc-css';
  st.textContent=`
  /* Stat (chiffre + pill) à gauche, explication détachée dans son propre
     encadré à droite (23/09/2026 : l'ancienne version fourrait le texte
     d'interprétation dans la même ligne flex que le %, il finissait écrasé/
     coupé — perçu comme "trop abstrait". Explication maintenant en 2 lignes
     nettes : ce que le découplage mesure, puis ce qu'il indique pour ce run). */
  #anDecoupleKpi{display:flex;align-items:stretch;gap:16px;margin:2px 0 12px;flex-wrap:wrap}
  .an-dc-stat{display:flex;align-items:center;gap:14px;flex:none}
  .an-dc-big{font-family:var(--font-data);font-size:32px;font-weight:700;line-height:1;color:var(--dcv,var(--good))}
  .an-dc-pill{display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:700;padding:5px 12px;border-radius:99px;background:color-mix(in srgb,var(--dcv,var(--good)) 14%,transparent);color:var(--dcv,var(--good));border:1px solid color-mix(in srgb,var(--dcv,var(--good)) 42%,transparent)}
  .an-dc-pill .dot{width:8px;height:8px;border-radius:50%;background:var(--dcv,var(--good));box-shadow:0 0 8px var(--dcv,var(--good))}
  .an-dc-box{flex:1;min-width:260px;border:1px solid var(--line);border-left:3px solid var(--dcv,var(--good));border-radius:9px;background:var(--panel-2);padding:9px 13px;display:flex;flex-direction:column;gap:4px;justify-content:center}
  .an-dc-what{font-size:11.5px;color:var(--muted);line-height:1.4}
  .an-dc-txt{font-size:12.5px;color:var(--soft);line-height:1.45;font-weight:600}
  .an-dc-trend{display:flex;align-items:flex-end;gap:12px;margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}
  .an-dc-tlabel{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:700;align-self:center}
  .an-dc-bar{display:flex;flex-direction:column;align-items:center;gap:5px;font-family:var(--font-data);font-size:9.5px;color:var(--muted)}
  .an-dc-bar i{display:block;width:28px;border-radius:5px 5px 0 0;background:var(--bc,var(--muted));opacity:.85}
  .an-dc-bar.cur i{opacity:1;outline:1px solid var(--accent);outline-offset:1px}`;
  document.head.appendChild(st);
}
function drawDecouple(data, disc, dc){
  const svg=document.getElementById('anDecouple'); if(!svg) return; svg.innerHTML='';
  const W=720,H=170,P={l:54,r:16,t:14,b:24};
  const pts=data.pts;
  const xs=i=>P.l+i/(pts.length-1)*(W-P.l-P.r);
  // ratio d'efficacité lissé (fenêtre glissante) stocké sur chaque point
  const raw=pts.map(p=>effRatio(p,disc));
  const win=Math.max(2,Math.round(pts.length/14));
  pts.forEach((p,i)=>{ let s=0,n=0; for(let j=Math.max(0,i-win);j<=Math.min(pts.length-1,i+win);j++){ if(raw[j]>0){s+=raw[j];n++;} } p._dr=n?s/n:0; });
  const vals=pts.map(p=>p._dr).filter(v=>v>0);
  const vMax=Math.max(...vals)*1.06, vMin=Math.min(...vals)*0.94;
  const y=v=>H-P.b-(v-vMin)/(vMax-vMin)*(H-P.t-P.b);
  for(let g=0;g<=3;g++){ const yv=P.t+g/3*(H-P.t-P.b); svg.insertAdjacentHTML('beforeend',`<line x1="${P.l}" x2="${W-P.r}" y1="${yv}" y2="${yv}" stroke="rgba(148,163,196,.1)"/>`); }
  // bande d'échauffement grisée
  const warmI=pts.findIndex(p=>p.t>=dc.warm);
  const warmX=xs(warmI<1?0:warmI);
  if(warmI>0){ svg.insertAdjacentHTML('beforeend',`<rect x="${P.l}" y="${P.t}" width="${warmX-P.l}" height="${H-P.t-P.b}" fill="rgba(148,163,196,.06)"/><text x="${(P.l+warmX)/2}" y="${P.t+11}" fill="var(--muted)" font-size="8" text-anchor="middle" font-family="var(--font-data)">${tr('decouple.warmupAbbr')}</text>`); }
  // ligne de séparation des 2 moitiés
  let midI=pts.findIndex(p=>p.t>=dc.mid); if(midI<0) midI=Math.floor(pts.length/2);
  const mx=xs(midI), endX=xs(pts.length-1);
  svg.insertAdjacentHTML('beforeend',`<line x1="${mx}" x2="${mx}" y1="${P.t}" y2="${H-P.b}" stroke="var(--muted)" stroke-width="1" stroke-dasharray="4 3" opacity=".6"/>`);
  // segments moyens de chaque moitié
  if(dc.r1>=vMin&&dc.r1<=vMax) svg.insertAdjacentHTML('beforeend',`<line x1="${warmX}" x2="${mx}" y1="${y(dc.r1)}" y2="${y(dc.r1)}" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="2 2" opacity=".85"/><text x="${warmX+4}" y="${y(dc.r1)-4}" fill="var(--accent)" font-size="8.5" font-family="var(--font-data)">${tr('decouple.half1')}</text>`);
  if(dc.r2>=vMin&&dc.r2<=vMax) svg.insertAdjacentHTML('beforeend',`<line x1="${mx}" x2="${endX}" y1="${y(dc.r2)}" y2="${y(dc.r2)}" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="2 2" opacity=".85"/><text x="${endX-4}" y="${y(dc.r2)-4}" fill="var(--accent)" font-size="8.5" font-family="var(--font-data)" text-anchor="end">${tr('decouple.half2')}</text>`);
  // courbe lissée
  let path='';
  pts.forEach((p,i)=>{ const x=xs(i),yy=y(p._dr); path+=(i?'L':'M')+x+' '+yy; });
  svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/>`);
  const fmtR=v=>disc==='bike'?v.toFixed(2):v.toFixed(3);
  [vMin,(vMin+vMax)/2,vMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-7}" y="${y(v)+3}" fill="var(--accent)" font-size="9.5" font-family="var(--font-data)" text-anchor="end">${fmtR(v)}</text>`); });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${disc==='bike'?'W/bpm':'km·h⁻¹/bpm'}</text>`);
  AN_CHARTS.decouple={svg,pts,W,H,P,xs,y:(p)=>y(p._dr),color:'var(--accent)',label:(p)=>fmtR(p._dr)};
  attachCursor('decouple');
}
function renderDecoupleTrend(disc, type, curPct){
  const box=document.getElementById('anDecoupleTrend'); if(!box) return;
  // Compte réel (10/11/2026) : la comparaison s'appuyait sur un historique de démo (SESSION_HISTORY).
  // Tant qu'elle n'est pas branchée sur les vraies séances passées, on ne l'affiche pas.
  if(window.PF?.user){ box.style.display='none'; return; }
  const hist=SESSION_HISTORY.filter(h=>h.disc===disc&&h.type===type&&h.dec!=null).slice(0,3).reverse();
  const all=[...hist.map(h=>({date:h.date,dec:h.dec,cur:false})),{date:tr('simType.thisSession'),dec:curPct,cur:true}];
  if(all.length<2){ box.style.display='none'; return; }
  box.style.display='';
  const maxV=Math.max(...all.map(a=>Math.abs(a.dec)),6);
  box.innerHTML=`<span class="an-dc-tlabel">${tr('decouple.trend')}</span>`+all.map(a=>{
    const v=decoupleVerdict(a.dec), h=Math.max(6,Math.abs(a.dec)/maxV*52);
    return `<div class="an-dc-bar ${a.cur?'cur':''}"><b style="color:${v.c}">${a.dec.toFixed(1)}%</b><i style="height:${h}px;--bc:${v.c}"></i><span>${a.date}</span></div>`;
  }).join('');
}
function renderDecouple(s, data){
  const wrap=document.getElementById('anDecoupleWrap'); if(!wrap) return;
  const type=(s.objectif&&s.objectif.type)||sessionType(s);
  if(mode!=='coach' || !decoupleRelevant(s.disc,type)){ wrap.style.display='none'; AN_CHARTS.decouple=null; return; }
  const dc=computeDecouple(data, s.disc);
  if(!dc){ wrap.style.display='none'; AN_CHARTS.decouple=null; return; }
  wrap.style.display=''; injectDecoupleCss();
  const v=decoupleVerdict(dc.pct);
  const kpi=document.getElementById('anDecoupleKpi');
  kpi.style.setProperty('--dcv', v.c);
  const what = s.disc==='bike' ? tr('decouple.whatBike') : tr('decouple.whatRun');
  kpi.innerHTML=`<span class="an-dc-stat">`+
      `<span class="an-dc-big">${dc.pct>=0?'':'−'}${Math.abs(dc.pct).toFixed(1)}%</span>`+
      `<span class="an-dc-pill"><span class="dot"></span>${v.lbl}</span>`+
    `</span>`+
    `<span class="an-dc-box">`+
      `<span class="an-dc-what">${what}</span>`+
      `<span class="an-dc-txt">${decoupleInterp(type, dc.pct, s.disc)}</span>`+
    `</span>`;
  document.getElementById('anDecoupleHint').textContent = s.disc==='bike'?tr('decouple.hintBike'):tr('decouple.hintRun');
  drawDecouple(data, s.disc, dc);
  renderDecoupleTrend(s.disc, type, dc.pct);
}

/* ============================================================
   ASSISTANT IA — Résumé & recommandations par séance (add-on)
   ------------------------------------------------------------
   1. computeSessionBilan : couche DÉTERMINISTE qui lit les vraies
      données (zones FC, %FCmax, temps en zone cible, découplage,
      pics par intervalle). Aucun "deviné".
   2. aiSummary : moteur de RUBRIQUES qui juge la séance PAR RAPPORT
      À SON OBJECTIF et rend verdict + recommandations actionnables.
   En prod : l’edge function `session-summary` envoie ce bilan chiffré
   au modèle IA (prompt caching) qui rédige le texte. En démo, le moteur
   local ci-dessous produit le même type de sortie, marqué « démo ».
   Réservé COACH + add-on payant (gate aiUnlocked()).
   ============================================================ */
// (AI_ADDON_PRICE déclaré plus haut, avant le premier renderSidebar)
function aiUnlocked(){ return window.__pf_aiAddon===true || window.__pf_aiDemo===true; }
// FC max de l'athlète affiché, ou null si non renseignée (28/10/2026) : plus
// de 190 par défaut, qui classait les zones sur un chiffre inventé.
function aiFcMax(){ return (typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF&&ATHLETE_REF.fcMax)?ATHLETE_REF.fcMax:null; }
// Zones FC de L'ATHLÈTE (personnalisées par le coach si renseignées, sinon
// 60/70/80/90 % FC max) — sinon un footing à 72 % serait jugé "trop rapide"
// chez un athlète dont le coach a calé la Z2 jusqu'à 75 %.
function aiHrZone(hr, fcMax){
  if(!fcMax || !hr) return null;
  const p=fcPctOf(hr, fcMax), zs=zonesFor('fc');
  for(let i=0;i<zs.length;i++){ if(p<zs[i][2]) return 'Z'+Math.min(5,i+1); }
  return 'Z'+Math.min(5,Math.max(1,zs.length));
}
function aiTargetZone(type, objectif){ if(objectif&&objectif.zone) return objectif.zone; return {endurance:'Z2', seuil:'Z4', vo2:'Z5'}[type]||'Z3'; }
/* Accélération franche en course : fenêtre glissante d'1 min dont l'allure
   moyenne dépasse de 25 % l'allure médiane du corps de séance (échauffement
   et retour au calme exclus). Renvoie la minute et l'écart, ou null. */
function aiDetectSurge(pts, disc){
  if(disc!=='run' || pts.length<30) return null;
  const T=pts[pts.length-1].t, body=pts.filter(p=>p.t>T*0.1 && p.t<T*0.9 && p.sp>0);
  if(body.length<20) return null;
  const sorted=body.map(p=>p.sp).sort((a,b)=>a-b), med=sorted[Math.floor(sorted.length/2)];
  let best=null, j=0, sum=0;
  for(let i=0;i<body.length;i++){
    sum+=body[i].sp;
    while(body[i].t-body[j].t>1){ sum-=body[j].sp; j++; }
    if(body[i].t-body[j].t<0.75) continue;
    const avg=sum/(i-j+1);
    if(avg>med*1.25 && (!best||avg>best.avg)) best={avg, at:Math.round(body[j].t)};
  }
  return best ? {atMin:best.at, pct:Math.round((best.avg/med-1)*100)} : null;
}
function computeSessionBilan(s, data){
  // Sans consigne lisible (ex. activité montre « Course matinale »), on ne
  // devine plus "seuil" par défaut : la séance est jugée "libre", sans verdict.
  const knownTitle=/vma|vo2|fractionn|interval|30\/30|400|800|seuil|tempo|ftp|threshold|endurance|longue|sortie|footing|récup/i.test(s.title||'');
  const objectif=s.objectif||null, type=(objectif&&objectif.type)||(knownTitle?sessionType(s):'libre'), fcMax=aiFcMax(), target=aiTargetZone(type, objectif);
  const pts=data.pts, n=pts.length||1;
  const zc={Z1:0,Z2:0,Z3:0,Z4:0,Z5:0};
  pts.forEach(p=>{ const z=aiHrZone(p.hr,fcMax); if(z) zc[z]++; });
  const zonePct={}; Object.keys(zc).forEach(z=>zonePct[z]=Math.round(zc[z]/n*100));
  const dc=computeDecouple(data, s.disc);
  const hardReps=(data.laps||[]).filter(l=>l.hard).map(l=>({
    n:l.n, peakPct:fcMax?Math.round(l.maxHr/fcMax*100):null, avgPct:fcMax?Math.round(l.avgHr/fcMax*100):null,
    avgSpeed:l.avgSpeed, avgPower:l.avgPower, paceSec:Math.round(3600/Math.max(l.avgSpeed,1)) }));
  // dérive cardiaque : FC moyenne de la 2ᵉ moitié vs la 1ʳᵉ (en bpm)
  const half=Math.floor(n/2);
  const hr1=pts.slice(0,half).reduce((a,p)=>a+p.hr,0)/Math.max(half,1);
  const hr2=pts.slice(half).reduce((a,p)=>a+p.hr,0)/Math.max(n-half,1);
  return { type, disc:s.disc, objectif, target,
    plannedDur:s.dur||null, plannedTss:s.tss||null, hrDrift:+(hr2-hr1).toFixed(1),
    dur:Math.round(pts[pts.length-1].t), dist:+(data.dist||0).toFixed(1),
    avgHr:data.avgHr, maxHr:data.maxHr, fcMax, fcMaxMissing:!fcMax,
    pctFcMax:fcMax?Math.round(data.maxHr/fcMax*100):null, avgPctFcMax:fcMax?Math.round(data.avgHr/fcMax*100):null,
    zonePct, timeInTarget:zonePct[target]||0, decouple:dc?+dc.pct.toFixed(1):null,
    hardReps, np:(s.disc==='bike'?((currentSimMetrics(s,data)||{}).np||0):0),
    hasHr:(data.avgHr||0)>0 && !!fcMax, surge:aiDetectSurge(pts, s.disc),
    aboveTargetPct:['Z1','Z2','Z3','Z4','Z5'].slice(+String(target).replace('Z','')||5).reduce((a,z)=>a+(zonePct[z]||0),0) };
}
/* ============================================================
   VERDICT EN UNE PHRASE (24/10/2026) — demande coach :
   consigne respectée → "Footing respectant la cible." ; sinon UNE
   phrase qui dit ce qui n'a pas été (trop vite, sprint au milieu,
   dérive cardiaque, séries trop dures…). Chaque constat vient d'une
   mesure du bilan, rien n'est inventé. Les chiffres détaillés restent
   consultables, repliés sous "Détails".
   ============================================================ */
function aiSessionLabel(b){
  if(b.type==='endurance') return tr(b.disc==='bike'?'aiv.lblRide':b.disc==='swim'?'aiv.lblSwim':'aiv.lblEasy');
  if(b.type==='seuil') return tr('aiv.lblThr');
  if(b.type==='vo2') return tr('aiv.lblInt');
  return tr('aiv.lblSession');
}
function aiIssues(b){
  const out=[]; // {t, major}
  if(b.type==='endurance'){
    if(b.aboveTargetPct>=25) out.push({t:tr('aiv.tooFast',{pct:b.aboveTargetPct, zone:b.target}), major:b.aboveTargetPct>=40});
    if(b.surge) out.push({t:tr('aiv.surge',{min:b.surge.atMin, pct:b.surge.pct}), major:false});
    else if(b.pctFcMax>=90) out.push({t:tr('aiv.peak',{pct:b.pctFcMax}), major:false});
    if(b.decouple!=null && b.decouple>=5) out.push({t:tr('aiv.drift',{pct:b.decouple}), major:b.decouple>=8});
  } else if(b.type==='seuil'){
    if((b.zonePct.Z5||0)>=20) out.push({t:tr('aiv.tooHard',{pct:b.zonePct.Z5}), major:true});
    else if(b.timeInTarget<25) out.push({t:tr('aiv.tooEasy',{pct:b.timeInTarget, zone:b.target}), major:true});
    if(b.decouple!=null && b.decouple>=8) out.push({t:tr('aiv.drift',{pct:b.decouple}), major:true});
  } else if(b.type==='vo2'){
    const peaks=b.hardReps.map(r=>r.peakPct), maxPeak=peaks.length?Math.max(...peaks):b.pctFcMax;
    if(maxPeak<90) out.push({t:tr('aiv.repsTooEasy',{pct:maxPeak}), major:true});
    if(b.hardReps.length>1){ const f=b.hardReps[0], l=b.hardReps[b.hardReps.length-1];
      if(l.paceSec-f.paceSec>10) out.push({t:tr('aiv.repsFade',{p1:fmtPace(f.paceSec), p2:fmtPace(l.paceSec)}), major:false}); }
  }
  if(b.plannedDur && b.type!=='libre'){
    const ecart=Math.round((b.dur-b.plannedDur)/b.plannedDur*100);
    if(ecart<-20) out.push({t:tr('aiv.short',{pct:ecart}), major:false});
    if(ecart>25) out.push({t:tr('aiv.long',{pct:ecart}), major:false});
  }
  return out;
}
function aiSummary(s, b){
  const detail=aiDetailSummary(s, b), lbl=aiSessionLabel(b);
  if(!b.hasHr) return {tenu:'libre', headline:tr('aiv.noHr',{lbl}), bullets:[], recos:[]};
  if(b.type==='libre') return {tenu:'libre', headline:tr('aiv.free',{dur:b.dur, pct:b.avgPctFcMax}), bullets:detail.bullets, recos:[]};
  const iss=aiIssues(b);
  if(!iss.length) return {tenu:'oui', headline:tr('aiv.ok',{lbl}), bullets:detail.bullets, recos:[]};
  const major=iss.some(x=>x.major);
  const headline=lbl+' : '+iss.slice(0,3).map(x=>x.t).join(', ')+(major?tr('aiv.notDone'):'.');
  return {tenu:major?'non':'partiel', headline, bullets:detail.bullets, recos:detail.recos.slice(0,1)};
}
function aiDetailSummary(s, b){
  const recos=[], bullets=[]; let tenu='partiel', headline='';
  // conformité au plan : la séance réalisée correspond-elle à la séance prévue ?
  if(b.plannedDur){
    const ecart=Math.round((b.dur-b.plannedDur)/b.plannedDur*100);
    bullets.push({s:Math.abs(ecart)<=15?'ok':'warn', t:tr('ai.plannedVsDone', {planned:fmtDur(b.plannedDur), done:fmtDur(b.dur), sign:ecart>=0?'+':'', pct:ecart})});
    if(ecart<-15) recos.push(tr('ai.recoShortened'));
    if(ecart>15) recos.push(tr('ai.recoLengthened'));
  }
  if(b.hrDrift!=null) bullets.push({s:b.hrDrift<5?'ok':(b.hrDrift<8?'warn':'bad'),
    t:tr('ai.hrDrift', {sign:b.hrDrift>=0?'+':'', bpm:b.hrDrift})});
  if(b.type==='endurance'){
    const okDec=b.decouple!=null && b.decouple<5, okZone=b.timeInTarget>=60;
    bullets.push({s:okZone?'ok':'warn', t:tr('ai.pctTimeInZone', {pct:b.timeInTarget, zone:b.target})});
    if(b.decouple!=null) bullets.push({s:okDec?'ok':'bad', t:tr('ai.decouplePct', {pct:b.decouple, verdict:okDec?tr('ai.decoupleOkEnd'):tr('ai.decoupleBadEnd')})});
    bullets.push({s:b.pctFcMax<88?'ok':'warn', t:tr('ai.hrPeak', {pct:b.pctFcMax})});
    if(okZone&&okDec){ tenu='oui'; headline=tr('ai.headlineEndOk'); }
    else { tenu=(okZone||okDec)?'partiel':'non'; headline=tr('ai.headlineEndPartial');
      if(!okDec) recos.push(tr('ai.recoSlowDown'));
      if(!okZone) recos.push(tr('ai.recoTooMuchOutZone', {pct:100-b.timeInTarget})); }
  }
  else if(b.type==='vo2'){
    const peaks=b.hardReps.map(r=>r.peakPct), maxPeak=peaks.length?Math.max(...peaks):b.pctFcMax, reach=maxPeak>=90;
    bullets.push({s:reach?'ok':'bad', t:tr('ai.hrPeakIntervals', {pct:maxPeak})});
    if(b.hardReps.length){ const f=b.hardReps[0], l=b.hardReps[b.hardReps.length-1], drift=l.paceSec-f.paceSec;
      bullets.push({s:Math.abs(drift)<8?'ok':'warn', t:tr('ai.intervalPace', {p1:fmtPace(f.paceSec), p2:fmtPace(l.paceSec), verdict:drift>8?tr('ai.degraded'):drift<-8?tr('ai.negativeSplit'):tr('ai.stable')})}); }
    if(reach){ tenu='oui'; headline=tr('ai.headlineVo2Ok'); }
    else { tenu='non'; headline=tr('ai.headlineVo2Missed');
      recos.push(tr('ai.recoPeaksLow', {pct:maxPeak})); }
    if(b.hardReps.length){ const f=b.hardReps[0], l=b.hardReps[b.hardReps.length-1];
      if(l.paceSec-f.paceSec>10) recos.push(tr('ai.recoStrongDegradation')); }
  }
  else if(b.type==='seuil'){
    const okDec=b.decouple==null||b.decouple<8;
    bullets.push({s:b.timeInTarget>=40?'ok':'warn', t:tr('ai.pctTimeInZone', {pct:b.timeInTarget, zone:b.target})});
    if(b.decouple!=null) bullets.push({s:okDec?'ok':'bad', t:tr('ai.decouplePct', {pct:b.decouple, verdict:okDec?tr('ai.decoupleOkThr'):tr('ai.decoupleBadThr')})});
    bullets.push({s:'ok', t:tr('ai.avgHrPct', {pct:b.avgPctFcMax})});
    if(okDec){ tenu='oui'; headline=tr('ai.headlineThrOk'); }
    else { tenu='non'; headline=tr('ai.headlineThrMissed');
      recos.push(tr('ai.recoHighDecouple')); }
  }
  else {
    bullets.push({s:'ok', t:tr('ai.durAvgHr', {dur:b.dur, hr:b.avgHr, pct:b.avgPctFcMax})});
    bullets.push({s:'ok', t:tr('ai.zoneBreakdown', {z2:b.zonePct.Z2, z3:b.zonePct.Z3, z4:b.zonePct.Z4, z5:b.zonePct.Z5})});
    tenu='oui'; headline=tr('ai.headlineGeneric');
  }
  return {headline, tenu, bullets, recos};
}
function aiVerdictMeta(tenu){ if(tenu==='libre') return {c:'var(--muted)',l:tr('aiVerdict.free')}; return tenu==='oui'?{c:'var(--good)',l:tr('aiVerdict.met')}:tenu==='partiel'?{c:'var(--bike)',l:tr('aiVerdict.partial')}:{c:'var(--run)',l:tr('aiVerdict.missed')}; }
function injectAiCss(){
  if(document.getElementById('pf-ai-css')) return;
  const st=document.createElement('style'); st.id='pf-ai-css';
  st.textContent=`
  .ai-pay{border:1px solid var(--line-strong);border-radius:var(--radius);padding:18px;background:rgba(70,194,216,.07)}
  .ai-pay h5{font-family:var(--font-display);font-size:16px;margin:0 0 3px}
  .ai-pay .ai-sub{color:var(--muted);font-size:12px;margin-bottom:12px}
  .ai-feat{display:flex;flex-direction:column;gap:8px;margin:12px 0;font-size:13px}
  .ai-feat div{display:flex;gap:9px;align-items:flex-start;color:var(--soft);line-height:1.4}
  .ai-feat .ck{color:var(--accent);flex:none}
  .ai-price{font-family:var(--font-data);font-size:26px;font-weight:700;color:var(--ink)}
  .ai-price small{font-size:13px;color:var(--muted);font-weight:400}
  .ai-cta{margin-top:12px;background:var(--accent);color:#04222a;border:none;border-radius:var(--radius-sm);padding:11px 18px;font-weight:700;font-size:13.5px;cursor:pointer;width:100%}
  .ai-cta:hover{filter:brightness(1.08)}
  .ai-loading{display:flex;align-items:center;gap:9px;color:var(--muted);font-size:13px;padding:14px 0}
  .ai-result{border-left:3px solid var(--av,var(--good));padding-left:14px}
  .ai-verdict{display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:12px;color:var(--av);background:color-mix(in srgb,var(--av) 14%,transparent);border:1px solid color-mix(in srgb,var(--av) 40%,transparent);padding:4px 11px;border-radius:99px;margin-bottom:9px}
  .ai-headline{font-size:14.5px;font-weight:600;color:var(--soft);margin-bottom:12px;line-height:1.4}
  .ai-details{margin-bottom:10px}
  .ai-details>summary{cursor:pointer;font-size:12px;color:var(--muted);margin-bottom:8px}
  .ai-bul{display:flex;flex-direction:column;gap:7px;margin-bottom:12px}
  .ai-bul>div{display:flex;gap:9px;align-items:flex-start;font-size:13px;color:var(--soft);line-height:1.4}
  .ai-ico{flex:none;width:14px;font-weight:700}
  .ai-recobox{background:var(--panel-2);border:1px solid var(--line);border-radius:var(--radius-sm);padding:12px 14px;margin-top:4px}
  .ai-recobox h6{margin:0 0 7px;font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--accent);font-weight:700}
  .ai-recobox ul{margin:0;padding-left:18px}
  .ai-recobox li{font-size:13px;color:var(--soft);margin-bottom:5px;line-height:1.45}
  .ai-foot{margin-top:10px;font-size:10.5px;color:var(--muted);font-style:italic}
  .ai-badge-demo{display:inline-block;font-size:9px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--accent);border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);border-radius:99px;padding:2px 7px}
  .ai-trial{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--good);background:color-mix(in srgb,var(--good) 12%,transparent);border:1px solid color-mix(in srgb,var(--good) 40%,transparent);border-radius:99px;padding:3px 10px;margin-bottom:8px}
  .ai-legal{margin-top:9px;font-size:10.5px;color:var(--muted);line-height:1.45}
  .ai-confirm p{font-size:13px;color:var(--soft);margin-bottom:10px}
  .ai-confirm-row{display:flex;gap:8px}
  .ai-confirm-row .btn{flex:none}`;
  document.head.appendChild(st);
}
// Engagements du coach (07/11/2026) : fenêtre obligatoire avant toute
// activation réelle de l'Assistant IA (4 boutons : paywall séance, paywall
// semaine, réglages, carte premium). Acceptation horodatée en base (0091).
function aiTermsGate(go){
  if(!window.PF?.user){ go(); return; }            // démo : rien n'est souscrit
  document.getElementById('aiTermsModal')?.remove();
  const m=document.createElement('div'); m.id='aiTermsModal';
  m.style.cssText='position:fixed;inset:0;z-index:10000;background:rgba(5,8,14,.72);display:grid;place-items:center;padding:16px';
  m.innerHTML=`<div role="dialog" aria-modal="true" aria-labelledby="aiTermsT" style="max-width:460px;width:100%;background:var(--panel,#121A2B);color:var(--text,#F3F6FC);border:1px solid var(--line-strong,rgba(150,165,200,.28));border-radius:14px;padding:20px 20px 16px;font-size:14px;line-height:1.5">
    <h3 id="aiTermsT" style="margin:0 0 10px;font-size:16px"><i class="ic ic-brain"></i> ${tr('aiTerms.title')}</h3>
    <ul style="margin:0 0 12px 18px;padding:0"><li>${tr('aiTerms.l1')}</li><li>${tr('aiTerms.l2')}</li><li>${tr('aiTerms.l3')}</li></ul>
    <label style="display:flex;gap:8px;align-items:center;cursor:pointer;margin-bottom:14px"><input type="checkbox" id="aiTermsOk" style="width:auto"> ${tr('aiTerms.accept')}</label>
    <div style="display:flex;gap:8px;justify-content:flex-end">
      <button class="btn cy-ghost" id="aiTermsNo">${tr('common.no')}</button>
      <button class="btn" id="aiTermsYes">${tr('settings.start14dTrial')}</button>
    </div></div>`;
  document.body.appendChild(m);
  const close=()=>m.remove();
  m.addEventListener('click',e=>{ if(e.target===m) close(); });
  m.querySelector('#aiTermsNo').onclick=close;
  m.querySelector('#aiTermsYes').onclick=()=>{
    const ok=m.querySelector('#aiTermsOk');
    if(!ok.checked){ toast(tr('aiTerms.required'), 'error'); ok.focus(); return; }
    close();
    Promise.resolve(PF.acceptAiTerms?.()).catch(e=>console.warn('[PF] ai terms:',e)).finally(go);
  };
  m.querySelector('#aiTermsOk').focus();
}
function aiPaywallHtml(){
  return `<div class="ai-pay">
    <h5><i class="ic ic-brain"></i> ${tr('ai.paywallTitle')}</h5>
    <div class="ai-sub">${tr('ai.paywallSub')}</div>
    <div class="ai-feat">
      <div><span class="ck"><i class="ic ic-check"></i></span><span>${tr('ai.feat1')}</span></div>
      <div><span class="ck"><i class="ic ic-check"></i></span><span>${tr('ai.feat2')}</span></div>
      <div><span class="ck"><i class="ic ic-check"></i></span><span>${tr('ai.feat3')}</span></div>
    </div>
    <div class="ai-trial">${tr('ai.freeTrial14d')}</div>
    <div class="ai-price">0€<small> ${tr('ai.priceDetail', {price:AI_ADDON_PRICE})}</small></div>
    <button class="ai-cta" id="aiActivate">${tr('settings.start14dTrial')}</button>
    <div class="ai-legal">${tr('ai.legalNote', {price:AI_ADDON_PRICE})}</div>
  </div>`;
}
function aiResultHtml(s, b, r, isDemo, footKeys){
  const v=aiVerdictMeta(r.tenu);
  const ico=st=>st==='ok'?'<span style="color:var(--good)"><i class="ic ic-check"></i></span>':st==='warn'?'<span style="color:var(--bike)"><i class="ic ic-alert-triangle"></i></span>':'<span style="color:var(--run)"><i class="ic ic-x"></i></span>';
  const bul=r.bullets.map(x=>`<div><span class="ai-ico">${ico(x.s)}</span><span>${x.t}</span></div>`).join('');
  const recos=(r.recos||[]).length?`<div class="ai-recobox"><h6>${tr('ai.recommendations')}</h6><ul>${r.recos.map(x=>`<li>${x}</li>`).join('')}</ul></div>`:'';
  const details=(bul||recos)?`<details class="ai-details"><summary>${tr('aiv.details')}</summary><div class="ai-bul">${bul}</div>${recos}</details>`:'';
  // footKeys : override optionnel ([demoKey, realKey]) — la synthèse
  // hebdomadaire (runWeekAi) parle de "la semaine", pas "la séance".
  const [demoKey, realKey] = footKeys || ['ai.footDemo', 'ai.footReal'];
  const foot=isDemo
    ? tr(demoKey)
    : tr(realKey);
  return `<div class="ai-result" style="--av:${v.c}">
    <div class="ai-verdict">${v.l} ${isDemo?`<span class="ai-badge-demo">${tr('ai.demoBadge')}</span>`:''}</div>
    <div class="ai-headline">${r.headline}</div>
    ${details}
    <div class="ai-foot">${foot}</div>
  </div>`;
}
// Rapport complet (28/10/2026, sillance-ai-report.js) : indicateurs calculés
// ici puis rédaction IA. Charge (CTL/ATL) et objectif de course fournis par
// l'app ; ACWR = ATL/CTL, à titre indicatif seulement (prédicteur contesté).
function reportLoad(){
  try{ const d=buildLoadDaily(new Date(),364).at(-1); if(!d) return null;
    // Historique trop court (charge chronique < 15) : ratio et TSB sans valeur
    // (ex. 28/10/2026 : ratio 2,27 sur une CTL de 1 → fatigue « rouge » à tort).
    if(d.ctl < 15) return { note:"historique d'entraînement insuffisant dans Sillance pour évaluer la charge (charge chronique < 15)" };
    return { ctl_forme_chronique:Math.round(d.ctl), atl_fatigue_aigue:Math.round(d.atl), tsb_fraicheur:Math.round(d.tsb),
    }; }catch(e){ return null; }
}
function reportGoal(){ try{ const r=currentRace(); return r ? `${r.name}, dans ${r.days} jours` : null; }catch(e){ return null; } }
// Contrôle de la consigne (28/10/2026, sillance-consigne.js) : règles de code
// (temps dans la cible ; efforts courts et récups jugés à l'allure/puissance,
// jamais à la FC) — l'IA ne fait que rédiger à partir de ce résultat.
function consigneFor(s, data){
  const blocks=(s.blocksV2&&s.blocksV2.blocks)||null;
  if(!window.SilConsigne || !blocks || !blocks.length || !data) return null;
  try{
    return window.SilConsigne.evaluate({ blocks, disc:s.disc, data, refs:ATHLETE_REF,
      zonesOf:k=>zonesFor(k), lineSec:ln=>lineMinutesFor(ln, s.disc)*60 });
  }catch(e){ console.warn('[consigne]', e); return null; }
}
function renderConsigne(s, data){
  const top=document.getElementById('anReportTop'); if(!top) return null;
  let box=document.getElementById('anConsigne');
  if(!box){ box=document.createElement('div'); box.id='anConsigne'; box.style.cssText='margin:6px 0 10px;border:1px solid var(--line);border-radius:12px;padding:12px 14px'; top.insertAdjacentElement('afterend', box); }
  const c = (window.PF?.user && !s._realData) ? null : consigneFor(s, data);
  if(!c){ box.style.display='none'; return null; }
  box.style.display = mode==='coach' ? '' : 'none';
  const V={validee:['var(--good)',tr('consigne.ok')], partielle:['var(--bike)',tr('consigne.partial')], non_conforme:['var(--run)',tr('consigne.bad')]}[c.verdict]||['var(--muted)',tr('consigne.na')];
  const dot={ok:'var(--good)',partial:'var(--bike)',bad:'var(--run)',info:'var(--swim)',na:'var(--muted)'};
  box.innerHTML=`<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
      <strong style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)">${tr('consigne.title')}</strong>
      <span style="font-weight:800;color:${V[0]};border:1px solid ${V[0]};border-radius:99px;padding:3px 10px;font-size:12px">${V[1]}</span></div>
    <ul style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:13.5px;line-height:1.45">
      ${c.lignes.map(l=>`<li style="display:flex;gap:8px"><span style="flex:none;width:8px;height:8px;border-radius:50%;margin-top:6px;background:${dot[l.status]||dot.na}"></span><span>${dispoSafe(l.text)}</span></li>`).join('')}
    </ul>
    <div class="club-hint" style="margin-top:8px">${tr('consigne.method')} ${dispoSafe(c.methode)}</div>`;
  return c;
}
function renderReportBtn(s, data){
  const wrap=document.getElementById('anAiWrap'); if(!wrap || !window.SilAiReport) return;
  // Bouton aussi en HAUT de l'analyse (28/10/2026 : en bas seulement, il
  // fallait faire défiler toute la fenêtre pour le trouver) + alerte quand la
  // FC max de l'athlète n'est pas renseignée (zones non calculables).
  const title=document.getElementById('anTitle');
  if(title){
    let top=document.getElementById('anReportTop');
    if(!top){ top=document.createElement('div'); top.id='anReportTop'; top.style.cssText='display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:8px 0 4px'; title.insertAdjacentElement('afterend', top); }
    top.style.display = mode==='coach' ? 'flex' : 'none';
    const noFc = !(ATHLETE_REF && ATHLETE_REF.fcMax);
    top.innerHTML=`<button class="btn" id="anReportTopBtn"><i class="ic ic-brain"></i> ${tr('rep.btn')}</button>`
      + (noFc ? `<span class="club-hint" style="color:var(--bike)"><i class="ic ic-alert-triangle"></i> ${tr('analysis.fcMaxMissing')}</span>` : '');
  }
  let rb=document.getElementById('anReportBtn');
  if(!rb){ rb=document.createElement('button'); rb.id='anReportBtn'; rb.className='btn ghost'; rb.style.cssText='margin-top:10px;width:100%'; wrap.appendChild(rb); }
  rb.innerHTML=`<i class="ic ic-brain"></i> ${tr('rep.btn')}`;
  // Compte réel sans activité de montre : jamais de rapport sur les données d'exemple.
  const realData = (window.PF?.user && !s._realData) ? null : data;
  rb.onclick=()=> window.SilAiReport.open({ session:s, data:realData, ref:ATHLETE_REF, zones:zonesFor('fc'),
    speedZones:zonesFor('vma'), load:reportLoad(), goal:reportGoal(), athleteId: s.athleteId || (rosterIsReal ? currentAthleteId : null) });
  const tb=document.getElementById('anReportTopBtn'); if(tb) tb.onclick=rb.onclick;
  const cons=renderConsigne(s, data);
  rb.onclick=()=> window.SilAiReport.open({ session:s, data:realData, ref:ATHLETE_REF, zones:zonesFor('fc'),
    speedZones:zonesFor('vma'), load:reportLoad(), goal:reportGoal(), consigne:cons, athleteId: s.athleteId || (rosterIsReal ? currentAthleteId : null) });
  if(tb) tb.onclick=rb.onclick;
}
function renderAi(s, data){
  const wrap=document.getElementById('anAiWrap'); if(!wrap) return;
  if(mode!=='coach'){ wrap.style.display='none'; return; }
  wrap.style.display=''; injectAiCss();
  renderReportBtn(s, data);
  const body=document.getElementById('anAiBody'); if(!body) return;
  if(window.PF?.user && !s._realData){ body.innerHTML=`<p class="club-hint">${tr('aiv.noFile')}</p>`; return; }
  if(!aiUnlocked()){
    body.innerHTML=aiPaywallHtml();
    const btn=document.getElementById('aiActivate');
    if(btn) btn.onclick=()=>{
      // En prod (connecté) : vrai checkout Stripe de l'add-on. En démo : déverrouillage immédiat.
      if(window.PF?.user && PF.subscribeAiAddon){ aiTermsGate(()=>PF.subscribeAiAddon().catch(e=>console.warn('[PF] ai-addon:',e))); return; }
      window.__pf_aiDemo=true; renderAi(s, data); toast(tr('toast.assistantIaActiveDemo'));
    };
    return;
  }
  body.innerHTML=`<div class="ai-loading"><span class="ai-dot"></span> ${tr('ai.analyzingInProgress')}</div>`;
  const b=computeSessionBilan(s, data);
  b.label=aiSessionLabel(b); b.constats=(b.hasHr&&b.type!=='libre')?aiIssues(b).map(x=>({texte:x.t, majeur:x.major})):[];
  // Séance construite avec des cibles : le contrôle de consigne (règles de code,
  // piège des intervalles géré) remplace l'heuristique sur la FC moyenne.
  const cons=consigneFor(s, data);
  if(cons && cons.verdict){ b.constats=cons.constats; b.type=b.type==='libre'?'consigne':b.type; b.controle_consigne={verdict:cons.verdict, lignes:cons.lignes.map(l=>l.text)}; }
  // Connecté + add-on réel (pas juste le déverrouillage démo) → vrai résumé IA.
  if(window.PF?.user && window.__pf_aiAddon===true && typeof PF.summarizeSession==='function'){
    const sessionKey='v3|'+String(s.id || (s.title+'|'+(s.dur||'')+'|'+(s._realData?.provider_activity_id||'')));
    PF.summarizeSession({
      session_key: sessionKey,
      bilan: b,
      athlete_id: s.athleteId || (mode==='coach' && rosterIsReal ? currentAthleteId : null),
      discipline: s.disc,
      objective: (s.objectif&&s.objectif.type) || b.type,
    }).then(r=>{
      if(r && r.error){
        if(r.error==='add_on_required') window.__pf_aiAddon=false;
        const rl=aiSummary(s, b); body.innerHTML=aiResultHtml(s, b, rl, true);
        window.SilAiPopup?.showError({ kind:'session', detail: r.detail || r.error });
        return;
      }
      const mapped={headline:r.headline, tenu:r.verdict, bullets:(r.bullets||[]).map(x=>({s:x.status,t:x.text})), recos:r.recos||[]};
      body.innerHTML=aiResultHtml(s, b, mapped, false);
      // Résultat tout juste généré : fenêtre bien visible. Relu du cache
      // (séance déjà analysée) : seulement en ligne, pour ne pas ré-ouvrir
      // la fenêtre à chaque consultation de la séance.
      if(!r.cached) window.SilAiPopup?.show({ kind:'session', title: s.title, result: mapped });
    }).catch(e=>{
      console.warn('[PF] summarizeSession échoué :', e);
      const rl=aiSummary(s, b); body.innerHTML=aiResultHtml(s, b, rl, true);
      window.SilAiPopup?.showError({ kind:'session', detail:'network' });
    });
  } else {
    setTimeout(()=>{
      const r=aiSummary(s, b);
      body.innerHTML=aiResultHtml(s, b, r, true);
    }, 450);
  }
}

/* ---- curseur interactif : valeur exacte au survol ---- */
function fmtClock(min){ const s=Math.round(min*60); const h=Math.floor(s/3600),m=Math.floor((s%3600)/60),ss=s%60;
  return (h?h+':':'')+String(m).padStart(h?2:1,'0')+':'+String(ss).padStart(2,'0'); }

function attachCursor(key){
  const C=AN_CHARTS[key]; if(!C) return;
  const {svg,pts,W,H,P,xs}=C;
  // éléments du curseur (ligne + point + halo)
  const line=document.createElementNS('http://www.w3.org/2000/svg','line');
  line.setAttribute('stroke','var(--muted)'); line.setAttribute('stroke-width','1'); line.setAttribute('stroke-dasharray','3 3');
  line.setAttribute('y1',P.t); line.setAttribute('y2',H-P.b); line.style.opacity='0'; line.style.pointerEvents='none';
  const dot=document.createElementNS('http://www.w3.org/2000/svg','circle');
  dot.setAttribute('r','4'); dot.setAttribute('fill','var(--ink)'); dot.setAttribute('stroke',C.color); dot.setAttribute('stroke-width','2');
  dot.style.opacity='0'; dot.style.pointerEvents='none';
  // zone de capture transparente
  const hit=document.createElementNS('http://www.w3.org/2000/svg','rect');
  hit.setAttribute('x',P.l); hit.setAttribute('y',P.t); hit.setAttribute('width',W-P.l-P.r); hit.setAttribute('height',H-P.t-P.b);
  hit.setAttribute('fill','transparent'); hit.style.cursor='crosshair';
  svg.appendChild(line); svg.appendChild(dot); svg.appendChild(hit);

  const move=(evt)=>{
    const r=svg.getBoundingClientRect();
    const cx=evt.clientX!==undefined?evt.clientX:(evt.touches&&evt.touches[0].clientX);
    // position en coordonnées viewBox
    const vbX=(cx-r.left)/r.width*W;
    // index le plus proche
    let i=Math.round((vbX-P.l)/(W-P.l-P.r)*(pts.length-1));
    i=Math.max(0,Math.min(pts.length-1,i));
    const x=xs(i), p=pts[i];
    // déplace le curseur sur TOUS les graphes synchronisés
    syncCursor(i);
    showAnTip(evt, i);
  };
  hit.addEventListener('mousemove',move);
  hit.addEventListener('touchmove',e=>{ move(e); });
  hit.addEventListener('mouseleave',hideAnCursor);
  hit.addEventListener('touchend',hideAnCursor);
  C.line=line; C.dot=dot; C.hit=hit;
}

/* synchronise le curseur vertical sur les 3 graphes à l'index i */
function syncCursor(i){
  ['speed','hr','elev','power','decouple','cadence','steplen'].forEach(k=>{
    const C=AN_CHARTS[k]; if(!C||!C.line) return;
    const x=C.xs(i), p=C.pts[i];
    C.line.setAttribute('x1',x); C.line.setAttribute('x2',x); C.line.style.opacity='1';
    C.dot.setAttribute('cx',x); C.dot.setAttribute('cy',C.y(p)); C.dot.style.opacity='1';
  });
}
function hideAnCursor(){
  ['speed','hr','elev','power','decouple','cadence','steplen'].forEach(k=>{ const C=AN_CHARTS[k]; if(C&&C.line){ C.line.style.opacity='0'; C.dot.style.opacity='0'; } });
  const tip=document.getElementById('anTip'); if(tip) tip.style.opacity='0';
}
/* tooltip avec toutes les valeurs au point i (temps exact + vitesse + FC + alt) */
function showAnTip(evt, i){
  let tip=document.getElementById('anTip');
  if(!tip){ tip=document.createElement('div'); tip.id='anTip'; document.body.appendChild(tip);
    tip.style.cssText='position:fixed;z-index:90;pointer-events:none;background:var(--panel-2);border:1px solid var(--line-strong);'+
      'border-radius:var(--radius-sm);padding:9px 12px;font-family:var(--font-data);font-size:12px;box-shadow:0 10px 30px rgba(0,0,0,.5);'+
      'opacity:0;transition:opacity .1s;white-space:nowrap'; }
  const sp=AN_CHARTS.speed, hr=AN_CHARTS.hr, el=AN_CHARTS.elev, pw=AN_CHARTS.power;
  const p=(sp||hr).pts[i];
  let html=`<div style="color:var(--muted);margin-bottom:4px">⏱ ${fmtClock(p.t)}</div>`;
  if(sp) html+=`<div style="color:var(--swim);font-weight:700">${sp.label(p)}</div>`;
  if(pw) html+=`<div style="color:var(--bike);font-weight:700">${pw.label(p)}</div>`;
  if(hr) html+=`<div style="color:var(--run);font-weight:700">${hr.label(p)}</div>`;
  if(el) html+=`<div style="color:var(--bike)">${Math.round(p.alt)} m · ${tr('analysis.grade')} ${p.grade>0?'+':''}${p.grade.toFixed(1)}%</div>`;
  const dcc=AN_CHARTS.decouple; if(dcc&&p._dr) html+=`<div style="color:var(--accent)">${tr('analysis.effAbbr')} ${dcc.label(p)}</div>`;
  const cad=AN_CHARTS.cadence; if(cad&&p._cadReal) html+=`<div style="color:var(--accent)">${cad.label(p)}</div>`;
  const stl=AN_CHARTS.steplen; if(stl&&p.stepLen) html+=`<div style="color:var(--strength)">${stl.label(p)}</div>`;
  tip.innerHTML=html;
  const x=(evt.clientX!==undefined?evt.clientX:evt.touches[0].clientX)+14;
  const y=(evt.clientY!==undefined?evt.clientY:evt.touches[0].clientY)+14;
  tip.style.left=Math.min(x, window.innerWidth-160)+'px';
  tip.style.top=y+'px'; tip.style.opacity='1';
}

/* ============================================================
   ZOOM GRAPHE — vue détaillée d'un des graphes de AN_CHARTS
   ------------------------------------------------------------
   Molette = zoome autour du curseur (rétrécit la fenêtre d'index
   affichée) ; glisser-déposer = déplace la fenêtre. L'axe Y se
   recalcule sur le MIN/MAX du segment visible (pas celui de toute
   l'activité) : c'est ce qui donne le détail plus fin en zoomant.
   ============================================================ */
const ZOOM_W=880, ZOOM_H=360, ZOOM_P={l:60,r:20,t:16,b:34};
const ZOOM = {key:null, i0:0, i1:0, dragging:false, startX:0, startI0:0, startI1:0, xs:null, yFn:null, _wired:false};
const ZOOM_TITLES = {power:'Puissance (W)', speed:tr('chart.speedHeading')||'Vitesse/allure', hr:tr('analysis.heartRate')||'Fréquence cardiaque', elev:"Profil d'altitude"};

function openChartZoom(key){
  const C=AN_CHARTS[key]; if(!C||!C.pts||C.pts.length<2) return;
  ZOOM.key=key; ZOOM.i0=0; ZOOM.i1=C.pts.length-1;
  document.getElementById('zoomTitle').textContent = ZOOM_TITLES[key] || '';
  wireZoomOnce();
  document.getElementById('zoomOverlay').classList.add('open');
  drawZoom();
}
function closeChartZoom(){ document.getElementById('zoomOverlay').classList.remove('open'); }

function wireZoomOnce(){
  if(ZOOM._wired) return; ZOOM._wired=true;
  const svg=document.getElementById('zoomSvg');
  svg.addEventListener('wheel', e=>{
    const C=AN_CHARTS[ZOOM.key]; if(!C) return;
    e.preventDefault();
    const total=C.pts.length, r=svg.getBoundingClientRect();
    const mx=(e.clientX-r.left)/r.width*ZOOM_W;
    const frac=Math.min(1,Math.max(0,(mx-ZOOM_P.l)/(ZOOM_W-ZOOM_P.l-ZOOM_P.r)));
    const span=ZOOM.i1-ZOOM.i0;
    const factor=e.deltaY<0?0.82:1.22;
    const newSpan=Math.max(8,Math.min(total-1,Math.round(span*factor)));
    const center=ZOOM.i0+frac*span;
    let ni0=Math.round(center-frac*newSpan), ni1=ni0+newSpan;
    if(ni0<0){ ni1-=ni0; ni0=0; }
    if(ni1>total-1){ ni0-=(ni1-(total-1)); ni1=total-1; }
    ZOOM.i0=Math.max(0,ni0); ZOOM.i1=Math.min(total-1,ni1);
    drawZoom();
  }, {passive:false});
  svg.addEventListener('mousedown', e=>{
    ZOOM.dragging=true; ZOOM.startX=e.clientX; ZOOM.startI0=ZOOM.i0; ZOOM.startI1=ZOOM.i1;
    svg.classList.add('panning');
  });
  window.addEventListener('mousemove', e=>{
    if(!ZOOM.dragging) return;
    const C=AN_CHARTS[ZOOM.key]; if(!C) return;
    const total=C.pts.length, r=svg.getBoundingClientRect();
    const dxVb=(e.clientX-ZOOM.startX)/r.width*ZOOM_W;
    const span=ZOOM.startI1-ZOOM.startI0;
    const dIdx=Math.round(-dxVb/(ZOOM_W-ZOOM_P.l-ZOOM_P.r)*span);
    let ni0=ZOOM.startI0+dIdx, ni1=ZOOM.startI1+dIdx;
    if(ni0<0){ ni1-=ni0; ni0=0; }
    if(ni1>total-1){ ni0-=(ni1-(total-1)); ni1=total-1; }
    ZOOM.i0=Math.max(0,ni0); ZOOM.i1=Math.min(total-1,ni1);
    drawZoom();
  });
  window.addEventListener('mouseup', ()=>{ if(ZOOM.dragging){ ZOOM.dragging=false; svg.classList.remove('panning'); } });
  svg.addEventListener('mousemove', e=>{ if(!ZOOM.dragging) zoomTip(e); });
  svg.addEventListener('mouseleave', hideZoomTip);
  document.getElementById('zoomReset').onclick=()=>{ const C=AN_CHARTS[ZOOM.key]; if(C){ ZOOM.i0=0; ZOOM.i1=C.pts.length-1; drawZoom(); } };
  document.getElementById('zoomClose').onclick=closeChartZoom;
  document.getElementById('zoomOverlay').addEventListener('click', e=>{ if(e.target.id==='zoomOverlay') closeChartZoom(); });
}

function drawZoom(){
  const C=AN_CHARTS[ZOOM.key]; if(!C) return;
  const svg=document.getElementById('zoomSvg'); svg.innerHTML='';
  const {i0,i1}=ZOOM, pts=C.pts, span=i1-i0;
  const xs=i=>ZOOM_P.l+(i-i0)/span*(ZOOM_W-ZOOM_P.l-ZOOM_P.r);
  const vals=[]; for(let i=i0;i<=i1;i++) vals.push(C.raw(pts[i]));
  const lo=Math.min(...vals), hi=Math.max(...vals), pad=Math.max(1,(hi-lo)*0.08);
  const vMax=hi+pad, vMin=Math.max(0,lo-pad);
  const y=v=>ZOOM_H-ZOOM_P.b-(v-vMin)/(vMax-vMin||1)*(ZOOM_H-ZOOM_P.t-ZOOM_P.b);
  for(let g=0; g<=4; g++){ const yv=ZOOM_P.t+g/4*(ZOOM_H-ZOOM_P.t-ZOOM_P.b); svg.insertAdjacentHTML('beforeend',`<line x1="${ZOOM_P.l}" x2="${ZOOM_W-ZOOM_P.r}" y1="${yv}" y2="${yv}" stroke="rgba(148,163,196,.12)"/>`); }
  let path='';
  for(let i=i0;i<=i1;i++){ const x=xs(i), yy=y(C.raw(pts[i])); path+=(i===i0?'M':'L')+x+' '+yy; }
  const area=path+`L${xs(i1)} ${ZOOM_H-ZOOM_P.b}L${xs(i0)} ${ZOOM_H-ZOOM_P.b}Z`;
  svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="${C.color}" opacity="0.12"/>`);
  svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="${C.color}" stroke-width="2"/>`);
  if(ZOOM.key==='power' && typeof lapFTPval==='function'){
    const ftp=lapFTPval();
    if(ftp>vMin && ftp<vMax){ const yf=y(ftp); svg.insertAdjacentHTML('beforeend',`<line x1="${ZOOM_P.l}" x2="${ZOOM_W-ZOOM_P.r}" y1="${yf}" y2="${yf}" stroke="var(--strength)" stroke-width="1" stroke-dasharray="4 3" opacity="0.75"/><text x="${ZOOM_W-ZOOM_P.r}" y="${yf-4}" fill="var(--strength)" font-size="10" font-family="var(--font-data)" text-anchor="end">FTP ${ftp}</text>`); }
  }
  [vMin,(vMin+vMax)/2,vMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${ZOOM_P.l-8}" y="${y(v)+4}" fill="${C.color}" font-size="11" font-family="var(--font-data)" text-anchor="end">${Math.round(v)}</text>`); });
  [i0, Math.round((i0+i1)/2), i1].forEach(i=>{ svg.insertAdjacentHTML('beforeend',`<text x="${xs(i)}" y="${ZOOM_H-10}" fill="var(--muted)" font-size="10.5" font-family="var(--font-data)" text-anchor="middle">${fmtClock(pts[i].t)}</text>`); });
  el('line',{id:'zoomCursorLine',y1:ZOOM_P.t,y2:ZOOM_H-ZOOM_P.b,stroke:'var(--muted)','stroke-dasharray':'3 3','pointer-events':'none'},svg).style.opacity=0;
  el('circle',{id:'zoomCursorDot',r:4.5,fill:'var(--ink)',stroke:C.color,'stroke-width':2,'pointer-events':'none'},svg).style.opacity=0;
  ZOOM.xs=xs; ZOOM.yFn=y;
}
function zoomTip(e){
  const C=AN_CHARTS[ZOOM.key]; if(!C||!ZOOM.xs) return;
  const svg=document.getElementById('zoomSvg'), r=svg.getBoundingClientRect();
  const mx=(e.clientX-r.left)/r.width*ZOOM_W;
  const span=ZOOM.i1-ZOOM.i0;
  let i=Math.round(ZOOM.i0+(mx-ZOOM_P.l)/(ZOOM_W-ZOOM_P.l-ZOOM_P.r)*span);
  i=Math.max(ZOOM.i0,Math.min(ZOOM.i1,i));
  const p=C.pts[i];
  let tip=document.getElementById('zoomTip');
  if(!tip){ tip=document.createElement('div'); tip.id='zoomTip'; document.body.appendChild(tip);
    tip.style.cssText='position:fixed;z-index:95;pointer-events:none;background:var(--panel-2);border:1px solid var(--line-strong);border-radius:var(--radius-sm);padding:9px 12px;font-family:var(--font-data);font-size:12px;box-shadow:0 10px 30px rgba(0,0,0,.5);opacity:0;transition:opacity .1s;white-space:nowrap'; }
  tip.innerHTML=`<div style="color:var(--muted);margin-bottom:4px">⏱ ${fmtClock(p.t)}</div><div style="color:${C.color};font-weight:700">${C.label(p)}</div>`;
  tip.style.left=Math.min(e.clientX+14, window.innerWidth-180)+'px';
  tip.style.top=(e.clientY+14)+'px';
  tip.style.opacity='1';
  const line=document.getElementById('zoomCursorLine'), dot=document.getElementById('zoomCursorDot');
  if(line&&dot&&ZOOM.yFn){ const x=ZOOM.xs(i); line.setAttribute('x1',x); line.setAttribute('x2',x); line.style.opacity=1; dot.setAttribute('cx',x); dot.setAttribute('cy',ZOOM.yFn(C.raw(p))); dot.style.opacity=1; }
}
function hideZoomTip(){
  const tip=document.getElementById('zoomTip'); if(tip) tip.style.opacity='0';
  const line=document.getElementById('zoomCursorLine'); if(line) line.style.opacity=0;
  const dot=document.getElementById('zoomCursorDot'); if(dot) dot.style.opacity=0;
}

/* allure /100m (natation) : vitesse km/h → temps pour 100m */
function paceFromSpeed2(kmh){ if(kmh<=0) return '—'; const s=360/kmh; return Math.floor(s/60)+"'"+String(Math.round(s%60)).padStart(2,'0')+'"'; }


function drawElevation(data){
  const svg=document.getElementById('anElev'); svg.innerHTML='';
  const W=720,H=150,P={l:44,r:14,t:10,b:20};
  const pts=data.pts;
  const xs=i=>P.l+i/(pts.length-1)*(W-P.l-P.r);
  const aMax=Math.max(...pts.map(p=>p.alt))+5, aMin=Math.min(...pts.map(p=>p.alt))-5;
  const y=v=>H-P.b-(v-aMin)/(aMax-aMin)*(H-P.t-P.b);
  let path='',area='';
  pts.forEach((p,i)=>{ const x=xs(i),yy=y(p.alt); path+=(i?'L':'M')+x+' '+yy; });
  area=path+`L${xs(pts.length-1)} ${H-P.b}L${P.l} ${H-P.b}Z`;
  // dégradé selon pente : on colore l'aire en bike/run
  svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="var(--bike)" opacity="0.14"/>`);
  svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--bike)" stroke-width="1.8"/>`);
  [aMin,aMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-6}" y="${y(v)+3}" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${Math.round(v)}m</text>`); });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="${H-6}" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${tr('analysis.totalDplus', {m:data.dplus})}</text>`);
  AN_CHARTS.elev = {svg, pts, W, H, P, xs, y:(p)=>y(p.alt), color:'var(--bike)', label:(p)=>`${Math.round(p.alt)} m`};
  attachCursor('elev');
}

/* — Biomécanique (fréquence de foulée, longueur de foulée) —
   N'invente rien : si le fichier importé/synchronisé ne contient pas ces
   champs (pas de capteur de dynamiques de course sur la montre), on affiche
   un message clair au lieu d'un graphe vide ou de données estimées. */
function drawCadence(data){
  const svg=document.getElementById('anCadence'), na=document.getElementById('anCadenceNA');
  const pts=data.pts;
  if(!pts.some(p=>p.cad>0)){ svg.style.display='none'; na.style.display=''; delete AN_CHARTS.cadence; return; }
  na.style.display='none'; svg.style.display=''; svg.innerHTML='';
  const unit = data.disc==='run' ? tr('analysis.stepsPerMin') : 'rpm';
  pts.forEach(p=>{ p._cadReal = data.disc==='run' ? (p.cad||0)*2 : (p.cad||0); });
  const W=720,H=150,P={l:44,r:14,t:10,b:20};
  const xs=i=>P.l+i/(pts.length-1)*(W-P.l-P.r);
  const vals=pts.map(p=>p._cadReal).filter(v=>v>0);
  const vMax=Math.max(...vals)+8, vMin=Math.max(0,Math.min(...vals)-8);
  const y=v=>H-P.b-(v-vMin)/(vMax-vMin)*(H-P.t-P.b);
  let path='';
  pts.forEach((p,i)=>{ const x=xs(i),yy=y(p._cadReal||vMin); path+=(i?'L':'M')+x+' '+yy; });
  const area=path+`L${xs(pts.length-1)} ${H-P.b}L${P.l} ${H-P.b}Z`;
  svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="var(--accent)" opacity="0.12"/>`);
  svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="1.8"/>`);
  [vMin,vMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-6}" y="${y(v)+3}" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${Math.round(v)}</text>`); });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${unit}</text>`);
  AN_CHARTS.cadence = {svg, pts, W, H, P, xs, y:(p)=>y(p._cadReal||vMin), color:'var(--accent)', label:(p)=>`${Math.round(p._cadReal)} ${unit}`};
  attachCursor('cadence');
}
function drawStepLen(data){
  const svg=document.getElementById('anStepLen'), na=document.getElementById('anStepLenNA');
  const pts=data.pts;
  if(!pts.some(p=>p.stepLen>0)){ svg.style.display='none'; na.style.display=''; delete AN_CHARTS.steplen; return; }
  na.style.display='none'; svg.style.display=''; svg.innerHTML='';
  const W=720,H=150,P={l:44,r:14,t:10,b:20};
  const xs=i=>P.l+i/(pts.length-1)*(W-P.l-P.r);
  const vals=pts.map(p=>p.stepLen).filter(v=>v>0);
  const vMax=Math.max(...vals)+0.15, vMin=Math.max(0,Math.min(...vals)-0.15);
  const y=v=>H-P.b-(v-vMin)/(vMax-vMin)*(H-P.t-P.b);
  let path='';
  pts.forEach((p,i)=>{ const x=xs(i),yy=y(p.stepLen||vMin); path+=(i?'L':'M')+x+' '+yy; });
  const area=path+`L${xs(pts.length-1)} ${H-P.b}L${P.l} ${H-P.b}Z`;
  svg.insertAdjacentHTML('beforeend',`<path d="${area}" fill="var(--strength)" opacity="0.14"/>`);
  svg.insertAdjacentHTML('beforeend',`<path d="${path}" fill="none" stroke="var(--strength)" stroke-width="1.8"/>`);
  [vMin,vMax].forEach(v=>{ svg.insertAdjacentHTML('beforeend',`<text x="${P.l-6}" y="${y(v)+3}" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">${v.toFixed(2)}m</text>`); });
  svg.insertAdjacentHTML('beforeend',`<text x="${W-P.r}" y="11" fill="var(--muted)" font-size="9" font-family="var(--font-data)" text-anchor="end">m</text>`);
  AN_CHARTS.steplen = {svg, pts, W, H, P, xs, y:(p)=>y(p.stepLen||vMin), color:'var(--strength)', label:(p)=>tr('analysis.strideLen', {m:p.stepLen?.toFixed(2)})};
  attachCursor('steplen');
}

/* ---- Détail par lap façon Nolio : colonnes cochables. Vélo = temps, distance,
   vitesse, FC, watts, watts normalisés (NP), zone colorée, IF, W/kg, cadence,
   kJ, FC max, D+, température. Choix mémorisé (localStorage) par discipline. ---- */
function fmtLapTime(min){ const s=Math.round(min*60), m=Math.floor(s/60), x=s%60; return `${m}'${String(x).padStart(2,'0')}"`; }
// Compte réel sans FTP renseignée → 0 (zones, IF et TSS vélo non calculés) au lieu de la FTP de démo (10/11/2026).
function lapFTPval(){ if(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF&&ATHLETE_REF.ftp) return ATHLETE_REF.ftp; if(window.PF?.user) return 0; return STRAVA_DEMO.ftp?STRAVA_DEMO.ftp.at(-1):270; }
// Compte réel : le poids n'est pas dans les références de l'athlète → pas de W/kg sur le poids de démo.
function lapWeightVal(){ return window.PF?.user ? 0 : (STRAVA_DEMO.weightKg||70); }
function lapZone(power){
  const ftp=lapFTPval(); if(!ftp) return {z:'—',c:'#8B95AD'};
  const p=power/ftp*100;
  // 17/11/2026 : mêmes couleurs que partout ailleurs (avant : Z1 vert / Z2 cyan, l'inverse du reste de l'app)
  const k=sessionPal(), Z=[[55,k.Z1,'Z1'],[75,k.Z2,'Z2'],[90,k.Z3,'Z3'],[105,k.Z4,'Z4'],[150,k.Z5,'Z5']];
  for(const [lim,c,z] of Z) if(p<=lim) return {z,c};
  return {z:'Z6',c:k.Z6};
}
function colApplies(app,disc){ if(app==='all')return true; if(app[0]==='!')return disc!==app.slice(1); return app===disc; }
const LAP_COLS = [
  {key:'time', get label(){return tr('modal.duration')}, def:1, app:'all', v:l=>fmtLapTime(l.durMin)},
  {key:'dist', get label(){return tr('simMetric.dist2')}, def:1, app:'all', v:l=>l.dist.toFixed(2)+'<small> km</small>'},
  {key:'speed',label:d=>d==='bike'?tr('lapCol.speed'):tr('lapCol.pace'), def:1, app:'all', v:(l,_,d)=>d==='bike'?l.avgSpeed.toFixed(1)+'<small> km/h</small>':(d==='run'?paceFromSpeed(l.avgSpeed)+'<small>/km</small>':paceFromSpeed2(l.avgSpeed)+'<small>/100m</small>')},
  {key:'hr',   label:'FC', def:1, app:'all', v:l=>`<b style="color:var(--run)">${l.avgHr}</b><small> bpm</small>`},
  {key:'pw',   label:'Watts', def:1, app:'bike', v:l=>`<b style="color:var(--bike)">${l.avgPower}</b><small> W</small>`},
  {key:'np',   label:'NP', def:1, app:'bike', v:l=>`<b>${l.np}</b><small> W</small>`},
  {key:'zone', get label(){return tr('lapCol.zone')}, def:1, app:'bike', v:l=>{const z=lapZone(l.np);return `<span class="zbadge" style="background:${z.c}22;color:${z.c};border-color:${z.c}66">${z.z}</span>`;}},
  {key:'if',   label:'IF', def:0, app:'bike', v:l=>l.if?l.if.toFixed(2):'—'},
  {key:'wkg',  label:'W/kg', def:0, app:'bike', v:l=>{const w=lapWeightVal(); return w?(l.avgPower/w).toFixed(1):'—';}},
  {key:'cad',  get label(){return tr('lapCol.cadence')}, def:0, app:'bike', v:l=>`${l.cad}<small> rpm</small>`},
  {key:'kj',   label:'kJ', def:0, app:'bike', v:l=>l.kj},
  {key:'lbal', get label(){return tr('lapCol.lrBalance')}, def:0, app:'bike', v:l=>l.lbal?`${l.lbal}<small>/${100-l.lbal}</small>`:'—'},
  {key:'tq',   get label(){return tr('lapCol.torque')}, def:0, app:'bike', v:l=>l.tq?`${l.tq}<small> Nm</small>`:'—'},
  {key:'hrmax',get label(){return tr('refs.maxHr')}, def:0, app:'all', v:l=>`${l.maxHr}<small> bpm</small>`},
  {key:'vap',  label:'VAP', def:0, app:'!bike', v:(l,_,d)=>d==='swim'?paceFromSpeed2(l.avgGap)+'<small>/100m</small>':paceFromSpeed(l.avgGap)+'<small>/km</small>'},
  {key:'dplus',label:'D+', def:0, app:'!swim', v:l=>`${l.dplus}<small> m</small>`},
  // 22/11/2026 : sur une vraie activité, température mesurée seulement (avant : 15 °C par défaut affichés comme une mesure)
  {key:'temp', get label(){return tr('lapCol.temp')}, def:0, app:'all', v:(l,data)=>`${anMeasuredTemp(data) ?? data.cond.temp}<small>°C</small>`},
];
function injectLapCss(){
  if(document.getElementById('pf-lap-css')) return;
  const st=document.createElement('style'); st.id='pf-lap-css';
  st.textContent=`
  .an-laps .lapcols{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}
  .lapcol{display:inline-flex;align-items:center;gap:6px;font-size:11px;font-weight:600;color:var(--muted);border:1px solid var(--line-strong);background:var(--panel-2);border-radius:99px;padding:5px 10px;cursor:pointer;user-select:none}
  .lapcol:hover{color:var(--text)} .lapcol.on{color:var(--text);border-color:var(--accent);background:rgba(70,194,216,.10)}
  .lapcol .box{width:13px;height:13px;border-radius:4px;border:1.5px solid currentColor;display:grid;place-items:center;font-size:9px;line-height:1}
  .lapcol.on .box{background:var(--accent);border-color:var(--accent);color:#06222a}
  /* Tableau façon Coros (23/09/2026, remplace les cartes du 25/08 : sur une
     séance fractionnée à beaucoup de laps courts — ex. 15x30s — un tableau
     dense se scanne bien plus vite qu'une grille de cartes, et se rapproche
     de ce que montrent Coros/Strava natifs). Numéro de tour + étiquette
     Échauffement/Course/Retour au calme (heuristique par allure relative,
     seulement sur de VRAIS laps — cf. data.realLaps), temps de lap ET temps
     cumulé, tour le plus rapide surligné comme "Meilleur tour". */
  .an-laps .lap-table-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:12px}
  .lap-table{width:100%;min-width:620px;border-collapse:collapse;font-size:12.5px}
  .lap-table th{position:sticky;top:0;background:var(--panel-2);text-align:right;font-size:9.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:700;padding:9px 12px;white-space:nowrap;border-bottom:1px solid var(--line-strong)}
  .lap-table td{padding:8px 12px;text-align:right;font-family:var(--font-data);white-space:nowrap;border-bottom:1px solid var(--line)}
  .lap-table th:first-child,.lap-table td:first-child{text-align:left}
  .lap-table tbody tr:last-child td{border-bottom:none}
  .lap-table tbody tr:hover td{background:rgba(150,165,200,.06)}
  .lap-table tr.total td{background:rgba(70,194,216,.07);font-weight:700;border-bottom:2px solid var(--accent)}
  .lap-table tr.best td{background:rgba(57,230,163,.09)}
  .lap-table tr.hard td{background:rgba(255,84,112,.05)}
  .lt-cell{display:flex;flex-direction:column;gap:1px;align-items:flex-start}
  .lt-n{font-weight:700}
  .lt-type{font-size:9.5px;text-transform:uppercase;letter-spacing:.03em;color:var(--muted);font-weight:600}
  .lt-type.work{color:var(--accent)}
  .lt-type.recovery,.lt-type.warmup,.lt-type.cooldown{color:var(--muted)}
  tr.best .lt-type{color:var(--good);font-weight:700}
  .lap-table input[type=number]{width:56px;text-align:right;padding:4px 7px;font-size:12px}
  .zbadge{display:inline-block;font-size:10px;font-weight:700;padding:2px 8px;border-radius:99px;border:1px solid}`;
  document.head.appendChild(st);
}
/* Étiquette Échauffement/Course/Retour au calme par lap — heuristique par
   allure relative à la médiane de la séance (Strava/Coros n'exposent pas le
   type d'intervalle d'origine via leur API publique) : le 1er/dernier lap
   nettement plus long ET pas plus rapide que la médiane = échauf./retour au
   calme, sinon plus rapide que la médiane = travail, plus lent = récup.
   N'est tenté que sur de VRAIS laps (data.realLaps) — un auto-split au km
   n'a pas cette structure et resterait un classement aléatoire. */
function median(arr){ if(!arr.length) return 0; const s=arr.slice().sort((a,b)=>a-b); const m=s.length>>1; return s.length%2?s[m]:(s[m-1]+s[m])/2; }
function classifyLapTypes(laps){
  if(!laps || laps.length<3) return laps.map(()=>null);
  const medSpeed=median(laps.map(l=>l.avgSpeed||0).filter(v=>v>0));
  const medDur=median(laps.map(l=>l.durMin||0));
  if(!medSpeed || !medDur) return laps.map(()=>null);
  return laps.map((l,i)=>{
    const edge=i===0||i===laps.length-1;
    if(edge && l.durMin>medDur*2.2 && l.avgSpeed<=medSpeed*1.08) return i===0?'warmup':'cooldown';
    // Durée du lap = signal principal : dans un protocole d'intervalles la
    // durée travail/récup est fixée d'avance, alors que l'allure dérive avec
    // la fatigue et peut faire basculer un lap de récup à tort (vérifié sur
    // une séance réelle 15x30s : un lap de récup à allure encore rapide était
    // mal classé "Course" par l'allure seule, correct par la durée). L'allure
    // ne tranche qu'en zone grise (± 15 % autour de la durée médiane).
    // Comparaison stricte à la médiane (pas de zone grise à tolérance fixe :
    // un split 30s/40s est à ±14% de sa médiane, une bande ±15% le ratait).
    // L'allure ne tranche qu'en cas d'égalité exacte (rare).
    if(l.durMin<medDur) return 'work';
    if(l.durMin>medDur) return 'recovery';
    return l.avgSpeed>=medSpeed ? 'work' : 'recovery';
  });
}
function lapTypeLabel(t){
  return t==='warmup'?tr('lapType.warmup'):t==='work'?tr('lapType.work'):(t==='recovery'||t==='cooldown')?tr('lapType.recovery'):'';
}
function lapColSet(disc){
  try{ const s=JSON.parse(localStorage.getItem('pf_lapcols_'+disc)||'null'); if(s) return new Set(s); }catch(e){}
  return new Set(LAP_COLS.filter(c=>colApplies(c.app,disc)&&c.def).map(c=>c.key));
}
/* Vue graphique du détail par lap (barres allure/vitesse + FC, un groupe par
   lap) — complète le tableau "Détail par lap" par un visuel en un coup d'œil.
   Réutilise les mêmes laps déjà calculés (buildLaps / genSessionData), aucun
   nouveau découpage. */
function injectLapChartCss(){
  if(document.getElementById('pf-lapchart-css')) return;
  const st=document.createElement('style'); st.id='pf-lapchart-css';
  st.textContent=`
  .lap-chart{display:flex;gap:10px;align-items:flex-end;padding:14px 2px 0;overflow-x:auto}
  .lch-col{flex:1;min-width:60px;display:flex;flex-direction:column;align-items:center;gap:8px}
  .lch-bars{display:flex;gap:4px;align-items:flex-end;height:140px;width:100%;justify-content:center}
  .lch-bar{width:16px;border-radius:5px 5px 2px 2px;transition:height .2s;min-height:4px}
  .lch-bar.sp{background:var(--accent)}
  .lch-bar.sp.hard{background:var(--run)}
  .lch-bar.hr{background:rgba(255,84,112,.55)}
  .lch-vals{display:flex;flex-direction:column;align-items:center;font-family:var(--font-data);font-size:11px;gap:2px;text-align:center}
  .lch-sp{color:var(--accent);font-weight:700;white-space:nowrap}
  .lch-hr{color:var(--run)}
  .lch-hr small{color:var(--muted);font-family:var(--font-ui,inherit)}
  .lch-n{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}`;
  document.head.appendChild(st);
}
function renderLapChart(data){
  const box=document.getElementById('anLapChart'); if(!box) return;
  injectLapChartCss();
  const laps=data.laps, disc=data.disc;
  if(!laps || !laps.length){ box.innerHTML=`<p class="hint">${tr('lapCol.notEnoughLaps')}</p>`; return; }
  const speedLbl=l=> disc==='bike' ? l.avgSpeed.toFixed(1)+' km/h' : (disc==='swim' ? paceFromSpeed2(l.avgSpeed)+'/100m' : paceFromSpeed(l.avgSpeed)+'/km');
  const maxSpeed=Math.max(...laps.map(l=>l.avgSpeed), 0.001);
  const maxHr=Math.max(...laps.map(l=>l.avgHr||0), 1);
  box.innerHTML=laps.map(l=>{
    const spH=Math.max(6, Math.round((l.avgSpeed/maxSpeed)*100));
    const hrH=l.avgHr ? Math.max(6, Math.round((l.avgHr/maxHr)*100)) : 4;
    return `<div class="lch-col">
      <div class="lch-bars">
        <div class="lch-bar sp ${l.hard?'hard':''}" style="height:${spH}%" title="${tr('lapCol.paceSpeedLap', {n:l.n})}"></div>
        <div class="lch-bar hr" style="height:${hrH}%" title="${tr('lapCol.avgHrLap', {n:l.n})}"></div>
      </div>
      <div class="lch-vals">
        <span class="lch-sp">${speedLbl(l)}</span>
        <span class="lch-hr">${l.avgHr || '—'}<small> bpm</small></span>
      </div>
      <div class="lch-n">Lap ${l.n} · ${l.dist.toFixed(2)} km</div>
    </div>`;
  }).join('');
}
/* Ligne "pseudo-lap" agrégeant toute la séance : total pour les métriques
   cumulatives (temps, distance, D+, kJ), moyenne/max réels pour les métriques
   de rythme (vitesse, FC, puissance…) — réutilise les mêmes formateurs de
   colonne que les laps pour rester cohérent avec ce que le coach a coché. */
function sessionTotalsPseudoLap(data, disc){
  const pts=data.pts, n=pts.length||1, isBike=disc==='bike';
  const avgPower = isBike ? Math.round(pts.reduce((a,p)=>a+p.pw,0)/n) : 0;
  const np = isBike ? Math.round(Math.pow(pts.reduce((a,p)=>a+Math.pow(p.pw,4),0)/n, 0.25)) : 0;
  const cad = isBike ? Math.round(pts.reduce((a,p)=>a+p.cad,0)/n) : 0;
  const lbal = isBike ? Math.round(pts.reduce((a,p)=>a+p.lbal,0)/n) : 0;
  const tq = isBike ? +(pts.reduce((a,p)=>a+p.tq,0)/n).toFixed(1) : 0;
  const FTP=lapFTPval();
  return {
    durMin: data.laps.reduce((a,l)=>a+l.durMin,0), dist: data.dist,
    avgSpeed: data.avgSpeed, avgGap: data.avgGap, avgHr: data.avgHr, maxHr: data.maxHr,
    avgPower, np, cad, if: isBike && FTP ? +(np/FTP).toFixed(2) : 0,
    kj: data.laps.reduce((a,l)=>a+l.kj,0), dplus: data.dplus, lbal, tq
  };
}
/* Lactate manuel par lap (mmol/L) — les athlètes équipés d'un lactatemètre
   portable renseignent leur valeur après l'intervalle ; le coach la voit
   directement sur la carte du lap. Démo : stocké sur la séance en mémoire
   (s._lactate, clé = numéro de lap) comme s._hyroxLog pour Hyrox ; en
   prod, un champ de plus sur la ligne d'activité normalisée. */
function lapLactateHTML(s, l){
  const v = s._lactate && s._lactate[l.n]!=null ? s._lactate[l.n] : '';
  return `<input type="number" step="0.1" min="0" max="30" placeholder="—" data-lac-lap="${l.n}" value="${v}">`;
}
function renderLaps(s, data, isSwim){
  const box=document.getElementById('anLaps'); const disc=data.disc; injectLapCss();
  document.getElementById('anLapHint').textContent = (isSwim?tr('lapCol.perSet'):tr('lapCol.autoSplits'))+' · '+tr('lapCol.chooseColumns');
  const cols=LAP_COLS.filter(c=>colApplies(c.app,disc) && !(c.key==='temp' && s._realData && anMeasuredTemp(data)==null));
  const sel=lapColSet(disc);
  const lbl=c=>typeof c.label==='function'?c.label(disc):c.label;
  const distCol=cols.find(c=>c.key==='dist'), speedCol=cols.find(c=>c.key==='speed');
  const toggleable=cols.filter(c=>c.key!=='time'&&c.key!=='speed'&&c.key!=='dist');
  const tools=toggleable.map(c=>`<button class="lapcol ${sel.has(c.key)?'on':''}" data-k="${c.key}"><span class="box">${sel.has(c.key)?'<i class="ic ic-check"></i>':''}</span>${lbl(c)}</button>`).join('');
  const vis=toggleable.filter(c=>sel.has(c.key));
  const totLap = sessionTotalsPseudoLap(data, disc);
  const types = data.realLaps ? classifyLapTypes(data.laps) : data.laps.map(()=>null);
  let bestI=-1, bestSpeed=-1;
  types.forEach((t,i)=>{ if(t==='work' && data.laps[i].avgSpeed>bestSpeed){ bestSpeed=data.laps[i].avgSpeed; bestI=i; } });
  const head=`<tr><th>${tr('lapCol.lap')}</th><th>${tr('simMetric.dist2')}</th><th>${tr('modal.duration')}</th><th>${tr('lapCol.cumTime')}</th><th>${lbl(speedCol)}</th>${vis.map(c=>`<th>${lbl(c)}</th>`).join('')}<th>${tr('lactate.label')}</th></tr>`;
  const totalRow=`<tr class="total">
      <td><div class="lt-cell"><span class="lt-n">Σ</span><span class="lt-type">${tr('lapCol.sessionTotal')}</span></div></td>
      <td>${distCol.v(totLap,data,disc)}</td><td>${fmtLapTime(totLap.durMin)}</td><td>—</td><td>${speedCol.v(totLap,data,disc)}</td>
      ${vis.map(c=>`<td>${c.v(totLap,data,disc)}</td>`).join('')}<td></td>
    </tr>`;
  let cum=0;
  const rows=data.laps.map((l,i)=>{
    cum+=l.durMin;
    const type=types[i], isBest=i===bestI;
    const rowCls=[isBest?'best':'', !type&&l.hard?'hard':''].filter(Boolean).join(' ');
    return `<tr class="${rowCls}">
      <td><div class="lt-cell"><span class="lt-n">${l.n}</span>${isBest?`<span class="lt-type work">${tr('lapCol.best')}</span>`:(type?`<span class="lt-type ${type}">${lapTypeLabel(type)}</span>`:'')}</div></td>
      <td>${distCol.v(l,data,disc)}</td><td>${fmtLapTime(l.durMin)}</td><td>${fmtLapTime(cum)}</td><td>${speedCol.v(l,data,disc)}</td>
      ${vis.map(c=>`<td>${c.v(l,data,disc)}</td>`).join('')}<td>${lapLactateHTML(s,l)}</td>
    </tr>`;
  }).join('');
  box.innerHTML=`<div class="lapcols">${tools}</div><div class="lap-table-wrap"><table class="lap-table"><thead>${head}</thead><tbody>${totalRow}${rows}</tbody></table></div>`;
  box.querySelectorAll('.lapcol').forEach(b=>b.onclick=()=>{
    const k=b.dataset.k; sel.has(k)?sel.delete(k):sel.add(k);
    try{ localStorage.setItem('pf_lapcols_'+disc, JSON.stringify([...sel])); }catch(e){}
    renderLaps(s, data, isSwim);
  });
  box.querySelectorAll('[data-lac-lap]').forEach(inp=>inp.addEventListener('change',()=>{
    const n=+inp.dataset.lacLap; s._lactate=s._lactate||{};
    if(inp.value==='') delete s._lactate[n]; else s._lactate[n]=+inp.value;
    if(window.PF?.user && s.id && PF.setLapLactate) PF.setLapLactate(s.id, n, inp.value===''?null:+inp.value).catch(e=>console.warn('[PF] setLapLactate',e));
  }));
}

document.getElementById('analysisClose').addEventListener('click', ()=> analysisOverlay.classList.remove('open'));
analysisOverlay.addEventListener('click', e=>{ if(e.target===analysisOverlay) analysisOverlay.classList.remove('open'); });
document.addEventListener('keydown', e=>{
  if(e.key!=='Escape') return;
  const zo=document.getElementById('zoomOverlay');
  if(zo && zo.classList.contains('open')){ zo.classList.remove('open'); return; }
  analysisOverlay.classList.remove('open');
});

/* petit toast de confirmation — différencié par sévérité (audit 03/08/2026:
   succès/erreur avaient exactement le même style visuel). type = 'ok' (déf.)
   | 'error' | 'warn'. Rétrocompatible : tout appel toast(msg) existant sans
   2e argument garde l'apparence par défaut (liseré vert, comme avant mais
   désormais explicite plutôt qu'absent). */
// Exposé pour les scripts partagés (sillance-club-feed.js, sillance-reminder.js) :
// ce fichier est une IIFE, sans ça leurs window.toast(...) ne faisaient rien.
window.toast = toast;
window.silEnablePush = enableMorningPush; // abonnement push du navigateur, réutilisé par le rappel coach
// Échec d'enregistrement d'une séance (réseau, droits) : avant, un simple
// console.warn, le coach voyait « Séance ajoutée » alors que rien n'était en
// base et l'athlète ne la recevait jamais (constaté 27/10/2026). On retire la
// séance affichée si on la connaît, et on prévient le coach.
function scheduleFailed(e, s, key){
  console.warn('[PF] enregistrement de séance échoué :', e);
  if(s && key && planning[key]){ const i = planning[key].indexOf(s); if(i > -1){ planning[key].splice(i, 1); render(); } }
  toast(tr('toast.sessionSaveFailed'), 'error');
}
function toast(msg, type='ok'){
  let t=document.getElementById('silToast');
  if(!t){ t=document.createElement('div'); t.id='silToast'; document.body.appendChild(t);
    t.style.cssText='position:fixed;bottom:24px;left:50%;transform:translateX(-50%) translateY(20px);z-index:80;'+
      'background:var(--panel-2);border:1px solid var(--line-strong);border-left:4px solid var(--good);border-radius:12px;padding:13px 20px;'+
      'font-size:14px;font-weight:600;color:var(--text);box-shadow:0 12px 34px rgba(0,0,0,.5);opacity:0;transition:.25s';
  }
  const TOAST_COLORS={ok:'var(--good)', error:'var(--run)', warn:'var(--bike)'};
  t.style.borderLeftColor=TOAST_COLORS[type]||TOAST_COLORS.ok;
  t.textContent=msg; requestAnimationFrame(()=>{ t.style.opacity='1'; t.style.transform='translateX(-50%) translateY(0)'; });
  clearTimeout(t._h); t._h=setTimeout(()=>{ t.style.opacity='0'; t.style.transform='translateX(-50%) translateY(20px)'; }, 2200);
}


/* ============================================================
   ANALYTICS — graphiques SVG sur mesure
   Branchez l'API Strava : remplacez STRAVA_DEMO par vos données
   via loadStravaData(activities) ci-dessous.
   ============================================================ */
const STRAVA_DEMO = {
  // 8 dernières semaines ; les 3 dernières (S22/23/24) = données iDO réelles
  weeks: ['S17','S18','S19','S20','S21','S22','S23','S24'],
  hrAvg:     [142, 144, 146, 145, 148, 149, 151, 153],
  /* Distances réelles par discipline (km). Natation iDO en durée → estimée ~3km/h. */
  distSwim:  [6,   7,   6,   8,   7,   5,   9,   11],            // km nage
  distBike:  [70,  90,  85, 120, 100, 121, 116, 251],           // km vélo (S24 énorme : prépa)
  distRun:   [28,  32,  30,  38,  34,  21,  62,  58],           // km course
  /* CTL/ATL reconstitués à partir des TSS hebdo réels : 388 / 879 / 1867 sur S22-23-24 */
  ctl:       [48,  50,  52,  55,  56,  57,  64,  78],
  atl:       [50,  53,  49,  62,  55,  52,  79,  118],          // ATL S24 très haut = grosse charge récente
  /* Puissance vélo réelle : FTP 310 W, PMA 415 W (valeurs athlète) */
  ftp:       [292, 296, 300, 302, 305, 306, 308, 310],          // watts → 310 réel
  pma:       [395, 399, 403, 406, 409, 411, 413, 415],          // watts → 415 réel
  weightKg:  70,
  physio: [
    {get k(){return tr('physio.vo2max')}, v:'71.0', u:'ml/kg/min', t:'▲ +1.6 / 8 sem.', up:true, c:'var(--run)'},
    {get k(){return tr('physio.ftpWeight')},   v:'4.43', u:'W/kg',      t:'▲ +0.26',         up:true, c:'var(--bike)'},
    {get k(){return tr('physio.pmaWeight')},   v:'5.93', u:'W/kg',      t:'▲ +0.29',         up:true, c:'var(--strength)'},
    {get k(){return tr('physio.runThreshold')},  v:'3\'30"', u:'/km LT2',  t:'▲ -8"/km',        up:true, c:'var(--run)'},
    {get k(){return tr('physio.vmaEst')},   v:'20.3', u:'km/h',      t:'▲ +0.4',          up:true, c:'var(--run)'},
    {get k(){return tr('physio.efficiency')}, v:'2.18', u:'W/bpm',   t:'▲ +0.09',         up:true, c:'var(--good)'}
  ],
  hrZones:   [{get z(){return 'Z1 '+tr('physio.zRecup')}, pct:16, get c(){return zonePal().Z1}},
              {get z(){return 'Z2 '+tr('zoneCat.endurance')}, pct:52, get c(){return zonePal().Z2}},
              {get z(){return 'Z3 '+tr('zoneCat.tempo')}, pct:14, get c(){return zonePal().Z3}},
              {get z(){return 'Z4 '+tr('zoneCat.threshold')}, pct:11, get c(){return zonePal().Z4}},
              {get z(){return 'Z5 '+tr('zoneCat.vo2max')}, pct:7, get c(){return zonePal().Z5}}],

  /* ============================================================
     TESTS LACTATE — REMPLACE PAR TES VRAIS RÉSULTATS DE TEST
     Chaque palier : {x: intensité, lac: lactate mmol/L, fc: bpm}
     - course : x = vitesse en km/h
     - vélo   : x = puissance en watts
     sv1 / sv2 = seuils identifiés (valeur sur l'axe x)
     Valeurs ci-dessous = démo calée sur ton niveau (à écraser).
     ============================================================ */
  lactateRun: {
    unit:'km/h', xlabel:'Vitesse (km/h)',
    paliers:[
      {x:12.0, lac:0.9, fc:135}, {x:13.0, lac:1.1, fc:142}, {x:14.0, lac:1.3, fc:149},
      {x:15.0, lac:1.6, fc:156}, {x:16.0, lac:2.0, fc:162}, {x:16.7, lac:2.8, fc:168},
      {x:17.1, lac:4.0, fc:172}, {x:18.0, lac:6.0, fc:178}, {x:18.9, lac:8.4, fc:184}
    ],
    sv1:16.0, sv2:17.1,
    sv1lbl:"16,0 km/h · 3'45\"/km", sv2lbl:"17,1 km/h · 3'30\"/km"
  },
  lactateBike: {
    unit:'W', xlabel:'Puissance (W)',
    paliers:[
      {x:180, lac:0.8, fc:122}, {x:210, lac:1.0, fc:132}, {x:240, lac:1.5, fc:143},
      {x:247, lac:2.0, fc:148}, {x:255, lac:2.5, fc:153}, {x:265, lac:3.2, fc:160},
      {x:270, lac:4.0, fc:164}, {x:285, lac:5.8, fc:171}, {x:300, lac:8.0, fc:178}
    ],
    sv1:247, sv2:270,
    sv1lbl:"247 W · LT1", sv2lbl:"270 W · LT2"
  }
};

const tooltip = document.getElementById('tooltip');
function tipShow(e, html){ tooltip.innerHTML=html; tooltip.classList.add('show');
  tooltip.style.left=(e.clientX+14)+'px'; tooltip.style.top=(e.clientY-10)+'px'; }
function tipHide(){ tooltip.classList.remove('show') }

const NS='http://www.w3.org/2000/svg';
function el(tag, attrs, parent){
  const n=document.createElementNS(NS,tag);
  for(const k in attrs) n.setAttribute(k,attrs[k]);
  if(parent) parent.appendChild(n);
  return n;
}
/* courbe lissée (Catmull-Rom -> Bézier) */
function smoothPath(pts){
  if(pts.length<2) return '';
  let d=`M${pts[0][0]},${pts[0][1]}`;
  for(let i=0;i<pts.length-1;i++){
    const p0=pts[Math.max(0,i-1)], p1=pts[i], p2=pts[i+1], p3=pts[Math.min(pts.length-1,i+2)];
    const c1=[p1[0]+(p2[0]-p0[0])/6, p1[1]+(p2[1]-p0[1])/6];
    const c2=[p2[0]-(p3[0]-p1[0])/6, p2[1]-(p3[1]-p1[1])/6];
    d+=` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  return d;
}
/* ---- 1b. FTP & PMA — double courbe watts ---- */
/* ============================================================
   CURSEUR SYNCHRONISÉ entre les graphes temporels (#4 finition)
   ------------------------------------------------------------
   FTP&PMA, Distance hebdo et Charge&forme partagent les mêmes 8
   semaines. Survoler une semaine sur l'un place un curseur à la même
   semaine sur TOUS — on lit les 3 graphes d'un coup pour un instant T.
   ============================================================ */
const TSYNC = {
  charts: [],
  register(centerFn, cursor){ this.charts.push({centerFn, cursor}); },
  hover(i){ this.charts.forEach(c=>{ const x=c.centerFn(i); if(x==null||isNaN(x)) return; c.cursor.setAttribute('x1',x); c.cursor.setAttribute('x2',x); c.cursor.style.opacity=1; }); },
  clear(){ this.charts.forEach(c=> c.cursor.style.opacity=0); }
};
function tsyncCursor(svg, P, H){
  const cur=el('line',{x1:0,x2:0,y1:P.t,y2:H-P.b,stroke:'rgba(255,255,255,.4)','stroke-dasharray':'3 3','pointer-events':'none'},svg);
  cur.style.opacity=0; svg.addEventListener('mouseleave', ()=>TSYNC.clear()); return cur;
}

(function ftpChart(){
  const svg = document.getElementById('ftpChart');
  const W=460,H=220,P={l:44,r:14,t:16,b:28};
  const {weeks,ftp,pma,weightKg}=STRAVA_DEMO;
  const all=[...ftp,...pma];
  const min=Math.min(...all)-12, max=Math.max(...all)+12;
  const x=i=>P.l+i*(W-P.l-P.r)/(weeks.length-1);
  const y=v=>H-P.b-(v-min)/(max-min)*(H-P.t-P.b);
  const defs=el('defs',{},svg);
  const f=el('filter',{id:'glowF',x:'-40%',y:'-40%',width:'180%',height:'180%'},defs);
  el('feGaussianBlur',{stdDeviation:3.5,result:'b'},f);
  const m=el('feMerge',{},f); el('feMergeNode',{in:'b'},m); el('feMergeNode',{in:'SourceGraphic'},m);
  for(let g=0;g<4;g++){
    const v=min+(max-min)*g/3, yv=y(v);
    el('line',{x1:P.l,x2:W-P.r,y1:yv,y2:yv,class:'gridline'},svg);
    const t=el('text',{x:P.l-8,y:yv+3,class:'axis','text-anchor':'end'},svg);
    t.textContent=Math.round(v)+'W';
  }
  weeks.forEach((w,i)=>{const t=el('text',{x:x(i),y:H-9,class:'axis','text-anchor':'middle'},svg);t.textContent=w});
  const draw=(data,color,name)=>{
    const pts=data.map((v,i)=>[x(i),y(v)]);
    el('path',{d:smoothPath(pts),class:'glow-line draw',stroke:color,filter:'url(#glowF)'},svg);
    pts.forEach((p,i)=>{
      const c=el('circle',{cx:p[0],cy:p[1],r:3.5,fill:'#0D121E',stroke:color,'stroke-width':2,class:'dot'},svg);
      c.addEventListener('mousemove',e=>{ tipShow(e,`<b style="color:${color}">${name} ${data[i]}W</b> · ${weeks[i]} · ${(data[i]/weightKg).toFixed(2)} W/kg`); TSYNC.hover(i); });
      c.addEventListener('mouseleave',tipHide);
    });
  };
  const cur=tsyncCursor(svg,P,H); TSYNC.register(x,cur);
  draw(pma,'#9D7BFF','PMA');
  draw(ftp,'#FFB13D','FTP');
  document.getElementById('ftpNow').textContent = ftp.at(-1)+'W';
})();

/* ---- 1c. Profil physiologique ---- */
(function physio(){
  const grid = document.getElementById('physioGrid');
  if(!grid) return;
  STRAVA_DEMO.physio.forEach(p=>{
    const c = document.createElement('div');
    c.className='physio';
    c.style.setProperty('--c', p.c);
    c.innerHTML = `<div class="k">${p.k}</div>
                   <div class="v">${p.v}<em> ${p.u}</em></div>
                   <div class="t ${p.up?'up':''}">${p.t}</div>`;
    grid.appendChild(c);
  });
})();

/* ---- 2. Zones FC — barres horizontales lumineuses ---- */
function hrChart(){
  const svg=document.getElementById('hrChart');
  svg.innerHTML='';
  const W=460, rowH=38, P={l:96,r:54,t:14};
  STRAVA_DEMO.hrZones.forEach((z,i)=>{
    const yv=P.t+i*rowH+rowH/2;
    const t=el('text',{x:P.l-10,y:yv+4,class:'axis','text-anchor':'end','font-size':11},svg);
    t.textContent=z.z;
    el('rect',{x:P.l,y:yv-8,width:W-P.l-P.r,height:16,rx:8,fill:'rgba(148,163,196,.08)'},svg);
    const bar=el('rect',{x:P.l,y:yv-8,width:0,height:16,rx:8,fill:z.c,class:'zone-bar',opacity:.92},svg);
    bar.style.filter=`drop-shadow(0 0 8px ${z.c}66)`;
    requestAnimationFrame(()=> setTimeout(()=> bar.setAttribute('width',(W-P.l-P.r)*z.pct/100), 80+i*100));
    const pv=el('text',{x:W-P.r+8,y:yv+4,class:'axis','font-size':12,'font-weight':700,fill:z.c},svg);
    pv.textContent=z.pct+'%';
    bar.addEventListener('mousemove',e=>tipShow(e,`<b style="color:${z.c}">${z.z}</b> · ${z.pct}% du temps`));
    bar.addEventListener('mouseleave',tipHide);
  });
}
hrChart();

/* ---- 3. Distance hebdo — barres empilées arrondies ---- */
(function distChart(){
  const svg=document.getElementById('distChart');
  const W=460,H=240,P={l:38,r:10,t:16,b:28};
  const {weeks,distSwim,distBike,distRun}=STRAVA_DEMO;
  const totals=weeks.map((_,i)=>distSwim[i]*10+distBike[i]+distRun[i]);
  const max=Math.max(...totals)*1.08;
  const bw=(W-P.l-P.r)/weeks.length*0.52;
  const x=i=>P.l+(i+0.5)*(W-P.l-P.r)/weeks.length-bw/2;
  const h=v=>v/max*(H-P.t-P.b);
  for(let g=0;g<=3;g++){
    const yv=H-P.b-(H-P.t-P.b)*g/3;
    el('line',{x1:P.l,x2:W-P.r,y1:yv,y2:yv,class:'gridline'},svg);
    const t=el('text',{x:P.l-6,y:yv+3,class:'axis','text-anchor':'end'},svg);
    t.textContent=Math.round(max*g/3);
  }
  const cur=tsyncCursor(svg,P,H); TSYNC.register(i=>x(i)+bw/2, cur);
  weeks.forEach((w,i)=>{
    let yCur=H-P.b;
    const stack=[[tr('disc.run'),distRun[i],'#FF5470'],[tr('disc.bike'),distBike[i],'#FFB13D'],[tr('chart.swimTimesTen'),distSwim[i]*10,'#2FD9FF']];
    stack.forEach(([name,v,c],k)=>{
      const hh=h(v);
      const r=el('rect',{x:x(i),y:yCur-hh,width:bw,height:Math.max(2,hh-2),rx:4,fill:c,opacity:.9},svg);
      r.style.filter=`drop-shadow(0 0 6px ${c}44)`;
      r.addEventListener('mousemove',e=>{ tipShow(e,`<b style="color:${c}">${name}</b> · ${k===2?(v/10).toFixed(1):v} km · ${w}`); TSYNC.hover(i); });
      r.addEventListener('mouseleave',tipHide);
      yCur-=hh;
    });
    const t=el('text',{x:x(i)+bw/2,y:H-9,class:'axis','text-anchor':'middle'},svg);
    t.textContent=w;
  });
})();

/* ============================================================
   BIOMÉCANIQUE DE COURSE — dynamiques de foulée (#élite)
   ------------------------------------------------------------
   Métriques issues d'un capteur de dynamique de course (Garmin
   Running Dynamics, Stryd, RunScribe…). En prod : lues du .FIT /
   de l'API. Ici valeurs de démonstration cohérentes (coureur
   entraîné). Zones de référence à la Garmin (repère, pas verdict).
   ============================================================ */
const RUN_DYN = {
  cadence:182, strideLen:1.34, gct:214, vertOsc:7.4, vertRatio:6.9,
  runPower:292, legStiff:10.4, dutyFactor:29.5,
  gctBalanceL:49.4, strideBalanceL:50.3, powerBalanceL:48.9,
  cadenceHist:[176,177,178,179,180,181,181,182],
  gctHist:[232,230,228,226,224,221,217,214]
};
const RUN_ZONES = {
  cadence:  {min:150, better:'high', zones:[['<163',163,'#FF5470'],['163-173',173,'#FFB13D'],['174-183',183,'#39E6A3'],['184-194',194,'#2FD9FF'],['≥195',210,'#9D7BFF']]},
  vertOsc:  {min:5,   better:'low',  zones:[['<6.4',6.4,'#9D7BFF'],['6.5-8.1',8.1,'#2FD9FF'],['8.2-10.1',10.1,'#39E6A3'],['10.2-11.8',11.8,'#FFB13D'],['>11.8',14,'#FF5470']]},
  vertRatio:{min:5,   better:'low',  zones:[['<6.1',6.1,'#9D7BFF'],['6.1-7.4',7.4,'#2FD9FF'],['7.5-8.6',8.6,'#39E6A3'],['8.7-10.1',10.1,'#FFB13D'],['>10.1',13,'#FF5470']]},
  gct:      {min:180, better:'low',  zones:[['<208',208,'#9D7BFF'],['208-240',240,'#2FD9FF'],['241-273',273,'#39E6A3'],['274-305',305,'#FFB13D'],['>305',330,'#FF5470']]}
};
function renderRunDynamics(){
  const box=document.getElementById('runDynBody'); if(!box) return;
  const metrics=[[tr('runDyn.cadence'),'cadence','pas/min'],[tr('runDyn.vertOsc'),'vertOsc','cm'],
    [tr('runDyn.vertRatio'),'vertRatio','%'],[tr('runDyn.gct'),'gct','ms']];
  box.innerHTML=metrics.map(([name,key,unit])=>{
    const z=RUN_ZONES[key], val=RUN_DYN[key];
    const sMin=z.min, sMax=z.zones[z.zones.length-1][1];
    let prev=sMin;
    const segs=z.zones.map(([,max,col])=>{ const w=(max-prev)/(sMax-sMin)*100; prev=max; return `<i style="width:${w}%;background:${col}"></i>`; }).join('');
    const markPct=Math.max(1,Math.min(99,(val-sMin)/(sMax-sMin)*100));
    const curZone=z.zones.find(zz=>val<=zz[1])||z.zones[z.zones.length-1];
    return `<div class="rd-metric">
      <div class="rd-top"><span class="rd-name">${name}<em>${z.better==='low'?tr('runDyn.lowerBetter'):tr('runDyn.higherBetter')}</em></span>
        <span class="rd-val" style="color:${curZone[2]}">${val}<small>${unit}</small></span></div>
      <div class="rd-bar">${segs}<span class="rd-mark" style="left:${markPct}%"></span></div>
    </div>`;
  }).join('');
}
function renderRunTiles(){
  const box=document.getElementById('runTilesBody'); if(!box) return;
  const tiles=[[tr('runTile.strideLen'),'strideLen','m',tr('runTile.strideLenDetail', {cad:RUN_DYN.cadence})],
    [tr('runTile.runPower'),'runPower','W',tr('runTile.runPowerDetail')]];
  box.innerHTML=tiles.map(([k,key,u,d])=>`<div class="rd-tile"><div class="k">${k}</div><div class="v">${RUN_DYN[key]}<small> ${u}</small></div><div class="d">${d}</div></div>`).join('');
}
function renderRunSymmetry(){
  const box=document.getElementById('runSymBody'); if(!box) return;
  const rows=[[tr('runDyn.gct'),RUN_DYN.gctBalanceL],[tr('runTile.strideLen'),RUN_DYN.strideBalanceL],[tr('runSym.power'),RUN_DYN.powerBalanceL]];
  box.innerHTML=rows.map(([name,l])=>{ const r=100-l, dev=Math.abs(50-l);
    const st=dev<0.8?[tr('runSym.balanced'),'var(--good)']:dev<1.8?[tr('runSym.slightImbalance'),'var(--bike)']:[tr('runSym.toWatch'),'var(--run)'];
    return `<div class="rd-sym"><div class="lbl"><span>${name}</span><span style="color:${st[1]}">${st[0]}</span></div>
      <div class="rd-symbar"><span class="l" style="width:${l}%"></span><span class="r" style="width:${r}%"></span><span class="mid"></span></div>
      <div class="rd-symlbl"><span>${tr('runSym.left')} ${l.toFixed(1)}%</span><span>${r.toFixed(1)}% ${tr('runSym.right')}</span></div></div>`;
  }).join('');
}
renderRunDynamics(); renderRunTiles(); renderRunSymmetry();
/* Bascule "Afficher mes statistiques détaillées" (athlète seul, pas le coach) :
   pour les athlètes qui trouvent la section Analyse trop chargée, un seul
   interrupteur masque tout (graphiques + filtres), persisté localStorage. */
(function initAthStatsToggle(){
  const cb=document.getElementById('athStatsToggle'); if(!cb) return;
  const KEY='sil_ath_stats_show';
  const show = localStorage.getItem(KEY) !== 'off';
  cb.checked = show;
  document.body.classList.toggle('ath-stats-off', !show);
  cb.onchange=()=>{
    localStorage.setItem(KEY, cb.checked ? 'on' : 'off');
    document.body.classList.toggle('ath-stats-off', !cb.checked);
  };
})();
/* Filtres d'analyse GROUPÉS par catégorie (Charge & puissance / Physio /
   Biomécanique / Hyrox) → l'utilisateur coche ce qu'il affiche. Persisté. */
(function initChartFilter(){
  const box=document.getElementById('chartFilter'); if(!box) return;
  const CATS=[['charge',tr('chartCat.charge')],['physio',tr('chartCat.physio')],['biomeca',tr('chartCat.biomeca')],['hyrox',tr('chartCat.hyrox')]];
  const REG=[
    {key:'loadstack', get label(){return tr('chart.loadstack')},   a:'loadStackChart', cat:'charge'},
    {key:'load',      get label(){return tr('chart.load')},   a:'loadChart',      cat:'charge'},
    {key:'ftp',       get label(){return tr('chart.ftp')},        a:'ftpChart',       cat:'charge'},
    {key:'dist',      get label(){return tr('chart.dist')},   a:'distChart',      cat:'charge'},
    {key:'mmp',       get label(){return tr('chart.mmp')},  a:'mmpChart',       cat:'charge'},
    {key:'durab',     get label(){return tr('chart.durab')},       a:'durabChart',     cat:'charge'},
    {key:'loadmix',   get label(){return tr('chart.loadmix')},a:'loadMixBody',    cat:'charge'},
    {key:'hr',        get label(){return tr('chart.hr')},         a:'hrChart',        cat:'physio'},
    {key:'lactate',   get label(){return tr('chart.lactate')}, a:'lactateBike',    cat:'physio'},
    {key:'runDyn',    get label(){return tr('chart.runDyn')}, a:'runDynBody', cat:'biomeca'},
    {key:'runTiles',  get label(){return tr('chart.runTiles')},   a:'runTilesBody', cat:'biomeca'},
    {key:'runSym',    get label(){return tr('chart.runSym')},     a:'runSymBody',     cat:'biomeca'},
    {key:'runTrend',  get label(){return tr('chart.runTrend')}, a:'runTrendChart',  cat:'biomeca'},
    {key:'hyrox',     get label(){return tr('chart.hyrox')},     a:'hyroxBody',      cat:'hyrox'},
  ];
  const DEFAULT=['loadstack','load','hr'];   // sélection de départ resserrée
  /* Données concrètes : en démo (non connecté) tout est montré. Pour un compte
     réel, ces graphiques lisent encore des jeux de démo codés en dur
     (STRAVA_DEMO, RUN_DYN, MMP_DEMO, HYROX_DEMO…) → pas de vraie donnée derrière.
     Ils sont décochés d'office ; si le coach les coche, la carte affiche
     "aucune donnée" au lieu de chiffres inventés. À retirer de ce set au fur
     et à mesure qu'un graphique est branché sur les vraies activités. */
  const DEMO_ONLY=new Set(['load','ftp','dist','mmp','durab','hr','lactate','runDyn','runTiles','runSym','runTrend','hyrox']);
  const hasPlanning=()=>Object.values(planning).some(a=>a&&a.length);
  const hasData=k=>{
    if(!window.PF?.user) return true;
    if(DEMO_ONLY.has(k)) return false;
    return hasPlanning();            // loadstack / loadmix : calculés depuis le planning réel
  };
  const touched=new Set();           // cochés volontairement malgré l'absence de données (session)
  const isOn=k=>sel.has(k) && (hasData(k) || touched.has(k));
  let sel; try{ sel=new Set(JSON.parse(localStorage.getItem('sil_chart_filter'))); if(!sel.size) sel=new Set(DEFAULT); }
  catch(e){ sel=new Set(DEFAULT); }
  const cards={};
  REG.forEach(r=>{ const n=document.getElementById(r.a); const c=n&&n.closest('.chart-card'); if(c){ c.dataset.chart=r.key; cards[r.key]=c; } });
  const save=()=>{ try{ localStorage.setItem('sil_chart_filter', JSON.stringify([...sel])); }catch(e){} };
  const apply=()=>{
    REG.forEach(r=>{ const c=cards[r.key]; if(!c) return;
      c.classList.toggle('c-hidden', !isOn(r.key));
      const empty=!hasData(r.key);
      c.classList.toggle('c-nodata', empty);
      if(empty && !c.querySelector('.cc-nodata')){
        const m=document.createElement('p'); m.className='cc-nodata'; m.textContent=tr('chart.noData'); c.appendChild(m);
      }
    });
    box.querySelectorAll('.cf-chip').forEach(ch=>{ const k=ch.dataset.key, on=isOn(k);
      ch.classList.toggle('on',on); ch.setAttribute('aria-pressed',on);
      ch.classList.toggle('cf-empty', !hasData(k)); });
    if(sel.has('loadstack')){ const sc=document.getElementById('loadStackScroll'); if(sc) requestAnimationFrame(()=>{ sc.scrollLeft=sc.scrollWidth; }); }
  };
  box.innerHTML = CATS.map(([ck,cl])=>{
    const items=REG.filter(r=>r.cat===ck && cards[r.key]); if(!items.length) return '';
    return `<div class="cf-cat"><span class="cf-cat-lbl">${cl}</span>`+
      items.map(r=>`<button type="button" class="cf-chip" data-key="${r.key}" aria-pressed="false"><span class="cf-box"><i class="ic ic-check"></i></span>${r.label}</button>`).join('')+
      `</div>`;
  }).join('') + `<div class="cf-actions"><button type="button" class="cf-all" id="cfAll">${tr('chart.all')}</button><button type="button" class="cf-all" id="cfNone">${tr('chart.none')}</button></div>`;
  box.querySelectorAll('.cf-chip').forEach(ch=> ch.onclick=()=>{ const k=ch.dataset.key;
    if(isOn(k)){ sel.delete(k); touched.delete(k); } else { sel.add(k); if(!hasData(k)) touched.add(k); }
    apply(); save(); });
  // "Tout" = tous les graphiques qui ont des données ; les vides restent à cocher un par un.
  box.querySelector('#cfAll').onclick=()=>{ REG.forEach(r=>{ if(cards[r.key] && hasData(r.key)) sel.add(r.key); }); apply(); save(); };
  box.querySelector('#cfNone').onclick=()=>{ sel.clear(); touched.clear(); apply(); save(); };
  apply();
  // La connexion (PF.user) et le planning réel arrivent après ce script → render() rappelle apply().
  window.__pf_chartRefresh = apply;
})();
(function drawRunTrend(){
  const svg=document.getElementById('runTrendChart'); if(!svg) return;
  const {weeks}=STRAVA_DEMO, cad=RUN_DYN.cadenceHist, gct=RUN_DYN.gctHist;
  const W=460,H=220,P={l:38,r:40,t:16,b:28};
  const x=i=>P.l+i*(W-P.l-P.r)/(weeks.length-1);
  const cMin=Math.min(...cad)-3,cMax=Math.max(...cad)+3, gMin=Math.min(...gct)-6,gMax=Math.max(...gct)+6;
  const yC=v=>H-P.b-(v-cMin)/(cMax-cMin)*(H-P.t-P.b);
  const yG=v=>H-P.b-(v-gMin)/(gMax-gMin)*(H-P.t-P.b);
  for(let g=0;g<=3;g++){ const yv=P.t+(H-P.t-P.b)*g/3; el('line',{x1:P.l,x2:W-P.r,y1:yv,y2:yv,class:'gridline'},svg); }
  weeks.forEach((w,i)=> el('text',{x:x(i),y:H-9,class:'axis','text-anchor':'middle'},svg).textContent=w);
  const draw=(data,yfn,color,name,unit)=>{ const pts=data.map((v,i)=>[x(i),yfn(v)]);
    el('path',{d:smoothPath(pts),fill:'none',stroke:color,'stroke-width':2.2},svg);
    pts.forEach((p,i)=>{ const c=el('circle',{cx:p[0],cy:p[1],r:3,fill:'#0D121E',stroke:color,'stroke-width':2},svg);
      c.addEventListener('mousemove',e=>tipShow(e,`<b style="color:${color}">${name} ${data[i]} ${unit}</b> · ${weeks[i]}`)); c.addEventListener('mouseleave',tipHide); }); };
  draw(cad,yC,'#2FD9FF',tr('lapCol.cadence'),tr('analysis.stepsPerMin'));
  draw(gct,yG,'#DD5C72',tr('runDyn.gct'),'ms');
})();

/* ---- 4. Charge & forme — double courbe + bande optimale ---- */
(function loadChart(){
  const svg=document.getElementById('loadChart');
  const W=640,H=240,P={l:40,r:16,t:16,b:30};
  const {weeks,ctl,atl}=STRAVA_DEMO;
  const all=[...ctl,...atl];
  const min=Math.min(...all)-6, max=Math.max(...all)+6;
  const x=i=>P.l+i*(W-P.l-P.r)/(weeks.length-1);
  const y=v=>H-P.b-(v-min)/(max-min)*(H-P.t-P.b);
  const defs=el('defs',{},svg);
  const f=el('filter',{id:'glowL',x:'-40%',y:'-40%',width:'180%',height:'180%'},defs);
  el('feGaussianBlur',{stdDeviation:3.5,result:'b'},f);
  const mm=el('feMerge',{},f); el('feMergeNode',{in:'b'},mm); el('feMergeNode',{in:'SourceGraphic'},mm);

  // bande "forme optimale" (TSB entre -10 et +5 ≈ zone autour de CTL)
  el('rect',{x:P.l,y:y(72),width:W-P.l-P.r,height:y(58)-y(72),fill:'rgba(57,230,163,.07)',stroke:'rgba(57,230,163,.25)','stroke-dasharray':'4 4',rx:6},svg);

  for(let g=0;g<4;g++){
    const v=min+(max-min)*g/3, yv=y(v);
    el('line',{x1:P.l,x2:W-P.r,y1:yv,y2:yv,class:'gridline'},svg);
    const t=el('text',{x:P.l-8,y:yv+3,class:'axis','text-anchor':'end'},svg);
    t.textContent=Math.round(v);
  }
  weeks.forEach((w,i)=>{const t=el('text',{x:x(i),y:H-10,class:'axis','text-anchor':'middle'},svg);t.textContent=w});

  const draw=(data,color)=>{
    const pts=data.map((v,i)=>[x(i),y(v)]);
    el('path',{d:smoothPath(pts),class:'glow-line draw',stroke:color,filter:'url(#glowL)'},svg);
    pts.forEach((p,i)=>{
      const c=el('circle',{cx:p[0],cy:p[1],r:3.5,fill:'#0D121E',stroke:color,'stroke-width':2,class:'dot'},svg);
      c.addEventListener('mousemove',e=>{ tipShow(e,`<b style="color:${color}">${data===ctl?tr('chart.fitness'):tr('chart.fatigue')} ${data[i]}</b> · ${weeks[i]} · TSB ${ctl[i]-atl[i]>=0?'+':''}${ctl[i]-atl[i]}`); TSYNC.hover(i); });
      c.addEventListener('mouseleave',tipHide);
    });
  };
  const cur=tsyncCursor(svg,P,H); TSYNC.register(x,cur);
  draw(atl,'#FF5470');
  draw(ctl,'#2FD9FF');
})();

/* ============================================================
   CHARGE CUMULÉE & SIGNAUX (#4 retour coach)
   ------------------------------------------------------------
   Barres empilées = charge hebdo par discipline, construite depuis
   LE CALENDRIER (planning) sur toute l'année → défilement horizontal.
   Séries cochables : Charge (barres), Fatigue (ATL), Risque (ACWR),
   Forme (TSB). Les lignes ATL/TSB montrent la tendance (valeurs au
   survol) ; l'ACWR garde une échelle fixe avec seuil 1.5. Curseur
   commun qui lit tous les signaux d'un coup.
   ============================================================ */
const LOAD_COLS={swim:'#46C2D8',bike:'#D9962F',run:'#DD5C72',strength:'#8E7FD0'};
const loadStackShow={ charge:true, fatigue:false, risque:false, forme:true };
let loadStackPeriod='week'; // 'week' | 'month' | 'year' — regroupement choisi par le coach
function weekMonday(d){ return addDays(d, -((d.getDay()+6)%7)); }

/* Regroupe les 52 semaines de buildLoadWeeks() par mois ou année si demandé.
   Charge/heures = somme (additive) ; fatigue/forme/risque = moyenne sur la
   période (ce sont des indices d'état, pas des quantités qui s'additionnent). */
function buildLoadPeriods(period){
  const weeks=buildLoadWeeks();
  if(period==='week') return weeks;
  const groups={}, order=[];
  weeks.forEach(w=>{
    const d=w.mon;
    const key = period==='month' ? (d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')) : String(d.getFullYear());
    if(!groups[key]){
      groups[key]={ wk:key, mon:d,
        label: period==='month' ? d.toLocaleDateString(localeStr(),{month:'short',year:'2-digit'}) : String(d.getFullYear()),
        load:{swim:0,bike:0,run:0,strength:0}, hours:0, total:0, _atl:0,_tsb:0,_acwr:0,_n:0 };
      order.push(key);
    }
    const g=groups[key];
    ['swim','bike','run','strength'].forEach(k=> g.load[k]+=w.load[k]);
    g.hours+=w.hours; g.total+=w.total; g.mon=d;
    g._atl+=w.atl; g._tsb+=w.tsb; g._acwr+=w.acwr; g._n++;
  });
  return order.map(k=>{ const g=groups[k];
    return { wk:g.wk, mon:g.mon, label:g.label, load:g.load, hours:g.hours, total:g.total,
      atl:Math.round(g._atl/g._n), tsb:Math.round(g._tsb/g._n), acwr:g._acwr/g._n }; });
}

/* ============================================================
   CTL/ATL/TSB — reproduit EXACTEMENT la formule publiée par
   TrainingPeaks (Dr Coggan) et reprise par Nolio (mêmes constantes,
   configurables chez eux : 6.5j/41.5j par défaut) et Coros EvoLab
   (mêmes fenêtres 7j/42j, sur du TRIMP plutôt que du TSS) :
     CTL_j = CTL_(j-1)·e^(-1/42) + TSS_j·(1-e^(-1/42))
     ATL_j = ATL_(j-1)·e^(-1/7)  + TSS_j·(1-e^(-1/7))
     TSB_j = CTL_(j-1) - ATL_(j-1)   (forme AVANT la charge du jour)
   AVANT ce fix, l'EMA était step-ée une fois par SEMAINE avec une TSS
   moyenne aplatie (w.total/7) — mathématiquement différent d'un vrai
   modèle quotidien : un gros bloc suivi de repos donnait un TSB lissé
   au lieu du vrai profil pic/creux, faussant précisément la détection
   du pic de forme (l'usage n°1 du TSB : caler le jour de course).
   ============================================================ */
const CTL_TAU = 42, ATL_TAU = 7;
const CTL_ALPHA = 1 - Math.exp(-1/CTL_TAU), ATL_ALPHA = 1 - Math.exp(-1/ATL_TAU);

/* Série JOUR PAR JOUR sur `days` jours jusqu'à `endDate` inclus. TSS réelle
   du jour (somme des séances planning, 0 si repos) dès qu'au moins une
   donnée réelle existe dans la fenêtre ; sinon repli démo (profil lissé
   par semaine, réparti sur ses 7 jours — aucun athlète réel à représenter). */
/* CHARGE D'UNE ACTIVITÉ RÉALISÉE (19/11/2026) — à partir du résumé de la
   montre (pas des courbes, chargées seulement à l'ouverture de l'analyse).
   Même formule que computeChargeCoggan : durée (h) × IF² × 100, IF tiré de
   (1) la puissance (normalisée si la plateforme la donne, sinon moyenne) / FTP,
   (2) l'allure moyenne / allure seuil (course), vitesse / CSS (natation),
   (3) sinon le cardio : TRIMP de Banister ramené à 1 h au seuil = 100
       (seuil estimé à 85 % de la FC de réserve faute de FC seuil saisie),
   (4) sinon la charge prévue de la séance liée, (5) sinon IF 0,65 estimé.
   Renvoie aussi la charge de Foster (durée min × RPE) quand le RPE est saisi. */
function activityLoad(a){
  const R=(typeof ATHLETE_REF!=='undefined')?ATHLETE_REF:{};
  const durH=(a.dur||0)/60; if(!durH) return {tss:0, method:'none', estimated:true, foster:null};
  const fam=discFamily(a.disc);
  const tssOf=ifv=>Math.round(durH*Math.min(ifv,1.3)*Math.min(ifv,1.3)*100);
  let tss=null, method=null;
  const pw=a.np||a.avgPower;
  if(fam==='bike' && pw && R.ftp){ tss=tssOf(pw/R.ftp); method='power'; }
  else if(fam==='run' && a.spd && R.seuilRun){ tss=tssOf(a.spd/(1000/R.seuilRun)); method='pace'; }
  else if(fam==='swim' && a.spd && R.css){ tss=tssOf(a.spd/(100/R.css)); method='pace'; }
  if(tss==null && a.avgHr && R.fcMax && R.fcRepos && R.fcMax>R.fcRepos){
    const trimp=(hrr,min)=>min*hrr*0.64*Math.exp(1.92*hrr);
    const hrr=Math.max(0,Math.min(1,(a.avgHr-R.fcRepos)/(R.fcMax-R.fcRepos)));
    tss=Math.round(trimp(hrr,durH*60)/trimp(0.85,60)*100); method='hr';
  }
  const linked=a.linkedTo && a._plan;
  if(tss==null && linked && a._plan.tss){ tss=a._plan.tss; method='plan'; }
  if(tss==null){ tss=tssOf(0.65); method='default'; }
  return {tss, method, estimated:(method==='hr'||method==='plan'||method==='default'),
    foster: a.rpe ? Math.round(durH*60*a.rpe) : null};
}
/* Compte connecté : jour passé = ce qui a été FAIT (activités de la montre +
   séances cochées « faite » à la main sans activité), jour à venir = prévu.
   Avant le 19/11/2026, la courbe additionnait le prévu même pour le passé :
   une séance sautée comptait quand même. Démo : planning seedé, inchangé. */
function buildLoadDaily(endDate, days){
  endDate = endDate || new Date();
  days = days || 364;
  const DISCS=['swim','bike','run','strength'];
  const dayTotal={}, dayLoad={}, dayHours={}, dayFoster={};
  const connected0 = !!(window.PF && window.PF.user);
  const todayKey = iso(new Date());
  const discOf=d=>{ const f=discFamily(d); return DISCS.includes(f)?f:(d==='hyrox'?'strength':'bike'); };
  if(connected0){
    try{ linkRealisedToPlan(); }catch(e){}
    const keys=new Set([...Object.keys(planning), ...Object.keys(realised)]);
    keys.forEach(k=>{
      const load={swim:0,bike:0,run:0,strength:0}; let hours=0, foster=0, fosterN=0, n=0;
      if(k<=todayKey){
        (realised[k]||[]).forEach(a=>{ const r=activityLoad(a); a._load=r; load[discOf(a.disc)]+=r.tss; hours+=(a.dur||0)/60; n++;
          if(r.foster!=null){ foster+=r.foster; fosterN++; } });
        (planning[k]||[]).forEach(s=>{ if(s.done && !s.linkedAct){ load[discOf(s.disc)]+=(s.tss||0); hours+=(s.dur||0)/60; n++;
          if(s.rpe){ foster+=Math.round((s.dur||0)*s.rpe); fosterN++; } } });
      } else {
        (planning[k]||[]).forEach(s=>{ load[discOf(s.disc)]+=(s.tss||0); hours+=(s.dur||0)/60; });
      }
      dayLoad[k]=load; dayTotal[k]=load.swim+load.bike+load.run+load.strength; dayHours[k]=hours;
      dayFoster[k]={v:foster, n:fosterN, of:n};
    });
  } else for(const k in planning){
    const d=new Date(k+'T00:00:00'); if(isNaN(d)) continue;
    const load={swim:0,bike:0,run:0,strength:0}; let foster=0, fosterN=0, n=0;
    (planning[k]||[]).forEach(s=>{ const disc=DISCS.includes(s.disc)?s.disc:'bike';
      load[disc]+=(s.tss||0); dayHours[k]=(dayHours[k]||0)+(s.dur||0)/60;
      if(s.done){ n++; if(s.rpe){ foster+=Math.round((s.dur||0)*s.rpe); fosterN++; } } });
    dayLoad[k]=load; dayTotal[k]=load.swim+load.bike+load.run+load.strength;
    dayFoster[k]={v:foster, n:fosterN, of:n};
  }
  // planning ne couvre en général qu'une fenêtre autour d'aujourd'hui (démo
  // non connectée : ~2-3 semaines de séances-types de démonstration, PAS
  // 364 jours) — un premier jet traitait tout jour sans entrée comme un
  // "vrai repos" dès qu'UNE entrée existait quelque part, ce qui crashait
  // le CTL vers 0 sur ~340 jours démo fantômes. Le bon critère est la
  // CONNEXION, pas la présence de données : compte réel connecté → jour
  // sans séance = vrai repos (TSS 0, quelle que soit la date) ; démo hors
  // connexion → repli synthétique lissé même en dehors des ~3 semaines
  // seedées, pour donner une année d'historique cohérente à l'affichage.
  const connected = !!(window.PF && window.PF.user);
  const start = addDays(endDate, -(days-1));
  const daysArr=[]; let ctl=0, atl=0;
  for(let i=0;i<days;i++){
    const d=addDays(start,i), key=iso(d);
    let total,load,hours;
    if(dayTotal[key]!==undefined){ total=dayTotal[key]; load=dayLoad[key]; hours=dayHours[key]||0; }
    else if(connected){ total=0; load={swim:0,bike:0,run:0,strength:0}; hours=0; }
    else { const t=Math.floor(i/7), base=(270+95*Math.sin(t/8)+((t*37)%55))/7;
      load={swim:base*0.12,bike:base*0.5,run:base*0.3,strength:base*0.08};
      total=load.swim+load.bike+load.run+load.strength; hours=base/45; }
    const tsb = ctl-atl; // forme AVANT la charge du jour (convention TrainingPeaks)
    ctl += (total-ctl)*CTL_ALPHA;
    atl += (total-atl)*ATL_ALPHA;
    daysArr.push({date:key, mon:d, total, load, hours, ctl, atl, tsb, foster:dayFoster[key]||null, future:key>todayKey});
  }
  return daysArr;
}

/* Regroupe la série quotidienne par semaine (lundi→dimanche) pour les
   graphes/exports existants : charge/heures = somme des 7 jours, ctl/atl/
   tsb = valeur du DERNIER jour de la semaine — même convention que le
   repère hebdomadaire du graphe officiel TrainingPeaks (un simple
   habillage du calcul quotidien, pas un calcul distinct). */
function buildLoadWeeks(){
  const daily = buildLoadDaily(new Date(), 364);
  const lastMon = weekMonday(daily[daily.length-1].mon);
  const weeks=[];
  for(let i=51;i>=0;i--){
    const mon=addDays(lastMon,-i*7), wEnd=addDays(mon,7);
    const wDays = daily.filter(d=> d.mon>=mon && d.mon<wEnd);
    const load={swim:0,bike:0,run:0,strength:0}; let hours=0, total=0;
    wDays.forEach(d=>{ load.swim+=d.load.swim; load.bike+=d.load.bike; load.run+=d.load.run; load.strength+=d.load.strength; hours+=d.hours; total+=d.total; });
    const lastDay = wDays[wDays.length-1] || daily[daily.length-1];
    weeks.push({wk:iso(mon), mon, label:(mon.getDate()+'/'+(mon.getMonth()+1)),
      load:{swim:Math.round(load.swim),bike:Math.round(load.bike),run:Math.round(load.run),strength:Math.round(load.strength)},
      hours, total:Math.round(total),
      ctl:Math.round(lastDay.ctl), atl:Math.round(lastDay.atl), tsb:Math.round(lastDay.tsb)});
  }
  weeks.forEach((w,i)=>{ const from=Math.max(0,i-3); const ch=weeks.slice(from,i+1).reduce((a,b)=>a+b.total,0)/(i-from+1); w.acwr=ch?w.total/ch:1; });
  return weeks;
}

function drawLoadStack(){
  const svg=document.getElementById('loadStackChart'); if(!svg) return;
  svg.innerHTML='';
  const weeks=buildLoadPeriods(loadStackPeriod); const n=weeks.length;
  const colW=Math.max(26,Math.min(46,Math.round(900/n)));
  const W=Math.max(900, n*colW+90), H=320, P={l:46,r:52,t:18,b:40};
  svg.setAttribute('viewBox',`0 0 ${W} ${H}`); svg.setAttribute('width',W); svg.setAttribute('height',H);
  const x=i=>P.l+(i+0.5)*(W-P.l-P.r)/n;
  const maxL=Math.max(...weeks.map(w=>w.total),100)*1.14;
  const yL=v=>H-P.b-(v/maxL)*(H-P.t-P.b);
  const aMin=0.5,aMax=2.0, yR=v=>H-P.b-((v-aMin)/(aMax-aMin))*(H-P.t-P.b);
  // échelle auto pour une série "tendance" (ATL / TSB)
  const trendScale=(vals)=>{ const mn=Math.min(...vals),mx=Math.max(...vals),pad=(mx-mn)*0.15||1;
    return v=> H-P.b-((v-(mn-pad))/((mx+pad)-(mn-pad)))*(H-P.t-P.b); };
  const bw=Math.min(colW*0.6,(W-P.l-P.r)/n*0.6);

  if(loadStackShow.risque){
    el('rect',{x:P.l,y:P.t,width:W-P.l-P.r,height:Math.max(0,yR(1.5)-P.t),fill:'rgba(255,84,112,.06)'},svg);
    el('rect',{x:P.l,y:yR(1.3),width:W-P.l-P.r,height:Math.max(0,yR(0.8)-yR(1.3)),fill:'rgba(57,230,163,.06)'},svg);
    el('line',{x1:P.l,x2:W-P.r,y1:yR(1.5),y2:yR(1.5),stroke:'rgba(255,84,112,.4)','stroke-dasharray':'5 4'},svg);
  }
  for(let g=0;g<=4;g++){ const v=maxL*g/4,yv=yL(v); el('line',{x1:P.l,x2:W-P.r,y1:yv,y2:yv,class:'gridline'},svg);
    el('text',{x:P.l-8,y:yv+3,class:'axis','text-anchor':'end'},svg).textContent=Math.round(v); }
  if(loadStackShow.risque) [0.8,1.0,1.5,2.0].forEach(v=> el('text',{x:W-P.r+8,y:yR(v)+3,class:'axis','text-anchor':'start',fill:LOAD_COLS.bike},svg).textContent=v.toFixed(1));

  // barres de charge empilées (une étiquette de semaine sur ~5 pour rester lisible)
  const step=Math.ceil(n/16);
  weeks.forEach((w,i)=>{
    if(loadStackShow.charge){ let acc=0;
      ['swim','bike','run','strength'].forEach(key=>{ const v=w.load[key];
        el('rect',{x:x(i)-bw/2,y:yL(acc+v),width:bw,height:(v/maxL)*(H-P.t-P.b),fill:LOAD_COLS[key],rx:1.5,opacity:.92},svg); acc+=v; }); }
    if(i%step===0) el('text',{x:x(i),y:H-12,class:'axis','text-anchor':'middle'},svg).textContent=w.label;
  });
  const line=(vals,yfn,color)=>{ const pts=vals.map((v,i)=>[x(i),yfn(v)]);
    el('path',{d:smoothPath(pts),fill:'none',stroke:color,'stroke-width':2.1,opacity:.95},svg); };
  if(loadStackShow.fatigue) line(weeks.map(w=>w.atl), trendScale(weeks.map(w=>w.atl)), '#FF5470');
  if(loadStackShow.forme)   line(weeks.map(w=>w.tsb), trendScale(weeks.map(w=>w.tsb)), '#39E6A3');
  if(loadStackShow.risque){ const pts=weeks.map((w,i)=>[x(i),yR(w.acwr)]);
    el('path',{d:smoothPath(pts),fill:'none',stroke:LOAD_COLS.bike,'stroke-width':2.2},svg); }

  // curseur commun + survol
  const cursor=el('line',{x1:0,x2:0,y1:P.t,y2:H-P.b,stroke:'rgba(255,255,255,.45)','stroke-dasharray':'3 3'},svg); cursor.style.opacity=0;
  weeks.forEach((w,i)=>{
    const cx=x(i);
    const hit=el('rect',{x:cx-(W-P.l-P.r)/n/2,y:P.t,width:(W-P.l-P.r)/n,height:H-P.t-P.b,fill:'transparent'},svg);
    hit.style.cursor='crosshair';
    hit.addEventListener('mousemove',e=>{
      cursor.setAttribute('x1',cx); cursor.setAttribute('x2',cx); cursor.style.opacity=1;
      const risk=w.acwr>1.5?`<span style="color:#FF5470">${tr('loadStack.high')}</span>`:w.acwr<0.8?`<span style="color:#FFB13D">${tr('loadStack.underload')}</span>`:`<span style="color:#39E6A3">${tr('loadStack.controlled')}</span>`;
      const dd=w.mon;
      const periodLbl = loadStackPeriod==='week' ? tr('loadStack.week', {d:dd.getDate(), m:dd.getMonth()+1})
        : loadStackPeriod==='month' ? tr('loadStack.monthOf', {month:dd.toLocaleDateString(localeStr(),{month:'long',year:'numeric'})})
        : tr('loadStack.year', {y:dd.getFullYear()});
      tipShow(e,`<b>${periodLbl}</b> · ${tr('modal.load')} <b>${w.total}</b> · <b>${w.hours.toFixed(1)} h</b><br>${tr('disc.swim')} ${w.load.swim} · ${tr('disc.bike')} ${w.load.bike} · ${tr('disc.run')} ${w.load.run} · ${tr('disc.strength')} ${w.load.strength}<br>${tr('chart.fatigue')} ${w.atl} · ${tr('loadStack.formLabel')} ${w.tsb>=0?'+':''}${w.tsb}`);
    });
    hit.addEventListener('mouseleave',()=>{ cursor.style.opacity=0; tipHide(); });
  });
}

/* barre de séries cochables + rendu initial (défile en fin d'année) */
(function initLoadStack(){
  const box=document.getElementById('loadStackToggles'); if(!box) return;
  const items=[['charge',tr('modal.load'),LOAD_COLS.bike],['fatigue',tr('bilan.fatigue'),'#FF5470'],['forme',tr('bilan.form'),'#39E6A3']];
  box.innerHTML=items.map(([k,l,c])=>`<button class="ls-tog ${loadStackShow[k]?'on':''}" data-ls="${k}" style="--ls-c:${c}"><span class="sw"></span>${l}</button>`).join('');
  box.querySelectorAll('[data-ls]').forEach(b=> b.onclick=()=>{ const k=b.dataset.ls; loadStackShow[k]=!loadStackShow[k]; b.classList.toggle('on',loadStackShow[k]); drawLoadStack(); });

  // Regroupement Semaine / Mois / Année, choisi par le coach — persisté.
  const pbox=document.getElementById('loadStackPeriodTog');
  if(pbox){
    try{ const saved=localStorage.getItem('sil_loadstack_period'); if(saved) loadStackPeriod=saved; }catch(e){}
    const periods=[['week',tr('loadStack.weekOpt')],['month',tr('loadStack.monthOpt')],['year',tr('loadStack.yearOpt')]];
    const renderPeriodTog=()=>{ pbox.innerHTML=periods.map(([k,l])=>`<button class="${loadStackPeriod===k?'on':''}" data-lsp="${k}">${l}</button>`).join('');
      pbox.querySelectorAll('[data-lsp]').forEach(b=> b.onclick=()=>{
        loadStackPeriod=b.dataset.lsp;
        try{ localStorage.setItem('sil_loadstack_period', loadStackPeriod); }catch(e){}
        renderPeriodTog(); drawLoadStack();
        const sc=document.getElementById('loadStackScroll'); if(sc) sc.scrollLeft=sc.scrollWidth;
      }); };
    renderPeriodTog();
  }

  drawLoadStack();
  const sc=document.getElementById('loadStackScroll'); if(sc) sc.scrollLeft=sc.scrollWidth;   // démarre sur la période récente
})();

/* ---- Courbes lactate (course + vélo) ---- */
function drawLactate(svgId, thId, data, lineColor){
  const svg = document.getElementById(svgId);
  if(!svg || !data) return;
  svg.innerHTML='';
  const W=460,H=250,P={l:42,r:14,t:16,b:40};
  const xs = data.paliers.map(p=>p.x), ys = data.paliers.map(p=>p.lac);
  const xmin=Math.min(...xs), xmax=Math.max(...xs);
  const ymax=Math.max(4, Math.ceil(Math.max(...ys)));
  const X=v=>P.l+(v-xmin)/(xmax-xmin)*(W-P.l-P.r);
  const Y=v=>H-P.b-(v/ymax)*(H-P.t-P.b);
  const defs=el('defs',{},svg);
  const f=el('filter',{id:svgId+'-glow',x:'-40%',y:'-40%',width:'180%',height:'180%'},defs);
  el('feGaussianBlur',{stdDeviation:3,result:'b'},f);
  const m=el('feMerge',{},f);el('feMergeNode',{in:'b'},m);el('feMergeNode',{in:'SourceGraphic'},m);

  // grille horizontale (lactate)
  for(let g=0;g<=ymax;g+=ymax<=4?1:2){
    const yv=Y(g);
    el('line',{x1:P.l,x2:W-P.r,y1:yv,y2:yv,class:'gridline'},svg);
    const t=el('text',{x:P.l-7,y:yv+3,class:'axis','text-anchor':'end'},svg);t.textContent=g;
  }
  // repères 2 mmol et 4 mmol (références classiques)
  [2,4].forEach(ref=>{
    if(ref<=ymax){const yv=Y(ref);
      el('line',{x1:P.l,x2:W-P.r,y1:yv,y2:yv,stroke:'rgba(255,177,61,.25)','stroke-width':1,'stroke-dasharray':'3 3'},svg);}
  });
  // axe x
  xs.forEach(v=>{const t=el('text',{x:X(v),y:H-22,class:'axis','text-anchor':'middle'},svg);t.textContent=v;});
  const xl=el('text',{x:(P.l+W-P.r)/2,y:H-6,class:'axis','text-anchor':'middle'},svg);
  xl.textContent=data.xlabel; xl.setAttribute('font-size','10');

  // bandes de zones via seuils
  const bands=[['rgba(57,230,163,.07)',xmin,data.sv1],['rgba(47,217,255,.05)',data.sv1,data.sv2],['rgba(255,84,112,.06)',data.sv2,xmax]];
  bands.forEach(([c,a,b])=>el('rect',{x:X(a),y:P.t,width:X(b)-X(a),height:H-P.t-P.b,fill:c},svg));

  // seuils verticaux SV1 / SV2
  [['sv1','#39E6A3',data.sv1],['sv2','#FFB13D',data.sv2]].forEach(([lbl,col,xv])=>{
    el('line',{x1:X(xv),x2:X(xv),y1:P.t,y2:H-P.b,stroke:col,'stroke-width':1.5,'stroke-dasharray':'4 3'},svg);
    const t=el('text',{x:X(xv),y:P.t+11,class:'axis','text-anchor':'middle',fill:col,'font-weight':700},svg);
    t.textContent=lbl.toUpperCase();
  });

  // courbe lissée
  const pts=data.paliers.map(p=>[X(p.x),Y(p.lac)]);
  el('path',{d:smoothPath(pts),class:'glow-line',stroke:lineColor,'stroke-width':2.5,filter:`url(#${svgId}-glow)`},svg);
  // points
  data.paliers.forEach((p,i)=>{
    const c=el('circle',{cx:pts[i][0],cy:pts[i][1],r:4,fill:'#0D121E',stroke:lineColor,'stroke-width':2,class:'dot'},svg);
    c.addEventListener('mousemove',e=>tipShow(e,`<b style="color:${lineColor}">${p.lac} mmol/L</b> · ${p.x} ${data.unit} · FC ${p.fc}`));
    c.addEventListener('mouseleave',tipHide);
  });

  // cartouches seuils
  const th=document.getElementById(thId);
  if(th) th.innerHTML=`
    <div class="lt-th" style="--tc:#39E6A3"><div class="k">${tr('lactate.aerobicThreshold')}</div><div class="v">${data.sv1lbl}</div><div class="s">≈ 2 mmol/L</div></div>
    <div class="lt-th" style="--tc:#FFB13D"><div class="k">${tr('lactate.anaerobicThreshold')}</div><div class="v">${data.sv2lbl}</div><div class="s">≈ 4 mmol/L</div></div>`;
}
function lactateCharts(){
  const runC = getComputedStyle(document.body).getPropertyValue('--run').trim() || '#FF5470';
  const bikeC = getComputedStyle(document.body).getPropertyValue('--bike').trim() || '#FFB13D';
  drawLactate('lactateBike','ltBikeTh', STRAVA_DEMO.lactateBike, bikeC);
}
lactateCharts();

/* ============================================================
   PUISSANCE–DURÉE (records MMP) + DURABILITÉ (puissance sous fatigue)
   Données démo réalistes ; remplacées par les vrais records dès
   qu'on agrège les activités synchronisées (Garmin/Coros/.FIT).
   ============================================================ */
// [secondes, watts] — record de puissance à chaque durée, de 1 s à 8 h
const MMP_DEMO = [
  [1,1120],[5,945],[10,815],[15,720],[30,585],[60,478],[120,402],[300,344],
  [600,312],[1200,298],[1800,288],[3600,270],[7200,250],[14400,232],[28800,205]
];
// Durabilité multi-paliers : MMP reproduite après X kJ d'effort (perte ∝ kJ).
const DURAB_LEVELS = [
  {kj:1000, color:'#39E6A3'},
  {kj:1500, color:'#2FD9FF'},
  {kj:2000, color:'#FF5470'},
  {kj:2500, color:'#9D7BFF'},
];
const DURAB_FRESH = '#FFB13D';
function mmpAfter(kj){
  return MMP_DEMO.map(([t,w])=>{
    const base = t<60 ? .045 : t<300 ? .06 : t<1200 ? .075 : .09;
    return [t, Math.round(w*(1-base*(kj/2000)))];
  });
}
let durabSel = new Set([2000]); // paliers kJ affichés (l'utilisateur choisit)

function fmtSecs(s){
  if(s<60) return s+' s';
  if(s<3600){ const m=s/60; return (m%1?m.toFixed(0):m)+' min'; }
  const h=s/3600; return (h%1?h.toFixed(1):h)+' h';
}
function powAxes(svg,W,H,P,data,minW,maxW,lx,hx,x,y){
  for(let g=0;g<=4;g++){ const v=minW+(maxW-minW)*g/4, yv=y(v);
    el('line',{x1:P.l,x2:W-P.r,y1:yv,y2:yv,class:'gridline'},svg);
    const t=el('text',{x:P.l-8,y:yv+3,class:'axis','text-anchor':'end'},svg); t.textContent=Math.round(v)+'W'; }
  [1,5,30,60,300,1200,3600,14400,28800].forEach(tk=>{ if(tk<data[0][0]||tk>data.at(-1)[0])return;
    const xv=x(tk); el('line',{x1:xv,x2:xv,y1:P.t,y2:H-P.b,class:'gridline',opacity:.35},svg);
    const t=el('text',{x:xv,y:H-12,class:'axis','text-anchor':'middle'},svg); t.textContent=fmtSecs(tk); });
}
function mmpChart(){
  const svg=document.getElementById('mmpChart'); if(!svg) return; svg.innerHTML='';
  const W=940,H=300,P={l:54,r:18,t:18,b:34}, data=MMP_DEMO;
  const ws=data.map(d=>d[1]), minW=Math.min(...ws)-25, maxW=Math.max(...ws)+35;
  const lx=Math.log10(data[0][0]), hx=Math.log10(data.at(-1)[0]);
  const x=t=>P.l+(Math.log10(t)-lx)/(hx-lx)*(W-P.l-P.r);
  const y=w=>H-P.b-(w-minW)/(maxW-minW)*(H-P.t-P.b);
  powAxes(svg,W,H,P,data,minW,maxW,lx,hx,x,y);
  const pts=data.map(d=>[x(d[0]),y(d[1])]), path=smoothPath(pts);
  const defs=el('defs',{},svg), lg=el('linearGradient',{id:'mmpFill',x1:0,y1:0,x2:0,y2:1},defs);
  el('stop',{offset:0,'stop-color':'#FFB13D','stop-opacity':.28},lg); el('stop',{offset:1,'stop-color':'#FFB13D','stop-opacity':0},lg);
  el('path',{d:path+` L${pts.at(-1)[0]},${H-P.b} L${pts[0][0]},${H-P.b} Z`,fill:'url(#mmpFill)'},svg);
  el('path',{d:path,class:'glow-line draw',stroke:'#FFB13D','stroke-width':2.5},svg);
  pts.forEach((p,i)=>{ const c=el('circle',{cx:p[0],cy:p[1],r:4,fill:'#0D121E',stroke:'#FFB13D','stroke-width':2,class:'dot'},svg);
    c.addEventListener('mousemove',e=>tipShow(e,`<b style="color:#FFB13D">${data[i][1]} W</b> · ${fmtSecs(data[i][0])}`));
    c.addEventListener('mouseleave',tipHide); });
}
function buildDurabLevels(){
  const box=document.getElementById('durabLevels'); if(!box) return;
  if(!document.getElementById('pf-durab-css')){
    const st=document.createElement('style'); st.id='pf-durab-css';
    st.textContent=`.durab-levels{display:flex;flex-wrap:wrap;gap:8px;margin:2px 0 10px;align-items:center}
    .durab-levels .dl-lbl{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;margin-right:2px}
    .durab-levels .ctog.on{border-color:var(--lc);background:transparent}
    .durab-levels .ctog.on .box{background:var(--lc);border-color:var(--lc);color:#06222a}`;
    document.head.appendChild(st);
  }
  if(box.dataset.built) return; box.dataset.built='1';
  const lab=document.createElement('span'); lab.className='dl-lbl'; lab.textContent=tr('durab.kjLevels'); box.appendChild(lab);
  DURAB_LEVELS.forEach(l=>{
    const chip=document.createElement('button'); chip.type='button'; chip.className='ctog'; chip.dataset.kj=l.kj;
    chip.style.setProperty('--lc', l.color);
    chip.innerHTML=`<span class="box"></span>${l.kj} kJ`;
    const sync=()=>{ const on=durabSel.has(l.kj); chip.classList.toggle('on',on); chip.querySelector('.box').innerHTML=on?'<i class="ic ic-check"></i>':''; };
    chip.onclick=()=>{ durabSel.has(l.kj)?durabSel.delete(l.kj):durabSel.add(l.kj); sync(); durabChart(); };
    sync(); box.appendChild(chip);
  });
}
function durabChart(){
  const svg=document.getElementById('durabChart'); if(!svg) return; svg.innerHTML='';
  buildDurabLevels();
  const W=940,H=300,P={l:54,r:18,t:18,b:34}, fresh=MMP_DEMO;
  const deepest=mmpAfter(2500);
  const ws=[...fresh,...deepest].map(d=>d[1]), minW=Math.min(...ws)-25, maxW=Math.max(...ws)+35;
  const lx=Math.log10(fresh[0][0]), hx=Math.log10(fresh.at(-1)[0]);
  const x=t=>P.l+(Math.log10(t)-lx)/(hx-lx)*(W-P.l-P.r);
  const y=w=>H-P.b-(w-minW)/(maxW-minW)*(H-P.t-P.b);
  powAxes(svg,W,H,P,fresh,minW,maxW,lx,hx,x,y);
  const fp=fresh.map(d=>[x(d[0]),y(d[1])]);
  const sel=DURAB_LEVELS.filter(l=>durabSel.has(l.kj)).sort((a,b)=>a.kj-b.kj);
  if(sel.length){
    const deep=mmpAfter(sel.at(-1).kj).map(d=>[x(d[0]),y(d[1])]);
    el('path',{d:smoothPath(fp)+' L'+deep.slice().reverse().map(p=>p[0].toFixed(1)+','+p[1].toFixed(1)).join(' L')+' Z',fill:'rgba(255,84,112,.08)'},svg);
  }
  el('path',{d:smoothPath(fp),class:'glow-line',stroke:DURAB_FRESH,'stroke-width':2.5},svg);
  fresh.forEach((d,i)=>{ const c=el('circle',{cx:fp[i][0],cy:fp[i][1],r:3.2,fill:'#0D121E',stroke:DURAB_FRESH,'stroke-width':2,class:'dot'},svg);
    c.addEventListener('mousemove',e=>tipShow(e,`<b style="color:${DURAB_FRESH}">${d[1]} W</b> · ${fmtSecs(d[0])} · ${tr('durab.fresh')}`)); c.addEventListener('mouseleave',tipHide); });
  sel.forEach(l=>{ const data=mmpAfter(l.kj), pts=data.map(d=>[x(d[0]),y(d[1])]);
    el('path',{d:smoothPath(pts),class:'glow-line draw',stroke:l.color,'stroke-width':2.5},svg);
    pts.forEach((p,i)=>{ const ret=Math.round(100*data[i][1]/fresh[i][1]);
      const c=el('circle',{cx:p[0],cy:p[1],r:3.2,fill:'#0D121E',stroke:l.color,'stroke-width':2,class:'dot'},svg);
      c.addEventListener('mousemove',e=>tipShow(e,`<b style="color:${l.color}">${data[i][1]} W</b> · ${fmtSecs(data[i][0])} · ${tr('durab.after', {kj:l.kj})}<br><span style="color:var(--good)">${tr('durab.retained', {pct:ret})}</span>`));
      c.addEventListener('mouseleave',tipHide); });
  });
  const elNow=document.getElementById('durabNow');
  if(elNow){ if(sel.length){ const deep=sel.at(-1), da=mmpAfter(deep.kj), i5=fresh.findIndex(d=>d[0]===300);
      const ret=i5>=0?Math.round(100*da[i5][1]/fresh[i5][1]):0; elNow.innerHTML=tr('durab.retainedAt5min', {pct:ret, kj:deep.kj});
    } else elNow.textContent='—'; }
  const leg=document.getElementById('durabLegend');
  if(leg) leg.innerHTML=`<span><i style="background:${DURAB_FRESH}"></i>${tr('durab.fresh')}</span>`+sel.map(l=>`<span><i style="background:${l.color}"></i>${l.kj} kJ</span>`).join('');
}
/* ============================================================
   CHARGE MIXTE (méthode transparente) + PROFIL HYROX
   Mix : TSS vélo · rTSS course · sTSS nat · hrTSS FC · sRPE
   renfo/Hyrox, calibré 1 h au seuil = 100. Démo → réel au sync.
   Hyrox : 2 axes (aérobie/musculaire) + dégradation d'allure +
   "compromised running" (cf. Frontiers in Physiology 2025).
   ============================================================ */
const LOAD_LOG = [
  {disc:'bike', get name(){return tr('loadLog.threshold2x20')}, dur:75, if:0.88, metric:'TSS'},
  {disc:'run',  get name(){return tr('loadLog.tempo8k')}, dur:42, if:0.92, metric:'rTSS'},
  {disc:'strength', get name(){return tr('loadLog.lowerBodyStrength')}, dur:55, rpe:7, metric:'sRPE'},
  {disc:'swim', get name(){return tr('loadLog.techniqueThreshold')}, dur:60, if:0.80, metric:'sTSS'},
  {disc:'hyrox', get name(){return tr('loadLog.hyroxSim')}, dur:64, rpe:9, metric:'sRPE'},
  {disc:'run',  get name(){return tr('loadLog.recoveryJog')}, dur:40, if:0.66, metric:'hrTSS'},
];
function sessionLoad(s){
  if(s.if!=null) return Math.round(s.dur*60*s.if*s.if/36); // famille TSS
  return Math.round(s.rpe*s.dur*0.24);                     // sRPE → TSS-équivalent
}
const HYROX_DEMO = { aero:78, musc:64, runs:[245,248,251,254,258,262,268,276], freshPace:241, fatiguePace:262 };
function injectLoadHxCss(){
  if(document.getElementById('pf-loadhx-css')) return;
  const st=document.createElement('style'); st.id='pf-loadhx-css';
  st.textContent=`
  .lm-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}
  .lm-kpis .v{font-family:var(--font-data);font-size:22px;font-weight:700;line-height:1}
  .lm-kpis .k{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;margin-top:4px}
  .lm-row{display:flex;align-items:center;gap:9px;padding:6px 0;border-bottom:1px dashed var(--line);font-size:12.5px}
  .lm-row:last-child{border-bottom:0}
  .lm-ic{font-size:14px;width:18px;text-align:center}
  .lm-ic .ic{width:14px;height:14px}
  .lm-n{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .lm-m{font-size:10px;color:var(--muted);border:1px solid var(--line-strong);border-radius:99px;padding:1px 7px}
  .lm-v{font-family:var(--font-data);font-weight:700;min-width:32px;text-align:right}
  .lm-note{font-size:10.5px;color:var(--muted);margin:11px 0 0;line-height:1.5}
  .hx-loads{display:flex;flex-direction:column;gap:9px;margin-bottom:14px}
  .hx-lh{display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px}
  .hx-lh b{font-family:var(--font-data)}
  .hx-track{height:8px;border-radius:99px;background:rgba(150,165,200,.12);overflow:hidden}
  .hx-track>i{display:block;height:100%;border-radius:99px}
  .hx-sub{font-size:11.5px;color:var(--muted);margin-bottom:8px}
  .hx-bars{display:flex;align-items:flex-end;gap:6px;height:84px;margin-bottom:12px}
  .hx-bar{flex:1;display:flex;flex-direction:column;align-items:center;height:100%;justify-content:flex-end;gap:4px}
  .hx-bar>i{width:100%;border-radius:5px 5px 0 0;background:var(--run)}
  .hx-bar>span{font-size:10px;color:var(--muted)}
  .hx-comp{font-size:11.5px;color:var(--soft);border-top:1px dashed var(--line);padding-top:10px}`;
  document.head.appendChild(st);
}
function renderLoadMix(){
  const box=document.getElementById('loadMixBody'); if(!box) return; injectLoadHxCss();
  // Vrai CTL/ATL/TSB du jour (buildLoadDaily, planning réel si connecté) —
  // avant ce fix cette carte affichait TOUJOURS les mêmes chiffres de démo
  // codés en dur (STRAVA_DEMO.ctl/.atl), y compris pour un compte réel.
  const lastDaily = buildLoadDaily(new Date(), 364).at(-1);
  const ctl=Math.round(lastDaily.ctl), atl=Math.round(lastDaily.atl), tsb=Math.round(lastDaily.tsb);
  // Compte réel (10/11/2026) : les 6 dernières séances validées de l'athlète, plus la liste de démo (LOAD_LOG).
  const realLog=[]; if(window.PF?.user){ const tk=iso(new Date()); Object.keys(planning).filter(k=>k<=tk).sort().reverse().forEach(k=>(planning[k]||[]).forEach(s=>{ if(s.done && s.tss && realLog.length<6) realLog.push(s); })); }
  const rows=(window.PF?.user ? realLog.map(s=>({disc:s.disc, name:String(s.title||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])), metric:'TSS', load:Math.round(s.tss)})) : LOAD_LOG.map(s=>({disc:s.disc, name:s.name, metric:s.metric, load:sessionLoad(s)})))
    .map(s=>{ const D=DISC[s.disc]||{ico:null,color:'var(--muted)'};
    return `<div class="lm-row"><span class="lm-ic" style="color:${D.color}">${discIcon(D)}</span><span class="lm-n">${s.name}</span><span class="lm-m">${s.metric}</span><span class="lm-v">${s.load}</span></div>`; }).join('');
  box.innerHTML=`
    <div class="lm-kpis">
      <div><div class="v" style="color:var(--swim)">${Math.round(ctl)}</div><div class="k">${tr('chart.fitness')} · CTL</div></div>
      <div><div class="v" style="color:var(--run)">${Math.round(atl)}</div><div class="k">${tr('chart.fatigue')} · ATL</div></div>
      <div><div class="v" style="color:${tsb>=0?'var(--good)':'var(--bike)'}">${tsb>=0?'+':''}${tsb}</div><div class="k">${tr('loadStack.formLabel')} · TSB</div></div>
    </div>
    <div class="lm-list">${rows}</div>
    <p class="lm-note">${tr('loadMix.note')}</p>`;
}
function renderHyrox(){
  const box=document.getElementById('hyroxBody'); if(!box) return; injectLoadHxCss();
  const h=HYROX_DEMO, r0=h.runs[0], rN=h.runs.at(-1), deg=Math.round((rN/r0-1)*100);
  const comp=Math.round((h.fatiguePace/h.freshPace-1)*100), maxR=Math.max(...h.runs), minR=Math.min(...h.runs);
  const bars=h.runs.map((s,i)=>{ const pct=Math.round((s-minR)/(maxR-minR||1)*68)+32;
    return `<div class="hx-bar" title="${tr('hyrox.runTitle', {n:i+1, pace:fmtPace(s)})}"><i style="height:${pct}%"></i><span>${i+1}</span></div>`; }).join('');
  box.innerHTML=`
    <div class="hx-loads">
      <div class="hx-load"><div class="hx-lh"><span>${tr('hyrox.aerobicLoad')}</span><b>${h.aero}</b></div><div class="hx-track"><i style="width:${h.aero}%;background:var(--run)"></i></div></div>
      <div class="hx-load"><div class="hx-lh"><span>${tr('hyrox.muscularLoad')}</span><b>${h.musc}</b></div><div class="hx-track"><i style="width:${h.musc}%;background:var(--strength)"></i></div></div>
    </div>
    <div class="hx-sub">${tr('hyrox.paceDegradation')} · <b style="color:var(--bike)">+${deg}%</b> · ${tr('hyrox.hoverBar')}</div>
    <div class="hx-bars">${bars}</div>
    <div class="hx-comp"><i class="ic ic-run"></i> ${tr('hyrox.compromisedRunning', {fresh:fmtPace(h.freshPace), fatigue:fmtPace(h.fatiguePace), pct:comp})}</div>`;
}
mmpChart(); durabChart(); renderLoadMix(); renderHyrox();

/* ============================================================
   AFFICHAGE À LA CARTE — chaque graphique peut être masqué.
   Barre de cases au-dessus des graphes + croix sur chaque carte.
   Choix mémorisé (localStorage) → évite la surcharge pour ceux
   qui ne veulent pas de toute la data.
   ============================================================ */
(function chartToggles(){
  // Les sous-onglets par thème (stats-tabs) remplacent l'ancien affichage
  // « à la carte » (cases à cocher + croix par graphe). On ne garde que le
  // packing dense des grilles pour un rendu propre par onglet.
  if(!document.getElementById('pf-ctog-css')){
    const st=document.createElement('style'); st.id='pf-ctog-css';
    st.textContent='.analytics .charts{grid-auto-flow:row dense}';
    document.head.appendChild(st);
  }
})();

/* Redessine les graphiques à couleurs figées après changement de palette */
function rebuildCharts(){
  hrChart();
  lactateCharts();
}

/* ============================================================
   RECORDS PERSONNELS
   ------------------------------------------------------------
   - Vélo  : courbe de puissance (W) par durée, de 1 s à 8 h.
   - Natation : vitesse (allure /100m) par durée, mêmes intervalles.
   - Course : allure (min/km) par distance, de 100 m à 100 km.
   Valeurs dérivées des références de l'athlète (FTP/PMA, CSS, VMA/CV)
   via des modèles de décroissance réalistes. En production : ces
   records seraient extraits des vraies activités (Strava streams).
   ============================================================ */
const REC_BIKE_DIST = [
  {k:'20 km',km:20},{k:'30 km',km:30},{k:'40 km',km:40},
  {k:'80 km',km:80},{k:'90 km',km:90},{k:'100 km',km:100},
  {k:'180 km',km:180},{k:'200 km',km:200},{k:'300 km',km:300}
];
const REC_RUN_DIST = [
  {k:'1 km',m:1000},{k:'3 km',m:3000},{k:'5 km',m:5000},
  {k:'10 km',m:10000},{k:'21 km',m:21097},{k:'42 km',m:42195}
];
// dates fictives pour donner vie aux records (démo)
function recDates(){ return [`12 ${tr('month.jun')}`,`3 ${tr('month.may')}`,`21 ${tr('month.apr')}`,`8 ${tr('month.mar')}`,`17 ${tr('month.feb')}`,`29 ${tr('month.jan')}`,`5 ${tr('month.jan')}`,`14 ${tr('month.dec')}`]; }
function recDate(i){ const d=recDates(); return d[i % d.length]; }

/* — Vélo : vitesse moyenne (km/h) soutenable selon la distance — décroît avec la distance — */
function bikeSpeedForDistance(km){
  if(km<=20) return 42;
  if(km<=40) return 42 - (km-20)/(40-20)*(42-40);      // 42→40
  if(km<=100) return 40 - (km-40)/(100-40)*(40-36);    // 40→36
  if(km<=200) return 36 - (km-100)/(200-100)*(36-32);  // 36→32
  return 32 - Math.min(3,(km-200)/100*3);              // →29 @300km
}

function runPaceForDistance(m){
  const vmaKmh=ATHLETE_REF.vma, cvKmh=ATHLETE_REF.cv;
  // vitesse soutenable décroissante avec la distance
  let kmh;
  if(m<=400) kmh = vmaKmh*1.06;             // sprint long, > VMA
  else if(m<=1000) kmh = vmaKmh*(1.06 - (m-400)/(1000-400)*0.11); // →~0.95 VMA
  else if(m<=5000) kmh = cvKmh*(1.06 - (m-1000)/(5000-1000)*0.06);
  else if(m<=21097) kmh = cvKmh*(1.00 - (m-5000)/(21097-5000)*0.07);
  else if(m<=42195) kmh = cvKmh*(0.93 - (m-21097)/(42195-21097)*0.06);
  else kmh = cvKmh*(0.87 - Math.min(0.12,(m-42195)/57805*0.12));
  return 3600/kmh; // s/km
}
function fmtPace(sPerKm){ const s=Math.round(sPerKm); return Math.floor(s/60)+"'"+String(s%60).padStart(2,'0')+'"'; }

let recTab='bike';
function renderRecords(){
  const grid=document.getElementById('recGrid'); if(!grid) return;
  let html='';
  if(recTab==='bike'){
    grid.style.setProperty('--rc','var(--bike)');
    html = REC_BIKE_DIST.map((d,i)=>{
      const kmh=bikeSpeedForDistance(d.km);
      const totalMin=d.km/kmh*60;
      return recCard(d.k, kmh.toFixed(1), 'km/h', recDate(i), 'var(--bike)', tr('records.totalTime', {time:fmtClock(totalMin)}));
    }).join('');
  } else {
    grid.style.setProperty('--rc','var(--run)');
    html = REC_RUN_DIST.map((d,i)=>{
      const sPerKm=runPaceForDistance(d.m);
      const totalSec=sPerKm*d.m/1000;
      return recCard(d.k, fmtPace(sPerKm), '/km', recDate(i), 'var(--run)', tr('records.totalTime', {time:fmtClock(totalSec/60)}));
    }).join('');
  }
  grid.innerHTML=html;
}
function recCard(label, value, unit, date, color, secondary){
  return `<div class="rec-card" style="--rc:${color}">
    <div class="rec-label">${label}</div>
    <div class="rec-value">${value}<small>${unit}</small></div>
    <div class="rec-sub-secondary">${secondary||''}</div>
    <div class="rec-date"><i class="ic ic-calendar"></i> ${date}</div>
  </div>`;
}
document.querySelectorAll('.rec-tab').forEach(b=> b.addEventListener('click', ()=>{
  recTab=b.dataset.rt;
  document.querySelectorAll('.rec-tab').forEach(x=>x.classList.toggle('active', x===b));
  renderRecords();
}));
renderRecords();

/* ============================================================
   MOTEUR D'ANALYSE · ÉTAT DE FORME (aide à la décision)
   ------------------------------------------------------------
   Approche transparente, à base de règles explicables — pas de
   boîte noire. Croise 4 signaux reconnus dans la littérature :
     1. ACWR (charge aiguë 7j / chronique 28j) — risque de blessure
     2. TSB (forme = CTL - ATL) — fraîcheur
     3. Check-in subjectif (sommeil / fatigue / motivation)
     4. RPE des séances récentes vs intensité prévue
   Chaque signal est noté 0–100, puis pondéré en indice global.
   Sortie = RECOMMANDATION indicative. Jamais un diagnostic.
   Le coach valide ; rien n'est imposé automatiquement à l'athlète.

   Backend : remplacez les valeurs de démo (acwr, rpeRecent…)
   par les vraies, calculées sur les activités Strava/Coros/Polar.
   ============================================================ */
const READINESS = {
  // valeurs dérivées des données iDO réelles (S24 = très grosse charge)
  // Compte réel (10/11/2026) : ACWR et RPE calculés sur les séances VALIDÉES de l'athlète
  // (readinessReal), plus aucun chiffre de démo. null / [] = pas assez de données → le
  // facteur est ignoré et, s'il n'en reste aucun, le panneau le dit au lieu d'inventer.
  get acwr(){ return window.PF?.user ? readinessReal().acwr : 1.62; },   // démo : charge aiguë très supérieure au chronique
  // TSB dérivé de STRAVA_DEMO (CTL - ATL de la dernière semaine) → fortement négatif
  // compte réel : pas de TSB ici (l'historique chargé couvre 28 jours, trop court pour un CTL fiable)
  get tsb(){ return window.PF?.user ? null : STRAVA_DEMO.ctl.at(-1) - STRAVA_DEMO.atl.at(-1); },
  // check-in subjectif : on réutilise l'objet `checkin` déjà présent
  get subjective(){ return checkin; },
  get rpeRecent(){ return window.PF?.user ? readinessReal().rpes : [9, 7, 9]; } // démo : 3 dernières séances qualité
};
function readinessReal(){
  const today=iso(new Date()), dAgo=n=>iso(addDays(new Date(),-n));
  const d7=dAgo(7), d28=dAgo(28); let acute=0, chronic=0; const days=new Set(), rpes=[];
  Object.keys(planning).filter(k=>k<=today).sort().reverse().forEach(k=>(planning[k]||[]).forEach(s=>{
    if(!s.done) return;
    if(k>d28){ chronic+=(s.tss||0); if(s.tss) days.add(k); if(k>d7) acute+=(s.tss||0); }
    if(+s.rpe>0 && rpes.length<3) rpes.push(+s.rpe);
  }));
  // ACWR seulement avec un minimum d'historique : 8 jours d'entraînement validés sur 28
  return { acwr: (chronic>0 && days.size>=8) ? acute/(chronic/4) : null, rpes };
}

function scoreReadiness(){
  // Chaque facteur n'entre dans le score que s'il repose sur une vraie donnée
  // (10/11/2026). En démo les quatre sont là, le résultat est inchangé.
  const real = !!(window.PF && window.PF.user);
  const parts=[];
  // 1. ACWR retiré le 16/11/2026 : ne prédit pas la blessure (Impellizzeri 2020, Lolli 2019)
  const a = null;
  if(a!=null){
    let sAcwr;
    if(a>=0.8 && a<=1.3) sAcwr = 100 - Math.abs(a-1.0)*60;        // zone optimale
    else if(a>1.3)       sAcwr = Math.max(0, 100 - (a-1.3)*140);  // surcharge
    else                 sAcwr = Math.max(0, 100 - (0.8-a)*120);  // sous-charge
    parts.push({key:tr('ready.acwr'), sub:`ratio ${a.toFixed(2)}`, score:Math.round(Math.max(0,Math.min(100,sAcwr))), w:0.32});
  }
  // 2. TSB → score (très négatif = fatigue ; légèrement positif = frais)
  const t = READINESS.tsb;
  if(t!=null) parts.push({key:tr('ready.tsb'), sub:`${t>=0?'+':''}${t}`, score:Math.round(Math.max(0, Math.min(100, 50 + t*3.2))), w:0.20});
  // 3. Subjectif → score (sommeil + (10-fatigue) + motivation)/30 : check-in du jour réellement saisi
  const c = READINESS.subjective;
  if(!real || c._real){ const sSubj = Math.round((c.sommeil + (10-c.fatigue) + c.motivation)/30*100);
    parts.push({key:tr('ready.subjective'), sub:feelOf(c).l, score:sSubj, w:0.26}); }
  // 4. RPE récent → score (RPE bas = frais ; RPE élevé répété = alerte)
  const rp = READINESS.rpeRecent;
  if(rp.length){ const meanRpe = rp.reduce((x,y)=>x+y,0)/rp.length;
    parts.push({key:tr('ready.rpe'), sub:`moy. ${meanRpe.toFixed(1)}/10`, score:Math.round(Math.max(0, Math.min(100, 100 - (meanRpe-3)*14))), w:0.22}); }
  // pondération : risque blessure (ACWR) et ressenti pèsent le plus ; null = aucune donnée
  const wsum = parts.reduce((x,p)=>x+p.w,0);
  const global = wsum ? Math.round(parts.reduce((x,p)=>x+p.score*p.w,0)/wsum) : null;
  return {global, factors:parts};
}

function readinessVerdict(g){
  if(g>=70) return {flag:tr('ready.flag.continue'), color:'#39E6A3',
    advice:tr('ready.advice.continue')};
  if(g>=50) return {flag:tr('ready.flag.watch'), color:'#FFB13D',
    advice:tr('ready.advice.watch')};
  if(g>=32) return {flag:tr('ready.flag.lighten'), color:'#FF8A4D',
    advice:tr('ready.advice.lighten')};
  return {flag:tr('ready.flag.rest'), color:'#FF5470',
    advice:tr('ready.advice.rest')};
}

function scoreColor(s){
  if(s>=70) return '#39E6A3'; if(s>=50) return '#FFB13D';
  if(s>=32) return '#FF8A4D'; return '#FF5470';
}

/* ============================================================
   TIMER DE RÉCUPÉRATION — #1 de l'audit concurrentiel (suivi athlètes)
   ------------------------------------------------------------
   « Xh avant la reprise d'un effort dur » plutôt qu'un score en %
   (façon COROS EvoLab) : même signaux que scoreReadiness (TSB, ACWR),
   reformulés en horizon temporel actionnable — plus lisible en démo
   qu'un pourcentage pour un coach qui doit juste savoir « il peut
   pousser aujourd'hui ou pas ». Le score % (jauge) reste affiché à
   côté, les deux se complètent.
   ============================================================ */
function computeRecoveryHours(){
  const t=READINESS.tsb, a=READINESS.acwr;
  if(t==null) return null;   // compte réel : pas de TSB fiable → pas de délai inventé
  let hours = Math.max(0, -t*3.2);           // TSB très négatif → plus d'heures
  return Math.min(168, Math.round(hours));
}
function fmtRecoveryHours(h){
  if(h<=2) return null;
  if(h<24) return tr('ready.recoveryHours', {h});
  const d=Math.floor(h/24), r=h%24;
  return r ? tr('ready.recoveryDaysHours', {d, h:r}) : tr('ready.recoveryDays', {d});
}
function renderReadiness(){
  const hub = document.getElementById('readyhub');
  if(!hub) return;
  const dw=dashWidgetPrefs();
  hub.style.display = dw.readyhub ? '' : 'none';
  if(!dw.readyhub) return;
  const sr = scoreReadiness(), factors = sr.factors;
  const noData = sr.global==null, global = noData ? 0 : sr.global;
  const v = noData ? {flag:tr('ready.noDataFlag'), color:'#8B95AD', advice:tr('ready.noDataAdvice')} : readinessVerdict(global);
  hub.style.setProperty('--vc', v.color);

  // jauge circulaire (rayon 76 → circonférence ≈ 477)
  const C = 2*Math.PI*76;
  const fill = document.getElementById('gFill');
  fill.style.strokeDashoffset = C*(1-global/100);
  fill.style.stroke = v.color;
  const gs = document.getElementById('gScore');
  gs.textContent = noData ? '—' : global; gs.style.color = v.color;

  const flag = document.getElementById('rhFlag');
  flag.textContent = v.flag; flag.style.color = v.color;
  document.getElementById('rhAdvice').textContent = v.advice;
  document.querySelector('.rh-verdict').style.borderLeftColor = v.color;

  const recBox=document.getElementById('rhRecovery');
  if(recBox){
    const h=computeRecoveryHours(), txt=h==null?null:fmtRecoveryHours(h);
    recBox.style.display = h==null ? 'none' : '';
    recBox.innerHTML = txt
      ? `<i class="ic ic-moon"></i> ${tr('ready.recoveryIn', {time:txt})}`
      : `<i class="ic ic-check"></i> ${tr('ready.recoveryReady')}`;
    recBox.style.color = txt ? 'var(--bike)' : 'var(--good)';
  }

  document.getElementById('rhFactors').innerHTML = factors.map(f=>{
    const col = scoreColor(f.score);
    return `<div class="rh-factor">
      <div class="fl">${f.key}<small>${f.sub}</small></div>
      <div class="rh-bar"><i style="width:${f.score}%;background:${col}"></i></div>
      <div class="fv" style="color:${col}">${f.score}</div>
    </div>`;
  }).join('');

  renderLoadAdvanced();
}

/* ============================================================
   ANALYSE DE CHARGE AVANCÉE — #2, #3, #6 de l'audit (suivi athlètes)
   ------------------------------------------------------------
   3 cartes sous le tableau de forme, sur l'athlète chargé (mêmes
   données que le CTL/ATL/TSB déjà calculé — buildLoadWeeks) :
     - Prédicteur de course multi-distances (Riegel, calé sur l'allure
       seuil + ajusté à la forme du moment CTL/pic CTL).
     - Monotonie & Strain (méthode Foster) — écart-type de la charge
       quotidienne sur 7 jours, complète l'ACWR déjà présent.
     - Historique bloc à bloc : 4 dernières semaines vs les 12
       précédentes.
   ============================================================ */
function predictRaceTimes(){
  const thrPace = (typeof ATHLETE_REF!=='undefined') ? ATHLETE_REF.seuilRun : null; // s/km
  if(!thrPace) return null;
  const refDist=10; // km — l'allure seuil approxime une allure ~10K
  const refTimeSec = thrPace*refDist;
  const weeks = buildLoadWeeks();
  const ctlNow = weeks[weeks.length-1].ctl, ctlPeak = Math.max(...weeks.map(w=>w.ctl), 1);
  const fitnessFactor = Math.max(0.85, Math.min(1, ctlNow/ctlPeak));
  return [{key:'5K',d:5},{key:'10K',d:10},{key:tr('predict.half'),d:21.0975},{key:tr('predict.marathon'),d:42.195}]
    .map(x=>({key:x.key, dist:x.d, sec:Math.round(refTimeSec*Math.pow(x.d/refDist,1.06)/fitnessFactor)}));
}
function computeMonotonyStrain(){
  const days=[];
  for(let i=6;i>=0;i--){ const d=iso(addDays(new Date(),-i)); days.push((planning[d]||[]).reduce((a,s)=>a+(s.tss||0),0)); }
  const mean=days.reduce((a,b)=>a+b,0)/7;
  const sd=Math.sqrt(days.reduce((a,b)=>a+Math.pow(b-mean,2),0)/7);
  const monotony = sd>0.01 ? +(mean/sd).toFixed(2) : (mean>0?9.9:0);
  return {mean:Math.round(mean), monotony, strain:Math.round(mean*7*monotony)};
}
function compareLoadBlocks(){
  const weeks=buildLoadWeeks();
  const last4=weeks.slice(-4), prev12=weeks.slice(-16,-4);
  const avg=(arr,k)=>arr.length?Math.round(arr.reduce((a,w)=>a+w[k],0)/arr.length):0;
  return {
    last4:{load:avg(last4,'total'), ctl:avg(last4,'ctl')},
    prev12:{load:avg(prev12,'total'), ctl:avg(prev12,'ctl')}
  };
}
function injectLoadAdvancedCss(){
  if(document.getElementById('pf-loadadv-css')) return;
  const st=document.createElement('style'); st.id='pf-loadadv-css';
  st.textContent=`
  .rh-advanced{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:16px;margin:20px 0}
  .rh-adv-card{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px 20px}
  .rh-adv-card h4{font-family:var(--font-display);font-size:14px;font-weight:600;margin:0 0 3px;display:flex;align-items:center;gap:7px}
  .rh-adv-card .rh-adv-sub{font-size:11.5px;color:var(--muted);margin-bottom:14px}
  .rh-predict-row{display:flex;justify-content:space-between;align-items:baseline;padding:6px 0;border-bottom:1px dashed var(--line);font-family:var(--font-data)}
  .rh-predict-row:last-child{border-bottom:none}
  .rh-predict-row .pk{font-size:12px;color:var(--muted);font-family:var(--font-ui,inherit)}
  .rh-predict-row .pv{font-size:15px;font-weight:700}
  .rh-mono-val{display:flex;align-items:baseline;gap:8px;margin-bottom:6px}
  .rh-mono-val b{font-family:var(--font-data);font-size:26px}
  .rh-mono-flag{font-size:10.5px;font-weight:700;letter-spacing:.03em;padding:2px 9px;border-radius:99px}
  .rh-mono-flag.ok{color:var(--good);background:rgba(57,230,163,.12)}
  .rh-mono-flag.warn{color:var(--run);background:rgba(255,84,112,.12)}
  .rh-mono-note{font-size:12px;color:var(--muted);line-height:1.5}
  .rh-block-cmp{display:flex;align-items:center;gap:14px}
  .rh-block-col{flex:1;text-align:center}
  .rh-block-col .bk{font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);margin-bottom:6px}
  .rh-block-col .bv{font-family:var(--font-data);font-size:19px;font-weight:700}
  .rh-block-col .bl{font-size:10.5px;color:var(--muted);margin-top:2px}
  .rh-block-arrow{font-size:18px;color:var(--muted)}`;
  document.head.appendChild(st);
}
function renderLoadAdvanced(){
  const box=document.getElementById('rhAdvanced'); if(!box) return;
  box.style.display = dashWidgetPrefs().advanced ? '' : 'none';
  if(!dashWidgetPrefs().advanced) return;
  injectLoadAdvancedCss();
  const pred=predictRaceTimes();
  const ms=computeMonotonyStrain();
  const cmp=compareLoadBlocks();
  const deltaLoad = cmp.prev12.load ? Math.round((cmp.last4.load-cmp.prev12.load)/cmp.prev12.load*100) : 0;

  const predictCard = pred ? `<div class="rh-adv-card">
    <h4><i class="ic ic-flag"></i> ${tr('predict.heading')}</h4>
    <div class="rh-adv-sub">${tr('predict.sub')}</div>
    ${pred.map(p=>`<div class="rh-predict-row"><span class="pk">${p.key}</span><span class="pv">${fmtClock(p.sec/60)}</span></div>`).join('')}
  </div>` : '';

  const monoCard = `<div class="rh-adv-card">
    <h4><i class="ic ic-chart"></i> ${tr('mono.heading')}</h4>
    <div class="rh-adv-sub">${tr('mono.sub')}</div>
    <div class="rh-mono-val"><b>${ms.monotony}</b><span class="rh-mono-flag ${ms.monotony>=2?'warn':'ok'}">${ms.monotony>=2?tr('mono.high'):tr('mono.ok')}</span></div>
    <div class="rh-mono-note">${tr('mono.strainNote', {strain:ms.strain})}</div>
  </div>`;

  const blockCard = `<div class="rh-adv-card">
    <h4><i class="ic ic-calendar"></i> ${tr('block.heading')}</h4>
    <div class="rh-adv-sub">${tr('block.sub')}</div>
    <div class="rh-block-cmp">
      <div class="rh-block-col"><div class="bk">${tr('block.prev12')}</div><div class="bv">${cmp.prev12.load}</div><div class="bl">${tr('block.avgLoadWeek')}</div></div>
      <div class="rh-block-arrow">${deltaLoad>=0?'→':'→'}</div>
      <div class="rh-block-col"><div class="bk">${tr('block.last4')}</div><div class="bv" style="color:${deltaLoad>=0?'var(--bike)':'var(--good)'}">${cmp.last4.load}</div><div class="bl">${deltaLoad>=0?'+':''}${deltaLoad}%</div></div>
    </div>
  </div>`;

  box.innerHTML = predictCard + monoCard + blockCard;
}
renderReadiness();

/* ============================================================
   PANNEAU "AUJOURD'HUI" — guide quotidien de l'athlète
   ------------------------------------------------------------
   Synthétise en une vue les infos actionnables du jour, dérivées
   du check-in, de la charge (ACWR/TSB) et de la séance prévue.
   ============================================================ */
function todaySession(){
  // séance du jour dans le planning (clé du jour courant)
  const k = (typeof iso==='function') ? iso(new Date()) : null;
  const list = (typeof planning!=='undefined' && k) ? (planning[k]||[]) : [];
  return list[0] || null;
}
function renderToday(){
  const box=document.getElementById('todayPanel'); if(!box) return;
  // Refonte 16/11/2026 (« que des vrais chiffres, appuyés sur la littérature ») :
  // - plus d'« état de fraîcheur » en % : c'était une moyenne pondérée de signaux
  //   aux poids arbitraires. On affiche le ressenti du check-in tel quel ; le
  //   ressenti déclaré suit la charge mieux que la plupart des mesures objectives
  //   (Saw et al., Br J Sports Med 2016, revue systématique de 56 études).
  // - plus de « risque de blessure » tiré de l'ACWR : ce ratio ne prédit pas
  //   valablement la blessure (Impellizzeri et al., 2020 ; Lolli et al., 2019).
  //   On compare simplement la charge des 7 derniers jours à la moyenne des
  //   3 semaines d'avant (fenêtres séparées : pas de couplage mathématique).
  //   Repère +30 % : au-delà, plus de blessures liées au volume chez les coureurs
  //   débutants (Nielsen et al., JOSPT 2014). C'est un repère, pas une prédiction.
  const feel = todayFeel();
  const load = todayLoadTrend();

  // 3. Séance du jour
  const s = todaySession();
  let seance, scClass, scHint;
  if(!s){ seance=tr('today.restDay'); scClass='ti-info'; scHint=tr('today.noSessionPlanned'); }
  else if(s.done){ seance=tr('today.validated')+' <i class="ic ic-check"></i>'; scClass='ti-good'; scHint=s.title; }
  else { seance=tr('today.toDo'); scClass='ti-warn'; scHint=s.title; }

  // 4. Nutrition recommandée : uniquement si le coach a choisi de l'afficher
  // (réglage Paramètres > Tableau de bord) ET donne la consigne "pendant
  // l'effort" de la séance (builder) — jamais un chiffre inventé par le site
  // (retour coach 16/09 : le grammage de glucides doit venir du coach, pas
  // d'un calcul automatique jugé peu fiable).
  const showNutrition = !!dashWidgetPrefs().nutritionToday;
  const nutriDuring = s ? nutritionForSession(s).during : '';

  const today = new Date();
  const dateStr = today.toLocaleDateString(localeStr(), {weekday:'long', day:'numeric', month:'long'});

  box.innerHTML = `<div class="today-card">
    <div class="today-head">
      <div class="today-title"><i class="ic ic-sun"></i> ${tr('today.yourDailyPoint')}</div>
      <div class="today-head-r">
        <button class="cb-bilan" id="cbBilanBtn" title="${tr('today.exportBilanTitle')}"><i class="ic ic-download"></i> ${tr('today.myBilanPdf')}</button>
        <div class="today-date">${dateStr}</div>
      </div>
    </div>
    <div class="today-grid">
      <div class="today-item">
        <div class="ti-icon"><i class="ic ic-battery"></i></div>
        <div class="ti-label">${tr('today.feelLabel')}</div>
        <div class="ti-value ${feel.cls}">${feel.value}</div>
        <div class="ti-hint">${feel.hint}</div>
      </div>
      <div class="today-item">
        <div class="ti-icon"><i class="ic ic-chart"></i></div>
        <div class="ti-label">${tr('today.loadLabel')}</div>
        <div class="ti-value ${load.cls}">${load.value}</div>
        <div class="ti-hint">${load.hint}</div>
      </div>
      <div class="today-item">
        <div class="ti-icon"><i class="ic ic-target"></i></div>
        <div class="ti-label">${tr('today.todaySession')}</div>
        <div class="ti-value ${scClass}">${seance}</div>
        <div class="ti-hint">${scHint}</div>
      </div>
      ${showNutrition ? `
      <div class="today-item">
        <div class="ti-icon"><i class="ic ic-cup"></i></div>
        <div class="ti-label">${tr('today.recommendedNutrition')}</div>
        <div class="ti-value ti-info ti-text">${nutriDuring || tr('today.nutRestHint')}</div>
      </div>` : ''}
    </div>
    <div class="today-foot"><i class="ic ic-lightbulb"></i> ${todayAdvice(feel, load, s)}</div>
  </div>`;
  const _cbBilanBtn = document.getElementById('cbBilanBtn');
  if(_cbBilanBtn) _cbBilanBtn.onclick = function(){ exportBilan(typeof ATHLETE_NAME!=='undefined'?ATHLETE_NAME:''); };
}
// Ressenti du jour : les notes du check-in telles quelles (0–10), sans score inventé.
function todayFeel(){
  const c = checkin, real = !!(window.PF && window.PF.user);
  if(real && !c._real) return {value:'—', cls:'ti-info', level:null, hint:tr('today.feelNoCheckin')};
  const detail = tr('today.feelDetail', {s:c.sommeil, f:c.fatigue, m:c.motivation});
  if(c.fatigue>=7 || c.sommeil<=4) return {value:tr('today.feelBad'), cls:'ti-bad', level:'bad', hint:detail};
  if(c.fatigue>=5 || c.sommeil<=6 || c.motivation<=4) return {value:tr('today.feelMid'), cls:'ti-warn', level:'mid', hint:detail};
  return {value:tr('today.feelGood'), cls:'ti-good', level:'good', hint:detail};
}
// Charge des 7 derniers jours (séances validées) vs moyenne hebdo des 3 semaines d'avant.
function todayLoadTrend(){
  const today=iso(new Date()), dAgo=n=>iso(addDays(new Date(),-n));
  const d7=dAgo(7), d28=dAgo(28); let week=0, before=0; const days=new Set();
  Object.keys(planning).filter(k=>k<=today && k>d28).forEach(k=>(planning[k]||[]).forEach(s=>{
    if(!s.done || !s.tss) return;
    if(k>d7) week+=s.tss; else { before+=s.tss; days.add(k); }
  }));
  // au moins 6 jours d'entraînement validés sur les 3 semaines de référence
  if(!before || days.size<6) return {value:'—', cls:'ti-info', pct:null, hint:tr('today.loadNeedData')};
  const pct = Math.round((week/(before/3)-1)*100), sign = pct>0?'+':'';
  if(pct>30)  return {value:`${sign}${pct} %`, cls:'ti-warn', pct, hint:tr('today.loadUpHint')};
  if(pct<-30) return {value:`${pct} %`, cls:'ti-info', pct, hint:tr('today.loadDownHint')};
  return {value:`${sign}${pct} %`, cls:'ti-good', pct, hint:tr('today.loadOkHint')};
}
function todayAdvice(feel, load, s){
  if(feel.level==='bad') return tr('advice.lowRecovery');
  if(load.pct!=null && load.pct>30) return tr('advice.loadJump');
  if(s && !s.done) return tr('advice.greenLight');
  if(s && s.done) return tr('advice.sessionDone');
  return tr('advice.restDay');
}
renderToday();

/* ============================================================
   MATÉRIEL — suivi d'usure des chaussures et vélos, catalogue par marque
   ------------------------------------------------------------
   Chaque équipement cumule des km. Les chaussures de course choisies
   dans le catalogue héritent de la durée de vie propre à leur modèle
   (une carbone de compétition s'use vers 350 km, une paire d'entraînement
   tient 900 km et plus) : les paliers d'alerte (60/85/100% de cette durée
   de vie) sont donc calculés par modèle, pas sur un seuil générique.
   Le km s'incrémente automatiquement après chaque séance course validée
   (RPE), en attribuant la distance à la paire la plus adaptée.
   ============================================================ */
/* ============================================================
   CATALOGUE CHAUSSURES — modèles marquants ~2018-2025
   ------------------------------------------------------------
   cat : daily (entraînement) · tempo (dynamique) · race (compétition
   carbone) · trail. life : durée de vie estimée du modèle en km —
   c'est LA clé : une carbone s'use vers 350 km, une daily tient 900+.
   comm : km de retrait moyen observé "communauté" (démo — en prod,
   agrégé sur les vrais retraits des athlètes Sillance).
   Catalogue de démarrage à compléter (modèles récents possiblement
   manquants) ; champ libre disponible pour tout modèle absent.
   ============================================================ */
// Source unique depuis le 10/11/2026 : sillance-shoes.js (chargé avant ce fichier).
const SHOE_CATALOG = (window.SIL_SHOES && window.SIL_SHOES.list) || [];
const SHOE_CAT_LABEL = {get daily(){return tr('shoeCat.daily')}, get tempo(){return tr('shoeCat.tempo')}, get race(){return tr('shoeCat.race')}, get trail(){return tr('shoeCat.trail')}};
const SHOE_CAT_ICON  = {daily:'ic-run', tempo:'ic-zap', race:'ic-flag', trail:'ic-mountain'};
// Usages d'entraînement à choix multiple (migration 0053, 24/09/2026) — une
// paire peut cocher plusieurs cases (ex. Novablast = interval + tempo),
// distinct de gear.cat (single, catalogue). Préféré par recommendShoe().
const SESSION_TYPE_LABEL = {get easy(){return tr('sessionType.easy')}, get interval(){return tr('sessionType.interval')}, get tempo(){return tr('sessionType.tempo')}, get race(){return tr('sessionType.race')}};
const SHOE_CAT_COLOR = {daily:'var(--good)', tempo:'var(--bike)', race:'var(--run)', trail:'var(--strength)'};

/* Retrouve la fiche catalogue d'un équipement persisté (par nom "Marque Modèle"). */
function catalogFor(g){ return SHOE_CATALOG.find(e=>`${e.b} ${e.m}`===g.name); }

/* Données de démo — remplacées par les vraies données persistées (Supabase) au login */
let GEAR = [
  {id:'g1', type:'shoe', name:'Nike Pegasus 40', km:612, max:900, price:130, cat:'daily', comm:870, notified:[500]},
  {id:'g2', type:'shoe', name:'Saucony Endorphin Speed 4', km:284, max:650, price:180, cat:'tempo', comm:630, notified:[]},
  {id:'g3', type:'shoe', name:'Asics Metaspeed Sky Paris', km:118, max:350, price:250, cat:'race', comm:320, notified:[]},
  {id:'g4', type:'bike', name:'Canyon Ultimate CF', km:4380, max:20000, price:3200, cat:null, comm:null, notified:[]}
];

/* — Conseiller de paire : quelle chaussure pour la séance ? — */
/* Recommandation auto de chaussure par type de séance (24/09/2026, refonte
   demande Rowan) : priorité aux tags gear.session_types (choix multiple,
   ex. Novablast = interval+tempo) — repli sur l'ancien gear.cat (single,
   daily/tempo/race) pour le matériel jamais retaggé. want distingue
   maintenant fractionné (interval) du seuil/tempo (tempo), physiologiquement
   différents (VO2max/anaérobie court vs effort soutenu). */
/* Intensité réelle d'une séance de course (12/11/2026) : la ligne d'effort la plus dure, en % de VMA
   (allure exacte, % VMA, % allure seuil). Avant, seuls le titre et la zone comptaient : un 5 × 3' à 3:10
   classé Z2 recevait une paire de footing. Même règle que le serveur (_shared/intensity.ts). */
function runEffortPct(s){
  const R=(typeof ATHLETE_REF!=='undefined'&&ATHLETE_REF)||{}, vma=+R.vma||0, seuil=+R.seuilRun||0;
  const blocks=(s.blocksV2&&s.blocksV2.blocks)||s.blocks||[]; let max=null;
  for(const b of blocks) for(const l of (b.lines||[])){
    if(!['exo','contre'].includes(l.type)) continue; let p=null;
    if(l.mode==='exact'&&l.exact&&l.exact.kind==='pace'){ const sec=(+l.exact.m||0)*60+(+l.exact.s||0); if(sec) p=vma?(3600/sec)/vma*100:seuil?(seuil/sec)*87:null; }
    else if(l.mode==='zone'&&+l.pct>0){ p=l.model==='vma'?+l.pct:l.model==='seuilRun'?+l.pct*0.87:l.model==='cv'?+l.pct*0.93:null; }
    if(p!=null&&(max==null||p>max)) max=p;
  }
  return max;
}
function recommendShoe(s){
  const shoes = GEAR.filter(g=>g.type==='shoe' && g.km < g.max);   // paires encore vivantes
  if(!shoes.length || !s || s.disc!=='run') return null;
  const title=(s.title||'').toLowerCase();
  let want;
  const pv=runEffortPct(s);
  if(/comp[ée]t|course|marathon|semi|10k|5k|race/.test(title)) want='race';
  else if(pv!=null) want = pv>=90?'interval':pv>=77?'tempo':'easy';
  else if(/vma|fractionn|interval|r[ée]p[ée]tition/.test(title) || s.zone==='Z5') want='interval';
  else if(/seuil|tempo|vo2|dynamique|allure/.test(title) || s.zone==='Z4') want='tempo';
  else want='easy';
  const hasType=(g,t)=>Array.isArray(g.sessionTypes)&&g.sessionTypes.includes(t);
  const legacyCat=(g)=>g.cat||catalogFor(g)?.cat;
  const PREDS = {
    race:    [g=>hasType(g,'race'), g=>hasType(g,'tempo'), g=>legacyCat(g)==='race', g=>legacyCat(g)==='tempo'],
    interval:[g=>hasType(g,'interval'), g=>hasType(g,'tempo'), g=>hasType(g,'race'), g=>legacyCat(g)==='tempo'],
    tempo:   [g=>hasType(g,'tempo'), g=>hasType(g,'interval'), g=>legacyCat(g)==='tempo', g=>legacyCat(g)==='daily'],
    easy:    [g=>hasType(g,'easy'), g=>legacyCat(g)==='daily', g=>hasType(g,'tempo')],
  };
  for(const pred of PREDS[want]){
    const cand = shoes.filter(pred).sort((a,b)=>(a.km/a.max)-(b.km/b.max))[0];
    if(cand) return {shoe:cand, want};
  }
  return {shoe:shoes[0], want};
}

/* — Garde-fou pré-course : projette l'usure jusqu'aux courses à venir — */
const UPCOMING_RACES = [
  {name:'Gorillaman (sprint)', inDays:22, needCat:'race'},
  {name:'Marathon de Toulouse', inDays:60, needCat:'race'}
];
const RUN_KM_PER_WEEK = 42;   // volume course hebdo moyen de l'athlète (démo) — à remplacer par la vraie donnée
function raceGearForecast(){
  const out=[];
  UPCOMING_RACES.forEach(r=>{
    const kmUntil = RUN_KM_PER_WEEK * (r.inDays/7);
    GEAR.filter(g=>g.type==='shoe').forEach(g=>{
      const cat = g.cat || catalogFor(g)?.cat;
      const projected = g.km + (cat==='daily'? kmUntil*0.65 : cat==='tempo'? kmUntil*0.25 : kmUntil*0.10);
      if(cat===r.needCat && projected >= g.max*0.95){
        out.push({race:r, gear:g, projected:Math.round(projected),
          msg:tr('gear.forecastRaceCat', {race:r.name, days:r.inDays, name:g.name, proj:Math.round(projected), max:g.max})});
      } else if(cat!==r.needCat && projected >= g.max*0.90){
        out.push({race:r, gear:g, projected:Math.round(projected),
          msg:tr('gear.forecastOtherCat', {race:r.name, days:r.inDays, name:g.name, proj:Math.round(projected), max:g.max})});
      }
    });
  });
  return out;
}

/* — Paliers d'usure calculés en % de la durée de vie du modèle (pas de seuils génériques) — */
function shoeMilestones(g){
  return [
    {km:Math.round(g.max*0.60), lvl:'watch'},
    {km:Math.round(g.max*0.85), lvl:'soon'},
    {km:g.max, lvl:'replace'}
  ];
}

function gearAlert(g){
  if(g.type!=='shoe') return {cls:'ok', ic:'ic-check', txt:tr('gear.kmOnClock', {km:g.km})};
  const p = g.km/g.max*100;
  if(p>=100) return {cls:'danger', ic:'ic-alert-triangle', txt:tr('gear.lifeExceeded', {max:g.max})};
  if(p>=85) return {cls:'danger', ic:'ic-alert-triangle', txt:tr('gear.life85', {pct:Math.round(p)})};
  if(p>=60) return {cls:'warn', ic:'ic-bell', txt:tr('gear.life60', {pct:Math.round(p)})};
  return {cls:'ok', ic:'ic-check', txt:tr('gear.beforeFirstMilestone', {km:Math.round(g.max*0.6-g.km)})};
}

function renderGear(){
  const box=document.getElementById('gearList'); if(!box) return;
  box.innerHTML = GEAR.map(g=>{
    const pct=Math.min(100, g.km/g.max*100);
    const ms = shoeMilestones(g);
    const cat = g.cat || catalogFor(g)?.cat;
    const comm = g.comm ?? catalogFor(g)?.comm;
    const barColor = g.type==='shoe'
      ? (pct>=85?'var(--run)': pct>=60?'var(--bike)':'var(--good)')
      : 'var(--swim)';
    const milestones = g.type==='shoe' ? `<div class="gear-milestones">${ms.map(m=>{
      const cls = g.km>=m.km ? 'reached' : (g.km>=m.km-100?'next':'todo');
      return `<span class="gear-ms ${cls}">${g.km>=m.km?'<i class="ic ic-check"></i> ':''}${m.km} km</span>`;
    }).join('')}</div>` : '';
    // marqueurs sur la barre (paliers propres au modèle)
    const marks = g.type==='shoe' ? ms.map(m=>{
      const left=Math.min(100,m.km/g.max*100); return `<span class="gb-mark" style="left:${left}%"></span>`;
    }).join('') : '';
    const al=gearAlert(g);
    const catBadge = cat ? `<span class="gear-cat" style="--gc:${SHOE_CAT_COLOR[cat]}"><i class="ic ${SHOE_CAT_ICON[cat]}"></i>${SHOE_CAT_LABEL[cat]}</span>` : '';
    const costKm = (g.price && g.km>0) ? `<span class="gear-cost">${(g.price/g.km).toFixed(2)} €/km</span>` : (g.price?`<span class="gear-cost">${g.price} € neuve</span>`:'');
    const commHtml = (g.type==='shoe' && comm) ? `<div class="gear-comm"><i class="ic ic-users"></i> ${tr('gear.communityAvg', {km:comm})}</div>` : '';
    return `<div class="gear-card" data-id="${g.id}">
      <div class="gear-card-h">
        <span class="gear-ico"><i class="ic ${g.type==='shoe'?'ic-shoe':'ic-bike'}"></i></span>
        <div class="gear-i">
          <div class="gear-name">${g.name}</div>
          <div class="gear-type">${g.type==='shoe'?tr('gear.runningShoes'):tr('gear.bike')} ${catBadge}</div>
        </div>
        <button class="gear-del" data-act="del">${tr('gear.remove')}</button>
      </div>
      <div class="gear-km">${g.km.toLocaleString(localeStr())}<small> / ${g.max.toLocaleString(localeStr())} km</small> ${costKm}</div>
      <div class="gear-sub">${tr('gear.pctLifespan', {pct:Math.round(pct)})}</div>
      <div class="gear-bar">${marks}<i style="width:${pct}%;background:${barColor}"></i></div>
      ${milestones}
      ${commHtml}
      <div class="gear-alert ${al.cls}"><i class="ic ${al.ic}"></i><span>${al.txt}</span></div>
      <div style="margin-top:10px;display:flex;gap:7px">
        <button class="gear-del" data-act="add10" style="border-color:var(--line-strong)">+ ${tr('gear.simulate50km')}</button>
        ${mode==='coach' && g.type==='shoe' ? `<button class="gear-coachrec" data-act="coachrec" style="${g.coachRecommended?'border-color:var(--good);color:var(--good)':''}"><i class="ic ${g.coachRecommended?'ic-check':'ic-sparkles'}"></i> ${g.coachRecommended?tr('gear.coachRecommendedOn'):tr('gear.coachRecommend')}</button>` : ''}
      </div>
    </div>`;
  }).join('') || `<p class="club-hint">${mode==='coach'
    ? tr('gear.coachNoGear')
    : tr('gear.athleteNoGear')}</p>`;

  // — bandeau conseil du jour + garde-fou courses à venir —
  const advisor=document.getElementById('gearAdvisor');
  if(advisor){
    // séance course du jour, sinon la prochaine course planifiée
    let target = todaySession(); let when=tr('gear.yourTodaySession');
    if(!target || target.disc!=='run'){
      const todayK = iso(new Date());
      const keys = Object.keys(planning).filter(k=>k>=todayK).sort();
      for(const k of keys){ const f=(planning[k]||[]).find(x=>x.disc==='run' && !x.done); if(f){ target=f; when=tr('gear.yourNextRunSession', {title:f.title}); break; } }
    }
    // Choix explicite du coach prioritaire sur l'algo (07/10/2026, demandé
    // par Rowan : le coach doit pouvoir conseiller une paire précise, pas
    // seulement laisser l'algo décider).
    const coachPick = GEAR.find(g=>g.coachRecommended);
    const rec = recommendShoe(target);
    const recHtml = coachPick
      ? `<div class="gear-advice coach-pick">
          <i class="ic ic-user ga-ico"></i>
          <div>${tr('gear.coachPickFor', {when, name:coachPick.name})}</div></div>`
      : rec ? `<div class="gear-advice">
      <i class="ic ic-sparkles ga-ico"></i>
      <div>${tr('gear.recommendedPairFor', {when, profile:SESSION_TYPE_LABEL[rec.want], name:rec.shoe.name, km:rec.shoe.km, max:rec.shoe.max})}</div></div>` : '';
    const forecasts = raceGearForecast();
    const fcHtml = forecasts.map(f=>`<div class="gear-advice warn"><i class="ic ic-flag ga-ico"></i><div>${f.msg}</div></div>`).join('');
    advisor.innerHTML = recHtml + fcHtml;
  }
  box.querySelectorAll('.gear-card').forEach(card=>{
    const g=GEAR.find(x=>x.id===card.dataset.id);
    card.querySelector('[data-act="del"]').onclick=()=>{ GEAR=GEAR.filter(x=>x.id!==g.id); renderGear(); if(window.PF?.user) window.PF.retireGear(g.id).catch(e=>console.warn('retireGear',e)); };
    const addBtn=card.querySelector('[data-act="add10"]');
    if(addBtn) addBtn.onclick=()=>{ addGearKm(g, 50); };
    const recBtn=card.querySelector('[data-act="coachrec"]');
    if(recBtn) recBtn.onclick=()=>{
      const wasOn = !!g.coachRecommended;
      GEAR.forEach(x=>x.coachRecommended=false);   // une seule paire conseillée à la fois
      g.coachRecommended = !wasOn;
      renderGear();
      toast(g.coachRecommended ? tr('gear.coachRecommendedToast', {name:g.name}) : tr('gear.coachRecommendRemoved'));
      /* backend réel plus tard : PF.setCoachGearRecommendation(athleteId, g.coachRecommended?g.id:null) */
    };
  });
}

/* incrémente le km et déclenche une notification au passage d'un palier */
function addGearKm(g, km){
  const before=g.km; g.km+=km;
  if(g.type==='shoe'){
    shoeMilestones(g).forEach(m=>{
      if(before<m.km && g.km>=m.km && !g.notified.includes(m.km)){
        g.notified.push(m.km);
        notifyShoe(g, m);
      }
    });
  }
  if(window.PF?.user && g.id) window.PF.updateGear(g.id, {km:g.km, notified:g.notified}).catch(e=>console.warn('updateGear',e));
  renderGear();
}

function notifyShoe(g, m){
  const msgs={
    watch:tr('gear.notifyWatch', {name:g.name, km:m.km}),
    soon:tr('gear.notifySoon', {name:g.name, km:m.km}),
    replace:tr('gear.notifyReplace', {name:g.name, max:g.max})
  };
  toast(msgs[m.lvl]||tr('gear.notifyGeneric', {name:g.name, km:m.km}));
}

/* modal d'ajout */
const gearOverlay=document.getElementById('gearOverlay');
document.getElementById('gearAdd').onclick=()=> gearOverlay.classList.add('open');
document.getElementById('gearClose').onclick=()=> gearOverlay.classList.remove('open');
gearOverlay.addEventListener('click', e=>{ if(e.target===gearOverlay) gearOverlay.classList.remove('open'); });

/* — Recherche + catalogue par marque — */
let pickedShoe = null;
const shoeResultsEl = document.getElementById('shoeResults');
const shoeBrandsEl  = document.getElementById('shoeBrands');
const shoePickedEl  = document.getElementById('shoePicked');

function shoeResultRow(e){
  return `<button class="shoe-item" data-b="${e.b}" data-m="${e.m}">
    <span class="si-name"><b>${e.b}</b> ${e.m}</span>
    <span class="si-meta"><span class="gear-cat" style="--gc:${SHOE_CAT_COLOR[e.cat]}"><i class="ic ${SHOE_CAT_ICON[e.cat]}"></i>${SHOE_CAT_LABEL[e.cat]}</span> · ${e.life} km</span>
  </button>`;
}
function wireShoeRows(){
  shoeResultsEl.querySelectorAll('.shoe-item').forEach(btn=>{
    btn.onclick=()=> pickShoe(SHOE_CATALOG.find(x=>x.b===btn.dataset.b && x.m===btn.dataset.m));
  });
}
function pickShoe(e){
  if(!e) return;
  pickedShoe = e;
  document.getElementById('gearName').value = `${e.b} ${e.m}`;
  document.getElementById('gearMax').value = e.life;
  shoeResultsEl.innerHTML=''; document.getElementById('gearSearch').value='';
  shoePickedEl.hidden=false;
  shoePickedEl.innerHTML = `<span class="gear-cat" style="--gc:${SHOE_CAT_COLOR[e.cat]}"><i class="ic ${SHOE_CAT_ICON[e.cat]}"></i>${SHOE_CAT_LABEL[e.cat]}</span>
    ${tr('gear.modelLifespan')} : <b>${e.life} km</b> · <i class="ic ic-users"></i> ${tr('gear.communityAvgRetire')} : <b>${e.comm} km</b>`;
}
function renderShoeBrands(){
  const brands=[...new Set(SHOE_CATALOG.map(e=>e.b))];
  shoeBrandsEl.innerHTML = `<span class="sb-hint">${tr('gear.orBrowseByBrand')}</span>` +
    brands.map(b=>`<button class="brand-chip" data-b="${b}">${b}</button>`).join('');
  shoeBrandsEl.querySelectorAll('.brand-chip').forEach(ch=> ch.onclick=()=>{
    shoeBrandsEl.querySelectorAll('.brand-chip').forEach(x=>x.classList.toggle('sel', x===ch));
    const models=SHOE_CATALOG.filter(e=>e.b===ch.dataset.b);
    const order=['daily','tempo','race','trail'];
    shoeResultsEl.innerHTML = order.filter(c=>models.some(m=>m.cat===c)).map(c=>
      `<div class="sr-cat">${SHOE_CAT_LABEL[c]}</div>` + models.filter(m=>m.cat===c).map(shoeResultRow).join('')
    ).join('');
    wireShoeRows();
  });
}
document.getElementById('gearSearch').addEventListener('input', e=>{
  const q=e.target.value.trim().toLowerCase();
  pickedShoe=null; shoePickedEl.hidden=true;
  if(q.length<2){ shoeResultsEl.innerHTML=''; return; }
  const hits=SHOE_CATALOG.filter(x=>(x.b+' '+x.m).toLowerCase().includes(q)).slice(0,8);
  shoeResultsEl.innerHTML = hits.map(shoeResultRow).join('') || `<div class="sr-cat">${tr('gear.noModelFreeEntry')}</div>`;
  wireShoeRows();
});
document.getElementById('gearType').addEventListener('change', e=>{
  document.getElementById('shoeSearchFld').style.display = e.target.value==='shoe' ? '' : 'none';
  document.getElementById('gearMax').value = e.target.value==='shoe' ? 900 : 20000;
  if(e.target.value!=='shoe'){ pickedShoe=null; shoePickedEl.hidden=true; }
});

document.getElementById('gearSave').onclick=()=>{
  const type=document.getElementById('gearType').value;
  // name échappé à la saisie : renderGear() l'interpole ensuite tel quel
  // dans du innerHTML (écriture optimiste locale, avant tout aller-retour DB).
  const g={
    id:'g'+Date.now(),
    type,
    name:dispoSafe(document.getElementById('gearName').value||tr('gear.equipment')),
    km:+document.getElementById('gearKm').value||0,
    max:+document.getElementById('gearMax').value||1000,
    price:+document.getElementById('gearPrice').value||null,
    cat: type==='shoe' ? (pickedShoe?.cat || 'daily') : null,
    comm: type==='shoe' ? (pickedShoe?.comm || null) : null,
    notified:[]
  };
  // marque comme déjà notifiés les paliers déjà dépassés à l'ajout
  if(g.type==='shoe') shoeMilestones(g).forEach(m=>{ if(g.km>=m.km) g.notified.push(m.km); });
  GEAR.push(g);
  // persiste côté backend si connecté (sinon reste en démo local)
  if(window.PF?.user){
    window.PF.addGear({type:g.type,name:g.name,km:g.km,max_km:g.max,notified:g.notified,cat:g.cat,price:g.price})
      .then(row=>{ if(row&&row.id) g.id=row.id; }).catch(e=>console.warn('addGear',e));
  }
  pickedShoe=null; shoePickedEl.hidden=true;
  document.getElementById('gearName').value=''; document.getElementById('gearSearch').value=''; shoeResultsEl.innerHTML='';
  gearOverlay.classList.remove('open');
  renderGear();
  toast(tr('toast.equipementAjouteSuiviDUsure'));
};

/* initialisation au chargement de la page */
renderShoeBrands();
renderGear();


/* ============================================================
   PRÉPARATEURS MENTAUX — annuaire extensible.
   Pour ajouter un préparateur : copie une ligne dans le tableau
   ci-dessous (nom, spécialité, lien Calendly). Un seul → l'agenda
   s'ouvre directement ; plusieurs → un sélecteur s'affiche d'abord.
   Accessible à tous les athlètes (coachés comme autonomes).
   ============================================================ */
const PREPA_MENTALE = [
  { id:'eric', name:'Éric', get role(){return tr('mental.role')},
    calendly:'https://calendly.com/VOTRE-LIEN-ERIC/prepa-mentale',
    get blurb(){return tr('mental.ericBlurb')} },
  // { id:'…', name:'…', role:'Préparateur mental', calendly:'https://calendly.com/…', blurb:'…' },
];

const mentalOverlay = document.getElementById('mentalOverlay');
const calendlyFrame = document.getElementById('calendlyFrame');
const calendlyWrap  = document.getElementById('calendlyWrap');
const mentalPicker  = document.getElementById('mentalPicker');
const mentalBack    = document.getElementById('mentalBack');
const mentalFallback= document.getElementById('mentalFallback');
const mentalDesc    = document.getElementById('mentalDesc');

function pmCalendarSrc(url){ return url + (url.includes('?')?'&':'?') + 'hide_gdpr_banner=1&background_color=ffffff&primary_color=9d7bff'; }

function showPmCalendar(pm){
  document.getElementById('calendlyLink').href = pm.calendly;
  calendlyFrame.src = pmCalendarSrc(pm.calendly);   // (re)charge à la sélection
  mentalPicker.hidden = true;
  calendlyWrap.hidden = false;
  mentalFallback.hidden = false;
  mentalBack.hidden = PREPA_MENTALE.length < 2;     // pas de « changer » si un seul PM
  mentalDesc.textContent = tr('mental.chooseSlotWith', {name:pm.name});
}
function showPmPicker(){
  calendlyWrap.hidden = true; mentalFallback.hidden = true; mentalBack.hidden = true;
  mentalDesc.textContent = tr('mental.choosePrepThenSlot');
  mentalPicker.innerHTML = PREPA_MENTALE.map((pm,i)=>`
    <button class="pm-card" data-i="${i}" type="button">
      <span class="pm-av">${(pm.name||'?').slice(0,1)}</span>
      <span class="pm-info"><span class="pm-name">${pm.name}</span><span class="pm-role">${pm.role||tr('mental.role')}</span>${pm.blurb?`<span class="pm-blurb">${pm.blurb}</span>`:''}</span>
      <span class="pm-go">${tr('mental.book')}</span>
    </button>`).join('');
  mentalPicker.querySelectorAll('.pm-card').forEach(c=> c.addEventListener('click', ()=> showPmCalendar(PREPA_MENTALE[+c.dataset.i])));
  mentalPicker.hidden = false;
}
function openMental(){
  if(PREPA_MENTALE.length <= 1){ showPmCalendar(PREPA_MENTALE[0]); }
  else { showPmPicker(); }
  mentalOverlay.classList.add('open');
}
document.getElementById('mentalBtn')?.addEventListener('click', openMental);
mentalBack.addEventListener('click', e=>{ e.preventDefault(); showPmPicker(); });
document.getElementById('mentalClose').addEventListener('click', ()=> mentalOverlay.classList.remove('open'));
mentalOverlay.addEventListener('click', e=>{ if(e.target===mentalOverlay) mentalOverlay.classList.remove('open') });
document.addEventListener('keydown', e=>{ if(e.key==='Escape') mentalOverlay.classList.remove('open') });

/* ============================================================
   RÉSERVATION TEST LACTATE — formulaire par email
   CONFIG : remplacez l'adresse par votre email de réception
   ============================================================ */
const LACTEST_EMAIL = 'contact@sillance.app';
const lactestOverlay = document.getElementById('lactestOverlay');
document.getElementById('lactestBtn').addEventListener('click', ()=> lactestOverlay.classList.add('open'));
document.getElementById('lactestClose').addEventListener('click', ()=> lactestOverlay.classList.remove('open'));
lactestOverlay.addEventListener('click', e=>{ if(e.target===lactestOverlay) lactestOverlay.classList.remove('open') });
document.addEventListener('keydown', e=>{ if(e.key==='Escape') lactestOverlay.classList.remove('open') });

document.getElementById('lactestSend').addEventListener('click', ()=>{
  const v = id => document.getElementById(id).value.trim();
  const name=v('lf-name'), email=v('lf-email'), type=v('lf-type'), period=v('lf-period'), msg=v('lf-msg');
  const fb = document.getElementById('lactestFallback');
  if(!name || !email){
    fb.style.display='block'; fb.style.color='var(--run)';
    fb.textContent=tr('lactest.fillNameEmail');
    return;
  }
  const subject = encodeURIComponent(tr('lactest.subject', {name}));
  const body = encodeURIComponent(
    tr('lactest.body', {name, email, type, period:period||'—', msg:msg||'—'})
  );
  // ouvre le client mail pré-rempli. Backend : remplacer par un POST vers votre API.
  window.location.href = `mailto:${LACTEST_EMAIL}?subject=${subject}&body=${body}`;
  fb.style.display='block'; fb.style.color='var(--good)';
  fb.innerHTML = tr('lactest.mailOpening', {email:LACTEST_EMAIL});
});

/* ============================================================
   POINT DE BRANCHEMENT STRAVA
   Quand votre backend reçoit les activités via l'API Strava
   (OAuth + GET /athlete/activities), agrégez-les par semaine
   puis appelez :
     loadStravaData({ weeks, hrAvg, distSwim, distBike, distRun,
                      ctl, atl, ftp, pma, weightKg,
                      physio, hrZones })
   avec la même forme que STRAVA_DEMO — les graphiques se
   redessineront avec les vraies données.
   ============================================================ */
window.loadStravaData = function(data){
  Object.assign(STRAVA_DEMO, data);
  ['ftpChart','hrChart','distChart','loadChart'].forEach(id=>{
    document.getElementById(id).innerHTML='';
  });
  // NB : pour une intégration propre, factorisez les IIFE ci-dessus
  // en fonctions nommées et rappelez-les ici.
  if(typeof renderReadiness==='function') renderReadiness();
  location.hash = '#analytics';
};

// Conservé pour compat (débogage console notamment).
window.exportBilan = exportBilan;
})(); // fin IIFE Sillance — logique

/* ============================================================
   FOCUS TRAP GÉNÉRIQUE — toutes les .overlay (19 dialogs).
   Piège le focus clavier tant qu'une overlay a la classe .open,
   le restitue à la fermeture, ferme sur Escape. Générique et
   automatique : pas besoin de câbler chaque point d'ouverture
   individuellement (audit sécurité/accessibilité 03/08/2026).
   ============================================================ */
(function(){
  const FOCUSABLE = 'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';
  let active = null, lastFocused = null;

  function focusables(ov){ return [...ov.querySelectorAll(FOCUSABLE)].filter(n=> n.offsetParent !== null); }

  function onOpen(ov){
    active = ov;
    lastFocused = document.activeElement;
    if(!ov.hasAttribute('tabindex')) ov.setAttribute('tabindex','-1');
    const nodes = focusables(ov);
    (nodes[0] || ov).focus({preventScroll:true});
  }
  function onClose(ov){
    if(active===ov) active=null;
    if(lastFocused && document.body.contains(lastFocused) && typeof lastFocused.focus==='function') lastFocused.focus({preventScroll:true});
    lastFocused=null;
  }

  document.addEventListener('keydown', function(e){
    if(!active) return;
    if(e.key==='Escape'){ e.preventDefault(); active.classList.remove('open'); return; }
    if(e.key!=='Tab') return;
    const nodes = focusables(active);
    if(!nodes.length) return;
    const first=nodes[0], last=nodes[nodes.length-1];
    if(e.shiftKey && document.activeElement===first){ e.preventDefault(); last.focus(); }
    else if(!e.shiftKey && document.activeElement===last){ e.preventDefault(); first.focus(); }
  }, true);

  const mo = new MutationObserver(muts=>{
    for(const m of muts){
      const el = m.target;
      if(!(el instanceof Element) || !el.classList.contains('overlay')) continue;
      const isOpen = el.classList.contains('open');
      const was = m.oldValue ? m.oldValue.split(/\s+/).includes('open') : false;
      if(isOpen && !was) onOpen(el);
      else if(!isOpen && was) onClose(el);
    }
  });
  document.querySelectorAll('.overlay').forEach(ov=> mo.observe(ov, {attributes:true, attributeFilter:['class'], attributeOldValue:true}));
})();