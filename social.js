/* Diken Arena - profil sayfası: takip, mesaj, sayfa gizleme, renkli isim satın al kutusu */
(function () {
  var m = location.pathname.match(/\/(?:p|tr\/home)\/([0-9a-f]{10}|\d{1,9})$/);
  if (!m) return;
  var pid = m[1], tok = '';
  try { tok = localStorage.getItem('dk_tok') || ''; } catch (e) {}
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var api = function (p, b) {
    return fetch(p, b ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {})
      .then(function (r) { return r.json(); }).catch(function () { return { err: 'Bağlantı hatası.' }; });
  };
  var q = function (x) { return encodeURIComponent(x); };
  var info = null;

  var css = document.createElement('style');
  css.textContent =
    '#sx-bar{text-align:center;padding:10px 8px 4px;font-family:inherit}' +
    '#sx-bar .sx-row{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;margin:6px 0}' +
    '.sx-b{border:0;border-radius:999px;padding:9px 16px;font:600 14px inherit;font-family:inherit;color:#fff;cursor:pointer;background:linear-gradient(135deg,#4f7cff,#7b4fff);box-shadow:0 3px 10px #4f7cff55}' +
    '.sx-b.g{background:linear-gradient(135deg,#22b573,#12d6a0);box-shadow:0 3px 10px #22b57355}' +
    '.sx-b.o{background:linear-gradient(135deg,#ff9f43,#ff6b6b);box-shadow:0 3px 10px #ff9f4355}' +
    '.sx-b.n{background:#7a86a8;box-shadow:none}' +
    '.sx-cnt{display:flex;gap:18px;justify-content:center;margin:6px 0;font-size:16px}' +
    '.sx-cnt a{color:#1a1aa6;cursor:pointer;text-decoration:none}.sx-cnt b{font-size:18px}' +
    '.sx-hid{color:#c0392b;font-size:13px;margin:4px 0}' +
    '#sx-ov{position:fixed;inset:0;background:#0009;z-index:99999;display:flex;align-items:center;justify-content:center;padding:12px}' +
    '#sx-md{background:#fff;color:#223;border-radius:16px;width:min(94vw,440px);max-height:86vh;overflow:auto;padding:16px;box-shadow:0 14px 50px #0008;font-size:15px}' +
    '#sx-md h3{margin:0 0 10px;font-size:18px}' +
    '#sx-md textarea{width:100%;box-sizing:border-box;min-height:100px;border:1px solid #c9d2ea;border-radius:10px;padding:10px;font:inherit;resize:vertical}' +
    '.sx-msg{border:1px solid #dfe6fa;border-radius:12px;padding:8px 10px;margin:8px 0;background:#f6f8ff}' +
    '.sx-msg.new{background:#fff7e0;border-color:#ffd77a}' +
    '.sx-msg small{color:#7a86a8}.sx-msg p{margin:4px 0 6px;word-break:break-word;white-space:pre-wrap}' +
    '.sx-msg a,.sx-li a{color:#2347c9;font-weight:700;text-decoration:none}' +
    '.sx-li{padding:8px 4px;border-bottom:1px solid #eef1fb}' +
    '.sx-s{font-size:12px;padding:5px 10px;margin-right:6px}' +
    '.sx-err{color:#c0392b;margin-top:8px}.sx-ok{color:#1d8a3a;margin-top:8px}' +
    /* renkli isim satın al kutusu */
    '#nbuy-box{max-width:420px;margin:18px auto!important;padding:16px 14px!important;border-radius:18px;background:linear-gradient(135deg,#6a5cff,#c04fff 55%,#ff7a59);color:#fff;box-shadow:0 8px 24px #7b4fff55;text-align:center}' +
    '#nbuy-box .sx-bt{font-size:19px;font-weight:800;margin-bottom:2px}' +
    '#nbuy-box .sx-bs{font-size:12.5px;opacity:.92;margin-bottom:10px}' +
    '#nbuy{width:86%!important;max-width:none!important;box-sizing:border-box;padding:11px 14px!important;font-size:16px!important;border:0!important;border-radius:999px!important;outline:0;text-align:center;background:#fff;color:#222}' +
    '#nbuyb{margin-top:10px;padding:11px 18px!important;font-size:15px!important;font-weight:800;border:0!important;border-radius:999px!important;cursor:pointer;color:#3b1d00;background:linear-gradient(135deg,#ffe259,#ffa751)!important;box-shadow:0 4px 12px #0003}' +
    '#nbuym{font-weight:700;background:#fff;border-radius:10px;padding:4px 8px;display:inline-block;margin-top:8px}#nbuym:empty{display:none}';
  document.head.appendChild(css);

  function closeM() { var o = $('sx-ov'); if (o) o.remove(); }
  function modal(html) {
    closeM();
    var o = document.createElement('div'); o.id = 'sx-ov';
    o.innerHTML = '<div id="sx-md">' + html + '<div style="text-align:right;margin-top:12px"><button class="sx-b n" id="sx-x">Kapat</button></div></div>';
    o.addEventListener('click', function (e) { if (e.target === o) closeM(); });
    document.body.appendChild(o); $('sx-x').onclick = closeM;
  }
  function needLogin() { modal('<h3>Giriş gerekli</h3><p>Bu işlem için oyunda giriş yapmalısın.</p>'); }
  function ago(t) {
    var d = Math.max(0, Date.now() - t) / 1000;
    if (d < 60) return 'şimdi'; if (d < 3600) return Math.floor(d / 60) + ' dk önce';
    if (d < 86400) return Math.floor(d / 3600) + ' sa önce'; return Math.floor(d / 86400) + ' gün önce';
  }

  function bar() {
    var b = $('sx-bar');
    if (!b) { b = document.createElement('div'); b.id = 'sx-bar'; document.body.insertBefore(b, document.body.firstChild); }
    var h = '<div class="sx-row">';
    if (info.own) {
      h += '<button class="sx-b" id="sx-in">✉ Mesajlar' + (info.unread ? ' (' + info.unread + ')' : '') + '</button>';
      h += '<button class="sx-b ' + (info.hidden ? 'g' : 'o') + '" id="sx-hd">' + (info.hidden ? '👁 Sayfamı göster' : '🙈 Sayfamı gizle') + '</button>';
    } else {
      h += '<button class="sx-b" id="sx-sn">✉ Mesaj gönder</button>';
      h += '<button class="sx-b ' + (info.isFollowing ? 'n' : 'g') + '" id="sx-fl">' + (info.isFollowing ? '✓ Takip ediliyor' : '➕ Takip et') + '</button>';
    }
    h += '</div>';
    if (info.own && info.hidden) h += '<div class="sx-hid">Sayfan gizli: başkaları galibiyetlerini ve skinlerini göremez.</div>';
    if (!(info.hidden && !info.own)) h += '<div class="sx-cnt"><a id="sx-f1"><b>' + info.followers + '</b> Takipçiler</a><a id="sx-f2"><b>' + info.following + '</b> Takip ediliyor</a></div>';
    b.innerHTML = h;
    if ($('sx-in')) $('sx-in').onclick = inbox;
    if ($('sx-hd')) $('sx-hd').onclick = toggleHide;
    if ($('sx-sn')) $('sx-sn').onclick = function () { compose(pid, info.name); };
    if ($('sx-fl')) $('sx-fl').onclick = toggleFollow;
    if ($('sx-f1')) $('sx-f1').onclick = function () { list('followers', 'Takipçiler'); };
    if ($('sx-f2')) $('sx-f2').onclick = function () { list('following', 'Takip ediliyor'); };
  }
  function load() {
    return api('/api/social?pid=' + q(pid) + '&token=' + q(tok)).then(function (r) { if (!r.err) { info = r; bar(); } });
  }
  function toggleFollow() {
    if (!tok || !info.login) return needLogin();
    api('/api/follow', { token: tok, pid: pid, on: info.isFollowing ? 0 : 1 }).then(function (r) { if (r.err) modal('<p class="sx-err">' + esc(r.err) + '</p>'); else load(); });
  }
  function toggleHide() {
    api('/api/page/hide', { token: tok, on: info.hidden ? 0 : 1 }).then(function (r) { if (r.err) modal('<p class="sx-err">' + esc(r.err) + '</p>'); else location.reload(); });
  }
  function list(kind, title) {
    api('/api/social/list?pid=' + q(pid) + '&kind=' + kind + '&token=' + q(tok)).then(function (r) {
      var l = r.list || [];
      modal('<h3>' + title + ' (' + l.length + ')</h3>' + (l.length ? l.map(function (x) { return '<div class="sx-li"><a href="/tr/home/' + esc(x.pid) + '">' + esc(x.name) + '</a></div>'; }).join('') : '<p>Kimse yok.</p>'));
    });
  }
  function compose(toPid, toName) {
    if (!tok || !info.login) return needLogin();
    modal('<h3>✉ ' + esc(toName) + ' kişisine mesaj</h3><textarea id="sx-tx" maxlength="300" placeholder="Mesajını yaz (en fazla 300 harf)"></textarea><div style="margin-top:10px"><button class="sx-b" id="sx-go">Gönder</button></div><div id="sx-st"></div>');
    $('sx-go').onclick = function () {
      var t = $('sx-tx').value.trim(); if (!t) return;
      api('/api/msg/send', { token: tok, pid: toPid, text: t }).then(function (r) {
        $('sx-st').innerHTML = r.err ? '<div class="sx-err">' + esc(r.err) + '</div>' : '<div class="sx-ok">Mesaj gönderildi!</div>';
        if (!r.err) $('sx-tx').value = '';
      });
    };
  }
  function inbox() {
    api('/api/msg/inbox?token=' + q(tok)).then(function (r) {
      if (r.err) return modal('<p class="sx-err">' + esc(r.err) + '</p>');
      var nw = r.msgs.filter(function (x) { return !x.read; }), od = r.msgs.filter(function (x) { return x.read; });
      var one = function (x, isNew) {
        return '<div class="sx-msg' + (isNew ? ' new' : '') + '"><a href="/tr/home/' + esc(x.from.pid) + '">' + esc(x.from.name) + '</a> <small>' + ago(x.at) + '</small><p>' + esc(x.text) + '</p>' +
          '<button class="sx-b sx-s" data-r="' + esc(x.from.pid) + '" data-n="' + esc(x.from.name) + '">Yanıtla</button><button class="sx-b n sx-s" data-d="' + esc(x.id) + '">Sil</button></div>';
      };
      modal('<h3>Yeni Mesajlar (' + nw.length + ')</h3>' + (nw.map(function (x) { return one(x, 1); }).join('') || '<p>Yeni mesaj yok.</p>') +
        '<h3 style="margin-top:14px">Eski Mesajlar (' + od.length + ')</h3>' + (od.map(function (x) { return one(x, 0); }).join('') || '<p>Eski mesaj yok.</p>'));
      $('sx-md').onclick = function (e) {
        var t = e.target;
        if (t.dataset && t.dataset.r) compose(t.dataset.r, t.dataset.n);
        else if (t.dataset && t.dataset.d) api('/api/msg/del', { token: tok, id: t.dataset.d }).then(inbox);
      };
      if (nw.length) api('/api/msg/read', { token: tok }).then(function () { info.unread = 0; bar(); });
    });
  }

  load();

  /* isim satın al kutusu: başlık ekle (kutu sayfa yüklendikten sonra oluşuyor) */
  var tries = 0, iv = setInterval(function () {
    var b = $('nbuy-box');
    if (b && !b.querySelector('.sx-bt')) {
      b.insertAdjacentHTML('afterbegin', '<div class="sx-bt">🏷️ Özel İsim Satın Al</div><div class="sx-bs">Aldığın isim sadece sana ait olur, kimse kullanamaz.</div>');
      clearInterval(iv);
    }
    if (++tries > 100) clearInterval(iv);
  }, 300);
})();
