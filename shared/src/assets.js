/**
 * Generated attachment files used by the seed data: a latency chart, two UI mockups
 * and a short PDF spec. They are produced in code so the repository ships no binary
 * blobs and the demo works offline.
 */

/** Small deterministic PRNG (mulberry32) so seeded charts look the same on every run. */
export function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth SVG path through points using Catmull-Rom → cubic Bézier conversion. */
export function smoothPath(points) {
  if (points.length < 2) return '';
  let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/** "connections / latency p99" card: an upward-trending area chart. */
export function latencyChartSvg() {
  const rnd = prng(42);
  const W = 420;
  const H = 140;
  const pts = [];
  for (let i = 0; i <= 36; i++) {
    const x = 18 + (i / 36) * (W - 36);
    const trend = Math.pow(i / 36, 1.6) * 70;
    const y = H - 22 - trend - Math.sin(i * 1.3) * 7 - rnd() * 9;
    pts.push([x, y]);
  }
  const line = smoothPath(pts);
  const area = `${line} L${pts[pts.length - 1][0]},${H - 8} L${pts[0][0]},${H - 8} Z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H + 30}" width="${W}" height="${H + 30}">
  <defs>
    <linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a855f7" stop-opacity=".55"/><stop offset="1" stop-color="#a855f7" stop-opacity="0"/></linearGradient>
  </defs>
  <rect width="${W}" height="${H + 30}" rx="16" fill="#15151c"/>
  <text x="16" y="26" fill="#9a9aa8" font-family="Inter,Arial,sans-serif" font-size="13">connections / latency p99</text>
  <text x="${W - 16}" y="26" fill="#00e599" font-family="Inter,Arial,sans-serif" font-size="13" font-weight="700" text-anchor="end">OK</text>
  <g transform="translate(0,26)">
    <path d="${area}" fill="url(#a)"/>
    <path d="${line}" fill="none" stroke="#b16cff" stroke-width="2.5" stroke-linecap="round"/>
  </g>
</svg>`;
}

/** Simple UI mockup thumbnail (desktop or mobile layout) for the "Вот превью" message. */
export function mockupSvg(kind) {
  const mobile = kind === 'mobile';
  const W = 480;
  const H = 300;
  const bg = mobile ? ['#c026d3', '#7c3aed'] : ['#7c3aed', '#4f46e5'];
  const screen = mobile
    ? `<rect x="188" y="26" width="104" height="216" rx="18" fill="#12101c"/>
       <rect x="200" y="52" width="80" height="14" rx="7" fill="#2c2840"/>
       <rect x="200" y="76" width="62" height="22" rx="10" fill="#26233a"/>
       <rect x="218" y="106" width="62" height="22" rx="10" fill="#8a2be2"/>
       <rect x="200" y="136" width="70" height="30" rx="10" fill="#26233a"/>
       <rect x="200" y="214" width="80" height="16" rx="8" fill="#26233a"/>`
    : `<rect x="40" y="26" width="400" height="216" rx="14" fill="#12101c"/>
       <rect x="52" y="40" width="22" height="188" rx="8" fill="#1d1a2b"/>
       <rect x="82" y="40" width="96" height="188" rx="8" fill="#1a1726"/>
       <rect x="90" y="52" width="80" height="16" rx="6" fill="#2c2840"/>
       <rect x="90" y="76" width="80" height="16" rx="6" fill="#3b2a5c"/>
       <rect x="90" y="100" width="80" height="16" rx="6" fill="#2c2840"/>
       <rect x="190" y="56" width="150" height="22" rx="10" fill="#26233a"/>
       <rect x="270" y="90" width="158" height="22" rx="10" fill="#8a2be2"/>
       <rect x="190" y="124" width="190" height="34" rx="10" fill="#26233a"/>
       <rect x="190" y="206" width="238" height="20" rx="10" fill="#26233a"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg[0]}"/><stop offset="1" stop-color="${bg[1]}"/></linearGradient></defs>
  <rect width="${W}" height="${H}" rx="18" fill="url(#g)"/>
  ${screen}
  <text x="20" y="${H - 18}" fill="#fff" font-family="Inter,Arial,sans-serif" font-size="18" font-weight="700">chat-${mobile ? 'mobile' : 'desktop'}</text>
</svg>`;
}

/** Builds a valid one-page PDF with a few lines of Latin text (no external libraries). */
export function simplePdf(title, lines) {
  const esc = (s) => String(s).replace(/[\\()]/g, (c) => `\\${c}`);
  const body = [`BT /F1 20 Tf 56 760 Td (${esc(title)}) Tj ET`]
    .concat(lines.map((l, i) => `BT /F1 12 Tf 56 ${724 - i * 20} Td (${esc(l)}) Tj ET`))
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${body.length} >>\nstream\n${body}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}

/** Throughput / latency series for the Ops dashboard demo, deterministic per seed. */
export function trendSeries(n, seed, base, growth, noise) {
  const rnd = prng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    out.push(Math.max(0, base + Math.pow(t, 1.7) * growth + Math.sin(i * 0.7) * noise * 0.5 + (rnd() - 0.5) * noise));
  }
  return out;
}
