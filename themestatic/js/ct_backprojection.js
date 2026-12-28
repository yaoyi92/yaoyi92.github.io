/* Fan-beam CT: a scan of a synthetic phantom and its filtered back projection, computed live. */
(function () {
  'use strict';
  var root = document.querySelector('[data-ct-demo]');
  if (!root || !root.querySelector('canvas').getContext) return;
  var scan = root.querySelector('[data-ct-scan]'), reco = root.querySelector('[data-ct-reco]');
  var button = root.querySelector('[data-ct-toggle]'), label = root.querySelector('[data-ct-count]');
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Geometry in units of the field-of-view radius (1.0).
  var VIEWS = 360, BINS = 401, N = 256, R = 1.87, RD = 3.0;
  var GMAX = Math.asin(1 / R) * 1.02, DG = 2 * GMAX / (BINS - 1), DB = 2 * Math.PI / VIEWS;
  // Drawing size of the 480 x 480 panels.
  var S = 480, C = S / 2, F = 115, FR = 222;

  // Synthetic chest slice: x, y, half-width, half-height, tilt (degrees), added density.
  var E = [
    [0, 0, .90, .64, 0, .85], [0, 0, .85, .59, 0, .15],
    [-.42, .06, .30, .43, 8, -.78], [.44, .04, .28, .42, -8, -.78],
    [.10, .14, .23, .25, -30, .16], [0, -.40, .115, .10, 0, .75], [0, -.40, .045, .04, 0, -.55],
    [0, -.525, .035, .06, 0, .6], [-.15, -.46, .09, .028, 20, .5], [.15, -.46, .09, .028, -20, .5],
    [0, .555, .10, .025, 0, .6],
    [-.76, .16, .022, .11, -14, .6], [.76, .16, .022, .11, 14, .6],
    [-.77, -.12, .022, .11, 14, .6], [.77, -.12, .022, .11, -14, .6],
    [-.55, .475, .09, .022, 32, .6], [.55, .475, .09, .022, -32, .6],
    [-.52, -.485, .09, .022, -30, .6], [.52, -.485, .09, .022, 30, .6],
    [-.40, .20, .05, .05, 0, .75], [-.32, -.10, .022, .022, 0, .7], [.50, -.14, .028, .028, 0, .7], [-.52, -.12, .018, .018, 0, .7]
  ].map(function (e) {
    var t = e[4] * Math.PI / 180;
    return { x: e[0], y: e[1], a: e[2], b: e[3], c: Math.cos(t), s: Math.sin(t), v: e[5] };
  });

  function density(x, y) {
    var sum = 0;
    for (var i = 0; i < E.length; i++) {
      var e = E[i], dx = x - e.x, dy = y - e.y;
      var u = (dx * e.c + dy * e.s) / e.a, w = (dy * e.c - dx * e.s) / e.b;
      if (u * u + w * w <= 1) sum += e.v;
    }
    return sum;
  }

  // Exact line integral of the phantom along a ray.
  function ray(sx, sy, dx, dy) {
    var sum = 0;
    for (var i = 0; i < E.length; i++) {
      var e = E[i], px = sx - e.x, py = sy - e.y;
      var ox = (px * e.c + py * e.s) / e.a, oy = (py * e.c - px * e.s) / e.b;
      var qx = (dx * e.c + dy * e.s) / e.a, qy = (dy * e.c - dx * e.s) / e.b;
      var A = qx * qx + qy * qy, B = ox * qx + oy * qy, D = B * B - A * (ox * ox + oy * oy - 1);
      if (D > 0) sum += e.v * 2 * Math.sqrt(D) / A;
    }
    return sum;
  }

  // Ramp filter for an equiangular fan, lightly smoothed.
  var kernel = new Float32Array(2 * BINS - 1), smooth = new Float32Array(2 * BINS - 1), n, k;
  for (n = -(BINS - 1); n < BINS; n++) {
    var g = n * DG;
    kernel[n + BINS - 1] = n === 0 ? 1 / (8 * DG * DG) : (n % 2 ? -.5 / Math.pow(Math.PI * Math.sin(g), 2) : 0);
  }
  for (k = 0; k < kernel.length; k++) smooth[k] = .5 * kernel[k] + .25 * ((kernel[k - 1] || 0) + (kernel[k + 1] || 0));

  var raw = new Float32Array(BINS), filt = new Float32Array(BINS), weighted = new Float32Array(BINS);
  function measure(v) {
    var b = v * DB + Math.PI / 2, sx = R * Math.cos(b), sy = R * Math.sin(b), i, j, sum;
    for (i = 0; i < BINS; i++) {
      var ga = -GMAX + i * DG, t = b + Math.PI + ga;
      raw[i] = ray(sx, sy, Math.cos(t), Math.sin(t));
      weighted[i] = raw[i] * R * Math.cos(ga);
    }
    for (i = 0; i < BINS; i++) {
      for (sum = 0, j = 0; j < BINS; j++) sum += weighted[j] * smooth[i - j + BINS - 1];
      filt[i] = sum * DG;
    }
  }

  var sum = new Float32Array(N * N), last = new Float32Array(N * N), sample = new Float32Array(Math.ceil(N * N / 23));
  function backproject(v) {
    var b = v * DB + Math.PI / 2, cb = Math.cos(b), sb = Math.sin(b);
    for (var j = 0, p = 0; j < N; j++) {
      var y = 1 - (2 * j + 1) / N;
      for (var i = 0; i < N; i++, p++) {
        var x = (2 * i + 1) / N - 1;
        if (x * x + y * y > 1) continue;
        var along = R - (x * cb + y * sb), across = x * sb - y * cb;   // from the source to the pixel
        var f = (Math.atan2(across, along) + GMAX) / DG, m = f | 0;
        if (m < 0 || m >= BINS - 1) continue;
        var q = (filt[m] + (f - m) * (filt[m + 1] - filt[m])) / (along * along + across * across);
        last[p] = q; sum[p] += q * DB;
      }
    }
  }

  function buffer(w) { var c = document.createElement('canvas'); c.width = c.height = w; return c; }
  var recoBuf = buffer(N), recoCtx = recoBuf.getContext('2d'), recoImg = recoCtx.createImageData(N, N);
  var smearBuf = buffer(N), smearCtx = smearBuf.getContext('2d'), smearImg = smearCtx.createImageData(N, N);
  var phantom = buffer(N);
  (function () {
    var c = phantom.getContext('2d'), im = c.createImageData(N, N);
    for (var j = 0, p = 0; j < N; j++) for (var i = 0; i < N; i++, p++) {
      var x = (2 * i + 1) / N - 1, y = 1 - (2 * j + 1) / N, h = .5 / N;
      var d = (density(x - h, y - h) + density(x + h, y - h) + density(x - h, y + h) + density(x + h, y + h)) / 4;
      im.data[4 * p] = im.data[4 * p + 1] = im.data[4 * p + 2] = 255 * Math.min(1, d / 1.7);
      im.data[4 * p + 3] = x * x + y * y <= 1 ? 255 : 0;
    }
    c.putImageData(im, 0, 0);
  })();

  function paintBuffers(done) {
    var p, c = 0, d = recoImg.data, s = smearImg.data, scale = VIEWS / Math.max(done, 1);
    // The grey scale follows the data while the image forms, then settles on true density.
    for (p = 0; p < N * N; p += 23) { var x = 2 * (p % N) / N - 1, y = 2 * ((p / N) | 0) / N - 1; if (x * x + y * y < .98) sample[c++] = sum[p] * scale; }
    var sorted = sample.slice(0, c).sort(), t = Math.pow(done / VIEWS, 3);
    var lo = (1 - t) * sorted[(c * .03) | 0], hi = (1 - t) * sorted[(c * .985) | 0] + t * 1.7;
    var peak = 0;
    for (p = 0; p < BINS; p++) peak = Math.max(peak, Math.abs(filt[p]));
    peak = peak / (R * R) * .55 || 1;
    for (p = 0; p < N * N; p++) {
      d[4 * p] = d[4 * p + 1] = d[4 * p + 2] = done ? 255 * (sum[p] * scale - lo) / (hi - lo || 1) : 0;
      d[4 * p + 3] = 255;
      s[4 * p] = 255; s[4 * p + 1] = 150; s[4 * p + 2] = 70;
      s[4 * p + 3] = 235 * Math.min(1, Math.max(0, last[p] / peak));
    }
    recoCtx.putImageData(recoImg, 0, 0); smearCtx.putImageData(smearImg, 0, 0);
  }

  function setup(cv) {
    var r = Math.min(2, window.devicePixelRatio || 1);
    cv.width = cv.height = S * r;
    var c = cv.getContext('2d'); c.scale(r, r); c.imageSmoothingQuality = 'high'; c.lineJoin = c.lineCap = 'round';
    return c;
  }
  var a = setup(scan), z = setup(reco);
  function disc(c, r) { c.beginPath(); c.arc(C, C, r, 0, 7); }

  function draw(view, done, beam) {
    var b = view * DB + Math.PI / 2, sx = C + R * F * Math.cos(b), sy = C - R * F * Math.sin(b), i, t, r;
    // Left: source, beam, detector and the measured profile.
    a.clearRect(0, 0, S, S);
    a.strokeStyle = '#d7dfdf'; a.lineWidth = 1.5; a.setLineDash([3, 6]); disc(a, R * F); a.stroke(); a.setLineDash([]);
    a.fillStyle = '#000'; disc(a, F); a.fill();
    a.drawImage(phantom, C - F, C - F, 2 * F, 2 * F);
    function at(ga, rad) { t = b + Math.PI + ga; return [sx + rad * F * Math.cos(t), sy - rad * F * Math.sin(t)]; }
    if (beam > 0) {
      a.globalAlpha = beam;
      a.fillStyle = 'rgba(240,140,70,.20)'; a.beginPath(); a.moveTo(sx, sy);
      for (i = 0; i < BINS; i += 8) { r = at(-GMAX + i * DG, RD); a.lineTo(r[0], r[1]); }
      a.closePath(); a.fill();
      a.fillStyle = 'rgba(10,106,112,.22)'; a.strokeStyle = '#0a6a70'; a.lineWidth = 2;
      a.beginPath();
      for (i = 0; i < BINS; i += 2) { r = at(-GMAX + i * DG, RD + .06 + raw[i] * .2); a[i ? 'lineTo' : 'moveTo'](r[0], r[1]); }
      a.stroke();
      for (i = BINS - 1; i >= 0; i -= 8) { r = at(-GMAX + i * DG, RD + .06); a.lineTo(r[0], r[1]); }
      a.closePath(); a.fill();
      a.globalAlpha = 1;
    }
    a.strokeStyle = '#0a6a70'; a.lineWidth = 7; a.beginPath();
    for (i = 0; i < BINS; i += 8) { r = at(-GMAX + i * DG, RD); a[i ? 'lineTo' : 'moveTo'](r[0], r[1]); }
    a.stroke();
    a.fillStyle = '#b5541c'; a.strokeStyle = '#fff'; a.lineWidth = 3;
    a.beginPath(); a.arc(sx, sy, 11, 0, 7); a.fill(); a.stroke();

    // Right: the running sum, with the newest view in orange.
    z.clearRect(0, 0, S, S);
    z.save(); disc(z, FR); z.fillStyle = '#000'; z.fill(); z.clip();
    z.drawImage(recoBuf, C - FR, C - FR, 2 * FR, 2 * FR);
    if (beam > 0) { z.globalAlpha = beam * .85; z.drawImage(smearBuf, C - FR, C - FR, 2 * FR, 2 * FR); z.globalAlpha = 1; }
    z.restore();
    z.strokeStyle = '#d7dfdf'; z.lineWidth = 3; disc(z, FR + 5); z.stroke();
    if (done) { z.strokeStyle = '#b5541c'; z.beginPath(); z.arc(C, C, FR + 5, -Math.PI / 2, -Math.PI / 2 - done * DB, true); z.stroke(); }
    label.textContent = 'View ' + done + ' of ' + VIEWS;
  }

  var SWEEP = 16000, HOLD = 5000, clock = 0, done = 0, before = 0, playing = !still, visible = true, frame = 0;
  function reset() { sum.fill(0); last.fill(0); done = 0; }
  function advance(target) { while (done < target) { measure(done); backproject(done); done++; } }
  function render() {
    var u = Math.min(1, clock / SWEEP), target = Math.max(1, Math.round(VIEWS * (.3 * u + .7 * u * u)));   // slow start
    if (target < done) reset();
    if (target > done) { advance(target); paintBuffers(done); }
    draw(done - 1, done, clock <= SWEEP ? 1 : Math.max(0, 1 - (clock - SWEEP) / 500));
  }
  function tick(now) {
    frame = 0;
    clock += Math.min(60, now - (before || now)); before = now;
    if (clock > SWEEP + HOLD) clock = 0;
    render(); wake();
  }
  function wake() { if (playing && visible && !frame) frame = requestAnimationFrame(tick); }
  function show() { button.textContent = playing ? 'Pause' : 'Play'; }
  button.addEventListener('click', function () {
    playing = !playing; before = 0;
    if (playing && clock >= SWEEP) clock = 0;
    show(); wake();
  });
  if ('IntersectionObserver' in window) {
    visible = false;
    new IntersectionObserver(function (e) { visible = e[e.length - 1].isIntersecting; before = 0; wake(); }).observe(root);
  }
  root.querySelector('[data-ct-bar]').hidden = false;
  if (still) clock = SWEEP + 600;
  show(); render(); wake();
})();
