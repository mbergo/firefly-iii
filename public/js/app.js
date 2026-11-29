(function () {
  // Mobile sidebar toggle
  const toggleBtn = document.getElementById('sidebarToggle');
  const sidebar = document.getElementById('sidebar');
  if (toggleBtn && sidebar) {
    toggleBtn.addEventListener('click', function () {
      sidebar.classList.toggle('open');
    });
    document.addEventListener('click', function (e) {
      if (
        sidebar.classList.contains('open') &&
        !sidebar.contains(e.target) &&
        !toggleBtn.contains(e.target)
      ) {
        sidebar.classList.remove('open');
      }
    });
  }

  // Preset date range selector
  const rangeSelect = document.getElementById('presetRangeSelect');
  if (rangeSelect) {
    rangeSelect.addEventListener('change', function () {
      const opt = rangeSelect.options[rangeSelect.selectedIndex];
      const start = opt.getAttribute('data-start');
      const end = opt.getAttribute('data-end');
      const label = opt.getAttribute('data-label');
      if (!start || !end) return;
      const redirectInput = document.querySelector('#dateRangeForm input[name="redirect"]');
      if (redirectInput) {
        redirectInput.value = window.location.pathname + window.location.search;
      }
      document.getElementById('rangeStartInput').value = start;
      document.getElementById('rangeEndInput').value = end;
      document.getElementById('rangeLabelInput').value = label || '';
      document.getElementById('dateRangeForm').submit();
    });
  }

  // Modal triggers
  document.querySelectorAll('[data-open-modal]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const id = btn.getAttribute('data-open-modal');
      const modal = document.getElementById(id);
      if (modal) modal.classList.add('open');
    });
  });

  document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const backdrop = btn.closest('.modal-backdrop');
      if (backdrop) backdrop.classList.remove('open');
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) {
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) backdrop.classList.remove('open');
    });
  });

  // Render Velvety Obsidian Mint SVG line chart for dashboard account balances
  const chartEl = document.getElementById('accountBalanceChart');
  if (chartEl) {
    const raw = chartEl.getAttribute('data-chart');
    if (raw) {
      try {
        const data = JSON.parse(raw);
        renderLineChart(chartEl, data);
      } catch (err) {
        console.error('Chart render error:', err);
      }
    }
  }

  function renderLineChart(container, data) {
    const labels = data.labels || [];
    const series = data.series || [];
    if (!labels.length || !series.length) {
      container.innerHTML = '<p class="text-muted">No asset account balance data for this period.</p>';
      return;
    }

    // Velvety Obsidian Mint chart palette matching Stitch design
    const obsidianPalette = ['#0bc1e5', '#4edea3', '#fb923c', '#90cfef', '#6f60ea', '#b347be'];

    const allVals = series.flatMap(function (s) { return s.points; });
    const minVal = Math.min(0, Math.min.apply(null, allVals));
    const maxVal = Math.max(100, Math.max.apply(null, allVals));
    const pad = (maxVal - minVal) * 0.12 || 100;
    const yMin = Math.floor((minVal - pad * 0.2) / 100) * 100;
    const yMax = Math.ceil((maxVal + pad) / 100) * 100;
    const ySpan = Math.max(1, yMax - yMin);

    const w = 740;
    const h = 250;
    const ml = 68;
    const mr = 18;
    const mt = 16;
    const mb = 32;
    const pw = w - ml - mr;
    const ph = h - mt - mb;

    function xPos(i) {
      if (labels.length === 1) return ml + pw / 2;
      return ml + (i / (labels.length - 1)) * pw;
    }

    function yPos(val) {
      return mt + ph - ((val - yMin) / ySpan) * ph;
    }

    let svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:auto;display:block;overflow:visible;" role="img" aria-label="Asset account balances">';

    // Dashed horizontal reference lines
    const ticks = 4;
    for (let t = 0; t <= ticks; t++) {
      const val = yMin + (ySpan * t) / ticks;
      const y = yPos(val);
      const isBase = t === 0;
      svg +=
        '<line x1="' + ml + '" y1="' + y.toFixed(1) + '" x2="' + (w - mr) + '" y2="' + y.toFixed(1) +
        '" stroke="#243244" stroke-width="1"' + (isBase ? '' : ' stroke-dasharray="4 4" stroke-opacity="0.7"') + ' />';
      svg +=
        '<text x="' + (ml - 10) + '" y="' + (y + 4).toFixed(1) +
        '" text-anchor="end" font-size="11" font-family="JetBrains Mono, monospace" fill="#94a3b8">$' +
        Math.round(val).toLocaleString('en-US') + '</text>';
    }

    // X labels
    labels.forEach(function (lbl, i) {
      const x = xPos(i);
      svg +=
        '<text x="' + x.toFixed(1) + '" y="' + (h - 8) +
        '" text-anchor="middle" font-size="11" font-family="JetBrains Mono, monospace" fill="#94a3b8">' + lbl + '</text>';
    });

    // Series lines & obsidian-filled dots
    series.forEach(function (s, idx) {
      const color = obsidianPalette[idx % obsidianPalette.length];
      const pts = s.points.map(function (v, i) {
        return xPos(i).toFixed(1) + ',' + yPos(v).toFixed(1);
      }).join(' ');
      svg += '<polyline fill="none" stroke="' + color + '" stroke-width="2.75" stroke-linejoin="round" stroke-linecap="round" points="' + pts + '" />';
      s.points.forEach(function (v, i) {
        const cx = xPos(i).toFixed(1);
        const cy = yPos(v).toFixed(1);
        svg += '<circle cx="' + cx + '" cy="' + cy + '" r="3.8" fill="#141c26" stroke="' + color + '" stroke-width="2.4"><title>' + s.name + ' (' + labels[i] + '): $' + v.toLocaleString('en-US', { minimumFractionDigits: 2 }) + '</title></circle>';
      });
    });

    svg += '</svg>';

    let legend = '<div class="chart-legend">';
    series.forEach(function (s, idx) {
      const color = obsidianPalette[idx % obsidianPalette.length];
      const latest = s.points[s.points.length - 1] || 0;
      legend +=
        '<span class="chart-legend-item">' +
        '<span class="legend-dot" style="background:' + color + '"></span>' +
        '<span class="text-muted">' + s.name + ':</span> ' +
        '<strong class="mono" style="color:#f1f5f9;">$' + latest.toLocaleString('en-US', { minimumFractionDigits: 2 }) + '</strong>' +
        '</span>';
    });
    legend += '</div>';

    container.innerHTML = svg + legend;
  }
})();
