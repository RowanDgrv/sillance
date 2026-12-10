/* ============================================================
   Sillance — fiche séance imprimable / PDF (window.SilSheet, 10/12/2026)
   ------------------------------------------------------------
   Même rendu que les fiches que Rowan fait à la main (Programmes
   athlètes/) : logo Sillance en haut, logo du coach, nom de la séance,
   blocs, et pour chaque exercice reconnu un dessin + la consigne.
   Export : fenêtre d'impression du navigateur → « Enregistrer en PDF »
   (aucune librairie, marche sur ordinateur et téléphone).

   Les dessins (sillance-exercise-figs.js, ~220 Ko) ne sont chargés
   qu'au premier clic, pas au démarrage de l'app.

   Logo du coach : logo du club (Apparence) s'il existe, sinon celui
   que le coach ajoute depuis la fiche (gardé dans ce navigateur).

   API :
     SilSheet.open(session, {lineName(ln), lineAmount(ln), discLabel, coachName})
     SilSheet.t(key) → libellé du bouton
   ============================================================ */
(function(){
  'use strict';
  var I18N = {
    fr: { btn: 'Fiche PDF', print: 'Imprimer / PDF', close: 'Fermer', addLogo: 'Mon logo', delLogo: 'Retirer le logo',
          block: 'Bloc', series: '{n} tours', coach: 'Coach', date: 'Date : ___ / ___ / ______', loading: 'Préparation de la fiche…',
          logoErr: 'Image illisible.', tip: 'Dans la fenêtre d\'impression, choisis « Enregistrer en PDF ».' },
    en: { btn: 'PDF sheet', print: 'Print / PDF', close: 'Close', addLogo: 'My logo', delLogo: 'Remove logo',
          block: 'Block', series: '{n} rounds', coach: 'Coach', date: 'Date: ___ / ___ / ______', loading: 'Preparing the sheet…',
          logoErr: 'Unreadable image.', tip: 'In the print window, choose “Save as PDF”.' },
    es: { btn: 'Ficha PDF', print: 'Imprimir / PDF', close: 'Cerrar', addLogo: 'Mi logo', delLogo: 'Quitar el logo',
          block: 'Bloque', series: '{n} rondas', coach: 'Coach', date: 'Fecha: ___ / ___ / ______', loading: 'Preparando la ficha…',
          logoErr: 'Imagen ilegible.', tip: 'En la ventana de impresión, elige «Guardar como PDF».' }
  };
  function lang(){ var l = (document.documentElement.lang || 'fr').slice(0, 2); return I18N[l] ? l : 'fr'; }
  function t(k, v){ var s = (I18N[lang()][k] || I18N.fr[k] || k); if(v) Object.keys(v).forEach(function(x){ s = s.replace('{' + x + '}', v[x]); }); return s; }
  function esc(s){ return String(s == null ? '' : s).replace(/[<>&"]/g, function(c){ return {'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]; }); }
  function norm(s){ return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

  var LOGO_KEY = 'silSheetCoachLogo';
  function getLogo(){
    try { var c = window.SilClubTheme && SilClubTheme.get(); if(c && c.theme && c.theme.logo) return c.theme.logo; } catch(e){}
    try { var v = localStorage.getItem(LOGO_KEY); if(v && /^data:image\/(png|jpeg|webp);base64,/.test(v)) return v; } catch(e){}
    return null;
  }

  var figsReady = null;
  function loadFigs(){
    if(window.SilFigs) return Promise.resolve();
    if(figsReady) return figsReady;
    figsReady = new Promise(function(res){
      var sc = document.createElement('script');
      sc.src = './sillance-exercise-figs.js?v=20261210a';
      sc.onload = res; sc.onerror = res;   // sans dessins, la fiche reste utilisable
      document.head.appendChild(sc);
    });
    return figsReady;
  }
  function figFor(name){
    var F = window.SilFigs; if(!F || !name) return null;
    var n = norm(name), k = F.map[n];
    if(!k){ // « Squat gobelet 16 kg », « Fentes arrière haltères » : on cherche le nom connu le plus long contenu dedans
      var best = '';
      Object.keys(F.map).forEach(function(m){ if(m.length > best.length && (' ' + n + ' ').indexOf(' ' + m + ' ') >= 0) best = m; });
      if(best) k = F.map[best];
    }
    return k ? { svg: F.figs[k], how: (lang() === 'fr' ? F.how[k] : '') || '' } : null;
  }

  var RINGS = '<svg width="26" height="26" viewBox="0 0 96 96" fill="none" aria-hidden="true"><circle cx="34.5" cy="48" r="27" stroke="#46C2D8" stroke-width="7"/><circle cx="61.5" cy="48" r="27" stroke="#FF9A3D" stroke-width="7"/></svg>';

  var CSS = '' +
  '#silSheet{position:fixed;inset:0;z-index:99999;background:#E9EDF2;overflow:auto;-webkit-overflow-scrolling:touch;font-family:Archivo,Inter,system-ui,sans-serif;color:#101828}' +
  '#silSheet .ss-bar{position:sticky;top:0;z-index:2;display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:center;padding:10px 12px;background:#0B1120}' +
  '#silSheet .ss-bar button,#silSheet .ss-bar label{font:600 13px Archivo,system-ui,sans-serif;border-radius:999px;padding:9px 14px;border:1px solid rgba(255,255,255,.25);background:transparent;color:#fff;cursor:pointer}' +
  '#silSheet .ss-bar .ss-print{background:#FF9A3D;border-color:#FF9A3D;color:#0B1120}' +
  '#silSheet .ss-tip{width:100%;text-align:center;color:#B9C3D6;font-size:11.5px}' +
  '#silSheet .ss-page{width:210mm;min-height:297mm;margin:16px auto;background:#fff;padding:13mm 13mm 8mm;display:flex;flex-direction:column;box-shadow:0 6px 30px rgba(0,0,0,.18);position:relative}' +
  '#silSheet .ss-hd{display:flex;justify-content:space-between;align-items:center;padding-bottom:4mm;border-bottom:1px solid rgba(16,24,40,.12);margin-bottom:6mm}' +
  '#silSheet .ss-brand{display:flex;align-items:center;gap:8px}' +
  '#silSheet .ss-wm{font-family:Oswald,sans-serif;font-weight:600;font-size:21px}#silSheet .ss-wm b{font-weight:600;color:#0B7285}' +
  '#silSheet .ss-coach{display:flex;align-items:center;gap:8px;font-size:10px;letter-spacing:1.2px;text-transform:uppercase;color:#6B7585;font-weight:600}' +
  '#silSheet .ss-coach img{max-height:14mm;max-width:40mm;object-fit:contain}' +
  '#silSheet .ss-top{display:flex;align-items:flex-end;justify-content:space-between;gap:5mm;margin-bottom:6mm}' +
  '#silSheet h2{font-family:Oswald,sans-serif;font-weight:600;font-size:26px;text-transform:uppercase;line-height:1.1;margin:0}' +
  '#silSheet .ss-sub{font-size:12.5px;color:#3C4656;margin-top:1mm}' +
  '#silSheet .ss-dur{background:#0B1120;color:#fff;font-weight:600;font-size:11px;padding:2mm 4mm;border-radius:999px;white-space:nowrap}' +
  '#silSheet .ss-cols{column-count:2;column-gap:6mm;flex:1}#silSheet .ss-tete{break-inside:avoid}' +
  '#silSheet .ss-bloc{margin-bottom:4mm}' +
  '#silSheet .ss-bloc h3{font-family:Oswald,sans-serif;font-weight:600;font-size:13px;text-transform:uppercase;letter-spacing:.6px;color:#0B7285;border-bottom:2px solid #FF9A3D;display:inline-block;padding-bottom:.5mm;margin:0 0 2mm;break-after:avoid}' +
  '#silSheet .ss-nb{display:inline-block;width:5.5mm;height:5.5mm;line-height:5.5mm;text-align:center;border-radius:50%;background:#0B7285;color:#fff;font-size:10px;margin-right:2mm;vertical-align:1px}' +
  '#silSheet .ss-ex{break-inside:avoid;border-left:2px solid rgba(16,24,40,.12);padding-left:3mm;margin:2mm 0 3mm}' +
  '#silSheet .ss-exh{display:flex;justify-content:space-between;gap:3mm;align-items:baseline}' +
  '#silSheet .ss-exn{font-weight:600;font-size:11px}#silSheet .ss-exd{font-size:9.5px;font-weight:600;color:#0B7285;text-align:right}' +
  '#silSheet .ss-exb{display:flex;gap:3mm;align-items:center;margin-top:1mm}' +
  '#silSheet .ss-fig{flex:0 0 40mm;display:flex;justify-content:center}#silSheet .ss-fig svg{max-width:100%}' +
  '#silSheet .ss-exb p,#silSheet .ss-note{font-size:9.6px;line-height:1.42;color:#3C4656;margin:0}' +
  '#silSheet .ss-note{margin-top:1mm;font-style:normal;color:#101828}' +
  '#silSheet .ss-desc{font-size:10.5px;line-height:1.5;color:#3C4656;background:#F5F7FA;border-radius:6px;padding:2.5mm 3.5mm;margin-bottom:5mm;white-space:pre-line}' +
  '#silSheet .ss-ft{margin-top:6mm;display:flex;justify-content:space-between;font-size:8.5px;color:#6B7585;border-top:1px solid rgba(16,24,40,.12);padding-top:2.5mm}' +
  '#silSheet .ss-loading{color:#fff;text-align:center;padding:40px;font-size:14px}' +
  '@media (max-width:820px){#silSheet .ss-page{transform-origin:top left;margin:12px}}' +
  '@media print{@page{size:A4;margin:0}html,body{background:#fff!important}body>*:not(#silSheet){display:none!important}' +
  '#silSheet{position:static;overflow:visible;background:#fff}#silSheet .ss-bar{display:none}' +
  '#silSheet .ss-page{margin:0;box-shadow:none;transform:none!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}}';

  function ensureCss(){
    if(document.getElementById('silSheetCss')) return;
    var st = document.createElement('style'); st.id = 'silSheetCss'; st.textContent = CSS; document.head.appendChild(st);
    if(!document.querySelector('link[href*="family=Oswald"]')){
      var l = document.createElement('link'); l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=Oswald:wght@600&family=Archivo:wght@400;600&display=swap';
      document.head.appendChild(l);
    }
  }

  function render(root, s, o){
    var blocks = (s.blocksV2 && s.blocksV2.blocks) || [];
    var seen = {}, html = '';
    blocks.forEach(function(b, bi){
      var lines = (b.lines || []).map(function(ln){
        var name = o.lineName ? o.lineName(ln) : (ln.exercise || '');
        var amt = o.lineAmount ? o.lineAmount(ln) : '';
        var head = '<div class="ss-exh"><span class="ss-exn">' + esc(name) + '</span><span class="ss-exd">' + esc(amt) + '</span></div>';
        var note = ln.note && String(ln.note).trim() ? '<p class="ss-note">' + esc(String(ln.note).trim()) + '</p>' : '';
        var f = figFor(name), key = norm(name);
        if(!f || seen[key]) return '<div class="ss-ex">' + head + note + '</div>';
        seen[key] = 1;
        return '<div class="ss-ex">' + head + '<div class="ss-exb"><div class="ss-fig">' + f.svg + '</div>' + (f.how ? '<p>' + esc(f.how) + '</p>' : '') + '</div>' + note + '</div>';
      });
      var title = (b.title && String(b.title).trim()) ? String(b.title).trim() : t('block') + ' ' + (bi + 1);
      var series = b.series > 1 ? ' · ' + t('series', { n: b.series }) : '';
      var h3 = '<h3><span class="ss-nb">' + (bi + 1) + '</span>' + esc(title + series) + '</h3>';
      // le titre du bloc reste collé à son premier exercice (jamais seul en bas de colonne)
      html += '<div class="ss-bloc"><div class="ss-tete">' + h3 + (lines[0] || '') + '</div>' + lines.slice(1).join('') + '</div>';
    });
    var logo = getLogo();
    var coach = logo ? '<img alt="" src="' + logo + '">' : (o.coachName ? esc(t('coach') + ' · ' + o.coachName) : '');
    var sub = [o.discLabel, s.date ? new Date(s.date + 'T12:00:00').toLocaleDateString(document.documentElement.lang || 'fr', { weekday: 'long', day: 'numeric', month: 'long' }) : ''].filter(Boolean).join(' · ');
    var desc = s.desc && String(s.desc).trim() ? '<div class="ss-desc">' + esc(String(s.desc).trim()) + '</div>' : '';
    root.querySelector('.ss-host').innerHTML =
      '<section class="ss-page">' +
      '<header class="ss-hd"><div class="ss-brand">' + RINGS + '<span class="ss-wm">Sill<b>ance</b></span></div><div class="ss-coach">' + coach + '</div></header>' +
      '<div class="ss-top"><div><h2>' + esc(s.title || '') + '</h2>' + (sub ? '<div class="ss-sub">' + esc(sub) + '</div>' : '') + '</div>' +
      (s.dur ? '<div class="ss-dur">' + esc(s.dur) + ' min</div>' : '') + '</div>' + desc +
      '<div class="ss-cols">' + html + '</div>' +
      '<footer class="ss-ft"><span>' + esc(o.coachName || '') + '</span><span>' + t('date') + '</span><span>sillance.app</span></footer>' +
      '</section>';
    fit(root);
  }
  // Sur téléphone, la page A4 est réduite pour tenir dans l'écran (pas à l'impression).
  function fit(root){
    var p = root.querySelector('.ss-page'); if(!p) return;
    var w = window.innerWidth - 24, full = p.offsetWidth;
    if(full > w){ var k = w / full; p.style.transform = 'scale(' + k + ')'; p.style.marginBottom = (-(1 - k) * p.offsetHeight + 12) + 'px'; }
    else { p.style.transform = ''; p.style.marginBottom = ''; }
  }

  function resizeLogo(file, cb){
    var r = new FileReader();
    r.onload = function(){
      var img = new Image();
      img.onload = function(){
        var k = Math.min(1, 480 / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        cb(c.toDataURL('image/png'));
      };
      img.onerror = function(){ cb(null); };
      img.src = r.result;
    };
    r.onerror = function(){ cb(null); };
    r.readAsDataURL(file);
  }

  function open(s, o){
    o = o || {};
    ensureCss();
    var old = document.getElementById('silSheet'); if(old) old.remove();
    var root = document.createElement('div'); root.id = 'silSheet';
    root.innerHTML = '<div class="ss-bar">' +
      '<button type="button" class="ss-print">' + t('print') + '</button>' +
      '<label>' + t('addLogo') + '<input type="file" accept="image/png,image/jpeg,image/webp" hidden></label>' +
      '<button type="button" class="ss-dellogo">' + t('delLogo') + '</button>' +
      '<button type="button" class="ss-close">' + t('close') + '</button>' +
      '<div class="ss-tip">' + t('tip') + '</div></div>' +
      '<div class="ss-host"><div class="ss-loading">' + t('loading') + '</div></div>';
    document.body.appendChild(root);
    var prevOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    function close(){ root.remove(); document.body.style.overflow = prevOverflow; window.removeEventListener('resize', onR); document.removeEventListener('keydown', onK); }
    function onR(){ fit(root); }
    function onK(e){ if(e.key === 'Escape') close(); }
    window.addEventListener('resize', onR); document.addEventListener('keydown', onK);
    root.querySelector('.ss-close').onclick = close;
    root.querySelector('.ss-print').onclick = function(){ var p = root.querySelector('.ss-page'); if(p) p.style.transform = ''; window.print(); fit(root); };
    root.querySelector('.ss-dellogo').onclick = function(){ try { localStorage.removeItem(LOGO_KEY); } catch(e){} render(root, s, o); };
    root.querySelector('input[type=file]').onchange = function(e){
      var f = e.target.files && e.target.files[0]; if(!f) return;
      resizeLogo(f, function(url){
        if(!url){ alertBox(root, t('logoErr')); return; }
        try { localStorage.setItem(LOGO_KEY, url); } catch(err){}
        render(root, s, o);
      });
    };
    loadFigs().then(function(){ if(document.body.contains(root)) render(root, s, o); });
  }
  function alertBox(root, msg){ var d = root.querySelector('.ss-tip'); if(d) d.textContent = msg; }

  window.SilSheet = { open: open, t: t, canShow: function(s){ return !!(s && (s.disc === 'strength' || s.disc === 'hyrox') && s.blocksV2 && s.blocksV2.blocks && s.blocksV2.blocks.length); } };
})();
