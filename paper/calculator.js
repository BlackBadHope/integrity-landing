(function () {
  const GIB = 1024 ** 3;
  const KEYS = ['n','c0','delta','alpha','beta','rho','k','omega','rout','rretry','hbm','bw','wtok','mres','skv','lpriv','lbase','pin','rpd'];
  const $ = id => document.getElementById(id);
  const num = (id, min = 0) => {
    const v = parseFloat($(id).value);
    return Number.isFinite(v) ? Math.max(min, v) : min;
  };
  function sfCost(N, C0, d, a, b, r) {
    const e = r * a + (1 - r) * b;
    return b * (C0 + (N - 1) * d) + e * ((N - 1) * C0 + 0.5 * (N - 1) * (N - 2) * d);
  }
  function slCost(N, C0, d, K, w, ro, rr) {
    const csys = 4000, s0 = 2500, dig = 1000;
    return (1 + rr) * (K * (csys + s0) + w * N * d + ro * K * dig) + (C0 + s0 + K * dig);
  }
  function hbmDecode(hbmGiB, bwTB, wtokGB, mresGiB, skvB, L) {
    const kvPoolBytes = hbmGiB * GIB - wtokGB * 1e9 - mresGiB * GIB;
    if (skvB <= 0 || L <= 0) return { B: 0, toks: 0, kvGB: 0, poolGiB: kvPoolBytes / GIB };
    const kvReq = skvB * L;
    const B = kvPoolBytes > 0 ? Math.floor(kvPoolBytes / kvReq) : 0;
    if (B <= 0) return { B: 0, toks: 0, kvGB: kvReq / 1e9, poolGiB: kvPoolBytes / GIB };
    const bytesPerStep = wtokGB * 1e9 + B * kvReq;
    const toks = bytesPerStep > 0 ? (bwTB * 1e12 / bytesPerStep) * B : 0;
    return { B, toks, kvGB: kvReq / 1e9, poolGiB: kvPoolBytes / GIB };
  }
  function calc() {
    const N = num('n', 1), C0 = num('c0', 0), d = num('delta', 0);
    const a = Math.min(1, num('alpha', 0)), b = num('beta', 1), r = Math.min(1, num('rho', 0));
    const K = num('k', 1), w = num('omega', 1), ro = num('rout', 0), rr = num('rretry', 0);
    const e = r * a + (1 - r) * b;
    const sf = sfCost(N, C0, d, a, b, r), sl = slCost(N, C0, d, K, w, ro, rr);
    const csys = 4000, s0 = 2500, dig = 1000;
    const A = 0.5 * e * d;
    const Bq = e * (C0 - 1.5 * d) + (b - (1 + rr) * w) * d;
    const Cq = (b - e - 1) * C0 + (e - b) * d - s0 - K * dig - (1 + rr) * (K * (csys + s0) + ro * K * dig);
    const disc = Bq * Bq - 4 * A * Cq;
    let nsVal = null;
    if (A > 0) {
      if (disc <= 0) { nsVal = 1; }
      else {
        const np = (-Bq + Math.sqrt(disc)) / (2 * A);
        nsVal = np <= 1 ? 1 : Math.ceil(np);
      }
    } else if (Bq > 0) {
      nsVal = Math.max(1, Math.ceil(-Cq / Bq));
    } else if (Cq >= 0) {
      nsVal = 1;
    }
    const kc = (-(C0 - csys) + Math.sqrt((C0 - csys) ** 2 + 4 * dig * w * N * d)) / (2 * dig);
    const kLo = Math.max(1, Math.floor(kc));
    const kHi = Math.max(1, Math.ceil(kc));
    const pk = kk => Math.max(csys + s0 + (w * N * d) / kk, C0 + s0 + kk * dig);
    const ks = pk(kLo) <= pk(kHi) ? kLo : kHi;

    $('nstar').textContent = nsVal === null ? 'Never' : String(nsVal);
    $('nstar').className = 'v' + (nsVal === null ? ' warn' : '');
    const rat = sl > 0 ? sf / sl : 0;
    $('ratio').textContent = rat.toFixed(2) + 'x';
    $('ratio').className = 'v' + (rat < 1 ? ' warn' : '');
    $('kstar').textContent = ks + ' (' + (pk(ks) / 1000).toFixed(1) + 'k)';
    $('sfM').textContent = (sf / 1e6).toFixed(3) + 'M';
    $('slM').textContent = (sl / 1e6).toFixed(3) + 'M';
    $('eta').textContent = e.toFixed(4);

    const reg = $('regime');
    if (rat < 1 || (nsVal !== null && N < nsVal)) {
      reg.className = 'banner stay';
      reg.textContent = 'Short-Horizon / Coupled Regime (SF/SL < 1x or N < N*): Stay Stateful — matches Protocol A COUP inversion (0.879x).';
    } else {
      reg.className = 'banner ok';
      reg.textContent = 'Fan-Out Regime (N >= N*): Stateless KPN saves ' + rat.toFixed(2) + 'x effective input tokens and bounds peak context to ' + (pk(ks) / 1000).toFixed(1) + 'k.';
    }

    const cur = hbmDecode(num('hbm', 1), num('bw', 0.1), num('wtok', 1), num('mres', 0), num('skv', 1), num('lpriv', 1));
    const base = hbmDecode(num('hbm', 1), num('bw', 0.1), num('wtok', 1), num('mres', 0), num('skv', 1), num('lbase', 1));
    $('bmax').textContent = cur.B === 0 ? '0 (OOM)' : String(cur.B);
    $('bmax').className = 'v' + (cur.B === 0 ? ' warn' : '');
    $('toks').textContent = cur.toks.toFixed(1);
    $('basetoks').textContent = base.toks.toFixed(1);
    if (cur.B === 0) { $('collapse').textContent = 'OOM'; }
    else if (base.B === 0) { $('collapse').textContent = 'Base OOM'; }
    else { $('collapse').textContent = (base.toks / cur.toks).toFixed(2) + 'x'; }
    $('kvgb').textContent = cur.kvGB.toFixed(2);
    $('kvpool').textContent = cur.poolGiB <= 0 ? cur.poolGiB.toFixed(1) + ' (OOM)' : cur.poolGiB.toFixed(2);
    $('kvpool').className = 'v' + (cur.poolGiB <= 0 ? ' warn' : '');

    const pin = num('pin', 0), rpd = num('rpd', 1);
    const sfMo = (sf / 1e6) * pin * rpd * 30;
    const slMo = (sl / 1e6) * pin * rpd * 30;
    const saved = sfMo - slMo;
    $('moSf').textContent = '$' + sfMo.toFixed(0);
    $('moDelta').textContent = (saved >= 0 ? '-$' : '+$') + Math.abs(saved).toFixed(0) + '/mo';
    $('moDelta').className = 'v' + (saved < 0 ? ' warn' : '');
  }

  for (const id of KEYS) {
    $(id).addEventListener('input', calc);
  }
  document.querySelectorAll('button[data-cost]').forEach(btn => {
    btn.addEventListener('click', () => {
      const [a, b, r, ro, rr, nVal] = btn.getAttribute('data-cost').split(',');
      $('alpha').value = a; $('beta').value = b; $('rho').value = r;
      $('rout').value = ro; $('rretry').value = rr; $('n').value = nVal;
      calc();
    });
  });
  document.querySelectorAll('button[data-hw]').forEach(btn => {
    btn.addEventListener('click', () => {
      const [h, b, s, lp] = btn.getAttribute('data-hw').split(',');
      $('hbm').value = h; $('bw').value = b; $('skv').value = s; $('lpriv').value = lp;
      calc();
    });
  });
  $('copyBtn').addEventListener('click', () => {
    const q = KEYS.map(id => id + '=' + encodeURIComponent($(id).value)).join('&');
    const url = location.href.split('#')[0] + '#' + q;
    try { history.replaceState(null, '', '#' + q); } catch (_) {}
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => {
        $('copyBtn').textContent = 'Copied!';
        setTimeout(() => { $('copyBtn').textContent = 'Copy Config Link'; }, 1500);
      });
    }
  });
  if (location.hash && location.hash.length > 1) {
    for (const pair of location.hash.slice(1).split('&')) {
      const [k, v] = pair.split('=');
      if (k && v !== undefined && $(k)) $(k).value = decodeURIComponent(v);
    }
  }
  calc();
})();
