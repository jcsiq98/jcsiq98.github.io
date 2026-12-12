/* Sierra de Juárez + Faro — procedural pixelated 3D ridge & lighthouse sweep.
 * Pure 2D Canvas, zero external dependencies, respects Save power & reduced motion.
 */
(function () {
  const LITE_KEY = "jcsiq98_save_power";
  const prefersReduced =
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let isLite = (() => {
    try {
      const saved = localStorage.getItem(LITE_KEY);
      if (saved === "1") return true;
      if (saved === "0") return false;
    } catch (_) {}
    return prefersReduced;
  })();

  const html = document.documentElement;
  const powerBtn = document.querySelector("[data-power-toggle]");

  function applyLite(next) {
    isLite = Boolean(next);
    html.classList.toggle("lite", isLite);
    if (powerBtn) {
      powerBtn.setAttribute("aria-pressed", isLite ? "true" : "false");
    }
    try {
      localStorage.setItem(LITE_KEY, isLite ? "1" : "0");
    } catch (_) {}
    if (sceneController) sceneController.onPowerChange(isLite);
  }

  // Deterministic PRNG (Mulberry32)
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Smooth 2D value noise for desert mountain ridges
  function createNoise(seed) {
    const rand = mulberry32(seed);
    const perm = new Uint8Array(512);
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) base[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = base[i];
      base[i] = base[j];
      base[j] = tmp;
    }
    for (let i = 0; i < 512; i++) perm[i] = base[i & 255];

    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const lerp = (a, b, t) => a + (b - a) * t;

    function val(x, y) {
      const xi = Math.floor(x) & 255;
      const yi = Math.floor(y) & 255;
      const xf = x - Math.floor(x);
      const yf = y - Math.floor(y);
      const u = fade(xf);
      const v = fade(yf);
      const aa = perm[perm[xi] + yi] / 255;
      const ab = perm[perm[xi] + yi + 1] / 255;
      const ba = perm[perm[xi + 1] + yi] / 255;
      const bb = perm[perm[xi + 1] + yi + 1] / 255;
      return lerp(lerp(aa, ba, u), lerp(ab, bb, u), v);
    }

    return function ridged(x, y) {
      let sum = 0;
      let amp = 0.58;
      let freq = 1;
      for (let o = 0; o < 4; o++) {
        const n = 1 - Math.abs(val(x * freq, y * freq) * 2 - 1);
        sum += n * n * amp;
        freq *= 2.05;
        amp *= 0.48;
      }
      return sum;
    };
  }

  // Subtle static film grain canvas
  function paintGrain(canvas) {
    if (!canvas) return;
    const w = 180;
    const h = 100;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(w, h);
    const rand = mulberry32(90210);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.floor(rand() * 255);
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 28;
    }
    ctx.putImageData(img, 0, 0);
  }

  // Pixelated footer horizon
  function paintFooterHorizon(canvas) {
    if (!canvas) return;
    const w = 240;
    const h = 38;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, w, h);
    const rand = mulberry32(4051998);

    // Subtle warm desert horizon dust dots rising from the bottom
    for (let y = 0; y < h; y++) {
      const t = y / (h - 1);
      const density = Math.pow(t, 2.3) * 0.48;
      for (let x = 0; x < w; x++) {
        const r = rand();
        if (r < density) {
          const warm = rand() < 0.32 * t;
          const alpha = (0.08 + t * 0.34) * (0.5 + rand() * 0.5);
          ctx.fillStyle = warm
            ? `rgba(224, 164, 88, ${alpha.toFixed(2)})`
            : `rgba(166, 169, 178, ${(alpha * 0.55).toFixed(2)})`;
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }
  }

  // Interactive 3D voxel Sierra de Juárez + Faro
  function initHero() {
    const hero = document.querySelector("[data-sierra-hero]");
    if (!hero) return null;
    const canvas = hero.querySelector("canvas.scene");
    const grain = hero.querySelector("canvas.grain");
    if (!canvas) return null;

    paintGrain(grain);

    const GRID = 52;
    const HALF = (GRID - 1) / 2;
    let seed = Number(hero.dataset.seed) || 199807;
    let yaw = -0.58;
    let targetYaw = yaw;
    let zoom = 1.0;
    let targetZoom = 1.0;
    let beaconAngle = -0.35;
    let rafId = null;
    let lastTs = 0;

    let cells = [];
    let peak = { gx: 0, gz: 0, h: 0 };
    let stars = [];

    function buildWorld(nextSeed) {
      seed = nextSeed;
      const noise = createNoise(seed);
      const rand = mulberry32(seed ^ 0x51a7);
      cells = [];
      peak = { gx: 0, gz: 0, h: 0 };

      for (let iz = 0; iz < GRID; iz++) {
        for (let ix = 0; ix < GRID; ix++) {
          const gx = ix - HALF;
          const gz = iz - HALF;
          const nx = gx / HALF;
          const nz = gz / HALF;
          const dist = Math.hypot(nx * 0.92, nz * 1.12);

          // Sculpt an iconic Sierra de Juárez desert mountain ridge with flanking mesas
          const spine = Math.exp(-Math.pow((nx * 0.42 + nz * 0.88) * 1.55, 2));
          const secondary = 0.55 * Math.exp(-Math.pow(((nx - 0.35) * 0.85 - nz * 0.45) * 1.8, 2));
          const falloff = Math.max(0, 1 - Math.pow(dist, 2.0));
          const n = noise(ix * 0.088 + 4.1, iz * 0.088 + 7.3);
          const detail = noise(ix * 0.21 + 12.7, iz * 0.21 + 3.4);

          let rawH = (n * 0.7 + detail * 0.3) * (0.28 + 0.82 * Math.max(spine, secondary)) * falloff;
          // Stepped desert limestone/basalt strata
          const steps = 18;
          const h = Math.round(rawH * steps) / steps;
          if (h < 0.05) continue;

          const scrub = h > 0.11 && h < 0.44 && rand() < 0.06;
          const cell = { gx, gz, h, scrub, shadeSeed: rand() };
          cells.push(cell);

          if (h > peak.h && Math.abs(nx) < 0.38 && Math.abs(nz) < 0.38) {
            peak = { gx, gz, h };
          }
        }
      }

      // Crisp desert night sky stars
      stars = [];
      for (let i = 0; i < 150; i++) {
        stars.push({
          x: rand(),
          y: rand() * 0.64,
          bright: 0.28 + rand() * 0.72,
          warm: rand() < 0.24,
          phase: rand() * Math.PI * 2,
        });
      }
    }

    let cw = 420;
    let ch = 220;
    const ctx = canvas.getContext("2d", { alpha: false });

    function resize() {
      const rect = hero.getBoundingClientRect();
      const pixelScale = rect.width < 600 ? 2.2 : 2.4;
      cw = Math.max(220, Math.round(rect.width / pixelScale));
      ch = Math.max(125, Math.round(rect.height / pixelScale));
      canvas.width = cw;
      canvas.height = ch;
    }

    function render(timeSec) {
      // Clear desert night sky gradient with subtle horizon dusk
      const sky = ctx.createLinearGradient(0, 0, 0, ch);
      sky.addColorStop(0, "#090a0d");
      sky.addColorStop(0.42, "#11131a");
      sky.addColorStop(0.72, "#1b1c22");
      sky.addColorStop(0.88, "#221e1b");
      sky.addColorStop(1, "#111214");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, cw, ch);

      // Subtle warm desert horizon glow behind the ridge silhouette
      const glow = ctx.createRadialGradient(
        cw * 0.62,
        ch * 0.64,
        8,
        cw * 0.62,
        ch * 0.66,
        cw * 0.52
      );
      glow.addColorStop(0, "rgba(224, 164, 88, 0.16)");
      glow.addColorStop(0.45, "rgba(138, 102, 64, 0.08)");
      glow.addColorStop(1, "rgba(17, 18, 20, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, cw, ch);

      // Stars
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        const twinkle = isLite ? 1 : 0.76 + 0.24 * Math.sin(timeSec * 1.15 + s.phase);
        const a = s.bright * twinkle;
        ctx.fillStyle = s.warm
          ? `rgba(245, 204, 144, ${a.toFixed(2)})`
          : `rgba(226, 230, 240, ${(a * 0.88).toFixed(2)})`;
        ctx.fillRect(Math.floor(s.x * cw), Math.floor(s.y * ch), 1, 1);
      }

      // Projection params: keep ridge framed cleanly in lower-right 58% so summit + Faro stand in open sky
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const isCompact = hero.classList.contains("hero-compact");
      const baseScale = Math.min(cw * 0.0155, ch * 0.029) * zoom;
      const cx = cw * 0.60;
      const cy = ch * (isCompact ? 0.84 : 0.77);
      const elevScale = baseScale * (isCompact ? 9.5 : 11.2);
      const colW = Math.max(2, Math.ceil(baseScale * 1.45));

      // Project & depth-sort terrain columns back-to-front
      const projected = new Array(cells.length);
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const rx = c.gx * cosY - c.gz * sinY;
        const rz = c.gx * sinY + c.gz * cosY;
        projected[i] = { c, rx, rz };
      }
      projected.sort((a, b) => a.rz - b.rz);

      const bx = Math.cos(beaconAngle);
      const bz = Math.sin(beaconAngle);

      // Draw voxel columns
      for (let i = 0; i < projected.length; i++) {
        const { c, rx, rz } = projected[i];
        const sx = Math.round(cx + rx * baseScale * 1.08);
        const syBase = Math.round(cy + rz * baseScale * 0.42);
        const colH = Math.max(2, Math.round(c.h * elevScale));
        const syTop = syBase - colH;

        if (sx < -colW || sx > cw + colW || syTop > ch + 4) continue;

        // Calculate lighthouse beam illumination on this terrain cell
        const dx = c.gx - peak.gx;
        const dz = c.gz - peak.gz;
        const dLen = Math.hypot(dx, dz) || 1;
        const align = (dx * bx + dz * bz) / dLen;
        let beamHit = 0;
        if (align > 0.68 && dLen < 24) {
          beamHit = Math.pow((align - 0.68) / 0.32, 2) * Math.max(0, 1 - dLen / 25);
        }

        // Depth fog factor + directional moonlight from upper-right
        const depthT = Math.max(0, Math.min(1, (rz + HALF) / (GRID * 1.05)));
        const hT = c.h;

        // Dark basalt cliff face
        const rSide = Math.round(28 + hT * 38 + depthT * 14 + beamHit * 84);
        const gSide = Math.round(31 + hT * 36 + depthT * 13 + beamHit * 58);
        const bSide = Math.round(38 + hT * 38 + depthT * 12 + beamHit * 22);

        ctx.fillStyle = `rgb(${rSide},${gSide},${bSide})`;
        ctx.fillRect(sx, syTop + 1, colW, colH + Math.ceil(baseScale * 1.1));

        // Crisp top stratum highlight (cool moonlight slate + warm ochre dust + Faro beam)
        const rTop = Math.round(48 + hT * 66 + depthT * 18 + beamHit * 136);
        const gTop = Math.round(50 + hT * 60 + depthT * 15 + beamHit * 96);
        const bTop = Math.round(56 + hT * 52 + depthT * 12 + beamHit * 36);
        ctx.fillStyle = `rgb(${rTop},${gTop},${bTop})`;
        ctx.fillRect(sx, syTop, colW, Math.max(1, Math.round(baseScale * 0.55)));

        // Sparse desert scrub pixel on mid-elevation terraces
        if (c.scrub) {
          const gr = Math.round(58 + beamHit * 58);
          const gg = Math.round(72 + beamHit * 48);
          const gb = Math.round(50 + beamHit * 16);
          ctx.fillStyle = `rgb(${gr},${gg},${gb})`;
          ctx.fillRect(sx + Math.floor(colW * 0.35), syTop - 2, 1, 2);
        }
      }

      // Draw the Faro (lighthouse) perched visibly on the highest Sierra crest
      const prx = peak.gx * cosY - peak.gz * sinY;
      const prz = peak.gx * sinY + peak.gz * cosY;
      const px = Math.round(cx + prx * baseScale * 1.08);
      const pyBase = Math.round(cy + prz * baseScale * 0.42 - Math.round(peak.h * elevScale));
      const towerH = Math.max(11, Math.round(baseScale * 3.1));
      const towerW = Math.max(3, Math.round(baseScale * 0.85));

      const lanternX = px + Math.floor(towerW / 2);
      const lanternY = pyBase - towerH;

      // Sweeping amber Faro beam (primary + subtle counter-glint)
      const worldBeamX = Math.cos(beaconAngle) * cosY - Math.sin(beaconAngle) * sinY;
      const worldBeamZ = Math.cos(beaconAngle) * sinY + Math.sin(beaconAngle) * cosY;
      const beamLen = baseScale * 30;
      const tipX = lanternX + worldBeamX * beamLen;
      const tipY = lanternY + worldBeamZ * beamLen * 0.34 - 5;
      const bDist = Math.hypot(tipX - lanternX, tipY - lanternY) || 1;
      const perpX = -(tipY - lanternY) / bDist;
      const perpY = (tipX - lanternX) / bDist;
      const spread = baseScale * 4.8;

      const beamGrad = ctx.createLinearGradient(lanternX, lanternY, tipX, tipY);
      beamGrad.addColorStop(0, "rgba(255, 214, 138, 0.52)");
      beamGrad.addColorStop(0.38, "rgba(224, 164, 88, 0.18)");
      beamGrad.addColorStop(1, "rgba(224, 164, 88, 0)");

      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(lanternX, lanternY);
      ctx.lineTo(tipX + perpX * spread, tipY + perpY * spread);
      ctx.lineTo(tipX - perpX * spread, tipY - perpY * spread);
      ctx.closePath();
      ctx.fill();

      // Tower base pedestal + tapered stone column
      ctx.fillStyle = "#6c6a66";
      ctx.fillRect(px - 1, pyBase - 2, towerW + 2, 3);
      ctx.fillStyle = "#dedad0";
      ctx.fillRect(px, pyBase - towerH + 2, towerW, towerH - 3);
      ctx.fillStyle = "#696660";
      ctx.fillRect(px + towerW - 1, pyBase - towerH + 2, 1, towerH - 3);

      // Lantern gallery + cap
      ctx.fillStyle = "#3a3d45";
      ctx.fillRect(px - 1, lanternY + 1, towerW + 2, 1);
      ctx.fillRect(px, lanternY - 3, towerW, 1);

      // Warm lantern halo + bright pixel core
      const haloR = Math.max(10, Math.ceil(baseScale * 3.8));
      const halo = ctx.createRadialGradient(lanternX, lanternY, 0, lanternX, lanternY, haloR);
      halo.addColorStop(0, "rgba(255, 232, 176, 0.92)");
      halo.addColorStop(0.32, "rgba(224, 164, 88, 0.34)");
      halo.addColorStop(1, "rgba(224, 164, 88, 0)");
      ctx.fillStyle = halo;
      ctx.fillRect(lanternX - haloR, lanternY - haloR, haloR * 2, haloR * 2);

      ctx.fillStyle = "#fff5d6";
      ctx.fillRect(lanternX - 1, lanternY - 1, 2, 2);
    }

    function step(ts) {
      if (!lastTs) lastTs = ts;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      if (!dragging) {
        targetYaw += dt * 0.035;
      }
      yaw += (targetYaw - yaw) * Math.min(1, dt * 7);
      zoom += (targetZoom - zoom) * Math.min(1, dt * 8);
      beaconAngle += dt * 0.42;

      render(ts / 1000);
      rafId = requestAnimationFrame(step);
    }

    function renderOnce() {
      yaw = targetYaw;
      zoom = targetZoom;
      render(0);
    }

    function start() {
      if (isLite) {
        stop();
        renderOnce();
        return;
      }
      if (!rafId) {
        lastTs = 0;
        rafId = requestAnimationFrame(step);
      }
    }

    function stop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    // Pointer drag to orbit
    let dragging = false;
    let lastX = 0;

    hero.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button, a")) return;
      dragging = true;
      lastX = e.clientX;
      hero.classList.add("is-dragging");
      hero.setPointerCapture(e.pointerId);
    });

    hero.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      targetYaw += dx * 0.0085;
      if (isLite) renderOnce();
    });

    function endDrag(e) {
      if (!dragging) return;
      dragging = false;
      hero.classList.remove("is-dragging");
      try {
        hero.releasePointerCapture(e.pointerId);
      } catch (_) {}
    }

    hero.addEventListener("pointerup", endDrag);
    hero.addEventListener("pointercancel", endDrag);

    // Corner viewport controls
    const tools = hero.querySelector(".hero-tools");
    if (tools) {
      tools.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-action]");
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === "toggle-title") {
          const hidden = hero.classList.toggle("title-hidden");
          btn.textContent = hidden ? "›" : "‹";
          btn.title = hidden ? "Show title" : "Hide title";
          btn.setAttribute("aria-label", btn.title);
        } else if (action === "zoom-in") {
          targetZoom = Math.min(1.45, targetZoom + 0.14);
          if (isLite) renderOnce();
        } else if (action === "zoom-out") {
          targetZoom = Math.max(0.72, targetZoom - 0.14);
          if (isLite) renderOnce();
        } else if (action === "reset") {
          targetYaw = -0.62;
          targetZoom = 1.0;
          if (isLite) renderOnce();
        } else if (action === "regrow") {
          buildWorld((seed + 7919) >>> 0);
          if (isLite) renderOnce();
        }
      });
    }

    window.addEventListener("resize", () => {
      resize();
      if (isLite) renderOnce();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
      else start();
    });

    buildWorld(seed);
    resize();
    renderOnce();
    canvas.classList.add("is-ready");
    start();

    return {
      onPowerChange(lite) {
        if (lite) {
          stop();
          renderOnce();
        } else {
          start();
        }
      },
    };
  }

  const sceneController = initHero();
  paintFooterHorizon(document.querySelector("canvas.footer-horizon"));
  applyLite(isLite);

  if (powerBtn) {
    powerBtn.addEventListener("click", () => applyLite(!isLite));
  }
})();
