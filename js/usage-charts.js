// SVG charts for the Usage Analyser. Each function returns an element to insert.
const UsageCharts = (function () {
  const { formatBytes, formatDate } = UsageCore;
  const NS = 'http://www.w3.org/2000/svg';
  const W = 1000;
  const H = 300;
  const LEFT = 72;
  const RIGHT = 16;
  const TOP = 14;
  const BOTTOM = 34;
  let patternCount = 0;

  function svg(tag, attrs, text) {
    const el = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(k => el.setAttribute(k, attrs[k]));
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function div(className, text) {
    const el = document.createElement('div');
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function legend(items) {
    const el = div('legend');
    items.forEach(([color, label]) => {
      const item = document.createElement('span');
      const swatch = document.createElement('span');
      swatch.className = color ? 'swatch' : 'swatch none';
      if (color) swatch.style.background = color;
      item.append(swatch, label);
      el.append(item);
    });
    return el;
  }

  // Rounds up to a clean axis: steps of 1, 2 or 5 in the unit being shown.
  function axis(max) {
    if (!max) return { top: 1, ticks: [0] };
    const rough = max / 4;
    const power = Math.pow(10, Math.floor(Math.log10(rough)));
    const step = Math.max(1, [1, 2, 5, 10].map(n => n * power).find(s => s >= rough));
    const ticks = [];
    for (let i = 0; i <= Math.ceil(max / step); i++) ticks.push(i * step);
    return { top: ticks[ticks.length - 1], ticks };
  }

  function tickLabel(value, top) {
    const [unit, size] = [['TB', 1e12], ['GB', 1e9], ['MB', 1e6], ['KB', 1e3], ['B', 1]].find(u => top >= u[1]);
    return `${Number((value / size).toFixed(2))} ${unit}`;
  }

  // Axes, hatching for dates with no log data, and the hover/keyboard tooltip.
  function frame(series, max, label) {
    const chart = div('chart');
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0, 'aria-label': label });
    chart.append(root);
    const band = (W - LEFT - RIGHT) / series.length;
    const { top, ticks } = axis(max);
    const y = v => H - BOTTOM - v / top * (H - TOP - BOTTOM);
    const x = i => LEFT + i * band;

    ticks.forEach(t => {
      root.append(svg('line', { x1: LEFT, x2: W - RIGHT, y1: y(t), y2: y(t), stroke: t ? 'var(--grid)' : 'var(--axis)' }));
      root.append(svg('text', { x: LEFT - 8, y: y(t) + 4, 'text-anchor': 'end' }, max ? tickLabel(t, top) : '0'));
    });

    const every = Math.max(1, Math.ceil(series.length / 10));
    series.forEach((d, i) => {
      if (i % every) return;
      const date = formatDate(d.day);
      root.append(svg('text', { x: x(i) + band / 2, y: H - 12, 'text-anchor': 'middle' },
        series.length > 180 ? date.slice(3) : date.slice(0, 5)));
    });

    const id = `noData${++patternCount}`;
    const pattern = svg('pattern', { id, width: 7, height: 7, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
    pattern.append(svg('line', { x1: 0, x2: 0, y1: 0, y2: 7, stroke: '#ccc', 'stroke-width': 2 }));
    root.append(pattern);
    series.forEach((d, i) => {
      if (!d.covered) root.append(svg('rect', { x: x(i), y: TOP, width: band, height: H - TOP - BOTTOM, fill: `url(#${id})` }));
    });

    return { chart, root, band, x, y };
  }

  function addTooltip({ chart, root, band, x }, series, lines) {
    const marker = svg('rect', { y: TOP, width: band, height: H - TOP - BOTTOM, fill: '#000', opacity: 0.06, visibility: 'hidden' });
    root.append(marker);
    const tip = div('tooltip');
    tip.hidden = true;
    tip.setAttribute('aria-live', 'polite');
    chart.append(tip);
    let current = -1;

    const show = i => {
      current = Math.max(0, Math.min(series.length - 1, i));
      const d = series[current];
      marker.setAttribute('x', x(current));
      marker.setAttribute('visibility', 'visible');
      tip.replaceChildren(...[formatDate(d.day) + (d.partial ? ' (part day)' : '')]
        .concat(d.covered ? lines(d) : ['Outside the log: no data']).map(t => div('', t)));
      tip.hidden = false;
      const scale = chart.clientWidth / W;
      const right = x(current + 1) * scale + 8;
      const fits = right + tip.offsetWidth <= chart.clientWidth;
      tip.style.left = `${fits ? right : Math.max(0, x(current) * scale - tip.offsetWidth - 8)}px`;
    };
    const hide = () => {
      tip.hidden = true;
      marker.setAttribute('visibility', 'hidden');
    };
    root.addEventListener('pointermove', e => {
      const box = root.getBoundingClientRect();
      const i = Math.floor(((e.clientX - box.left) / box.width * W - LEFT) / band);
      if (i >= 0 && i < series.length) show(i); else hide();
    });
    root.addEventListener('pointerleave', hide);
    root.addEventListener('blur', hide);
    root.addEventListener('keydown', e => {
      if (e.key === 'Escape') hide();
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      show(current < 0 && step < 0 ? series.length - 1 : current + step);
    });
  }

  const exact = b => `${formatBytes(b)} (${b.toLocaleString('en-GB')} bytes)`;

  // Column with a rounded top and a square base.
  function column(x, top, width, height, rounded, fill) {
    const r = rounded ? Math.min(4, width / 2, height) : 0;
    return svg('path', {
      fill,
      d: `M${x},${top + height}V${top + r}Q${x},${top} ${x + r},${top}H${x + width - r}Q${x + width},${top} ${x + width},${top + r}V${top + height}Z`
    });
  }

  function daily(series) {
    const max = series.reduce((m, d) => Math.max(m, d.total), 0);
    const f = frame(series, max, 'Daily data consumption, download and upload stacked. Use the left and right arrow keys to read each day.');
    const width = Math.min(24, f.band > 6 ? f.band * 0.7 : f.band * 0.9);
    const base = f.y(0);
    series.forEach((d, i) => {
      const left = f.x(i) + (f.band - width) / 2;
      const down = base - f.y(d.download);
      const up = base - f.y(d.upload);
      // The gap comes out of the upload segment so the column's total height stays true.
      const gap = down > 0 && up > 3 ? 2 : 0;
      if (down > 0) f.root.append(column(left, base - down, width, down, up === 0, 'var(--download)'));
      if (up > 0) f.root.append(column(left, base - down - up, width, up - gap, true, 'var(--upload)'));
    });
    addTooltip(f, series, d => [`Download: ${exact(d.download)}`, `Upload: ${exact(d.upload)}`, `Total: ${exact(d.total)}`, `Sessions: ${d.sessions}`]);
    const items = [['var(--download)', 'Download'], ['var(--upload)', 'Upload']];
    if (series.some(d => !d.covered)) items.push([null, 'Outside the log (no data)']);
    f.chart.prepend(legend(items));
    return f.chart;
  }

  function cumulative(series) {
    const covered = series.map((d, i) => ({ d, i })).filter(p => p.d.covered);
    const max = series.length ? series[series.length - 1].cumulative : 0;
    const f = frame(series, max, 'Cumulative data consumption. Use the left and right arrow keys to read each day.');
    if (covered.length) {
      const points = covered.map(({ d, i }) => [f.x(i) + f.band / 2, f.y(d.cumulative)]);
      const line = points.map(p => p.join(',')).join('L');
      const end = points[points.length - 1];
      f.root.append(svg('path', { d: `M${points[0][0]},${f.y(0)}L${line}L${end[0]},${f.y(0)}Z`, fill: 'var(--download)', opacity: 0.1 }));
      f.root.append(svg('path', { d: `M${line}`, fill: 'none', stroke: 'var(--download)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      f.root.append(svg('circle', { cx: end[0], cy: end[1], r: 4, fill: 'var(--download)', stroke: '#fff', 'stroke-width': 2 }));
    }
    addTooltip(f, series, d => [`Running total: ${exact(d.cumulative)}`, `This day: ${formatBytes(d.total)}`]);
    return f.chart;
  }

  function split(summary) {
    const wrap = div();
    if (!summary.total) {
      wrap.append(div('hint', 'No data used in this period.'));
      return wrap;
    }
    const parts = [['Download', summary.download, summary.downloadPercent, 'var(--download)'],
      ['Upload', summary.upload, summary.uploadPercent, 'var(--upload)']];
    const bar = div('split-bar');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', parts.map(p => `${p[0]} ${p[2].toFixed(1)}%`).join(', '));
    parts.filter(p => p[1]).forEach(([name, bytes, percent, color]) => {
      const narrow = percent < 8;
      const part = div(narrow ? 'narrow' : '', narrow ? '' : `${percent.toFixed(1)}%`);
      part.style.flex = `${percent} 1 0`;
      part.style.background = color;
      part.title = `${name}: ${exact(bytes)}, ${percent.toFixed(1)}%`;
      bar.append(part);
    });
    wrap.append(legend(parts.map(p => [p[3], `${p[0]}: ${formatBytes(p[1])} (${p[2].toFixed(1)}%)`])), bar);
    return wrap;
  }

  return { daily, cumulative, split };
})();
