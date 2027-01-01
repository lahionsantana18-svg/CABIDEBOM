// Interactive 3D Rotating Architectural Wireframe of CABIDE BOM Hangers (Veludo & Madeira)
interface Point3D {
  x: number;
  y: number;
  z: number;
}

export type SpecsCanvasMode = 'veludo' | 'madeira' | 'plastico' | 'infantil';

export function initSpecsCanvas(
  canvas: HTMLCanvasElement | null,
  mode: SpecsCanvasMode = 'veludo'
): () => void {
  if (!canvas) return () => {};
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let angle = mode === 'madeira' ? 0.42 : mode === 'plastico' ? 0.24 : -0.35;
  const targetSpeed = 0.0065;
  let hoverBoost = 0;
  let rafId = 0;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(canvas.clientWidth * dpr);
    const h = Math.floor(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const onEnter = () => {
    hoverBoost = 0.014;
  };
  const onLeave = () => {
    hoverBoost = 0;
  };

  const parent = canvas.parentElement;
  parent?.addEventListener('pointerenter', onEnter);
  parent?.addEventListener('pointerleave', onLeave);
  window.addEventListener('resize', resize, { passive: true });
  resize();

  const isWood = mode === 'madeira';
  const isPlastic = mode === 'plastico';

  // Outer silhouette profile tailored per model
  const bodyProfile: [number, number][] = isWood
    ? [
        [-1.12, -0.34],
        [-1.08, -0.22],
        [-0.95, -0.11],
        [-0.86, -0.07],
        [-0.81, -0.02], // left notch outer
        [-0.76, -0.06], // left notch dip
        [-0.71, 0.02], // left notch inner
        [-0.38, 0.17],
        [-0.22, 0.3],
        [-0.08, 0.4],
        [0.0, 0.43],
        [0.08, 0.4],
        [0.22, 0.3],
        [0.38, 0.17],
        [0.71, 0.02], // right notch inner
        [0.76, -0.06], // right notch dip
        [0.81, -0.02], // right notch outer
        [0.86, -0.07],
        [0.95, -0.11],
        [1.08, -0.22],
        [1.12, -0.34],
        [1.04, -0.34],
        [0.92, -0.24],
        [0.36, 0.01],
        [0.14, 0.19],
        [0.0, 0.24],
        [-0.14, 0.19],
        [-0.36, 0.01],
        [-0.92, -0.24],
        [-1.04, -0.34],
      ]
    : [
        [-1.08, -0.32],
        [-1.06, -0.24],
        [-0.96, -0.14],
        [-0.84, -0.08],
        [-0.79, -0.04],
        [-0.74, -0.07],
        [-0.69, -0.01],
        [-0.36, 0.14],
        [-0.22, 0.25],
        [-0.08, 0.34],
        [0.0, 0.37],
        [0.08, 0.34],
        [0.22, 0.25],
        [0.36, 0.14],
        [0.69, -0.01],
        [0.74, -0.07],
        [0.79, -0.04],
        [0.84, -0.08],
        [0.96, -0.14],
        [1.06, -0.24],
        [1.08, -0.32],
        [1.02, -0.36],
        [-1.02, -0.36],
      ];

  const innerProfile: [number, number][] = isWood
    ? []
    : [
        [-0.94, -0.28],
        [-0.83, -0.18],
        [-0.34, 0.04],
        [-0.14, 0.2],
        [0.0, 0.24],
        [0.14, 0.2],
        [0.34, 0.04],
        [0.83, -0.18],
        [0.94, -0.28],
      ];

  // Lower cylindrical dowel bar (explicit for wood model)
  const dowelBarTop: [number, number][] = [
    [-1.0, -0.26],
    [1.0, -0.26],
  ];
  const dowelBarBot: [number, number][] = [
    [-1.0, -0.33],
    [1.0, -0.33],
  ];

  // Chrome swivel hook curve
  const hookBaseY = isWood ? 0.43 : 0.37;
  const hookPts: [number, number][] = [
    [0.0, hookBaseY],
    [0.0, hookBaseY + 0.19],
    [0.06, hookBaseY + 0.28],
    [0.16, hookBaseY + 0.35],
    [0.21, hookBaseY + 0.46],
    [0.17, hookBaseY + 0.59],
    [0.05, hookBaseY + 0.66],
    [-0.08, hookBaseY + 0.64],
    [-0.17, hookBaseY + 0.55],
    [-0.22, hookBaseY + 0.44],
    [-0.26, hookBaseY + 0.41],
  ];

  const halfDepth = isWood ? 0.115 : isPlastic ? 0.024 : 0.036;

  const project = (pt: Point3D, cx: number, cy: number, scale: number, yaw: number) => {
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const rx = pt.x * cosY + pt.z * sinY;
    const rz = -pt.x * sinY + pt.z * cosY;
    const persp = 3.6 / (3.6 - rz * 0.45);
    return {
      x: cx + rx * scale * persp,
      y: cy - pt.y * scale * persp,
    };
  };

  const drawLoop = (
    pts: [number, number][],
    z: number,
    cx: number,
    cy: number,
    scale: number,
    yaw: number,
    closed: boolean
  ) => {
    if (pts.length === 0) return;
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      const p = project({ x, y, z }, cx, cy, scale, yaw);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    if (closed) ctx.closePath();
    ctx.stroke();
  };

  const draw = () => {
    resize();
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
    const strokePrimary = isWood
      ? isDark
        ? 'rgba(227, 168, 91, 0.72)'
        : 'rgba(156, 98, 34, 0.68)'
      : isDark
      ? 'rgba(242, 240, 236, 0.42)'
      : 'rgba(20, 20, 19, 0.34)';
    const strokeFaint = isWood
      ? isDark
        ? 'rgba(227, 168, 91, 0.24)'
        : 'rgba(156, 98, 34, 0.22)'
      : isDark
      ? 'rgba(242, 240, 236, 0.14)'
      : 'rgba(20, 20, 19, 0.11)';
    const strokeChrome = isDark
      ? 'rgba(228, 226, 220, 0.88)'
      : 'rgba(40, 40, 38, 0.82)';

    const cx = w * 0.56;
    const cy = h * 0.49;
    const scale = Math.min(w, h) * 0.39;

    if (!prefersReduced) {
      angle += targetSpeed + hoverBoost;
    }

    const lw = Math.max(1.1, w / 460);

    // Subtle measurement baseline axis
    ctx.strokeStyle = strokeFaint;
    ctx.lineWidth = lw;
    ctx.setLineDash([6, 6]);
    const leftEdge = project({ x: -1.16, y: -0.44, z: 0 }, cx, cy, scale, angle);
    const rightEdge = project({ x: 1.16, y: -0.44, z: 0 }, cx, cy, scale, angle);
    ctx.beginPath();
    ctx.moveTo(leftEdge.x, leftEdge.y);
    ctx.lineTo(rightEdge.x, rightEdge.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Front & back hanger planes
    ctx.lineWidth = lw * 1.18;
    ctx.strokeStyle = strokeFaint;
    drawLoop(bodyProfile, -halfDepth, cx, cy, scale, angle, true);
    drawLoop(innerProfile, -halfDepth, cx, cy, scale, angle, true);

    ctx.strokeStyle = strokePrimary;
    drawLoop(bodyProfile, halfDepth, cx, cy, scale, angle, true);
    drawLoop(innerProfile, halfDepth, cx, cy, scale, angle, true);

    // Depth ribs connecting front & back planes
    ctx.strokeStyle = strokeFaint;
    ctx.lineWidth = lw;
    const step = isWood ? 1 : 2;
    for (let i = 0; i < bodyProfile.length; i += step) {
      const [x, y] = bodyProfile[i];
      const f = project({ x, y, z: halfDepth }, cx, cy, scale, angle);
      const b = project({ x, y, z: -halfDepth }, cx, cy, scale, angle);
      ctx.beginPath();
      ctx.moveTo(f.x, f.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Center wood join seam for wooden model + cylindrical dowel bar
    if (isWood) {
      ctx.strokeStyle = strokeFaint;
      ctx.lineWidth = lw;
      drawLoop([[0, 0.24], [0, 0.43]], halfDepth, cx, cy, scale, angle, false);
      drawLoop([[0, 0.24], [0, 0.43]], -halfDepth, cx, cy, scale, angle, false);

      ctx.strokeStyle = strokePrimary;
      ctx.lineWidth = lw * 1.25;
      drawLoop(dowelBarTop, 0.032, cx, cy, scale, angle, false);
      drawLoop(dowelBarBot, 0.032, cx, cy, scale, angle, false);
      drawLoop(dowelBarTop, -0.032, cx, cy, scale, angle, false);
      drawLoop(dowelBarBot, -0.032, cx, cy, scale, angle, false);
    }

    // Swivel hook (bright chrome accent)
    ctx.strokeStyle = strokeChrome;
    ctx.lineWidth = lw * 1.85;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawLoop(hookPts, 0, cx, cy, scale, angle * 1.15, false);

    // Rounded ball tip on hook
    const tip = project(
      { x: -0.26, y: hookBaseY + 0.41, z: 0 },
      cx,
      cy,
      scale,
      angle * 1.15
    );
    ctx.beginPath();
    ctx.fillStyle = strokeChrome;
    ctx.arc(tip.x, tip.y, Math.max(3, lw * 3.1), 0, Math.PI * 2);
    ctx.fill();

    if (!prefersReduced) {
      rafId = requestAnimationFrame(draw);
    }
  };

  rafId = requestAnimationFrame(draw);

  return () => {
    cancelAnimationFrame(rafId);
    parent?.removeEventListener('pointerenter', onEnter);
    parent?.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('resize', resize);
  };
}
