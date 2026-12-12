// The code a chapter's published page runs, shared: the site keeps one copy (ai2ai/viewer/page.js, beside book.css,
// live.js, ink.js and the fonts) that every published page loads, so a fix here reaches every chapter when it's
// pushed, without republishing them (Eric, 2026-12-08). The viewer (view.html) loads it too, before book.js.
// Each published page sets its own data (EAI_CC, EAI_TOKDEF, EAI_TOK, EAI_WEB) and calls eaiPage (Book.snapshot), so
// what a page calls stays callable: a page published long ago runs the newest copy of this file.
// Self-contained: no Book, nothing of book.js's (a published page has neither).

// Code output colours (Eric, 2026-11-01: "the outputs are all just plain black which can make it hard to parse", then:
// "follow what I do in the diagrams and equations": weights blue, bias grey, Z purple, post-activations gold, final
// predictions green). A label at the start of a line ("loss:", "fc1.weight tensor(", "y_hat (predictions):") is bold and
// takes the family of the first word in it that names one (DEF below, overridden by book-meta codeColors), and so do
// the numbers after it, also on the lines a tensor wraps onto. Unnamed labels are navy, other numbers are dark grey
// (red means an input), tensor( / array( wrappers are grey, names from codeColors elsewhere keep their colour.
// Pre-registered: hl="gold y_hat (predictions):\nred loss" on the b-out, one rule per line (colour, a space, the exact
// text): every occurrence of that text gets a highlight box like the code's, so it survives reruns. Tracebacks stay plain.
// Self-contained on purpose: Book.snapshot() copies it into the published page, where Run uses it on live output.
function eaiOutHL(text, cc, hl, tok) {
  // tok (token tiles in outputs, Eric 2026-11-07): {map: {token: [id, family]}, n, ids}: a quoted string that is a token
  // of the vocabulary becomes a tile, and a bracketed list of whole numbers that are all its IDs takes the tokens' colours
  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  text = String(text || '');
  if (/Traceback \(most recent call last\)|^\w*Error\b/m.test(text)) return esc(text);
  var DEF = {}, fams = {
    red: 'x X x_train X_train X_test x_test input inputs features pts loss losses cost',
    blue: 'weight weights W W1 W2 W3 Ω ω coef coef_ coefs_ kernel filters',
    gray: 'bias biases b b1 b2 b3 intercept intercept_ intercepts_',
    purple: 'z Z z1 z2 z_1 z_2 Z1 Z2 logit logits pre-activation pre-activations',
    gold: 'h H a A a1 A1 a_1 h1 h2 hidden activation activations post-activation post-activations y_hat yhat ŷ prob probs proba probability probabilities sigmoid softmax p',
    green: 'y Y y_true y_train y_test label labels target targets pred preds y_pred prediction predictions predicted class classes'
  };
  Object.keys(fams).forEach(function (f) { fams[f].split(' ').forEach(function (w) { DEF[w] = f; }); });
  cc = cc || {};
  var map = {}; Object.keys(DEF).forEach(function (k) { map[k] = DEF[k]; }); Object.keys(cc).forEach(function (k) { map[k] = cc[k]; });
  var nuCls = 'nu nn', WRAP = { tensor: 1, array: 1, Tensor: 1, Parameter: 1, dtype: 1, device: 1, grad_fn: 1, requires_grad: 1 };
  var CONST = { True: 1, False: 1, None: 1, nan: 1, inf: 1 };
  var rules = String(hl || '').split('\n').map(function (l) { var m = /^(\w+) (.+)$/.exec(l.replace(/\s+$/, '')); return m ? { c: m[1], t: m[2] } : null; })
    .filter(Boolean).sort(function (a, b) { return b.t.length - a.t.length; });
  function name(t) {   // outside labels: codeColors names, and the longer DEF names (not single letters in running output)
    if (WRAP[t]) return 'ow'; if (CONST[t]) return nuCls;
    var parts = t.split('.');
    for (var i = parts.length - 1; i >= 0; i--) { var w = parts[i]; if (cc[w]) return 'cc ' + cc[w] + (/^[A-Z]$/.test(w) ? ' csym' : ''); if (w.length > 2 && DEF[w]) return 'cc ' + DEF[w]; }
    return null;
  }
  function famOf(label) {   // the family of a label: its first word that names one (single letters only in a one-word label)
    var words = label.replace(/:$/, '').match(/[A-Za-zΩωŷ_][\w\-]*(?:\.[\w\-]+)*/g) || [], one = words.length === 1;
    for (var i = 0; i < words.length; i++) {
      var parts = words[i].split('.');
      for (var j = parts.length - 1; j >= 0; j--) { var w = parts[j]; if (map[w] && (one || w.length > 1)) return map[w]; if (map[w.toLowerCase()] && w.length > 2) return map[w.toLowerCase()]; }
    }
    return null;
  }
  function unq(q) {   // a Python string repr's text
    var body = q.slice(1, -1);
    return body.replace(/\\(n|t|r|'|"|\\)/g, function (_, c) { return c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c; });
  }
  // raw: the repr as printed. Its quotes ride along hidden (span.oq), so the tile's textContent is still the printed
  // text: the iPad app mirrors outputs to the projector as textContent, and without them the projector's copy had no
  // quoted words left to make tiles of (Eric, 2026-11-18: "on the external projector it loses it")
  function tile(t, f, raw) {
    var shown = esc(t.replace(/\n/g, '\u21b5').replace(/\t/g, '\u2192')), m = raw && /^(b?['"])([\s\S]*)(['"])$/.exec(raw);
    if (m && m[2] === t) return '<span class="otk" data-f="' + f + '"><span class="oq">' + esc(m[1]) + '</span>' + shown + '<span class="oq">' + esc(m[3]) + '</span></span>';
    return '<span class="otk" data-f="' + f + '">' + shown + '</span>';
  }
  function auto(seg, fam, noTok) {
    if (tok && tok.map && !noTok) {   // tokens first: quoted strings and ID lists
      var TT = /((?:\bb)?(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"))|(\[\s*\d+(?:\s*,\s*\d+)*\s*,?\s*\])/g, o = '', last = 0, q;   // b'…': a bytes repr
      while ((q = TT.exec(seg))) {
        var piece = null;
        if (q[1] !== undefined) {
          var t = unq(q[1].replace(/^b/, '')), hit = Object.prototype.hasOwnProperty.call(tok.map, t) ? tok.map[t] : null;
          if (hit) piece = tile(t, hit[1], q[1]);
          else if (tok.ids !== false && /^0x[0-9a-fA-F]+$|^0b[01]+$/.test(t)) {   // hex(b) / bin(b) of an ID: coloured like the ID
            var v = parseInt(t.slice(2), t[1] === 'x' ? 16 : 2);
            if (v < tok.n && tok.byId[v]) piece = '<span class="otid" data-f="' + tok.byId[v] + '">' + esc(q[1]) + '</span>';
          }
        }
        else if (tok.ids !== false && !/(Size|shape)\($/.test(seg.slice(0, q.index))) {   // not torch.Size([64, 10])
          var nums = q[2].match(/\d+/g), ok = nums.length > 1 && nums.every(function (d) { return +d < tok.n && tok.byId[+d]; });
          if (ok) piece = q[2].replace(/\d+/g, function (d) { return '<span class="otid" data-f="' + tok.byId[+d] + '">' + d + '</span>'; }).replace(/[\[\],]/g, function (c) { return esc(c); });
        }
        if (piece === null) continue;
        o += auto(seg.slice(last, q.index), fam, true) + piece; last = q.index + q[0].length;
      }
      return o + auto(seg.slice(last), fam, true);
    }
    var TOK = /(-?\b\d+(?:\.\d*)?(?:[eE][-+]?\d+)?|-?\.\d+)|([A-Za-z_][\w.]*\w|[A-Za-z_])|([\s\S])/g, out = '', m;
    while ((m = TOK.exec(seg))) {
      var e = esc(m[0]);
      if (m[1] !== undefined) out += '<span class="' + (fam ? 'nu f-' + fam : nuCls) + '">' + e + '</span>';
      else if (m[2] !== undefined) { var c = name(m[0]); out += c ? '<span class="' + c + '">' + e + '</span>' : e; }
      else out += e;
    }
    return out;
  }
  function marked(seg, fam, plain) {   // pre-registered texts first, the rest coloured automatically (plain: just escaped)
    if (!seg) return '';
    for (var i = 0; i < rules.length; i++) {
      var k = seg.indexOf(rules[i].t);
      if (k >= 0) return marked(seg.slice(0, k), fam, plain) + '<mark class="' + rules[i].c + '">' + (plain ? esc(rules[i].t) : auto(rules[i].t, fam)) + '</mark>' + marked(seg.slice(k + rules[i].t.length), fam, plain);
    }
    return plain ? esc(seg) : auto(seg, fam);
  }
  var fam = null;
  return text.split('\n').map(function (line) {
    var lab = /^([A-Za-z_][^:\n]{0,48}?:)(?=\s|$)/.exec(line) || /^([A-Za-z_][\w.\[\]']*)(?=\s+(?:tensor|array|Parameter|[\[(]|-?\d))/.exec(line);
    if (!lab) { if (!/^\s/.test(line)) fam = null; return marked(line, fam); }   // a wrapped tensor's next lines keep the family
    fam = famOf(lab[1]);
    // a later label on the same line that names a family ("… loss: tensor(0.70)") colours what follows it (Eric, 2026-11-03)
    var rest = line.slice(lab[1].length), out = '<span class="olab' + (fam ? ' f-' + fam + (/^[A-Z]$/.test(lab[1]) ? ' cc csym ' + fam : '') : '') + '">' + marked(lab[1], fam, !!fam) + '</span>', MID = /(\s)([A-Za-z_][A-Za-z_ ]{0,30}:)(?=\s)/g, mm, from = 0, f2 = fam;
    while ((mm = MID.exec(rest))) {
      var mf = famOf(mm[2]); if (!mf) continue;
      var at = mm.index + mm[1].length;
      out += marked(rest.slice(from, at), f2) + '<span class="olab f-' + mf + '">' + marked(mm[2], mf, true) + '</span>';
      from = at + mm[2].length; f2 = mf;
    }
    fam = f2;
    return out + marked(rest.slice(from), f2);
  }).join('\n');
}
window.eaiOutHL = eaiOutHL;
// the token table an Output uses (tok="march" on the b-out, else book-meta outTok; "off" for none), for eaiOutHL.
// Self-contained like eaiOutHL: a published page has no Book and reads EAI_TOK / EAI_TOKDEF instead.
function eaiOutTok(out) {
  var v = out.getAttribute('tok');
  if (v === null) v = typeof EAI_TOKDEF !== 'undefined' ? EAI_TOKDEF : (window.Book && window.Book.meta ? window.Book.meta.outTok : null);
  if (!v || v === 'off') return null;
  var T = window.Book && window.Book.tokTable ? window.Book.tokTable(v) : (typeof EAI_TOK !== 'undefined' && EAI_TOK ? EAI_TOK[v] : null);
  if (!T) return null;
  return { map: T.map, byId: T.byId, n: T.n, ids: out.getAttribute('tokids') !== 'off' };
}
window.eaiOutTok = eaiOutTok;

// a framed page from the course site says how tall it is; make its frame that tall (once a page)
if (!window._eaiFit) {
  window._eaiFit = true;
  addEventListener('message', function (e) {
    var d = e.data; if (!d || d.type !== 'eai-embed-height' || !(d.height > 100)) return;
    [].forEach.call(document.querySelectorAll('b-embed iframe'), function (f) { if (f.contentWindow === e.source) f.style.height = Math.min(d.height, 2400) + 'px'; });
  });
}
// A figure with viz="address of a visualizer state" is a snapshot of that visualizer: the PDF and the editor show the
// picture; the web page lays the live visualizer (its figure mode: the canvas alone) over the picture once it has
// loaded and restored the state.
function eaiVizLink(u) { var m = /[?&]link=([^&#]+)/.exec(u || ''); return m ? decodeURIComponent(m[1]) : null; }
function eaiLiveFig(fig) {
  var u = fig.getAttribute('viz'); if (fig._viz || !u || !/^https?:\/\//.test(u)) return; fig._viz = 1; fig.classList.add('viz');
  var io = new IntersectionObserver(function (es) {
    if (!es.some(function (e) { return e.isIntersecting; })) return; io.disconnect();
    var f = document.createElement('iframe'); f.className = 'vizf'; f.title = fig.getAttribute('alt') || 'Interactive figure'; f.setAttribute('scrolling', 'no');
    f.src = u + (u.indexOf('?') < 0 ? '?' : '&') + 'embed=fig&theme=light';
    var a = document.createElement('a'); a.className = 'vizl'; a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Live \u00b7 open the full tool \u2197';
    addEventListener('message', function on(e) { if (e.source !== f.contentWindow || !e.data || e.data.type !== 'eai-ready') return; removeEventListener('message', on); fig.classList.add('viz-on'); });
    // the pieces of one visualizer laid out apart (link= in their addresses) follow each other: a change on one is
    // given to the rest (a visualizer sends no change for a state it was given, so none comes back)
    var link = eaiVizLink(u);
    if (link) addEventListener('message', function (e) {
      if (e.source !== f.contentWindow || !e.data || e.data.type !== 'eai-changed') return;
      [].forEach.call(document.querySelectorAll('b-fig[viz] > iframe.vizf'), function (g) {
        if (g !== f && g.contentWindow && eaiVizLink(g.parentNode.getAttribute('viz')) === link) g.contentWindow.postMessage({ type: 'eai-set-state', state: e.data.state }, '*');
      });
    });
    fig.appendChild(f); fig.appendChild(a);
  }, { rootMargin: '300px' }); io.observe(fig);
}

// ---------------------------------------------------------------- runnable code (web edition only)
// Every <b-code lang="python"> gets Run / Edit / Reset in the web page. The first Run loads Pyodide (CPython in WebAssembly)
// from the CDN, then whatever packages the code imports; files="url url" are fetched and written next to the code, so
// pd.read_csv("nd_football.csv") just works. Output replaces the printed output (the <b-out> right after the block).
// The PDF and the editor never see any of this: the bar is web-only and only the published page and the viewer start it.
// Self-contained on purpose: Book.snapshot() copies this function's source into the published page.
// Matrices: <b-matmul spec='{"vars":{"X":[[1,2],…]},"steps":[{"op":"mul","a":"X","b":"w","out":"ŷ"}],"colors":{"X":"blue"}}'>
// walks through the matrix arithmetic behind an equation, one step at a time. Steps: T (transpose), mul, add, inv (2×2),
// calc ({"op":"calc","lines":[["h₁","σ(10·50 − …)","σ(−15)","0"], …]}: one worked line per row, the cells joined by =,
// HTML allowed, the first cell is the name) and table (shows the table right after the block, which carries class
// mm-final: on screen that table only appears as this last step, printed it stands in for the walk-through; Eric 2026-10-28)
// and fig ({"op":"fig","src":"fig/forward-step-1.svg","alt":"…"}: a picture as the step, e.g. one forward pass drawn on
// the network diagram; Eric 2026-10-29). Book.snapshot inlines the pictures into the spec so published pages carry them.
// Tapping (or hovering) a cell of a product lights the row and column it comes from and writes the sum out in full.
// In a Math | Code pair it becomes a third face, "Matrices" (see eaiDual). Not printed.
function eaiMatmul() {
  var HEX = { blue: '#002B5B', gold: '#B8920F', purple: '#674EA7', green: '#38761D', red: '#CC0000', navy: '#002B5B' };
  function fmt(v) { if (Math.abs(v - Math.round(v)) < 1e-9) v = Math.round(v); else v = +v.toFixed(3); return (v < 0 ? '−' : '') + Math.abs(v); }
  function paren(v) { return v < 0 ? '(' + fmt(v) + ')' : fmt(v); }
  function T(m) { return m[0].map(function (_, j) { return m.map(function (r) { return r[j]; }); }); }
  function mul(a, b) { return a.map(function (r) { return b[0].map(function (_, j) { return r.reduce(function (s, x, k) { return s + x * b[k][j]; }, 0); }); }); }
  function add(a, b) { return a.map(function (r, i) { return r.map(function (x, j) { return x + b[i][j]; }); }); }
  function figSrc(s) { s = String(s || ''); return /^(data:|https?:|\/)/.test(s) ? s : ((window.Book && window.Book.base) || '') + s; }
  function inv(m) { var d = m[0][0] * m[1][1] - m[0][1] * m[1][0]; return [[m[1][1] / d, -m[0][1] / d], [-m[1][0] / d, m[0][0] / d]]; }
  function one(el) {
    var spec; try { spec = JSON.parse(el.getAttribute('spec') || '{}'); } catch (e) { el.innerHTML = '<div class="mm-err">Matrices: the spec isn\'t valid JSON (' + e.message + ')</div>'; return; }
    var V = {}, steps = spec.steps || [], colors = spec.colors || {}, err = '';
    Object.keys(spec.vars || {}).forEach(function (k) { V[k] = spec.vars[k]; });
    steps.forEach(function (st) {
      try {
        if (st.op === 'T') V[st.out] = T(V[st.a]);
        else if (st.op === 'mul') { if (V[st.a][0].length !== V[st.b].length) throw new Error(st.a + ' is ' + V[st.a].length + '×' + V[st.a][0].length + ' and ' + st.b + ' is ' + V[st.b].length + '×' + V[st.b][0].length); V[st.out] = mul(V[st.a], V[st.b]); }
        else if (st.op === 'add') V[st.out] = add(V[st.a], V[st.b]);
        else if (st.op === 'inv') V[st.out] = inv(V[st.a]);
      } catch (e) { err = err || ('step "' + (st.out || '?') + '": ' + (e.message || 'unknown matrix')); }
    });
    if (err) { el.innerHTML = '<div class="mm-err">Matrices: ' + err + '</div>'; return; }
    var col = function (name) { var c = colors[name] || colors[String(name).replace(/[ᵀ⁻¹()\s]/g, '')] || colors[String(name)[0]]; return HEX[c] || HEX.navy; };
    function mat(name, role) {
      var m = V[name], h = '<div class="mm-m" data-role="' + role + '"><div class="mm-grid" style="--c:' + col(name) + ';grid-template-columns:repeat(' + m[0].length + ',auto)">';
      m.forEach(function (r, i) { r.forEach(function (x, j) { h += '<span class="mm-c" data-i="' + i + '" data-j="' + j + '">' + fmt(x) + '</span>'; }); });
      return h + '</div><div class="mm-lab" style="color:' + col(name) + '">' + name + ' <small>' + m.length + '×' + m[0].length + '</small></div></div>';
    }
    var at = 0;
    function draw() {
      // ◀ ▶ together on the left, the title after them, the step counter on the right (Eric, 2026-10-28)
      var st = steps[at], h = '<div class="mm-bar"><span class="mm-n">Step ' + (at + 1) + ' of ' + steps.length + '</span><span class="mm-t">' + (st.title || '') + '</span><button type="button" data-g="-1"' + (at ? '' : ' disabled') + '>◀</button><button type="button" data-g="1"' + (at < steps.length - 1 ? '' : ' disabled') + '>▶</button></div><div class="mm-row">';
      if (st.op === 'T') h += mat(st.a, 'a') + '<span class="mm-op">→</span>' + mat(st.out, 'c');
      else if (st.op === 'mul') h += mat(st.a, 'a') + '<span class="mm-op">·</span>' + mat(st.b, 'b') + '<span class="mm-op">=</span>' + mat(st.out, 'c');
      else if (st.op === 'add') h += mat(st.a, 'a') + '<span class="mm-op">+</span>' + mat(st.b, 'b') + '<span class="mm-op">=</span>' + mat(st.out, 'c');
      else if (st.op === 'inv') h += mat(st.a, 'a') + '<span class="mm-op">→</span>' + mat(st.out, 'c');
      else if (st.op === 'calc') h += '<div class="mm-calc">' + (st.lines || []).map(function (l) { return '<div class="mm-line"><span class="mm-out">' + l[0] + '</span> = ' + l.slice(1).join(' = ') + '</div>'; }).join('') + '</div>';
      else if (st.op === 'fig') h += '<div class="mm-fig"><img src="' + figSrc(st.src) + '" alt="' + String(st.alt || '').replace(/"/g, '&quot;') + '"></div>';
      else if (st.op === 'table') { var t = el.nextElementSibling; h += t && t.tagName === 'TABLE' ? '<div class="mm-tbl"></div>' : '<div class="mm-err">Matrices: a table step needs the table right after this block</div>'; }
      h += '</div><div class="mm-say"></div>' + (st.note ? '<div class="mm-note">' + st.note + '</div>' : '');
      el.innerHTML = h;
      var box = el.querySelector('.mm-tbl');
      if (box) { var c = el.nextElementSibling.cloneNode(true); c.removeAttribute('data-b'); c.classList.remove('mm-final'); box.appendChild(c); }
      pick(0, 0);
    }
    function pick(i, j) {
      if (steps[at].op === 'calc' || steps[at].op === 'table' || steps[at].op === 'fig') return;
      var st = steps[at], A = V[st.a], B = V[st.b], C = V[st.out], say = el.querySelector('.mm-say');
      [].forEach.call(el.querySelectorAll('.mm-c'), function (c) { c.classList.remove('on', 'src'); });
      var cell = function (role, r, c) { return el.querySelector('[data-role="' + role + '"] .mm-c[data-i="' + r + '"][data-j="' + c + '"]'); };
      var mark = function (role, r, c) { var x = cell(role, r, c); if (x) x.classList.add('src'); };
      var on = cell('c', i, j); if (on) on.classList.add('on');
      var row = ' row ' + (i + 1) + ', column ' + (j + 1);
      if (st.op === 'mul') {
        var terms = [], k;
        for (k = 0; k < A[0].length; k++) { mark('a', i, k); mark('b', k, j); terms.push(paren(A[i][k]) + '·' + paren(B[k][j])); }
        say.innerHTML = '<b>' + st.out + '</b>' + row + ' = row ' + (i + 1) + ' of <b>' + st.a + '</b> · column ' + (j + 1) + ' of <b>' + st.b + '</b> = ' + terms.join(' + ') + ' = <b>' + fmt(C[i][j]) + '</b>';
      } else if (st.op === 'add') { mark('a', i, j); mark('b', i, j); say.innerHTML = '<b>' + st.out + '</b>' + row + ' = ' + paren(A[i][j]) + ' + ' + paren(B[i][j]) + ' = <b>' + fmt(C[i][j]) + '</b>'; }
      else if (st.op === 'T') { mark('a', j, i); say.innerHTML = '<b>' + st.out + '</b>' + row + ' is <b>' + st.a + '</b> row ' + (j + 1) + ', column ' + (i + 1) + ': rows become columns'; }
      else if (st.op === 'inv') {
        var a = A[0][0], b = A[0][1], c = A[1][0], d = A[1][1], det = a * d - b * c;
        [[0, 0], [0, 1], [1, 0], [1, 1]].forEach(function (p) { mark('a', p[0], p[1]); });
        say.innerHTML = 'For a 2×2, swap the diagonal, negate the other two and divide by the determinant: ' + paren(a) + '·' + paren(d) + ' − ' + paren(b) + '·' + paren(c) + ' = <b>' + fmt(det) + '</b>. So <b>' + st.out + '</b> = 1/' + fmt(det) + ' · [' + fmt(d) + ', ' + fmt(-b) + '; ' + fmt(-c) + ', ' + fmt(a) + ']' + row.replace(' row', ', and its row') + ' is <b>' + fmt(C[i][j]) + '</b>';
      }
    }
    el.onclick = function (e) {
      var g = e.target.getAttribute && e.target.getAttribute('data-g'); if (g) { at = Math.max(0, Math.min(steps.length - 1, at + +g)); draw(); return; }
      var c = e.target.closest && e.target.closest('[data-role="c"] .mm-c'); if (c) pick(+c.getAttribute('data-i'), +c.getAttribute('data-j'));
    };
    el.onpointerover = function (e) { var c = e.target.closest && e.target.closest('[data-role="c"] .mm-c'); if (c && e.pointerType === 'mouse') pick(+c.getAttribute('data-i'), +c.getAttribute('data-j')); };
    // the tallest it gets: every step, and in each step every cell of the result picked (the sum written out under the
    // matrices wraps to more lines for some cells than others)
    el._tallest = function () {
      var keep = at, h = 0; el.style.minHeight = ''; el.style.removeProperty('--mm-h');
      for (at = 0; at < steps.length; at++) {
        draw(); var C = V[steps[at].out] || [[0]];
        for (var i = 0; i < C.length; i++) for (var j = 0; j < C[0].length; j++) { pick(i, j); h = Math.max(h, el.offsetHeight); }
      }
      at = keep; draw(); return h;
    };
    // a block on its own keeps that height, so stepping through it (or hovering its cells) never moves the page under it
    // (Eric, 2026-10-28); inside a Math | Code pair eaiDual does the same for the whole pair. --mm-h is never saved.
    el._lockH = function (tries) {
      var p = el.parentElement; if (p && p.classList.contains('dual') && p.querySelector(':scope > b-eq')) return;   // a Math | Code pair: eaiDual locks it
      if (!el.offsetParent) { if ((tries || 0) < 20) setTimeout(function () { el._lockH((tries || 0) + 1); }, 500); return; }   // not laid out yet
      var h = el._tallest(); if (h) el.style.setProperty('--mm-h', h + 'px');
    };
    // pictures: lock the height again once they have all loaded (their size isn't known before)
    var figs = steps.filter(function (s) { return s.op === 'fig'; }), left = figs.length;
    figs.forEach(function (s) { var im = new Image(); im.onload = im.onerror = function () { if (--left === 0) el._lockH(); }; im.src = figSrc(s.src); });
    if (steps.length) { draw(); requestAnimationFrame(function () { el._lockH(); }); if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { el._lockH(); }); }
    else el.innerHTML = '<div class="mm-err">Matrices: no steps yet</div>';
  }
  window.eaiMatmulOne = one;
  var rz = 0; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { [].forEach.call(document.querySelectorAll('b-matmul'), function (el) { if (el._lockH) el._lockH(); }); }, 250); });
  [].forEach.call(document.querySelectorAll('b-matmul'), function (el) { if (!el._mm) { el._mm = 1; one(el); } });
}
// Math / Code: an equation followed by <b-code dual> (its code version) becomes one block with a Math | Code switch.
// The pair keeps the taller of its two heights so switching never moves anything else on the page (ink stays put).
// A navbar button flips every pair at once and is remembered in this browser. Print shows the equation only.
function eaiDual() {
  var KEY = 'eai-dual', pairs = [];
  if (typeof eaiMatmul === 'function') eaiMatmul();
  var get = function () { try { return localStorage.getItem(KEY) || 'math'; } catch (e) { return 'math'; } };
  var put = function (v) { try { localStorage.setItem(KEY, v); } catch (e) {} };
  // an equation and the faces after it: a code version (b-code[dual], plus its output) and/or a matrix walk-through
  [].forEach.call(document.querySelectorAll('b-eq'), function (eq) {
    var faces = [['math', [eq]]], n = eq.nextElementSibling, code = null, mat = null;
    while (n) {
      if (n.tagName === 'B-CODE' && n.hasAttribute('dual') && !code) { code = [n]; if (n.nextElementSibling && n.nextElementSibling.tagName === 'B-OUT') { n = n.nextElementSibling; code.push(n); } }
      else if (n.tagName === 'B-MATMUL' && n.hasAttribute('dual') && !mat) mat = [n];
      else break;
      n = n.nextElementSibling;
    }
    if (mat) faces.push(['mat', mat]); if (code) faces.push(['code', code]);
    if (faces.length < 2) return;
    var box = document.createElement('div'); box.className = 'dual'; box._faces = faces.map(function (f) { return f[0]; });
    var tabs = document.createElement('div'); tabs.className = 'dual-tabs'; tabs.setAttribute('role', 'tablist');
    tabs.innerHTML = faces.map(function (f) { return '<button type="button" data-m="' + f[0] + '" role="tab">' + { math: 'Math', mat: 'Matrices', code: 'Code' }[f[0]] + '</button>'; }).join('');
    eq.before(box); box.appendChild(tabs);
    faces.forEach(function (f) { f[1].forEach(function (el) { el.setAttribute('data-f', f[0]); box.appendChild(el); }); });
    tabs.addEventListener('click', function (e) { var m = e.target.getAttribute && e.target.getAttribute('data-m'); if (m) show(box, m); });
    pairs.push(box);
  });
  if (!pairs.length) return;
  function show(box, m) {
    if (box._faces.indexOf(m) < 0) m = 'math';
    box.setAttribute('data-face', m); box.classList.toggle('show-code', m === 'code');
    [].forEach.call(box.querySelectorAll('.dual-tabs button'), function (b) { var on = b.getAttribute('data-m') === m; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  }
  function fit() {   // reserve the tallest face (and the tallest step of a matrix walk-through)
    pairs.forEach(function (box) {
      var cur = box.getAttribute('data-face') || 'math', h = 0; box.style.minHeight = '';
      box.classList.add('measure');
      box._faces.forEach(function (f) { show(box, f); var mm = f === 'mat' && box.querySelector('b-matmul'); if (mm && mm._tallest) mm.style.minHeight = mm._tallest() + 'px'; h = Math.max(h, box.offsetHeight); });
      box.classList.remove('measure'); show(box, cur); box.style.minHeight = h + 'px';
    });
  }
  function all(m) { pairs.forEach(function (b) { show(b, m); }); put(m); btn.classList.toggle('on', m === 'code'); btn.querySelector('span').textContent = m === 'code' ? 'Code' : 'Math'; }
  var tools = document.querySelector('.navbar .tools'), btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'nb'; btn.id = 'dual-all'; btn.title = 'Show every equation as math or as code';
  btn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" d="M5 4L1.5 8 5 12M11 4l3.5 4-3.5 4"/></svg><span>Math</span>';
  btn.onclick = function () { all(btn.classList.contains('on') ? 'math' : 'code'); };
  if (tools) tools.insertBefore(btn, tools.firstChild);
  all(get()); fit();
  // links: hovering (or tapping) a linked code line shows the equation with its piece lit; hovering a lit piece of
  // the equation shows the code that computes it. Both are floating cards, so nothing on the page moves.
  pairs.forEach(function (box) {
    var eq = box.querySelector('b-eq'), img = eq && eq.querySelector('img, .eq-ml'), lines = box.querySelectorAll('b-code .ln[data-lk]');
    if (!img || !lines.length) return;
    // a typeset equation (2026-11-19): its \lk{name}{…} pieces are elements (class lk-name), boxes measured in place;
    // an old picture carries them in its metadata
    (img.tagName === 'IMG' ? fetch(img.src).then(function (r) { return r.text(); }) : Promise.resolve(null)).then(function (sv) {
      var L, W;
      var live = sv === null;
      function measure() {   // the pieces where they are now (the equation may have been hidden or resized since)
        L = {}; W = img.clientWidth || 1; var o = img.getBoundingClientRect();
        [].forEach.call(lines, function (ln) { (ln.getAttribute('data-lk') || '').split(' ').forEach(function (n) {
          if (!n || L[n]) return; var els = img.querySelectorAll('.lk-' + n.replace(/[^\w-]/g, ''));
          if (els.length) L[n] = [].map.call(els, function (e) { var r = e.getBoundingClientRect(); return [r.left - o.left, r.top - o.top, r.width, r.height]; });
        }); });
      }
      if (live) {
        measure();
        if (!Object.keys(L).length) [].forEach.call(lines, function (ln) { (ln.getAttribute('data-lk') || '').split(' ').forEach(function (n) { if (n && img.querySelector('.lk-' + n.replace(/[^\w-]/g, ''))) L[n] = []; }); });
      } else {
        var m = /<metadata id="eai-links">([\s\S]*?)<\/metadata>/.exec(sv), vb = /viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"/.exec(sv);
        if (!m || !vb) return;
        L = JSON.parse(m[1]); W = +vb[1];
      }
      var card = null;
      box.classList.add('linked');
      function names(el) { return (el.getAttribute('data-lk') || '').split(' ').filter(function (n) { return L[n]; }); }
      function lit(host, pic, ns) {   // gold boxes over the named pieces of an equation picture
        [].forEach.call(host.querySelectorAll('.lk-hl'), function (d) { d.remove(); });
        if (live) { var keep = img; img = pic; measure(); img = keep; }
        var k = pic.clientWidth / W, ox = pic.offsetLeft, oy = pic.offsetTop;
        ns.forEach(function (n) { (L[n] || []).forEach(function (r) {
          var d = document.createElement('div'); d.className = 'lk-hl';
          d.style.cssText = 'left:' + (ox + r[0] * k) + 'px;top:' + (oy + r[1] * k) + 'px;width:' + r[2] * k + 'px;height:' + r[3] * k + 'px';
          host.appendChild(d); }); });
      }
      function hide() { if (card) card.remove(); card = null; [].forEach.call(box.querySelectorAll('.lk-on'), function (l) { l.classList.remove('lk-on'); }); [].forEach.call(eq.querySelectorAll('.lk-hl'), function (d) { d.remove(); }); }
      function place(el) {   // a card just above el (or below it if there's no room above)
        var b = box.getBoundingClientRect(), r = el.getBoundingClientRect(), h = card.offsetHeight;
        var top = r.top - b.top - h - 6; if (r.top - h - 6 < 70) top = r.bottom - b.top + 6;
        card.style.top = top + 'px';
      }
      function fromLine(ln) {
        var ns = names(ln); if (!ns.length) return;
        hide(); ln.classList.add('lk-on');
        [].forEach.call(lines, function (o) { if (o !== ln && names(o).some(function (n) { return ns.indexOf(n) >= 0; })) o.classList.add('lk-on'); });
        card = document.createElement('div'); card.className = 'lk-card';
        var pic = live ? img.cloneNode(true) : document.createElement('img'); if (!live) { pic.src = img.src; pic.alt = img.alt; } card.appendChild(pic); box.appendChild(card);
        var go = function () { lit(card, pic, ns); place(ln); }; if (live || pic.complete) go(); else pic.onload = go;
      }
      function fromEq(e) {
        if (live && !eq._lk) measure();
        var r = img.getBoundingClientRect(), k = W / r.width, x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k, best = null, area = 1e9;
        Object.keys(L).forEach(function (n) { L[n].forEach(function (q) { if (x >= q[0] && x <= q[0] + q[2] && y >= q[1] && y <= q[1] + q[3] && q[2] * q[3] < area) { area = q[2] * q[3]; best = n; } }); });
        if (best === eq._lk) return; eq._lk = best; hide();
        if (!best) return;
        lit(eq, img, [best]);
        var ls = [].filter.call(lines, function (o) { return names(o).indexOf(best) >= 0; }); if (!ls.length) return;
        card = document.createElement('div'); card.className = 'lk-card code';
        ls.forEach(function (o) { var c = o.cloneNode(true); c.classList.remove('lk-on'); card.appendChild(c); });
        box.appendChild(card); var q = eq.getBoundingClientRect(), b = box.getBoundingClientRect(); card.style.top = (q.bottom - b.top + 6) + 'px';
      }
      [].forEach.call(lines, function (ln) {
        ln.addEventListener('pointerenter', function () { fromLine(ln); });
        ln.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') hide(); });
      });
      eq.addEventListener('pointermove', fromEq); eq.addEventListener('pointerdown', fromEq);
      eq.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') { eq._lk = null; hide(); } });
      document.addEventListener('pointerdown', function (e) { if (!box.contains(e.target)) { eq._lk = null; hide(); } });
      box.querySelector('.dual-tabs').addEventListener('click', hide);
    }).catch(function () {});
  });
  addEventListener('load', fit); addEventListener('resize', function () { clearTimeout(fit.t); fit.t = setTimeout(fit, 150); });
  // a Run or Edit inside a pair changes its height: re-measure that pair
  document.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('.dual'); if (b && !e.target.closest('.dual-tabs')) setTimeout(fit, 50); });
}
function eaiRunCode() {
  var PY = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';
  // PyTorch in the browser: our fork of torch-pyodide (github.com/wtheisen/torch-pyodide, branch ai2ai), numpy backend,
  // published to the site as one tarball. Loaded only when a block imports torch. window.EAI_TORCH_URL overrides it.
  var TORCH = window.EAI_TORCH_URL || 'https://ai.williamtheisen.com/static/py/torch-ai2ai-c0b2344.tar.gz';
  var boot = null, torchBoot = null;
  function torch(py) {
    if (torchBoot) return torchBoot;
    torchBoot = py.loadPackage('numpy').then(function () { return fetch(TORCH); })
      .then(function (r) { if (!r.ok) throw new Error('could not fetch PyTorch for the browser'); return r.arrayBuffer(); })
      .then(function (b) { py.unpackArchive(b, 'gztar'); });
    return torchBoot;
  }
  // Pure-Python packages Pyodide doesn't ship, installed from PyPI with micropip when a cell imports them (pinned, so
  // stored outputs stay the same). Gymnasium imports multiprocessing's semaphores at import time, which Pyodide
  // leaves out: a stand-in _multiprocessing lets it import (its vector envs that need processes can't run here anyway).
  var PIP = { gymnasium: 'gymnasium==1.4.0' }, pipBoot = {};
  var PIP_SHIM = "import sys, types\ntry:\n    import _multiprocessing\nexcept ImportError:\n    _m = types.ModuleType('_multiprocessing')\n    class SemLock:\n        SEM_VALUE_MAX = 2147483647\n    _m.SemLock = SemLock\n    _m.sem_unlink = lambda name: None\n    _m.flags = {}\n    sys.modules['_multiprocessing'] = _m\n";
  function pip(py, code) {
    return Promise.all(Object.keys(PIP).filter(function (m) { return new RegExp('^[ \\t]*(import[ \\t][^\\n#]*\\b' + m + '\\b|from[ \\t]+' + m + '\\b)', 'm').test(code); }).map(function (m) {
      if (!pipBoot[m]) {
        pipBoot[m] = py.loadPackage('micropip').then(function () { return py.runPythonAsync("import micropip\nawait micropip.install('" + PIP[m] + "')\n" + PIP_SHIM); });
        pipBoot[m].catch(function () { delete pipBoot[m]; });
      }
      return pipBoot[m];
    }));
  }
  function pyodide() {
    if (boot) return boot;
    boot = new Promise(function (ok, bad) {
      var s = document.createElement('script'); s.src = PY + 'pyodide.js';
      s.onload = function () { window.loadPyodide({ indexURL: PY }).then(function (py) { py.runPython("import os, warnings\nos.environ['MPLBACKEND'] = 'Agg'\nwarnings.filterwarnings('ignore', message='.*(non-interactive|non-GUI backend).*')\nwarnings.filterwarnings('ignore', category=FutureWarning, module='sklearn')"); ok(py); }, bad); }; s.onerror = function () { bad(new Error('could not load Python (offline?)')); };
      document.head.appendChild(s);
    });
    return boot;
  }
  // Presenting (the Lecture opened with ?lecture=1, the editor home's Lecture button): outputs are hidden, their space
  // kept, until the code is run live. No tap to show them (Eric, 2026-11-18: "I'll definitely do it by accident").
  // Also the iPad app's projector copy (lecture=show) and the answers link (lecture=answers, the iPad's crib, where
  // book.css draws them faint like the answers): the projector showed every stored output from the start (Eric,
  // 2026-11-18: "during lecture I don't want them visible unless I run a cell"). The page itself keeps them.
  if (/[?&]lecture=(1|show|answers)\b/.test(location.search) && !document.documentElement.classList.contains('present-out-on')) {
    document.documentElement.classList.add('present-out', 'present-out-on');
  }
  function source(block) { return [].map.call(block.querySelectorAll('.ln'), function (l) { return l.textContent.replace(/ /g, ' '); }).join('\n'); }
  // What runs before a block's own code: its hidden setup (setup="…", imports and data a slide leaves out), and, for a
  // block marked chain, the blocks it continues (the python blocks before it in this document, back to the first one
  // not marked chain, each with its own setup), so a function split across pages or a fit used on the next slide runs.
  function pyBlocks(bk) { return [].filter.call(bk.querySelectorAll('b-code[lang="python"]'), function (b) { var s = b.closest('section'); return !s || s.getClientRects().length > 0; }); }
  // A continuation (2026-11-11): a chained cell whose first line is indented is the rest of a class, function or
  // call shown on the slide before (Pyodide dedents code, so run alone it silently became something else: cnn's
  // ConvLayer lost its forward). It always runs with the cells it continues; the cell it continues says so on Run.
  function frag(b) { if (!b || !b.hasAttribute('chain')) return false; var l = source(b).split('\n').filter(function (x) { return x.trim(); })[0] || ''; return /^[ \t]/.test(l); }
  function continued(block) { var list = pyBlocks(block.closest('.book') || document), k = list.indexOf(block); return k >= 0 && frag(list[k + 1]); }
  function prelude(block) {
    var parts = [], b = block, list = null;
    for (;;) {
      if (b !== block) parts.unshift(source(b));
      if (b.getAttribute('setup')) parts.unshift(b.getAttribute('setup'));
      if (!b.hasAttribute('chain')) break;
      list = list || pyBlocks(block.closest('.book') || document);
      var k = list.indexOf(b); if (k < 1) break; b = list[k - 1];
    }
    return parts.join('\n');
  }
  // like a notebook: a last line that is an expression shows its value (not for plots: those come out as pictures)
  function shown(py, r) {
    if (r === undefined || r === null) return '';
    if (typeof r === 'string') return "'" + r.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
    if (typeof r === 'boolean') return r ? 'True' : 'False';
    if (typeof r !== 'object') return String(r);
    try { var B = py.pyimport('builtins'), mod = String(B.getattr(B.type(r), '__module__', '')); if (/^matplotlib/.test(mod)) return ''; return B.repr(r); } catch (e) { return ''; } finally { if (r.destroy) r.destroy(); }
  }
  // Colab-only cells (Book.colabOf in the viewer; colab="" baked in by the export): Open in Colab instead of Run
  var colabSet = window.Book && Book.colabCells && Book.root ? Book.colabCells() : null;
  function isColab(b) { return colabSet ? colabSet.has(b) : b.hasAttribute('colab') && b.getAttribute('colab') !== 'off'; }
  function colabBar(block) {
    if (block._run) return; block._run = true;
    var out = block.nextElementSibling && block.nextElementSibling.tagName === 'B-OUT' ? block.nextElementSibling : null;
    if (!out) { out = document.createElement('b-out'); out.className = 'run-new'; out.innerHTML = '<div class="label">Output</div><pre></pre>'; if (block.hasAttribute('data-view')) out.setAttribute('data-view', block.getAttribute('data-view')); block.after(out); }
    var bar = document.createElement('span'); bar.className = 'run-bar run-colab web-only';
    bar.innerHTML = '<span class="run-status"></span><span class="colab-tag" title="Needs a GPU, packages or a model the browser can\'t run">Colab only</span><button type="button" data-a="colab">Open in Colab ↗</button><button type="button" data-a="molab" hidden>Open in molab ↗</button>';
    out.querySelector('.label').appendChild(bar);
    var web = window.EAI_WEB || (window.Book && Book.meta && (Book.meta.web || (Book.chapter ? 'ai2ai/' + Book.chapter : ''))) || '';
    var sol = eaiColab.teacher(), status = bar.querySelector('.run-status');
    eaiColab(null, web, sol);   // the manifest, fetched ahead of the tap
    bar.querySelector('[data-a=colab]').title = sol ? 'The Solutions notebook in Colab, at this cell' : 'This chapter\'s notebook in Colab, at this cell';
    var mb = bar.querySelector('[data-a=molab]');   // the marimo copy (molab, GPU), once the site has one
    mb.title = sol ? 'The Solutions notebook in molab (marimo)' : 'This chapter\'s notebook in molab (marimo)';
    eaiColab(null, web, sol, null, true).then(function (u) { if (u) mb.hidden = false; });
    bar.addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('[data-a=colab],[data-a=molab]'); if (!btn) return;
      var w = window.open('about:blank', '_blank');
      eaiColab(block.getAttribute('data-b'), web, sol, w, btn.getAttribute('data-a') === 'molab').then(function (u) {
        status.textContent = u ? '' : (sol ? 'No notebook yet: Make notebook on the editor home' : 'The notebook isn\'t out yet');
        if (u && !w) location.href = u;   // no new window allowed (the iPad app): go there
      });
    });
  }
  [].forEach.call(document.querySelectorAll('b-code[lang="python"]:not([norun])'), function (block) {
    if (isColab(block)) return colabBar(block);
    // blanks: no Run in the Workbook; in the Lecture, Run once every blank is filled in (Book.fillBlank: the iPad app's
    // handwriting) or tapped open, and it runs the code as filled in, wrong answers too (Eric, 2026-11-13)
    var bk = block.closest('.book'), bv = bk && bk.getAttribute('data-view'); if (block.querySelector('u.fill') && bv && bv !== 'reading' && bv !== 'slides') return;
    if (block._run) return; block._run = true;
    var fills = bv === 'slides' ? [].slice.call(block.querySelectorAll('u.fill')) : [];
    var original = source(block), out = block.nextElementSibling && block.nextElementSibling.tagName === 'B-OUT' ? block.nextElementSibling : null;
    var printed = out ? out.querySelector('pre').textContent : '';
    // a plot saved with the Output (b-out figs=…, drawn by BOut.render, inlined in the published page) comes back on Reset
    var storedFigs = out && out.querySelector(':scope > .run-figs') ? out.querySelector(':scope > .run-figs').cloneNode(true) : null;
    // a block with no printed output gets a collapsed one (just the Run bar, over the code's bottom right corner), so
    // making code runnable never adds height to a page; it opens once the code has run
    if (!out) { out = document.createElement('b-out'); out.className = 'run-new'; out.innerHTML = '<div class="label">Output</div><pre></pre>'; if (block.hasAttribute('data-view')) out.setAttribute('data-view', block.getAttribute('data-view')); block.after(out); }
    var label = out.querySelector('.label'), bar = document.createElement('span'); bar.className = 'run-bar web-only';
    bar.innerHTML = '<span class="run-status"></span><button type="button" data-a="reset" hidden>Reset</button><button type="button" data-a="edit">Edit</button><button type="button" data-a="prior" title="Start Python over, run every code cell above this one in order, then this one" hidden>\u25b6\u25b6 Run prior</button><button type="button" data-a="run">\u25b6 Run</button>';
    label.appendChild(bar);
    var status = bar.querySelector('.run-status'), editor = null, view = null;
    if (fills.length) {
      // Run waits for the blanks (filled in, or tapped open), or for Edit (which shows them as written so far: ___ for
      // one not filled in, never its answer; Eric, 2026-11-13: to add code a student asks about)
      var ready = function () { bar.classList.toggle('run-wait', !editor && !fills.every(function (u) { return u.classList.contains('shown') || u.classList.contains('filled'); })); };
      block.addEventListener('eai-fill', ready); ready();
      block.addEventListener('eai-fill', function () { tell({ src: editor ? editor.value : original, edit: true }); });
    }
    function show(text, err, figs) {
      out._ran = true;   // this run's output, not the stored one (Book.renderOuts leaves it alone)
      out.classList.toggle('run-new', !printed && !storedFigs && !text && !(figs && figs.length));
      var pre = out.querySelector('pre'); if (!err && typeof eaiOutHL === 'function') pre.innerHTML = eaiOutHL(text, window.EAI_CC || (window.Book && window.Book.outColors ? window.Book.outColors() : null), out.getAttribute('hl'), typeof eaiOutTok === 'function' ? eaiOutTok(out) : null); else pre.textContent = text; pre.classList.toggle('run-err', !!err);
      var old = out.querySelector('.run-figs'); if (old) old.remove();
      if (figs && figs.length) { var d = document.createElement('div'); d.className = 'run-figs'; figs.forEach(function (b) { var im = document.createElement('img'); im.src = /^(data:|https?:|\/)/.test(b) ? b : 'data:image/png;base64,' + b; im.alt = 'Plot from the code above'; d.appendChild(im); }); out.appendChild(d); }
    }
    // matplotlib draws off screen (Agg); after a run every open figure is turned into a PNG and closed
    var FIGS = "import sys\n_figs = []\nif 'matplotlib.pyplot' in sys.modules:\n    import io, base64\n    import matplotlib.pyplot as _plt\n    for _n in _plt.get_fignums():\n        _b = io.BytesIO()\n        _plt.figure(_n).savefig(_b, format='png', dpi=120, bbox_inches='tight')\n        _figs.append(base64.b64encode(_b.getvalue()).decode())\n    _plt.close('all')\n_figs";
    function figures(py) { try { var r = py.runPython(FIGS), a = r.toJs(); r.destroy(); return a; } catch (e) { return []; } }
    // what happens to a cell (a run, its result, an edit, a reset) is announced as an 'eai-run' event, so the
    // instructor's lecture notes (ink.js) can keep it and publish it with the ink (Eric, 2026-11-10)
    // what the cell's blanks hold ({index: [text, colour]}) and its editor's colours: kept in the lecture notes with it
    function filled() { var f = {}, any = false; fills.forEach(function (u, i) { if (u.classList.contains('filled')) { f[i] = [u.textContent, window.eaiCodeColors ? eaiCodeColors.blankColor(u) : null]; any = true; } }); return any ? f : null; }
    function tell(d) {
      if (block._eaiApplying) return;   // notes being put back, not something done in class
      if (fills.length && !editor && d.src === source(block)) d.src = original;   // filled blanks are kept as fills, not as code
      if (!d.reset) { var f = filled(), mk = editor && window.eaiCodeColors && eaiCodeColors.get(editor); if (f) d.fills = f; if (mk) d.marks = mk; }
      d.original = original; d.printed = printed; d.stored = !!storedFigs; block.dispatchEvent(new CustomEvent('eai-run', { bubbles: true, detail: d })); }
    function edit(quiet) {
      if (editor) { if (view) reopen(); return; }
      editor = document.createElement('textarea'); editor.className = 'run-editor'; editor.spellcheck = false; editor.value = fills.length ? blanked() : source(block);
      // in the iPad app the Pencil writes code (its zoomed line), so the editor never brings up the on-screen keyboard
      var app = window.eaiNativeApp && window.eaiNativeApp.ink; if (app) editor.setAttribute('inputmode', 'none');
      editor.rows = editor.value.split('\n').length + 1; block.hidden = true; block.after(editor); bar.querySelector('[data-a="reset"]').hidden = false; if (!quiet && !app) editor.focus(); if (fills.length) ready();
      editor.addEventListener('eai-colors', function () { if (editor) tell({ src: editor.value, edit: true }); });
      editor.addEventListener('eai-shut', close);   // the iPad app's zoomed line is done
      var typed = null; editor.addEventListener('input', function () { clearTimeout(typed); typed = setTimeout(function () { if (editor) tell({ src: editor.value, edit: true }); }, 700); });
      editor.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.shiftKey || e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); } if (e.key === 'Tab') { e.preventDefault(); editor.setRangeText('    ', editor.selectionStart, editor.selectionEnd, 'end'); } });
    }
    // An edited cell out of editing (Eric, 2026-11-20: "tapping anywhere outside of the code text area should exit
    // edit mode and re-add all of the formatting"): the editor hides and the edited code shows as code again (a b-code
    // of it, with the colours written in it); a tap on it (or Edit) opens the editor again where it was tapped. A tap
    // outside the editor and its Run bar closes it; lecture notes and the projector show an edited cell closed.
    function close() {
      // not in the Book Editor itself (the page is saved from the DOM) nor where b-code isn't drawn (a published page)
      if (!editor || (window.Book && Book.mode === 'edit') || !window.customElements || !customElements.get('b-code')) return;
      var src = editor.value, lang = block.getAttribute('lang');
      // no data-b, no python lang, norun: not a cell to anything that looks for cells (keys, Run prior, Run bars)
      if (!view) { view = document.createElement('b-code'); view.className = 'run-view'; view.setAttribute('norun', ''); if (lang && !/^(python|py)$/i.test(lang)) view.setAttribute('lang', lang); view.setAttribute('data-src', src); editor.after(view); view.addEventListener('click', tapView); }
      else { view.setAttribute('data-src', src); view.render(); }   // drawn afresh: its colours painted once
      if (!view.firstElementChild) { view.remove(); view = null; return; }   // not drawn: stay open
      paintView();
      if (!editor.hidden) { editor.hidden = true; editor.dispatchEvent(new CustomEvent('eai-close', { bubbles: true })); }   // the iPad app closes its zoomed line
    }
    function reopen(at) {
      if (!view) return; view.remove(); view = null; editor.hidden = false;
      if (at != null) { editor.selectionStart = editor.selectionEnd = at; editor.dispatchEvent(new MouseEvent('click', { bubbles: true })); }   // the iPad app opens its zoomed line there
    }
    function tapView(e) {
      var ln = e.target.closest && e.target.closest('.ln'), lns = [].slice.call(view.querySelectorAll('.src > .ln')), k = Math.max(0, lns.indexOf(ln));
      var at = editor.value.split('\n').slice(0, k).reduce(function (s, l) { return s + l.length + 1; }, 0);
      reopen(at);
    }
    // the colours written in the editor (eaiCodeColors' marks, character ranges of its text) on the closed code
    function paintView() {
      var mk = window.eaiCodeColors && eaiCodeColors.get(editor); if (!mk) return;
      var lns = [].slice.call(view.querySelectorAll('.src > .ln')), starts = [], at = 0;
      editor.value.split('\n').forEach(function (l) { starts.push(at); at += l.length + 1; });
      mk.forEach(function (m) {
        var p = m[2].split(':'), cls = (p[0] === 't' ? 't-' : 'h-') + p[1];
        lns.forEach(function (ln, k) {
          var a = Math.max(m[0], starts[k]) - starts[k], b = Math.min(m[1], starts[k] + (editor.value.split('\n')[k] || '').length) - starts[k];
          if (b <= a) return;
          var w = document.createTreeWalker(ln, NodeFilter.SHOW_TEXT), n, pos = 0, todo = [];
          while ((n = w.nextNode())) { var L = n.data.length, x = Math.max(a - pos, 0), y = Math.min(b - pos, L); if (y > x) todo.push([n, x, y]); pos += L; }
          todo.forEach(function (t) { var n = t[0]; if (t[2] < n.data.length) n.splitText(t[2]); var mid = t[1] > 0 ? n.splitText(t[1]) : n, sp = document.createElement('span'); sp.className = cls; mid.before(sp); sp.appendChild(mid); });
        });
      });
    }
    document.addEventListener('click', function (e) {
      if (!editor || view || editor.hidden || !editor.isConnected) return;
      var t = e.target; if (!t || !t.closest || t === editor || bar.contains(t) || t.closest('.eai-cc')) return;
      close();
    }, true);
    // the cell's code with its blanks as they stand: what's written in them, ___ for one that isn't (or isn't shown)
    function blanked() {
      return [].map.call(block.querySelectorAll('.ln'), function (l) {
        var c = l.cloneNode(true); [].forEach.call(c.querySelectorAll('u.fill:not(.filled):not(.shown)'), function (u) { u.textContent = '___'; });
        return c.textContent.replace(/\u00a0/g, ' ');
      }).join('\n');
    }
    function reset(quiet) {
      if (view) { view.remove(); view = null; }
      if (editor) { editor.remove(); editor = null; } block.hidden = false; bar.querySelector('[data-a="reset"]').hidden = true; if (printed || out) show(printed);
      if (storedFigs) out.appendChild(storedFigs.cloneNode(true));
      out.classList.toggle('run-new', !printed && !storedFigs); out.classList.remove('shown'); status.textContent = ''; out._ran = false;
      if (fills.length) { var was = block._eaiApplying; block._eaiApplying = true; fills.forEach(function (u) { Book.fillBlank(u, null); }); block._eaiApplying = was; ready(); }
      if (!quiet) tell({ reset: true });
    }
    // lecture notes put back what was run in class: d = {src?, out?, err?, figs?, fills?, marks?} or null for the stored cell
    block._eaiLive = function (d) {
      block._eaiApplying = true;
      try {
        if (!d) { if (block._eaiShowing) { block._eaiShowing = false; reset(true); } return; }
        block._eaiShowing = true;
        if (d.src != null && d.src !== original) { var fresh = !editor, wasClosed = !!view; if (fresh) edit(true); if (editor.value !== d.src) { editor.value = d.src; editor.rows = d.src.split('\n').length + 1; } block._eaiCloseLive = fresh || wasClosed; }
        else if (editor) { if (view) { view.remove(); view = null; } editor.remove(); editor = null; block.hidden = false; bar.querySelector('[data-a="reset"]').hidden = true; }
        if (editor && window.eaiCodeColors) eaiCodeColors.set(editor, d.marks || null);
        if (editor && block._eaiCloseLive) close();   // shown as it was edited: closed, as code (an editor being written in stays open)
        fills.forEach(function (u, i) { var f = d.fills && d.fills[i]; Book.fillBlank(u, f ? f[0] : null, f ? f[1] : null); });
        if (d.out != null || (d.figs && d.figs.length)) { show(d.out || '', !!d.err, d.figs || []); out.classList.add('shown'); }
        status.textContent = d.out != null || d.src != null ? 'As run in lecture' : 'As written in lecture';
      } finally { block._eaiApplying = false; }
    };
    // g: a globals dict shared with the cells run before this one (Run prior); then the cell runs alone, without the
    // blocks it chains to (they have just run in g). Resolves true when the cell ran without an error.
    function run(g) {
      // like one notebook: every cell in a document shares one Python namespace (bk._eaiG). A chained cell whose
      // earlier cells haven't run yet in this namespace runs them first (its prelude); once they have, it runs alone.
      if (!editor && continued(block)) {   // half of a class or call: the next cell runs it whole
        status.textContent = 'Continues on the next slide: run it there'; tell({ src: original, out: printed, skipped: true });
        return Promise.resolve(true);
      }
      var chainNeeded = block.hasAttribute('chain') && (frag(block) || (!g && !(block._eaiPrevRan && block._eaiPrevRan())));
      var own = editor ? editor.value : fills.length ? source(block) : original, pre = chainNeeded ? prelude(block) : (block.getAttribute('setup') || ''), code = pre ? pre + '\n' + own : own, off = pre ? pre.split('\n').length : 0, lines = [], ok = false;
      status.textContent = boot ? 'Running…' : 'Loading Python (the first run takes a little while)…';
      bar.classList.add('busy');
      return pyodide().then(function (py) {
        window._eaiPy = py;
        status.textContent = 'Loading packages…';
        var files = (block.getAttribute('files') || '').split(/\s+/).filter(Boolean);
        return Promise.all(files.map(function (u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error('could not fetch ' + u); return r.arrayBuffer(); }).then(function (b) { py.FS.writeFile(u.split('/').pop().split('?')[0], new Uint8Array(b)); }); }))
          .then(function () { return /^[ \t]*(import[ \t][^\n#]*\btorch(vision)?\b|from[ \t]+torch(vision)?\b)/m.test(code) ? torch(py) : null; })   // also `import re, torch`
          .then(function () { return pip(py, code); })
          .then(function () { return py.loadPackagesFromImports(code); })
          .then(function () {
            status.textContent = 'Running…';
            py.setStdout({ batched: function (t) { lines.push(t); } }); py.setStderr({ batched: function (t) { lines.push(t); } });
            var home = bk || document; if (g) home._eaiG = g; else if (!home._eaiG) home._eaiG = py.globals.get('dict')();
            if (window.Book && Book.startShapes) Book.startShapes(py, block);
            return py.runPythonAsync(code, { globals: home._eaiG });
          })
          .then(function (r) { ok = true; block._eaiRan = (bk || document)._eaiG; if (window.Book && Book.readShapes) { var shp = Book.readShapes(py, (bk || document)._eaiG, block); if (shp) block.setAttribute('shapes', JSON.stringify(shp)); } var v = shown(py, r), f = figures(py); if (v) lines.push(v); if (!lines.length && !f.length && !printed && !storedFigs) { show(''); tell({ src: own, out: '', figs: [] }); status.innerHTML = '<span class="run-ok" title="Ran in your browser (no output)" style="color:#38761D;font-weight:700;font-size:10pt;line-height:1">\u2713</span>'; return; }   // nothing printed: keep the output closed, a green tick by Run
          var txt = lines.join('\n') || (f.length ? '' : '(no output)'); show(txt, false, f); out.classList.add('shown'); status.textContent = 'Ran in your browser'; tell({ src: own, out: txt, figs: f }); },
                function (e) { var m = String(e && e.message || e).trim().replace(/(File "<exec>", line )(\d+)/g, function (x, a, n) { return +n > off ? a + (n - off) : a + n + ' (setup)'; }).split('\n'), k = -1; m.forEach(function (l, i) { if (l.indexOf('File "<exec>"') >= 0 && k < 0) k = i; }); m = k >= 0 ? ['Traceback (most recent call last):'].concat(m.slice(k)) : m.slice(-4); var etxt = (lines.length ? lines.join('\n') + '\n' : '') + m.join('\n'), ef = figures(window._eaiPy); show(etxt, true, ef); out.classList.add('shown'); status.textContent = 'Error'; tell({ src: own, out: etxt, err: true, figs: ef }); });
      }, function (e) { status.textContent = String(e.message || e); })
        .then(function () { bar.classList.remove('busy'); return ok; });
    }
    // Run prior: every runnable python cell above this one in this document, in order, in one program (shared
    // variables, like running a notebook from the top), then this one. Stops at the first error.
    function runPrior() {
      var list = pyBlocks(bk || document), k = list.indexOf(block), before = list.slice(0, k < 0 ? 0 : k).filter(function (b) { return b._eaiRun; });
      if (bar.classList.contains('busy')) return;
      bar.classList.add('busy'); status.textContent = boot ? 'Running the cells above…' : 'Loading Python (the first run takes a little while)…';
      pyodide().then(function (py) {
        var home = bk || document, g = py.globals.get('dict')(), i = 0;   // restart: a fresh namespace for the whole document
        if (home._eaiG) { try { home._eaiG.destroy(); } catch (e) {} } home._eaiG = g;
        function next() {
          if (i < before.length) {
            var b = before[i++]; status.textContent = 'Running cell ' + i + ' of ' + (before.length + 1) + '…';
            return b._eaiRun(g).then(function (fine) { if (fine) return next(); status.textContent = 'Stopped: the cell above (' + i + ' of ' + (before.length + 1) + ') has an error'; b.scrollIntoView({ block: 'center' }); return false; });
          }
          bar.classList.remove('busy'); return run(g);
        }
        return next();
      }, function (e) { status.textContent = String(e.message || e); })
        .then(function () { bar.classList.remove('busy'); });
    }
    // has the cell this one chains to run in the current namespace? (then a chained Run needn't repeat it)
    block._eaiPrevRan = function () { var list = pyBlocks(bk || document), k = list.indexOf(block); if (k < 1) return false; var p = list[k - 1], G = (bk || document)._eaiG; return !!G && p._eaiRan === G; };
    block._eaiRun = run; block._eaiBar = bar;
    bar.addEventListener('click', function (e) { var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (a === 'run') run(); else if (a === 'prior') runPrior(); else if (a === 'edit') edit(); else if (a === 'reset') reset(); });
  });
  // Run prior only where some runnable cell comes before this one in its document
  var books = document.querySelectorAll('.book'); [].forEach.call(books.length ? books : [document], function (bk) {
    var seen = false;
    pyBlocks(bk).forEach(function (b) { if (!b._eaiBar) return; var p = b._eaiBar.querySelector('[data-a="prior"]'); if (p) p.hidden = !seen; seen = true; });
  });
  document.dispatchEvent(new Event('eai-run-ready'));   // lecture notes (ink.js) can now put their runs back
}

// Open in Colab: the chapter's notebook (made from the editor home's Make notebook, listed in <book>/notebooks.json on
// the site) opened from GitHub at this cell (the notebook's cell ids are the code blocks' data-b, #scrollTo=). The
// signed-in instructor gets the Solutions copy, everyone else the student copy (Eric, 2026-11-15). w: a window opened
// on the click (popup blockers), pointed at the notebook once the manifest is in. Resolves to the URL, or null.
// molab: the chapter's marimo copy in molab instead (the manifest's "marimo" list, tools/agent/molab.py; Eric
// 2026-12-04), opened at its top (molab has no link to a cell).
function eaiColab(bid, web, solutions, w, molab) {
  var SITE = 'https://ai.williamtheisen.com/', GH = 'https://colab.research.google.com/github/wtheisen/ai-landing-page/blob/main/';
  web = String(web || '').replace(/^\/+|\/+$/g, '');
  var cache = eaiColab.cache = eaiColab.cache || {}, book = web.split('/')[0];
  cache[book] = cache[book] || fetch(SITE + book + '/notebooks.json', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { cache[book] = null; return {}; });
  return cache[book].then(function (m) {
    var hit = null; Object.keys(m || {}).forEach(function (k) { var e = m[k]; if (e && e.web === web && e.files) hit = e; });
    var list = hit && (molab ? hit.marimo : hit.files) || [];
    var f = list.filter(function (x) { return x.role === (solutions ? 'solutions' : 'student'); })[0] || list[0];
    var url = !f ? null : molab ? f.url || 'https://molab.marimo.io/github/wtheisen/ai-landing-page/blob/main/' + f.path : GH + f.path + (bid ? '#scrollTo=' + bid : '');
    if (w) { if (url) w.location.href = url; else w.close(); }
    return url;
  });
}
eaiColab.teacher = function () { try { return !!JSON.parse(localStorage.getItem('eai-ink-token') || 'null'); } catch (e) { return false; } };

// A key term's mentions in prose, the rules in spec/terms/README.md (the same in craft.py and Panels.swift; the cases
// in spec/terms/cases.json hold all three to them). "u": a word character is any letter or digit, not ASCII only.
// spec:terms-begin
function eaiTermRE (t) {
  var esc = function (x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'); };
  var alts = t.split('|').map(function (a) { return a.trim(); }).filter(Boolean).map(function (a) {
    if (/y$/.test(a)) return esc(a.slice(0, -1)) + '(?:y|ies|ys)';
    return esc(a) + (/[A-Za-z]$/.test(a) ? '(?:s|es)?' : '');
  });
  if (!alts.length) return null;
  var exact = t.split('|').some(function (a) { return /[A-Z].*[A-Z]|^\s*[A-Z]{2,}|\d/.test(a); });
  var W = '[\\p{L}\\p{M}\\p{Nd}_-]';
  try { return new RegExp('(?<!' + W + ')(?:' + alts.join('|') + ')(?!' + W + ')', exact ? 'gu' : 'giu'); } catch (e) { return null; }
}
// spec:terms-end

// ---------------------------------------------------------------- key terms' definitions (2026-12-04, Eric's list #4)
// A tap (a click) on a mention of a defined key term (book-meta definitions {term: text}, "a|b" two spellings) shows a
// card under it with the term and its definition; the next tap anywhere takes it away. The term is found from the words
// under the tap (the caret there), coloured or not, as Bill's Editor finds it (BookCore Terms.swift, Panels termRE).
// A term this chapter doesn't define takes another chapter's of the same book (`others`: server.py book_terms, {term:
// {text, chapter, title, href}}), the card naming that chapter and linking to it.
// Self-contained (no Book.*): the published pages run it too.
function eaiTermsInstall (defs, root, others, cards) {
  // cards (2026-12-05, list #7: tools/agent/cards.py): {imports, cards: [{id, title, terms, calls}]}, each card's
  // HTML in the page already (div.card-defs > [data-card], Book.addCards): a term's or a library call's tap shows it
  defs = defs || {}; others = others || {}; cards = cards || { imports: {}, cards: [] };
  var cardOf = {};   // a term key ("a|b") -> its card
  (cards.cards || []).forEach(function (c) { if (c.terms && c.terms.length) cardOf[c.terms.join('|')] = c; });
  var keys = Object.keys(cardOf).concat(Object.keys(defs).filter(function (t) { return !(t in cardOf); }), Object.keys(others).filter(function (t) { return !(t in defs) && !(t in cardOf); }));
  if (!keys.length && !(cards.cards || []).length) return;
  var regs = keys.sort(function (a, b) { return b.length - a.length; }).map(function (t) { return [t, eaiTermRE(t)]; }).filter(function (x) { return x[1]; });
  // a call in code: the dotted name under the tap, through the chapter's imports (as cards.py names)
  function callCard(text, at) {
    var r = /(\.?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g, m;
    while ((m = r.exec(text))) {
      if (at < m.index || at > m.index + m[0].length) continue;
      var raw = m[0], prev = text.charAt(m.index - 1);
      if (/[\w]/.test(prev)) return null;
      var parts = raw.replace(/^\./, '').split('.'), full;
      if (raw.charAt(0) !== '.' && prev !== '.' && cards.imports[parts[0]]) full = [cards.imports[parts[0]]].concat(parts.slice(1)).join('.');
      else if (parts.length > 1 || raw.charAt(0) === '.' || prev === '.') full = '.' + parts[parts.length - 1];
      if (!full) return null;
      var hit = (cards.cards || []).filter(function (c) { return (c.calls || []).indexOf(full) >= 0; });
      return hit.length === 1 || (hit.length && full.charAt(0) !== '.') ? hit[0] : null;
    }
    return null;
  }
  var card = null;
  function close() { if (card) { card.remove(); card = null; } }
  function caret(x, y) {
    if (document.caretPositionFromPoint) { var c = document.caretPositionFromPoint(x, y); return c && { node: c.offsetNode, at: c.offset }; }
    if (document.caretRangeFromPoint) { var r = document.caretRangeFromPoint(x, y); return r && { node: r.startContainer, at: r.startOffset }; }
    return null;
  }
  function title(t) { t = t.split('|')[0].trim(); return t.charAt(0).toUpperCase() + t.slice(1); }
  function place(e) {
    document.body.appendChild(card);
    var bw = card.offsetWidth, x = Math.max(4, Math.min(e.pageX - bw / 2, document.documentElement.scrollWidth - bw - 4));
    card.style.left = x + 'px'; card.style.top = (e.pageY + 14) + 'px';
    e.stopPropagation();
  }
  function showCard(c, e) {
    var src = document.querySelector('.card-defs [data-card="' + c.id + '"]'); if (!src) return false;
    card = document.createElement('div');
    card.className = 'term-card card-shown web-only'; card.setAttribute('role', 'note'); card.setAttribute('aria-label', c.title);
    card.style.cssText = 'position:absolute;z-index:50;width:min(460px,calc(100vw - 16px));max-height:70vh;overflow:auto;padding:10px 14px;background:#fff;border:1.5px solid #DCB439;border-radius:8px;box-shadow:0 3px 10px rgba(0,0,0,.22);text-align:left';
    card.innerHTML = src.innerHTML;
    place(e);
    return true;
  }
  function textAt(block, c) {   // the block's text and the caret's offset in it
    var w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT), n, off = 0, at = -1, text = '';
    while ((n = w.nextNode())) { if (n === c.node) at = off + c.at; text += n.data; off += n.data.length; }
    return at < 0 ? null : { text: text, at: at };
  }
  (root || document).addEventListener('click', function (e) {
    var had = !!card; close();
    var t = e.target;
    if (!t.closest) return;
    var code = t.closest('b-code');
    if (code && (cards.cards || []).length) {   // a library call's card (a tap elsewhere in the cell does as before)
      var cc = caret(e.clientX, e.clientY); if (!cc || !cc.node || cc.node.nodeType !== 3 || !code.contains(cc.node)) return;
      var ct = textAt(code, cc); if (!ct) return;
      var hit = callCard(ct.text, ct.at);
      if (hit && showCard(hit, e)) e.preventDefault();
      return;
    }
    if (t.closest('a, button, summary, input, textarea, b-code, b-out, u.fill, [data-fill], .eqfill, .eq, svg, .navbar, [contenteditable="true"], .term-card')) return;
    var block = t.closest('p, li, td, th, h1, h2, h3, h4, figcaption, dd, dt'); if (!block) return;
    var c = caret(e.clientX, e.clientY); if (!c || !c.node || c.node.nodeType !== 3 || !block.contains(c.node)) return;
    var tx = textAt(block, c); if (!tx) return;
    var text = tx.text, at = tx.at;
    for (var i = 0; i < regs.length; i++) {
      var r = regs[i][1], m; r.lastIndex = 0;
      while ((m = r.exec(text))) {
        if (at >= m.index && at <= m.index + m[0].length && (at < m.index + m[0].length || at > m.index)) {
          var k = regs[i][0];
          if (cardOf[k] && showCard(cardOf[k], e)) return;
          card = document.createElement('div');
          card.className = 'term-card web-only';
          card.setAttribute('role', 'note');
          card.style.cssText = 'position:absolute;z-index:50;max-width:340px;padding:8px 12px;background:#FFFBEE;border:1px solid #DCB439;border-radius:8px;box-shadow:0 2px 8px rgba(0,0,0,.18);font:15px/1.35 -apple-system,Helvetica,Arial,sans-serif;color:#222;text-align:left';
          var o = k in defs ? null : others[k];
          if (!o && !(k in defs)) { card = null; return; }
          var h = document.createElement('b'); h.style.color = '#002B5B'; h.textContent = title(k);
          card.appendChild(h); card.appendChild(document.createElement('br')); card.appendChild(document.createTextNode(o ? o.text : defs[k]));
          if (o) {
            var from = document.createElement(o.href ? 'a' : 'i'); from.textContent = (o.chapter ? 'Chapter ' + o.chapter + ' · ' : '') + o.title;
            if (o.href) from.href = o.href;
            from.style.cssText = 'display:block;margin-top:4px;font-style:italic;font-size:13px;color:#666';
            card.appendChild(from);
          }
          place(e);
          return;
        }
        if (!m[0].length) r.lastIndex++;
      }
    }
  }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
  document.addEventListener('click', function (e) { if (card && !card.contains(e.target) && root && !root.contains(e.target)) close(); }, true);   // (a click off the chapter too)

  // A dotted line under what has a card (2026-12-05, list #7, as Bill's Editor draws it: BookCore TermTap.cardLines):
  // a carded call in code, a carded term's mention in a mark ({def}, {name}, {ex}…; not plain text or a heading), in
  // the words' own colour; never printed. A mouse resting on one shows its card; moving off takes it away.
  var cardRegs = regs.filter(function (x) { return cardOf[x[0]]; });
  if (!(cards.cards || []).length) return;
  if (!document.getElementById('has-card-style')) {
    var st = document.createElement('style'); st.id = 'has-card-style';
    st.textContent = '.has-card{text-decoration:underline dotted;text-decoration-thickness:.09em;text-underline-offset:.22em;cursor:pointer}@media print{.has-card{text-decoration:none}}html[data-exporting] .has-card{text-decoration:none}';
    document.head.appendChild(st);
  }
  function wrap(el, ranges) {   // each range of el's text in span.has-card (split across the text nodes it covers)
    if (!ranges.length) return;
    var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n, off = 0, nodes = [];
    while ((n = w.nextNode())) { nodes.push([n, off]); off += n.data.length; }
    nodes.reverse().forEach(function (x) {
      var node = x[0], start = x[1], end = start + node.data.length;
      ranges.slice().reverse().forEach(function (r) {
        var a = Math.max(r[0], start), b = Math.min(r[1], end);
        if (a >= b) return;
        var mid = node.splitText(a - start); mid.splitText(b - a);
        var sp = document.createElement('span'); sp.className = 'has-card';
        mid.parentNode.insertBefore(sp, mid); sp.appendChild(mid);
      });
    });
  }
  var MARKS = 'b.def, b.name, b.ex, b.take, b.warn, b.gray, b.purple, b.orange, span.card';   // (span.card: words linked to their card, not coloured)
  function lines(scope) {
    scope.querySelectorAll(MARKS).forEach(function (el) {
      if (el.dataset.cl || el.closest('h1, h2, h3, h4, h5, .term-card, .card-defs, .glossary, b-code, .has-card') || el.querySelector(MARKS)) return;
      el.dataset.cl = '1';
      var text = el.textContent, rs = [];
      cardRegs.forEach(function (x) {
        var r = x[1], m; r.lastIndex = 0;
        while ((m = r.exec(text))) {
          var a = m.index, b = a + m[0].length;
          if (b > a && !rs.some(function (q) { return a < q[1] && q[0] < b; })) rs.push([a, b]);
          if (!m[0].length) r.lastIndex++;
        }
      });
      wrap(el, rs.sort(function (p, q) { return p[0] - q[0]; }));
    });
    scope.querySelectorAll('b-code').forEach(function (el) {
      if (el.dataset.cl || el.closest('.term-card, .card-defs, .glossary')) return;
      el.dataset.cl = '1';
      var text = el.textContent, r = /(\.?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g, m, rs = [];
      while ((m = r.exec(text))) if (callCard(text, m.index + 1)) rs.push([m.index, m.index + m[0].length]);
      wrap(el, rs);
    });
  }
  var scope = root || document.body, busy = false, again = null;
  function run() { busy = true; try { lines(scope); } finally { busy = false; } }
  run();
  if (window.MutationObserver) new MutationObserver(function () {   // pages drawn again (a view switched, an edit)
    if (busy) return;
    clearTimeout(again); again = setTimeout(run, 120);
  }).observe(scope, { childList: true, subtree: true });
  var hover = null, hoverCard = null;
  scope.addEventListener('mouseover', function (e) {
    var el = e.target.closest && e.target.closest('.has-card'); if (!el || card) return;
    clearTimeout(hover);
    hover = setTimeout(function () {
      if (card) return;
      var r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window }));
      hoverCard = card;
    }, 450);
  });
  scope.addEventListener('mouseout', function (e) {
    var el = e.target.closest && e.target.closest('.has-card'); if (!el || (e.relatedTarget && el.contains(e.relatedTarget))) return;
    clearTimeout(hover);
    if (card && card === hoverCard && !(e.relatedTarget && card.contains(e.relatedTarget))) close();
    hoverCard = null;
  });
}

// What a published page does once it's loaded: o = {view, w (its page width in px, for the zoom), defs, others,
// cards (the key terms' cards: eaiTermsInstall), dir (its folder on the site: eaiInk)}.
function eaiPage(o) {
  var z = function () { var W = Math.min(window.innerWidth, document.documentElement.clientWidth || 1e9, screen.width || 1e9); document.documentElement.style.setProperty('--zoom', Math.min(1, (W - 32) / o.w)); };
  z(); addEventListener('resize', z);
  // the navbar's menus close on an outside tap or Escape
  document.addEventListener('click', function (e) { [].forEach.call(document.querySelectorAll('.navbar details[open]'), function (d) { if (!d.contains(e.target)) d.open = false; }); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') [].forEach.call(document.querySelectorAll('.navbar details[open]'), function (d) { d.open = false; }); });
  [].forEach.call(document.querySelectorAll('.navbar .toc a'), function (a) { a.addEventListener('click', function () { a.closest('details').open = false; }); });
  // tap a blank to see its answer: in the Lecture while presenting, and in the Workbook to practise (Eric, 2026-11-03)
  if (o.view === 'slides' || o.view === 'workbook') document.addEventListener('click', function (e) {
    var f = e.target.closest && e.target.closest('u.fill,[data-fill],.eqfill'); if (!f) return;
    var on = f.classList.toggle('shown'), d = f.id && f.closest('svg');
    if (d) [].forEach.call(d.querySelectorAll('[data-rt-fill]'), function (a) { if (a.getAttribute('data-rt-fill') === f.id) a.classList.toggle('shown', on); });
  });
  // framed pages load as they come near
  var fs = [].slice.call(document.querySelectorAll('iframe[data-frame]'));
  if (fs.length) { var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.src = e.target.getAttribute('data-frame'); io.unobserve(e.target); } }); }, { rootMargin: '600px' }); fs.forEach(function (f) { io.observe(f); }); }
  [].forEach.call(document.querySelectorAll('b-fig[viz]'), eaiLiveFig);
  if (o.defs || o.others || o.cards) eaiTermsInstall(o.defs || {}, null, o.others || {}, o.cards || { imports: {}, cards: [] });
  eaiRunCode();
  eaiDual();
  eaiInk({ dir: o.dir });
}
