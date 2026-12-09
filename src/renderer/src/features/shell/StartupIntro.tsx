import { useEffect, useRef } from "react";
import { ButterflyMark } from "./ButterflyMark.js";

type Props = {
  playing: boolean;
  exiting: boolean;
  onSkip: () => void;
  onExited: () => void;
};

type Mote = {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  twinkle: number;
};

type TrailPoint = { x: number; y: number; t: number };

type Spark = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
  life: number;
  r: number;
};

type StarlightParticle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  swirl: number;
  phase: number;
  born: number;
  life: number;
  r: number;
  isGlint: boolean;
  hue: string;
};

type ButterflyPose = {
  x: number;
  y: number;
  angle: number;
  scale: number;
  opacity: number;
};

function createRng(initialSeed: number) {
  let seed = initialSeed;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
}

/** Sample normalized points (-0.5..0.5) inside the actual ButterflyMark wing silhouette. */
function sampleWingPoint(rand: () => number) {
  const side = rand() < 0.5 ? -1 : 1;
  const upper = rand() < 0.68;
  let u = rand();
  let v = rand();
  if (u + v > 1) {
    u = 1 - u;
    v = 1 - v;
  }
  if (upper) {
    const ax = 0.0, ay = 0.08;
    const bx = side * 0.42, by = -0.44;
    const cx = side * 0.34, cy = 0.06;
    return {
      nx: ax + u * (bx - ax) + v * (cx - ax),
      ny: ay + u * (by - ay) + v * (cy - ay),
      edgeBias: Math.min(1, u + v * 0.6),
    };
  }
  const ax = 0.0, ay = 0.12;
  const bx = side * 0.42, by = 0.28;
  const cx = side * 0.22, cy = 0.44;
  return {
    nx: ax + u * (bx - ax) + v * (cx - ax),
    ny: ay + u * (by - ay) + v * (cy - ay),
    edgeBias: Math.min(1, u + v * 0.7),
  };
}

