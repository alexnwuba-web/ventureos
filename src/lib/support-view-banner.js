/* A copy of Oxi's support-view bar (alexnwuba-web/oxigroup apps/market/src/support-view/banner.js, as also used by Oxi Events): keep them the same. */
/* Oxi support view: the bar on every page while an Oxi admin sees Oxi as a customer (src/support-view/index.js).
 * It says whose view it is, read-only or assist, until when, and has "End support view". Links to other Oxi addresses
 * (and to Membergate and Oxi Events) go through /oxi-support-view/go, so the view carries on there. */
(function () {
  'use strict';
  if (window.__oxiSupportBar) return;
  window.__oxiSupportBar = true;
  // Where the view's addresses are: beside this script (/oxi-support-view/ on Oxi, /support-view/ on Membergate and Oxi Events).
  var root = (function () {
    var s = document.currentScript && document.currentScript.src;
    try { var u = new URL(s || '/oxi-support-view/banner.js', location.href); return u.origin + u.pathname.replace(/banner\.js$/, ''); } catch (e) { return location.origin + '/oxi-support-view/'; }
  })();
  function el(tag, style, text) {
    var e = document.createElement(tag);
    if (style) for (var k in style) e.style[k] = style[k];
    if (text != null) e.textContent = text;
    return e;
  }
  function hm(d) { try { return new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }
  fetch(root + 'state', { credentials: 'same-origin', headers: { accept: 'application/json' } })
    .then(function (r) { return r.json(); })
    .then(function (s) {
      if (!s || !s.active) return;
      var assist = s.mode === 'assist';
      var bar = el('div', {
        position: 'fixed', top: '0', left: '0', right: '0', zIndex: '2147483647', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px',
        padding: '8px 14px', background: assist ? '#8a4b00' : '#b42318', color: '#fff', font: '600 14px/1.35 system-ui,"Segoe UI",sans-serif',
        boxShadow: '0 2px 8px rgba(0,0,0,.25)',
      });
      bar.setAttribute('role', 'status');
      bar.setAttribute('data-oxi-lang-skip', '');
      bar.setAttribute('translate', 'no');
      var who = s.person.name || s.person.email || s.person.phone || 'this person';
      var txt = el('span', { flex: '1 1 320px' });
      txt.appendChild(el('span', { background: '#fff', color: assist ? '#8a4b00' : '#b42318', borderRadius: '999px', padding: '1px 9px', marginRight: '8px', fontWeight: '800' }, assist ? 'ASSIST VIEW' : 'SUPPORT VIEW'));
      txt.appendChild(document.createTextNode('You are seeing Oxi as ' + who + (s.person.email && s.person.name ? ' (' + s.person.email + ')' : '') + '. '));
      txt.appendChild(el('span', { fontWeight: '400' }, (assist ? 'Changes you make are saved for them and logged. ' : 'Read-only: nothing you do is saved. ') + 'Ends ' + hm(s.until) + '.'));
      bar.appendChild(txt);
      var back = el('a', { color: '#fff', textDecoration: 'underline', fontWeight: '600' }, 'Oxi Admin');
      back.href = s.admin;
      back.target = '_blank';
      back.rel = 'noopener';
      if (s.admin) bar.appendChild(back);
      var f = el('form', { margin: '0' });
      f.method = 'post';
      f.action = root + 'end';
      var t = el('input'); t.type = 'hidden'; t.name = 'token'; t.value = s.token; f.appendChild(t);
      var b = el('button', { background: '#fff', color: '#0C1410', border: '0', borderRadius: '999px', padding: '6px 14px', font: '700 13px system-ui,sans-serif', cursor: 'pointer' }, 'End support view');
      b.type = 'submit';
      f.appendChild(b);
      bar.appendChild(f);
      function place() {
        document.body.insertBefore(bar, document.body.firstChild);
        var h = bar.offsetHeight || 40;
        var pad = parseFloat(getComputedStyle(document.body).paddingTop) || 0;
        document.body.style.paddingTop = (pad + h) + 'px';
      }
      if (document.body) place(); else document.addEventListener('DOMContentLoaded', place);
      // Every minute: has the view ended (the time ran out, or it was ended in Oxi Admin)? Then reload as yourself.
      setInterval(function () {
        fetch(root + 'state', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (x) {
          if (!x.active) location.reload();
        }).catch(function () {});
      }, 60000);
      // Links to other Oxi addresses, Membergate and Oxi Events carry the view there.
      var oxi = {}; (s.oxi || []).forEach(function (h) { oxi[h] = 1; });
      var mg = {}; (s.members || []).forEach(function (h) { mg[h] = 1; });
      document.addEventListener('click', function (e) {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a) return;
        var u;
        try { u = new URL(a.href, location.href); } catch (x) { return; }
        if (!/^https?:$/.test(u.protocol) || u.host === location.host) return;
        var h = u.hostname.toLowerCase();
        if (!oxi[h] && !mg[h]) return;
        e.preventDefault();
        var go = root + 'go?to=' + encodeURIComponent(u.href);
        if (a.target === '_blank') window.open(go, '_blank', 'noopener'); else location.href = go;
      }, true);
    })
    .catch(function () {});
})();
