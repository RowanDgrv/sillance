/* ============================================================
   Sillance — outils exercices du constructeur muscu (window.SilExo, 10/12/2026)
   ------------------------------------------------------------
   1. parse(text) : « écris ta séance » pour la muscu / le cross training,
      comme le carnet natation. Reconnaît les exercices en français OU en
      anglais (pompes / push-ups, fentes arrière / reverse lunges…) et les
      réécrit avec le nom du catalogue dans la langue de l'app.
        AMRAP 10 min : 5 rowing haltère, 10 pompes, 15 squats
        4 tours : 12 kettlebell swing 16kg, 10 fentes arrière, 30s planche
        4x8 squat 60kg
        EMOM 12 : 10 développé militaire, 12 dead bug
   2. openPicker(onPick) : bibliothèque d'exercices avec dessins, filtrée
      par zone ; un clic ajoute l'exercice à la séance.
   3. thumb(name) : petit dessin à côté du nom de l'exercice.
   Catalogue : sillance-exercises.js (SilExercises.list) ; dessins :
   sillance-exercise-figs.js (chargé à la demande).
   ============================================================ */
(function(){
  'use strict';
  var I18N = {
    fr: { hint: 'Tape ta séance comme sur ton carnet, un bloc par ligne : « AMRAP 10 min : 5 rowing haltère, 10 pompes, 15 squats », « 4 tours : 12 swing 16kg, 30s planche », « 4x8 squat 60kg ». Français ou anglais.',
          ph: 'Abdos 2 tours : 1\' dead bug, 30s gainage latéral, 1\' bird dog\nAMRAP 10 min : 5 rowing haltère, 10 pompes, 15 squats\n4x8 squat gobelet 16kg',
          nothing: 'Rien reconnu : écris par exemple « 3 tours : 10 pompes, 15 squats ».',
          lib: 'Bibliothèque d\'exercices', libTitle: 'Clique sur un exercice pour l\'ajouter', added: 'ajouté', close: 'Terminé', search: 'Chercher un exercice…' },
    en: { hint: 'Type your session like in your notebook, one block per line: "AMRAP 10 min: 5 dumbbell rows, 10 push-ups, 15 squats", "4 rounds: 12 swings 16kg, 30s plank", "4x8 squat 60kg". English or French.',
          ph: 'Core 2 rounds: 1\' dead bug, 30s side plank, 1\' bird dog\nAMRAP 10 min: 5 dumbbell row, 10 push-ups, 15 squats\n4x8 goblet squat 16kg',
          nothing: 'Nothing recognised: try "3 rounds: 10 push-ups, 15 squats".',
          lib: 'Exercise library', libTitle: 'Tap an exercise to add it', added: 'added', close: 'Done', search: 'Search an exercise…' },
    es: { hint: 'Escribe tu sesión como en tu libreta, un bloque por línea: «AMRAP 10 min: 5 remo con mancuerna, 10 flexiones, 15 sentadillas», «4 rondas: 12 swing 16kg, 30s plancha», «4x8 sentadilla 60kg».',
          ph: 'Core 2 rondas: 1\' dead bug, 30s plancha lateral, 1\' bird dog\nAMRAP 10 min: 5 remo con mancuerna, 10 flexiones, 15 sentadillas',
          nothing: 'Nada reconocido: prueba «3 rondas: 10 flexiones, 15 sentadillas».',
          lib: 'Biblioteca de ejercicios', libTitle: 'Toca un ejercicio para añadirlo', added: 'añadido', close: 'Listo', search: 'Buscar un ejercicio…' }
  };
  function langCode(){ var l = window.SilI18n && SilI18n.getLang ? SilI18n.getLang() : (document.documentElement.lang || 'fr'); l = String(l).slice(0, 2); return I18N[l] ? l : 'fr'; }
  function li(){ var l = langCode(); return l === 'en' ? 2 : l === 'es' ? 3 : 1; }
  function t(k){ return I18N[langCode()][k] || I18N.fr[k] || k; }
  function esc(s){ return String(s == null ? '' : s).replace(/[<>&"]/g, function(c){ return {'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]; }); }
  function norm(s){ return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
  // pluriels et variantes : « squats » = « squat », « fentes » = « fente »
  function stem(s){ return norm(s).split(' ').map(function(w){ return w.length > 3 ? w.replace(/s$/, '') : w; }).join(' '); }

  /* ---------- index des noms (catalogue toutes langues + synonymes) ---------- */
  // synonyme courant → nom FR exact du catalogue
  var SYN = {
    'push up': 'Pompes', 'pushup': 'Pompes', 'pompe': 'Pompes', 'squat gobelet': 'Goblet squat', 'goblet': 'Goblet squat',
    'swing': 'Kettlebell swing', 'kb swing': 'Kettlebell swing', 'swing kettlebell': 'Kettlebell swing',
    'planche': 'Gainage planche', 'gainage': 'Gainage planche', 'plank': 'Gainage planche', 'gainage lateral': 'Gainage latéral', 'side plank': 'Gainage latéral',
    'fente arriere': 'Fentes arrière', 'fente avant': 'Fentes avant', 'fente marchee': 'Fentes marchées', 'fente': 'Fentes avant', 'lunge': 'Fentes avant',
    'fente laterale': 'Fentes latérales', 'rowing': 'Rowing haltère', 'row': 'Rowing haltère', 'dumbbell row': 'Rowing haltère',
    'rameur': 'Rameur', 'row erg': 'Rameur', 'ski': 'SkiErg', 'ski erg': 'SkiErg', 'burpee': 'Burpees', 'wall ball': 'Wall balls', 'wallball': 'Wall balls',
    'traction': 'Tractions', 'pull up': 'Tractions', 'pullup': 'Tractions', 'chin up': 'Tractions supination', 'dips': 'Dips',
    'souleve de terre': 'Soulevé de terre', 'sdt': 'Soulevé de terre', 'deadlift': 'Soulevé de terre', 'rdl': 'Soulevé de terre roumain',
    'developpe militaire': 'Développé militaire', 'overhead press': 'Développé militaire', 'developpe couche': 'Développé couché', 'bench': 'Développé couché',
    'mountain climber': 'Mountain climbers', 'climber': 'Mountain climbers', 'chaise': 'Chaise (isométrie)', 'wall sit': 'Chaise (isométrie)',
    'pont fessier': 'Pont fessier', 'hip thrust': 'Hip thrust', 'corde': 'Sauts à la corde', 'corde a sauter': 'Sauts à la corde', 'jump rope': 'Sauts à la corde',
    'box jump': 'Box jump', 'squat saute': 'Squat sauté', 'jump squat': 'Squat sauté', 'thruster': 'Thruster', 'sled push': 'Sled push', 'sled pull': 'Sled pull',
    'farmer': 'Farmer walk', 'marche du fermier': 'Farmer walk', 'montee de genou': 'Montées de genoux', 'talon fesse': 'Talons-fesses',
    'sit up': 'Sit-up', 'crunch': 'Crunch', 'russian twist': 'Russian twist', 'superman': 'Superman', 'gainage ventral': 'Gainage planche',
    'mollet': 'Mollets debout', 'calf raise': 'Mollets debout', 'step up': 'Step-up sur box', 'pistol': 'Pistol squat', 'nordic': 'Nordic hamstring curl'
  };
  var IDX = null;
  function catalogue(){ return (window.SilExercises && SilExercises.list) || []; }
  function buildIndex(){
    if(IDX) return IDX;
    var byFr = {}, out = [];
    catalogue().forEach(function(e){ byFr[e[1]] = e; [e[1], e[2], e[3]].forEach(function(v){ out.push([stem(v), e]); }); });
    Object.keys(SYN).forEach(function(k){ var e = byFr[SYN[k]]; if(e) out.push([stem(k), e]); });
    out = out.filter(function(x){ return x[0]; });
    out.sort(function(a, b){ return b[0].length - a[0].length; });
    IDX = out; return IDX;
  }
  /* nom tapé → {name (langue de l'app), rest (mots restants), entry} */
  function match(raw){
    var s = ' ' + stem(raw) + ' ', idx = buildIndex();
    for(var i = 0; i < idx.length; i++){
      var k = idx[i][0];
      if(k.length >= 3 && s.indexOf(' ' + k + ' ') >= 0){
        // mots restants, dans leur orthographe d'origine (« haltères », pas « halter »)
        var used = k.split(' '), rest = String(raw).trim().split(/[\s\-]+/).filter(function(w){
          var st = stem(w); var j = used.indexOf(st); if(j >= 0){ used.splice(j, 1); return false; } return !!st;
        }).join(' ');
        return { name: idx[i][1][li()], rest: rest, entry: idx[i][1] };
      }
    }
    return null;
  }
  function cap(s){ s = String(s || '').trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  /* ---------- parseur « écris ta séance » ---------- */
  var SIDE_RE = /(par c[oô]t[ée]|par jambe|par bras|each side|per side|per leg|per arm|por lado)(?=\s|$)/i;
  function parseItem(raw){
    var s = String(raw).trim(); if(!s) return null;
    var it = { metric: 'reps', reps: 0, weight: 0, dur: null, note: '' };
    var m;
    if((m = s.match(/(\d+(?:[.,]\d+)?)\s*kg\b/i))){ it.weight = +m[1].replace(',', '.'); s = s.replace(m[0], ' '); }
    if((m = s.match(SIDE_RE))){ it.note = ({fr:'par côté', en:'each side', es:'por lado'})[langCode()]; s = s.replace(m[0], ' '); }
    if((m = s.match(/(\d+)\s*(?:'|’|min\b|mn\b)\s*(?:(\d{1,2})\s*(?:"|s\b)?)?/i))){ it.metric = 'time'; it.dur = { h: 0, m: +m[1], s: +(m[2] || 0) }; s = s.replace(m[0], ' '); }
    if(it.metric === 'reps' && (m = s.match(/(\d+)\s*(?:s|sec|secs|seconde?s?|")(?![a-z])/i))){ it.metric = 'time'; it.dur = { h: 0, m: Math.floor(+m[1] / 60), s: +m[1] % 60 }; s = s.replace(m[0], ' '); }
    if(it.metric === 'reps' && (m = s.match(/(\d+)\s*cal(?:ories?)?\b/i))){ it.reps = +m[1]; it.note = (it.note ? it.note + ' · ' : '') + 'cal'; s = s.replace(m[0], ' '); }
    if(it.metric === 'reps' && (m = s.match(/(\d+)\s*m\b/i))){ it.reps = 1; it.note = (it.note ? it.note + ' · ' : '') + m[1] + ' m'; s = s.replace(m[0], ' '); }
    if(it.metric === 'reps' && !it.reps && (m = s.match(/^\s*(\d+)\s*(?:x|×|r[ée]p\.?|reps?)?\s+/i))){ it.reps = +m[1]; s = s.slice(m[0].length); }
    if(it.metric === 'reps' && !it.reps && (m = s.match(/\s(\d+)\s*(?:r[ée]p\.?|reps?)?\s*$/i))){ it.reps = +m[1]; s = s.slice(0, m.index); }
    s = s.replace(/\s+/g, ' ').trim();
    if(!s) return null;
    var hit = match(s);
    it.exercise = hit ? hit.name : cap(s);
    if(hit && hit.rest && !/^(de|d|du|des|the|a|of)$/.test(hit.rest)) it.note = (it.note ? it.note + ' · ' : '') + hit.rest;
    it.known = !!hit;
    if(it.metric === 'reps' && !it.reps) it.reps = 10;
    return it;
  }
  function parseHeader(h){
    var x = h.trim(), m, b = { title: x, series: 1 };
    if((m = x.match(/(\d+)\s*(?:tours?|rounds?|rondas?|s[ée]ries?|sets?)\b/i)) || (m = x.match(/^\s*(\d+)\s*[x×]\s*$/i)) || (m = x.match(/[x×]\s*(\d+)\s*$/i))){
      b.series = Math.max(1, +m[1]);
      b.title = x.replace(m[0], ' ').replace(/\s+/g, ' ').trim();
    }
    if((m = b.title.match(/^(amrap|emom|e2mom|tabata|for time|chipper)\s*(\d+)?\s*(?:min|')?/i))){
      b.title = m[1].toUpperCase().replace('FOR TIME', 'For time') + (m[2] ? ' ' + m[2] + ' min' : '') + b.title.slice(m[0].length);
    }
    b.title = cap(b.title.trim());
    return b;
  }
  function splitItems(s){ return String(s).split(/\s*[,;+]\s*|\s+puis\s+|\s+then\s+/i).filter(function(x){ return x.trim(); }); }
  function parse(text){
    var blocks = [], unparsed = [];
    String(text || '').split(/\n+/).map(function(l){ return l.trim(); }).filter(Boolean).forEach(function(line){
      var m, blk;
      var colon = line.match(/^([^:]{1,60}):\s*(.+)$/);
      if(colon){
        blk = parseHeader(colon[1]); blk.items = [];
        splitItems(colon[2]).forEach(function(r){ var it = parseItem(r); if(it) blk.items.push(it); else unparsed.push(r); });
      } else if((m = line.match(/^(\d+)\s*[x×]\s*(\d+)\s+(.+)$/))){
        // 4x8 squat 60kg → 4 séries de 8
        var it = parseItem(m[2] + ' ' + m[3]);
        blk = { title: '', series: Math.max(1, +m[1]), items: it ? [it] : [] };
        if(!it) unparsed.push(line);
      } else {
        blk = { title: '', series: 1, items: [] };
        splitItems(line).forEach(function(r){ var it = parseItem(r); if(it) blk.items.push(it); else unparsed.push(r); });
      }
      if(blk.items.length) blocks.push(blk);
    });
    return { blocks: blocks, unparsed: unparsed };
  }

  /* ---------- dessins ---------- */
  var figsP = null, figsCbs = [];
  function ensureFigs(cb){
    if(window.SilFigs){ return true; }
    if(cb) figsCbs.push(cb);
    if(!figsP){
      figsP = true;
      var sc = document.createElement('script'); sc.src = './sillance-exercise-figs.js?v=20261210a';
      sc.onload = function(){ var c = figsCbs; figsCbs = []; c.forEach(function(f){ try { f(); } catch(e){} }); };
      document.head.appendChild(sc);
    }
    return false;
  }
  function figKey(name){
    var F = window.SilFigs; if(!F || !name) return null;
    var n = norm(name); if(F.map[n]) return F.map[n];
    // nom du catalogue dans une autre langue → nom FR → dessin
    var hit = match(name);
    if(hit){ var e = hit.entry; for(var i = 1; i <= 3; i++){ var k = F.map[norm(e[i])]; if(k) return k; } }
    var best = '';
    Object.keys(F.map).forEach(function(m){ if(m.length > best.length && (' ' + n + ' ').indexOf(' ' + m + ' ') >= 0) best = m; });
    return best ? F.map[best] : null;
  }
  function thumb(name){ var k = figKey(name); return k ? window.SilFigs.figs[k] : ''; }

  /* ---------- bibliothèque cliquable ---------- */
  var CSS = '.sxl-ov{position:fixed;inset:0;z-index:9500;background:rgba(5,8,15,.6);display:flex;align-items:flex-end;justify-content:center}'
    + '@media(min-width:700px){.sxl-ov{align-items:center}}'
    + '.sxl{background:var(--panel,#fff);color:var(--text,#111);width:min(760px,100%);max-height:88vh;border-radius:16px 16px 0 0;display:flex;flex-direction:column;overflow:hidden}'
    + '@media(min-width:700px){.sxl{border-radius:16px}}'
    + '.sxl-hd{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid var(--line,#e3e6ee)}'
    + '.sxl-hd b{font-size:14.5px}.sxl-hd button{border:0;background:var(--swim,#2FD9FF);color:#06222a;border-radius:99px;padding:7px 14px;font:inherit;font-weight:700;cursor:pointer}'
    + '.sxl-q{margin:10px 14px 0;padding:9px 12px;border-radius:10px;border:1px solid var(--line-strong,#ccd);background:transparent;color:inherit;font:inherit}'
    + '.sxl-chips{display:flex;gap:6px;padding:10px 14px;overflow-x:auto;flex:none}'
    + '.sxl-chips button{flex:none;border:1px solid var(--line-strong,#ccd);background:transparent;color:inherit;border-radius:99px;padding:5px 10px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}'
    + '.sxl-chips button.on{background:var(--swim,#2FD9FF);border-color:var(--swim,#2FD9FF);color:#06222a}'
    + '.sxl-grid{overflow-y:auto;padding:4px 14px 16px;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}'
    + '.sxl-it{position:relative;border:1px solid var(--line,#e3e6ee);border-radius:12px;padding:8px;cursor:pointer;background:#fff;color:#101828;display:flex;flex-direction:column;gap:4px;text-align:left;font:inherit}'
    + '.sxl-it:hover{border-color:var(--swim,#2FD9FF)}.sxl-fig{height:58px;display:flex;align-items:center;justify-content:center}.sxl-fig svg{max-height:58px;max-width:100%;width:auto;height:auto}'
    + '.sxl-it span{font-size:12.5px;font-weight:600;line-height:1.25}.sxl-it small{font-size:10.5px;color:#6B7585}'
    + '.sxl-it.ok::after{content:"✓";position:absolute;top:6px;right:8px;background:#39E6A3;color:#06222a;border-radius:99px;width:20px;height:20px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800}'
    + '.ln-exthumb{flex:none;display:inline-flex;align-items:center;justify-content:center;width:46px;height:30px;background:#fff;border-radius:6px;overflow:hidden}.ln-exthumb:empty{display:none}.ln-exthumb svg{max-width:44px;max-height:28px;width:auto;height:auto}'
    + '.b-exlib{width:100%;margin-top:8px;border:1px dashed var(--line-strong,#ccd);background:transparent;color:inherit;border-radius:10px;padding:9px 12px;font:inherit;font-weight:600;cursor:pointer}';
  function css(){ if(document.getElementById('sxlCss')) return; var st = document.createElement('style'); st.id = 'sxlCss'; st.textContent = CSS; document.head.appendChild(st); }
  var FILTERS = [
    { id: 'all', g: null, l: ['Tout', 'All', 'Todo'] }, { id: 'drawn', g: 'drawn', l: ['Avec dessin', 'With drawing', 'Con dibujo'] },
    { id: 'lower', g: ['legs', 'glutes'], l: ['Bas du corps', 'Lower body', 'Tren inferior'] }, { id: 'upper', g: ['push', 'pull', 'arms'], l: ['Haut du corps', 'Upper body', 'Tren superior'] },
    { id: 'core', g: ['core'], l: ['Abdos / gainage', 'Core / abs', 'Core'] }, { id: 'full', g: ['full'], l: ['Corps entier / Hyrox', 'Full body / Hyrox', 'Cuerpo completo'] },
    { id: 'power', g: ['power'], l: ['Explosivité', 'Power', 'Potencia'] }, { id: 'run', g: ['run'], l: ['Course', 'Running', 'Carrera'] }
  ];
  function openPicker(onPick){
    css();
    var ov = document.createElement('div'); ov.className = 'sxl-ov';
    ov.innerHTML = '<div class="sxl" role="dialog" aria-modal="true"><div class="sxl-hd"><b>' + esc(t('libTitle')) + '</b><button type="button">' + esc(t('close')) + '</button></div>'
      + '<input class="sxl-q" type="search" placeholder="' + esc(t('search')) + '"><div class="sxl-chips"></div><div class="sxl-grid"></div></div>';
    document.body.appendChild(ov);
    var cur = 'drawn', q = '';
    function draw(){
      var i = li(), f = FILTERS.filter(function(x){ return x.id === cur; })[0];
      ov.querySelector('.sxl-chips').innerHTML = FILTERS.map(function(x){ return '<button type="button" data-f="' + x.id + '" class="' + (x.id === cur ? 'on' : '') + '">' + esc(x.l[i - 1]) + '</button>'; }).join('');
      var items = catalogue().filter(function(e){
        if(f.g === 'drawn'){ if(!thumb(e[1])) return false; }
        else if(f.g && f.g.indexOf(e[0]) < 0) return false;
        return !q || norm(e[i]).indexOf(q) >= 0 || norm(e[1]).indexOf(q) >= 0 || norm(e[2]).indexOf(q) >= 0;
      });
      ov.querySelector('.sxl-grid').innerHTML = items.map(function(e){
        var gl = window.SilExercises && SilExercises.groupLabel ? SilExercises.groupLabel(e[0]) : '';
        return '<button type="button" class="sxl-it" data-n="' + esc(e[i]) + '"><div class="sxl-fig">' + thumb(e[1]) + '</div><span>' + esc(e[i]) + '</span><small>' + esc(gl || '') + '</small></button>';
      }).join('');
    }
    ov.addEventListener('click', function(e){
      if(e.target === ov || e.target.closest('.sxl-hd button')){ ov.remove(); return; }
      var c = e.target.closest('[data-f]'); if(c){ cur = c.dataset.f; draw(); return; }
      var it = e.target.closest('.sxl-it'); if(it){ onPick(it.dataset.n); it.classList.remove('ok'); void it.offsetWidth; it.classList.add('ok'); }
    });
    ov.querySelector('.sxl-q').addEventListener('input', function(e){ q = norm(e.target.value); if(q && cur === 'drawn') cur = 'all'; draw(); });
    draw();
    if(!ensureFigs(draw)) draw();
  }

  window.SilExo = { parse: parse, match: match, thumb: thumb, ensureFigs: ensureFigs, openPicker: openPicker, t: t, css: css };
})();
