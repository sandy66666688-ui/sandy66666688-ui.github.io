/*
 * Homepage hero: a photon stream that follows the cursor. Two distinct
 * parts, deliberately rendered differently:
 *  - The head, right at the pointer: a soft glowing halo (a blurred radial
 *    gradient) with a small cluster of twinkling star-points orbiting it —
 *    this is the one place blur/shadow is used on purpose.
 *  - The tail: hard-edged pixel-snapped squares tracing the pointer's
 *    recent path, shrinking and fading in discrete steps as they age — no
 *    blur here, so the fade itself reads as pixelated rather than a smooth
 *    glow. Drawn first, then the glowing head on top of it.
 */
(function () {
  "use strict";

  var canvas = document.querySelector(".hero-photons");
  if (!canvas || !canvas.getContext) return;

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  var pageCursor = canvas.classList.contains("page-cursor-photons");
  var hero = pageCursor ? document.documentElement : canvas.closest(".studio-hero, .centered-hero");
  if (!hero) return;

  var ctx = canvas.getContext("2d");
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  var width = 0;
  var height = 0;

  var PIXEL = 7; // base side length of one tail block, in CSS px
  var MAX_AGE_MS = 1100; // how long a tail point lingers before it's fully gone
  var MIN_STEP = 4; // only add a new tail point once the pointer has moved at least this far
  var COLORS = ["#c9a0d6", "#dac2e2", "#e6cbe8"];

  var GLOW_RADIUS = 90; // a soft cloud, not a tight halo
  var GLOW_COLOR = "201,160,214"; // #c9a0d6 as r,g,b for use in rgba()
  var CORE_COLOR = "230,203,232"; // #e6cbe8
  var PARTICLE_COUNT = 22;

  function bounds() {
    return pageCursor ? { left: 0, top: 0, width: innerWidth, height: innerHeight } : hero.getBoundingClientRect();
  }

  function resize() {
    var rect = bounds();
    width = rect.width;
    height = rect.height;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function snap(v) {
    return Math.round(v / PIXEL) * PIXEL;
  }

  var points = []; // tail history: { x, y, t, color }
  var lastX = null;
  var lastY = null;
  var headX = null;
  var headY = null; // current pointer position, null when the pointer isn't over the hero
  var running = false;
  var rotation = 0;

  // Scattered through the whole cloud radius (not a ring around its edge),
  // each with its own slow drift and twinkle — reads as a loose starfield
  // caught inside the glow rather than a neat orbiting cluster.
  var particles = [];
  for (var s = 0; s < PARTICLE_COUNT; s++) {
    particles.push({
      angle: Math.random() * Math.PI * 2,
      dist: Math.pow(Math.random(), 0.6) * GLOW_RADIUS * 0.85, // bias toward the center, thin out near the edge
      driftSpeed: (Math.random() < 0.5 ? -1 : 1) * (0.002 + Math.random() * 0.004),
      phase: Math.random() * Math.PI * 2,
      twinkleSpeed: 0.02 + Math.random() * 0.04,
      size: 1.2 + Math.random() * 2
    });
  }

  function addTailPoint(x, y) {
    if (lastX !== null) {
      var dx = x - lastX;
      var dy = y - lastY;
      if (Math.sqrt(dx * dx + dy * dy) < MIN_STEP) return;
    }
    lastX = x;
    lastY = y;
    points.push({ x: x, y: y, t: performance.now(), color: COLORS[(Math.random() * COLORS.length) | 0] });
  }

  function setHead(x, y) {
    if (x < 0 || y < 0 || x > width || y > height) {
      headX = headY = lastX = lastY = null;
      return;
    }
    headX = x;
    headY = y;
    addTailPoint(x, y);
    ensureLoop();
  }

  function onMouseMove(event) {
    var rect = bounds();
    setHead(event.clientX - rect.left, event.clientY - rect.top);
  }
  function onTouchMove(event) {
    if (!event.touches || !event.touches[0]) return;
    var rect = bounds();
    setHead(event.touches[0].clientX - rect.left, event.touches[0].clientY - rect.top);
  }
  function onLeave() {
    headX = headY = lastX = lastY = null;
  }

  function drawTail(now) {
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      var fresh = 1 - (now - p.t) / MAX_AGE_MS;
      ctx.globalAlpha = fresh * fresh;
      var size = PIXEL * (0.4 + fresh * 0.9);
      ctx.fillStyle = p.color;
      ctx.fillRect(snap(p.x - size / 2), snap(p.y - size / 2), size, size);
    }
    ctx.globalAlpha = 1;
  }

  function drawHead(now) {
    if (headX === null) return;

    // The glow shrinks — outer cloud, core and particle field together — as
    // the cursor nears an edge of the hero, so it always renders as a whole
    // circle instead of being cut off by the canvas bounds there. radius is
    // capped at the distance to the nearest edge, which guarantees that;
    // the cursor dot itself stays full-size and exactly under the pointer.
    var edgeDist = Math.min(headX, width - headX, headY, height - headY);
    var radius = Math.max(1, Math.min(GLOW_RADIUS, edgeDist));
    var radiusScale = radius / GLOW_RADIUS;

    // Outer cloud: wide and soft.
    var outer = ctx.createRadialGradient(headX, headY, 0, headX, headY, radius);
    outer.addColorStop(0, "rgba(" + GLOW_COLOR + ",0.32)");
    outer.addColorStop(0.55, "rgba(" + GLOW_COLOR + ",0.16)");
    outer.addColorStop(1, "rgba(" + GLOW_COLOR + ",0)");
    ctx.fillStyle = outer;
    ctx.beginPath();
    ctx.arc(headX, headY, radius, 0, Math.PI * 2);
    ctx.fill();

    // Inner core: brighter, tighter — gives the cloud a lit center instead
    // of a flat wash of color.
    var innerRadius = radius * 0.4;
    var inner = ctx.createRadialGradient(headX, headY, 0, headX, headY, innerRadius);
    inner.addColorStop(0, "rgba(" + CORE_COLOR + ",0.5)");
    inner.addColorStop(1, "rgba(" + CORE_COLOR + ",0)");
    ctx.fillStyle = inner;
    ctx.beginPath();
    ctx.arc(headX, headY, innerRadius, 0, Math.PI * 2);
    ctx.fill();

    rotation += 1;
    ctx.shadowColor = "rgba(230,203,232,0.9)";
    ctx.shadowBlur = 5;
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      var angle = p.angle + rotation * p.driftSpeed;
      var pDist = p.dist * radiusScale;
      var px = headX + Math.cos(angle) * pDist;
      var py = headY + Math.sin(angle) * pDist;
      var twinkle = 0.5 + 0.5 * Math.sin(now * 0.001 * (p.twinkleSpeed * 10) + p.phase);
      var size = p.size * (0.5 + twinkle * 0.7);
      ctx.globalAlpha = (0.25 + twinkle * 0.6) * (1 - pDist / (radius * 0.9));
      ctx.fillStyle = i % 3 === 0 ? "#ffffff" : "#e6cbe8";
      ctx.fillRect(px - size / 2, py - size / 2, size, size);
    }
    ctx.shadowBlur = 0;

    ctx.globalAlpha = 0.95;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(headX, headY, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function tick() {
    var now = performance.now();
    while (points.length && now - points[0].t > MAX_AGE_MS) points.shift();

    ctx.clearRect(0, 0, width, height);
    drawTail(now);
    drawHead(now);

    if (points.length || headX !== null) {
      requestAnimationFrame(tick);
    } else {
      running = false;
    }
  }

  function ensureLoop() {
    if (running) return;
    running = true;
    requestAnimationFrame(tick);
  }

  resize();
  window.addEventListener("resize", resize);
  if (pageCursor) {
    document.addEventListener("pointermove", function (event) {
      if (event.pointerType === "mouse") onMouseMove(event);
    }, { passive: true });
    document.addEventListener("pointerleave", onLeave);
    window.addEventListener("blur", onLeave);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) onLeave();
    });
  } else {
    hero.addEventListener("mousemove", onMouseMove);
    hero.addEventListener("mouseleave", onLeave);
    hero.addEventListener("touchmove", onTouchMove, { passive: true });
  }
})();