function sampleIntroPose(simMs: number, width: number, height: number): ButterflyPose {
  const cx = width * 0.5;
  const cy = height * 0.43 - 18;
  const p = Math.min(1, simMs / 880);
  const e = easeOutCubic(p);
  const sx = cx - Math.min(200, width * 0.17);
  const sy = cy + 92;
  const ctrlX = cx - Math.min(120, width * 0.1);
  const ctrlY = cy - 42;
  const u = 1 - e;
  const after = Math.max(0, simMs - 880);
  const floatX = Math.sin(after * 0.0025) * 6;
  const floatY = -Math.sin(after * 0.0046) * 5.5;
  return {
    x: u * u * sx + 2 * u * e * ctrlX + e * e * cx + floatX,
    y: u * u * sy + 2 * u * e * ctrlY + e * e * cy + floatY,
    scale: 0.72 + 0.28 * e,
    opacity: Math.min(1, simMs / 250),
    angle: (1 - e) * 18 + Math.cos(after * 0.0025) * 3,
  };
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  alpha: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = `rgba(232, 253, 255, ${alpha.toFixed(3)})`;
  ctx.shadowBlur = 10;
  ctx.shadowColor = "#7ce3ff";
  ctx.beginPath();
  const inner = size * 0.22;
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? size : inner;
    const a = (i * Math.PI) / 4;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function StartupIntro({ playing, exiting, onSkip, onExited }: Props) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const veilRef = useRef<HTMLDivElement>(null);
  const bloomRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bfRef = useRef<HTMLDivElement>(null);

  const exitedNotifiedRef = useRef(false);
  const userSkippedRef = useRef(false);
  const onSkipRef = useRef(onSkip);
  const onExitedRef = useRef(onExited);
  onSkipRef.current = onSkip;
  onExitedRef.current = onExited;

  const engineRef = useRef<{
    startedAt: number;
    lastFrameSim: number;
    dissolving: boolean;
    dissolveStartedAt: number;
    dissolvedPos: ButterflyPose | null;
    width: number;
    height: number;
    rand: () => number;
    motes: Mote[];
    trail: TrailPoint[];
    sparks: Spark[];
    starlightBurst: StarlightParticle[];
  } | null>(null);

  const notifyExited = () => {
    if (exitedNotifiedRef.current) return;
    exitedNotifiedRef.current = true;
    onExitedRef.current();
  };

  const requestSkip = () => {
    if (!playing || exiting) return;
    userSkippedRef.current = true;
    onSkipRef.current();
  };

  // Allow keyboard skip (Space / Escape / Enter) while intro is playing
  useEffect(() => {
    if (!playing || exiting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === " " || event.key === "Escape" || event.key === "Enter") {
        event.preventDefault();
        userSkippedRef.current = true;
        onSkipRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playing, exiting]);

  // Trigger silhouette-sampled wing dissolution + center radial veil.
  // On natural playback, hold ~340ms behind the opaque veil while the newly mounted
  // AppShell warms up its layout/paint on the GPU; on explicit user skip, dissolve immediately.
  useEffect(() => {
    if (!exiting) return;
    const startDelay = userSkippedRef.current ? 0 : 340;

    const beginDissolution = () => {
      const overlay = overlayRef.current;
      const veil = veilRef.current;
      const bloom = bloomRef.current;
      const bfEl = bfRef.current;
      const engine = engineRef.current;

      if (overlay) overlay.dataset.dissolving = "true";
      if (!engine || engine.dissolving) return;

      const simMs = engine.startedAt ? Math.max(0, performance.now() - engine.startedAt) : 0;
      const w = engine.width || overlay?.clientWidth || window.innerWidth || 1280;
      const h = engine.height || overlay?.clientHeight || window.innerHeight || 800;
      const live = sampleIntroPose(simMs, w, h);
      const bfSize = (bfEl?.offsetWidth || 104) * live.scale;

      engine.dissolving = true;
      engine.dissolveStartedAt = simMs;
      engine.dissolvedPos = live;

      if (veil) {
        veil.style.setProperty("--mist-cx", `${((live.x / Math.max(1, w)) * 100).toFixed(1)}%`);
        veil.style.setProperty("--mist-cy", `${((live.y / Math.max(1, h)) * 100).toFixed(1)}%`);
      }
      if (bloom) {
        bloom.style.left = `${live.x.toFixed(1)}px`;
        bloom.style.top = `${live.y.toFixed(1)}px`;
      }
      if (bfEl) {
        bfEl.dataset.dissolving = "true";
      }

      const rand = engine.rand;
      for (let i = 0; i < 92; i++) {
        const wp = sampleWingPoint(rand);
        const ox = live.x + wp.nx * bfSize;
        const oy = live.y + wp.ny * bfSize;
        const outAngle = Math.atan2(wp.ny - 0.05, wp.nx) + (rand() - 0.5) * 0.75;
        const speed = 0.35 + wp.edgeBias * 1.45 + rand() * 1.15;
        const stagger = (1 - wp.edgeBias) * 150 + rand() * 90;
        const isGlint = i < 9;
        engine.starlightBurst.push({
          x: ox,
          y: oy,
          vx: Math.cos(outAngle) * speed + (rand() - 0.42) * 0.35,
          vy: Math.sin(outAngle) * speed - (0.32 + rand() * 0.65),
          swirl: (rand() - 0.5) * 0.0032,
          phase: rand() * Math.PI * 2,
          born: simMs + stagger,
          life: (isGlint ? 820 : 680) + rand() * 580,
          r: isGlint ? (3.2 + rand() * 3.4) : (0.9 + rand() * 2.1),
          isGlint,
          hue: rand() > 0.38 ? "214, 251, 255" : "126, 224, 255",
        });
      }
    };

    const dissolveTimer = startDelay === 0 ? null : setTimeout(beginDissolution, startDelay);
    if (startDelay === 0) beginDissolution();

    // Safety ceiling so overlay always unmounts even if canvas/rAF is unavailable (e.g. jsdom tests)
    const ceiling = setTimeout(notifyExited, startDelay + 1420);
    return () => {
      if (dissolveTimer !== null) clearTimeout(dissolveTimer);
      clearTimeout(ceiling);
    };
  }, [exiting]);

  // High-DPI Canvas cosmos + luminous butterfly ribbon + starlight particle simulation
  useEffect(() => {
    if (!playing) return;
    const overlay = overlayRef.current;
    const canvas = canvasRef.current;
    const bfEl = bfRef.current;
    if (!overlay || !canvas || !bfEl) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      ctx = null;
    }

    const rand = createRng(3371);
    const motes: Mote[] = Array.from({ length: 82 }, () => ({
      x: rand(),
      y: rand(),
      r: 0.7 + rand() * 1.6,
      vx: (rand() - 0.5) * 0.00004,
      vy: -0.000018 - rand() * 0.000036,
      phase: rand() * Math.PI * 2,
      twinkle: 0.002 + rand() * 0.003,
    }));

    const engine = {
      startedAt: 0,
      lastFrameSim: 0,
      dissolving: false,
      dissolveStartedAt: 0,
      dissolvedPos: null as ButterflyPose | null,
      width: overlay.clientWidth || window.innerWidth || 1280,
      height: overlay.clientHeight || window.innerHeight || 800,
      rand,
      motes,
      trail: [] as TrailPoint[],
      sparks: [] as Spark[],
      starlightBurst: [] as StarlightParticle[],
    };
    engineRef.current = engine;

    const resize = () => {
      engine.width = overlay.clientWidth || window.innerWidth || 1280;
      engine.height = overlay.clientHeight || window.innerHeight || 800;
      if (!ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(engine.width * dpr);
      canvas.height = Math.round(engine.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(overlay);

    let disposed = false;
    let rafId = 0;

    const render = (now: number) => {
      if (disposed) return;
      if (!engine.startedAt) engine.startedAt = now;
      const simMs = Math.max(0, now - engine.startedAt);
      const dtMs = engine.lastFrameSim ? Math.min(36, Math.max(4, simMs - engine.lastFrameSim)) : 16;
      engine.lastFrameSim = simMs;
      const dtNorm = dtMs / 16.67;

      const { width: w, height: h } = engine;
      const exitElapsed = engine.dissolving ? Math.max(0, simMs - engine.dissolveStartedAt) : 0;

      if (ctx) {
        ctx.clearRect(0, 0, w, h);

        // 1. Drifting cosmos motes
        const moteFade = engine.dissolving ? Math.max(0, 1 - exitElapsed / 980) : Math.min(1, simMs / 380);
        const driftExpand = engine.dissolving ? 1 + 0.06 * easeOutCubic(Math.min(1, exitElapsed / 980)) : 1;
        if (moteFade > 0.005) {
          for (const m of engine.motes) {
            m.x = (m.x + m.vx * dtMs + 1) % 1;
            m.y = (m.y + m.vy * dtMs + 1) % 1;
            const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(simMs * m.twinkle + m.phase));
            const px = (m.x - 0.5) * w * driftExpand + w * 0.5;
            const py = (m.y - 0.5) * h * driftExpand + h * 0.5;
            ctx.beginPath();
            ctx.arc(px, py, m.r, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(202, 242, 255, ${(tw * 0.62 * moteFade).toFixed(3)})`;
            ctx.fill();
          }
        }

        // 2. Delicate celestial orbital arc
        if (moteFade > 0.01) {
          const arcProgress = Math.min(1, simMs / 960);
          const ringScale = engine.dissolving ? 1 + 0.34 * easeOutCubic(Math.min(1, exitElapsed / 940)) : 1;
          ctx.save();
          ctx.translate(w * 0.5, h * 0.44);
          ctx.rotate(-0.27 + simMs * 0.000045);
          ctx.scale(ringScale, ringScale);
          ctx.beginPath();
          ctx.ellipse(
            0,
            0,
            Math.min(244, w * 0.28),
            Math.min(120, h * 0.2),
            0,
            -Math.PI * 0.86,
            -Math.PI * 0.86 + Math.PI * 1.92 * easeOutCubic(arcProgress),
          );
          ctx.strokeStyle = `rgba(158, 232, 255, ${(0.26 * moteFade).toFixed(3)})`;
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 3. Butterfly flight & dissolution float
      if (!engine.dissolving) {
        const bf = sampleIntroPose(simMs, w, h);
        bfEl.style.opacity = bf.opacity.toFixed(3);
        bfEl.style.transform = `translate(${bf.x.toFixed(2)}px, ${bf.y.toFixed(2)}px) scale(${bf.scale.toFixed(4)}) rotate(${bf.angle.toFixed(2)}deg)`;
        if (bf.opacity > 0.05) {
          engine.trail.push({ x: bf.x, y: bf.y, t: simMs });
          if (Math.random() < 0.24) {
            engine.sparks.push({
              x: bf.x + (Math.random() - 0.5) * 14,
              y: bf.y + (Math.random() - 0.5) * 14,
              vx: (Math.random() - 0.5) * 0.45,
              vy: 0.18 + Math.random() * 0.45,
              born: simMs,
              life: 580 + Math.random() * 440,
              r: 0.85 + Math.random() * 1.45,
            });
          }
        }
      } else if (engine.dissolvedPos) {
        const driftY = -easeOutCubic(Math.min(1, exitElapsed / 420)) * 8;
        bfEl.style.transform = `translate(${engine.dissolvedPos.x.toFixed(2)}px, ${(engine.dissolvedPos.y + driftY).toFixed(2)}px) scale(${engine.dissolvedPos.scale.toFixed(4)}) rotate(${engine.dissolvedPos.angle.toFixed(2)}deg)`;
      }

      let activeBurstCount = 0;

      if (ctx) {
        // Draw entrance luminous silk ribbon
        const trailMaxAge = 900;
        while (engine.trail.length && simMs - engine.trail[0]!.t > trailMaxAge) engine.trail.shift();
        for (let i = 1; i < engine.trail.length; i++) {
          const prev = engine.trail[i - 1]!;
          const cur = engine.trail[i]!;
          const life = Math.max(0, 1 - (simMs - cur.t) / trailMaxAge);
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(cur.x, cur.y);
          ctx.lineCap = "round";
          ctx.strokeStyle = `rgba(77, 192, 255, ${(life * 0.28).toFixed(3)})`;
          ctx.lineWidth = 9 * life;
          ctx.shadowBlur = 13;
          ctx.shadowColor = "#5dccff";
          ctx.stroke();
          ctx.strokeStyle = `rgba(218, 252, 255, ${(life * 0.84).toFixed(3)})`;
          ctx.lineWidth = Math.max(0.4, life * 1.9);
          ctx.shadowBlur = 4;
          ctx.stroke();
        }
        ctx.shadowBlur = 0;

        // Draw trail sparks
        for (let i = engine.sparks.length - 1; i >= 0; i--) {
          const s = engine.sparks[i]!;
          const age = simMs - s.born;
          if (age >= s.life) {
            engine.sparks.splice(i, 1);
            continue;
          }
          const k = 1 - age / s.life;
          s.x += s.vx * dtNorm;
          s.y += s.vy * dtNorm;
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r * k, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(208, 248, 255, ${(k * 0.84).toFixed(3)})`;
          ctx.fill();
        }

        // 4. Butterfly-to-Starlight Dissolution Particles
        for (let i = engine.starlightBurst.length - 1; i >= 0; i--) {
          const p = engine.starlightBurst[i]!;
          if (simMs < p.born) {
            activeBurstCount++;
            continue;
          }
          const age = simMs - p.born;
          if (age >= p.life) {
            engine.starlightBurst.splice(i, 1);
            continue;
          }
          activeBurstCount++;
          const progress = age / p.life;
          const alpha = progress < 0.16
            ? progress / 0.16
            : Math.pow(1 - (progress - 0.16) / 0.84, 1.55);
          const twinkle = 0.72 + 0.28 * Math.sin(age * 0.018 + p.phase);

          const drag = Math.pow(0.978, dtNorm);
          p.vx = p.vx * drag + Math.cos(age * p.swirl + p.phase) * 0.025 * dtNorm;
          p.vy = p.vy * drag - 0.012 * dtNorm;
          p.x += p.vx * dtNorm;
          p.y += p.vy * dtNorm;

          const a = Math.max(0, Math.min(1, alpha * twinkle));
          if (p.isGlint) {
            drawFourPointStar(ctx, p.x, p.y, p.r * (0.55 + 0.55 * (1 - progress)), a * 0.92);
          } else {
            ctx.beginPath();
            ctx.arc(p.x, p.y, Math.max(0.35, p.r * (1 - progress * 0.52)), 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${p.hue}, ${(a * 0.92).toFixed(3)})`;
            ctx.shadowBlur = p.r > 2 ? 9 : 4;
            ctx.shadowColor = "#7fe4ff";
            ctx.fill();
          }
        }
        ctx.shadowBlur = 0;
      }

      if (
        engine.dissolving
        && exitElapsed >= 1160
        && engine.trail.length === 0
        && engine.sparks.length === 0
        && activeBurstCount === 0
      ) {
        notifyExited();
        return;
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [playing]);

  return (
    <div
      ref={overlayRef}
      className="startup-intro"
      data-playing={playing || undefined}
      data-exiting={exiting || undefined}
      aria-hidden="true"
      onPointerDown={requestSkip}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && event.animationName === "startup-overlay-exit") {
          notifyExited();
        }
      }}
    >
      <div ref={veilRef} className="startup-intro__veil" />
      <div ref={bloomRef} className="startup-intro__bloom" />
      <canvas ref={canvasRef} className="startup-intro__canvas" />
      <div ref={bfRef} className="startup-intro__butterfly">
        <ButterflyMark className="startup-intro__mark" />
      </div>
      <div className="startup-intro__copy">
        <span className="startup-intro__name">Aetherbound</span>
        <span className="startup-intro__subtitle">
          <i />
          <span>故事，自此展开</span>
          <i />
        </span>
      </div>
    </div>
  );
}
