/* Zero-dependency HiDPI Canvas financial charts for A-share Quant Dashboard
 * Supports:
 *   1. Daily K-line + MA5/10/20/60 + Volume + docked CYQ Chip Distribution + Main-Cost & Plan lines
 *   2. Intraday 1-min chart (09:30-15:00) + VWAP yellow line + Pre-close baseline + Minute Volume
 *   3. Intraday cumulative capital flow curves (Main / Super / Large / Medium / Small)
 *   4. 20-day daily Main-Force net capital inflow/outflow diverging bar chart
 */
(function (global) {
  'use strict';

  function getPalette() {
    const cs = getComputedStyle(document.documentElement);
    const v = (k, fb) => (cs.getPropertyValue(k) || '').trim() || fb;
    return {
      bg: v('--chart-bg', '#ffffff'),
      grid: v('--chart-grid', '#ece9e2'),
      text: v('--chart-text', '#646a73'),
      fg: v('--text', '#1c1e21'),
      up: v('--up', '#d93025'),
      down: v('--down', '#12874d'),
      brand: v('--brand', '#2563eb'),
      gold: v('--gold', '#d97706'),
      purple: v('--purple', '#7c3aed'),
      cyan: v('--cyan', '#0891b2'),
      chipProfit: v('--chip-profit', 'rgba(217, 48, 37, 0.42)'),
      chipTrapped: v('--chip-trapped', 'rgba(59, 130, 246, 0.34)'),
      cross: v('--muted', '#666c75'),
    };
  }

  function setupCanvas(canvas) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width));
    const h = Math.max(180, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function fmtWan(v) {
    if (v == null || !Number.isFinite(v)) return '-';
    const abs = Math.abs(v);
    const sign = v > 0 ? '+' : '';
    if (abs >= 10000) return `${sign}${(v / 10000).toFixed(2)}亿`;
    return `${sign}${v.toFixed(0)}万`;
  }

  function fmtVol(lots) {
    if (!Number.isFinite(lots)) return '-';
    if (lots >= 10000) return (lots / 10000).toFixed(2) + '万手';
    return Math.round(lots) + '手';
  }

  function bindPointer(canvas, onMove, onLeave) {
    if (canvas._unbindPointer) canvas._unbindPointer();
    const getPos = (ev) => {
      const r = canvas.getBoundingClientRect();
      const pt = ev.touches && ev.touches.length ? ev.touches[0] : ev;
      return { x: pt.clientX - r.left, y: pt.clientY - r.top };
    };
    const handleMove = (ev) => {
      const p = getPos(ev);
      onMove(p.x, p.y);
    };
    const handleLeave = () => onLeave && onLeave();
    canvas.addEventListener('mousemove', handleMove);
    canvas.addEventListener('mouseleave', handleLeave);
    canvas.addEventListener('touchstart', handleMove, { passive: true });
    canvas.addEventListener('touchmove', handleMove, { passive: true });
    canvas.addEventListener('touchend', handleLeave);
    canvas._unbindPointer = () => {
      canvas.removeEventListener('mousemove', handleMove);
      canvas.removeEventListener('mouseleave', handleLeave);
      canvas.removeEventListener('touchstart', handleMove);
      canvas.removeEventListener('touchmove', handleMove);
      canvas.removeEventListener('touchend', handleLeave);
    };
  }

  function fmtVolAxis(lots) {
    if (!Number.isFinite(lots)) return '-';
    if (lots >= 10000) return (lots / 10000).toFixed(1) + '万';
    return Math.round(lots) + '手';
  }

  function drawBadge(ctx, text, x, y, bg, color = '#fff', alignRight = false) {
    ctx.save();
    ctx.font = '600 10px -apple-system, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    const padX = 5, bh = 16;
    const bx = alignRight ? x - tw - padX * 2 : x;
    const by = y - bh / 2;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(bx, by, tw + padX * 2, bh, 3) : ctx.rect(bx, by, tw + padX * 2, bh);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillText(text, bx + padX, y + 0.5);
    ctx.restore();
  }

  // ==================== 1. DAILY K-LINE + CYQ CHIP DISTRIBUTION ====================
  function renderKlineChart(canvas, opts) {
    const {
      bars = [],
      chip = null,
      tradePlan = null,
      showMA = true,
      showChip = true,
      showMainCost = true,
      showPlan = true,
      onHover = null,
    } = opts || {};

    let hoverIdx = -1;

    function draw() {
      const pal = getPalette();
      const { ctx, w, h } = setupCanvas(canvas);
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, w, h);

      if (!bars.length) {
        ctx.fillStyle = pal.text;
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('暂无日线 K 线数据', w / 2, h / 2);
        return;
      }

      const hasChip = showChip && chip && chip.histogram && chip.histogram.length > 0 && w >= 420;
      const chipW = hasChip ? Math.min(132, Math.floor(w * 0.23)) : 0;
      const padL = 56;
      const padR = hasChip ? chipW + 14 : 16;
      const padT = 16;
      const padB = 22;
      const plotW = Math.max(120, w - padL - padR);
      const totalH = h - padT - padB;
      const volH = Math.floor(totalH * 0.22);
      const gapH = 14;
      const priceH = totalH - volH - gapH;
      const priceTop = padT;
      const priceBot = priceTop + priceH;
      const volTop = priceBot + gapH;
      const volBot = volTop + volH;

      // Determine Y price bounds
      let minP = Infinity, maxP = -Infinity;
      bars.forEach((b) => {
        if (b.low < minP) minP = b.low;
        if (b.high > maxP) maxP = b.high;
        if (showMA) {
          ['ma5', 'ma10', 'ma20', 'ma60'].forEach((k) => {
            if (b[k] != null && b[k] > 0) {
              if (b[k] < minP) minP = b[k];
              if (b[k] > maxP) maxP = b[k];
            }
          });
        }
      });
      // Softly include trade plan & main cost if near range
      const refSpan = Math.max(maxP - minP, maxP * 0.05);
      const includeSoft = (val) => {
        if (val != null && val > 0 && val >= minP - refSpan * 0.35 && val <= maxP + refSpan * 0.35) {
          if (val < minP) minP = val;
          if (val > maxP) maxP = val;
        }
      };
      if (showMainCost && chip) {
        includeSoft(chip.avg_cost);
        includeSoft(chip.horizons && chip.horizons.d20 && chip.horizons.d20.main_cost);
      }
      if (showPlan && tradePlan) {
        includeSoft(tradePlan.buy_price);
        includeSoft(tradePlan.sell_price);
        includeSoft(tradePlan.stop_loss_price);
      }

      const padSpan = (maxP - minP) * 0.07 || maxP * 0.03;
      minP -= padSpan;
      maxP += padSpan;

      const yOf = (p) => priceTop + ((maxP - p) / (maxP - minP)) * priceH;
      const n = bars.length;
      const stepX = plotW / n;
      const xOf = (i) => padL + (i + 0.5) * stepX;
      const barW = Math.max(2, Math.min(11, stepX * 0.66));

      // Horizontal price grid
      ctx.strokeStyle = pal.grid;
      ctx.lineWidth = 1;
      ctx.font = '11px -apple-system, sans-serif';
      ctx.fillStyle = pal.text;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const gridRows = 5;
      for (let g = 0; g <= gridRows; g++) {
        const p = maxP - ((maxP - minP) * g) / gridRows;
        const y = Math.round(yOf(p)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
        ctx.fillText(p.toFixed(2), padL - 6, y);
      }

      // Volume separator line
      ctx.beginPath();
      ctx.moveTo(padL, volTop - 4);
      ctx.lineTo(padL + plotW, volTop - 4);
      ctx.stroke();

      // Draw Volume bars
      const maxVol = Math.max(...bars.map((b) => b.volume || 0), 1);
      bars.forEach((b, i) => {
        const cx = xOf(i);
        const isUp = b.close >= b.open;
        const vh = Math.max(1, ((b.volume || 0) / maxVol) * (volH - 4));
        ctx.fillStyle = isUp ? 'rgba(217, 48, 37, 0.55)' : 'rgba(18, 135, 77, 0.55)';
        ctx.fillRect(cx - barW / 2, volBot - vh, barW, vh);
      });
      ctx.fillStyle = pal.text;
      ctx.textAlign = 'right';
      ctx.fillText(fmtVolAxis(maxVol), padL - 6, volTop + 6);

      // Draw Candlesticks
      bars.forEach((b, i) => {
        const cx = Math.round(xOf(i)) + 0.5;
        const isUp = b.close >= b.open;
        const col = isUp ? pal.up : pal.down;
        const yH = yOf(b.high), yL = yOf(b.low);
        const yO = yOf(b.open), yC = yOf(b.close);

        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, yH);
        ctx.lineTo(cx, yL);
        ctx.stroke();

        const top = Math.min(yO, yC);
        const bodyH = Math.max(1.5, Math.abs(yC - yO));
        ctx.fillStyle = col;
        ctx.fillRect(cx - barW / 2, top, barW, bodyH);
      });

      // Draw MA lines
      if (showMA) {
        const maDefs = [
          { k: 'ma5', c: '#f59e0b' },
          { k: 'ma10', c: '#3b82f6' },
          { k: 'ma20', c: '#a855f7' },
          { k: 'ma60', c: '#06b6d4' },
        ];
        maDefs.forEach(({ k, c }) => {
          ctx.save();
          ctx.strokeStyle = c;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          let started = false;
          bars.forEach((b, i) => {
            if (b[k] == null || b[k] <= 0) return;
            const x = xOf(i), y = yOf(b[k]);
            if (!started) { ctx.moveTo(x, y); started = true; }
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
          ctx.restore();
        });
      }

      // Draw Main-Force Cost & Trade Plan overlay lines with badge anti-overlap
      const refLines = [];
      if (showMainCost && chip) {
        const mc20 = chip.horizons && chip.horizons.d20 && chip.horizons.d20.main_cost;
        if (mc20) refLines.push({ val: mc20, color: pal.gold, label: '20日主力成本', dash: [6, 3] });
        if (chip.avg_cost && Math.abs(chip.avg_cost - (mc20 || 0)) / Math.max(chip.avg_cost, 1) > 0.008) {
          refLines.push({ val: chip.avg_cost, color: pal.cyan, label: '筹码均价', dash: [2, 3] });
        }
      }
      if (showPlan && tradePlan) {
        if (tradePlan.sell_price) refLines.push({ val: tradePlan.sell_price, color: pal.up, label: '止盈', dash: [4, 3] });
        if (tradePlan.buy_price) refLines.push({ val: tradePlan.buy_price, color: pal.brand, label: '买价', dash: [4, 3] });
        if (tradePlan.stop_loss_price) refLines.push({ val: tradePlan.stop_loss_price, color: pal.down, label: '止损', dash: [4, 3] });
      }
      const visibleRefs = refLines
        .filter((r) => r.val != null && r.val >= minP && r.val <= maxP)
        .map((r) => ({ ...r, y: Math.round(yOf(r.val)) + 0.5, badgeY: Math.round(yOf(r.val)) + 0.5 }))
        .sort((a, b) => a.y - b.y);
      // Separate closely-spaced badges vertically so labels never collide
      for (let i = 1; i < visibleRefs.length; i++) {
        if (visibleRefs[i].badgeY - visibleRefs[i - 1].badgeY < 18) {
          visibleRefs[i].badgeY = Math.min(priceBot - 9, visibleRefs[i - 1].badgeY + 18);
        }
      }
      visibleRefs.forEach((r) => {
        ctx.save();
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 1.2;
        ctx.setLineDash(r.dash);
        ctx.beginPath();
        ctx.moveTo(padL, r.y);
        ctx.lineTo(padL + plotW, r.y);
        ctx.stroke();
        ctx.restore();
        drawBadge(ctx, `${r.label} ${r.val.toFixed(2)}`, padL + plotW - 3, r.badgeY, r.color, '#fff', true);
      });

      // Draw X-axis dates
      ctx.fillStyle = pal.text;
      ctx.font = '10px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const tickCount = Math.min(5, n);
      for (let t = 0; t < tickCount; t++) {
        const idx = Math.min(n - 1, Math.round((t * (n - 1)) / Math.max(1, tickCount - 1)));
        const lbl = bars[idx].date.slice(5);
        ctx.fillText(lbl, xOf(idx), volBot + 6);
      }

      // Draw Docked CYQ Chip Distribution panel on the right
      if (hasChip) {
        const cLeft = padL + plotW + 10;
        const cW = chipW;
        ctx.save();
        ctx.strokeStyle = pal.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cLeft - 4, priceTop);
        ctx.lineTo(cLeft - 4, priceBot);
        ctx.stroke();

        const curPx = chip.current_price || bars[bars.length - 1].close;
        const hStep = Math.max(2, (priceH / 64) * 0.92);
        chip.histogram.forEach((item) => {
          if (item.price < minP || item.price > maxP) return;
          const y = yOf(item.price);
          const len = Math.max(1, item.rel * (cW - 6));
          ctx.fillStyle = item.price <= curPx ? pal.chipProfit : pal.chipTrapped;
          ctx.fillRect(cLeft, y - hStep / 2, len, hStep);
        });

        // Avg cost marker inside CYQ panel
        if (chip.avg_cost >= minP && chip.avg_cost <= maxP) {
          const yAvg = yOf(chip.avg_cost);
          ctx.strokeStyle = pal.gold;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cLeft, yAvg);
          ctx.lineTo(cLeft + cW - 2, yAvg);
          ctx.stroke();
        }
        // Current price line inside CYQ panel
        if (curPx >= minP && curPx <= maxP) {
          const yCur = yOf(curPx);
          ctx.strokeStyle = pal.fg;
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(cLeft, yCur);
          ctx.lineTo(cLeft + cW - 2, yCur);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Panel title & summary
        ctx.fillStyle = pal.text;
        ctx.font = '600 10px -apple-system, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText('CYQ筹码分布', cLeft, priceTop);
        ctx.fillStyle = pal.up;
        ctx.fillText(`获利 ${chip.profit_ratio_pct ?? '-'}%`, cLeft, volTop);
        ctx.fillStyle = pal.gold;
        ctx.fillText(`均成本 ${chip.avg_cost ?? '-'}`, cLeft, volTop + 15);
        ctx.fillStyle = pal.text;
        ctx.fillText(`90%集中 ${chip.concentration_90_pct ?? '-'}%`, cLeft, volTop + 30);
        ctx.restore();
      }

      // Crosshair
      if (hoverIdx >= 0 && hoverIdx < n) {
        const b = bars[hoverIdx];
        const cx = Math.round(xOf(hoverIdx)) + 0.5;
        const cy = Math.round(yOf(b.close)) + 0.5;
        ctx.save();
        ctx.strokeStyle = pal.cross;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, priceTop);
        ctx.lineTo(cx, volBot);
        ctx.moveTo(padL, cy);
        ctx.lineTo(padL + plotW, cy);
        ctx.stroke();
        ctx.restore();
        drawBadge(ctx, b.close.toFixed(2), 2, cy, pal.fg, pal.bg, false);
      }
    }

    draw();

    bindPointer(
      canvas,
      (mx) => {
        const rect = canvas.getBoundingClientRect();
        const hasChip = showChip && chip && chip.histogram && chip.histogram.length > 0 && rect.width >= 420;
        const chipW = hasChip ? Math.min(132, Math.floor(rect.width * 0.23)) : 0;
        const padL = 56;
        const padR = hasChip ? chipW + 14 : 16;
        const plotW = Math.max(120, rect.width - padL - padR);
        if (mx < padL || mx > padL + plotW || !bars.length) return;
        const idx = Math.max(0, Math.min(bars.length - 1, Math.floor(((mx - padL) / plotW) * bars.length)));
        if (idx !== hoverIdx) {
          hoverIdx = idx;
          draw();
          if (onHover) onHover(bars[idx]);
        }
      },
      () => {
        if (hoverIdx !== -1) {
          hoverIdx = -1;
          draw();
          if (onHover) onHover(null);
        }
      }
    );
  }

  // ==================== 2. INTRADAY 1-MIN CHART (09:30 - 15:00) ====================
  function timeToSlot(hhmm) {
    const [hh, mm] = String(hhmm || '09:30').split(':').map(Number);
    const total = hh * 60 + mm;
    if (total <= 11 * 60 + 30) return Math.max(0, Math.min(120, total - (9 * 60 + 30)));
    return Math.max(121, Math.min(240, 120 + (total - 13 * 60)));
  }

  function renderIntradayChart(canvas, opts) {
    const { intraday = null, onHover = null } = opts || {};
    const points = (intraday && intraday.points) || [];
    const preClose = (intraday && intraday.pre_close) || (points[0] ? points[0].price : 0);
    let hoverIdx = -1;

    function draw() {
      const pal = getPalette();
      const { ctx, w, h } = setupCanvas(canvas);
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, w, h);

      if (!points.length || !preClose) {
        ctx.fillStyle = pal.text;
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('暂无当日分时数据（点击上方「刷新实时分时/资金」可即时拉取）', w / 2, h / 2);
        return;
      }

      const padL = 52, padR = 52, padT = 16, padB = 22;
      const plotW = Math.max(120, w - padL - padR);
      const totalH = h - padT - padB;
      const volH = Math.floor(totalH * 0.22);
      const gapH = 14;
      const priceH = totalH - volH - gapH;
      const priceTop = padT, priceBot = priceTop + priceH;
      const volTop = priceBot + gapH, volBot = volTop + volH;

      let maxDiff = 0;
      points.forEach((p) => {
        maxDiff = Math.max(maxDiff, Math.abs(p.price - preClose), Math.abs((p.avg || p.price) - preClose));
      });
      maxDiff = Math.max(maxDiff * 1.12, preClose * 0.012);
      const maxP = preClose + maxDiff;
      const minP = preClose - maxDiff;

      const xOfSlot = (slot) => padL + (slot / 240) * plotW;
      const yOf = (p) => priceTop + ((maxP - p) / (maxP - minP)) * priceH;

      // Horizontal grid (5 lines symmetric around preClose)
      ctx.lineWidth = 1;
      ctx.font = '11px -apple-system, sans-serif';
      ctx.textBaseline = 'middle';
      for (let g = 0; g <= 4; g++) {
        const p = maxP - ((maxP - minP) * g) / 4;
        const pct = ((p / preClose) - 1) * 100;
        const y = Math.round(yOf(p)) + 0.5;
        ctx.save();
        ctx.strokeStyle = g === 2 ? pal.cross : pal.grid;
        if (g === 2) ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
        ctx.restore();

        const col = g < 2 ? pal.up : (g > 2 ? pal.down : pal.text);
        ctx.fillStyle = col;
        ctx.textAlign = 'right';
        ctx.fillText(p.toFixed(2), padL - 6, y);
        ctx.textAlign = 'left';
        ctx.fillText(`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`, padL + plotW + 6, y);
      }

      // Vertical time grid (09:30, 10:30, 11:30/13:00, 14:00, 15:00)
      const timeMarks = [
        { slot: 0, lbl: '09:30' },
        { slot: 60, lbl: '10:30' },
        { slot: 120, lbl: '11:30/13:00' },
        { slot: 180, lbl: '14:00' },
        { slot: 240, lbl: '15:00' },
      ];
      ctx.strokeStyle = pal.grid;
      ctx.fillStyle = pal.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      timeMarks.forEach((m) => {
        const x = Math.round(xOfSlot(m.slot)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(x, priceTop);
        ctx.lineTo(x, volBot);
        ctx.stroke();
        ctx.fillText(m.lbl, x, volBot + 6);
      });

      // Volume separator
      ctx.beginPath();
      ctx.moveTo(padL, volTop - 4);
      ctx.lineTo(padL + plotW, volTop - 4);
      ctx.stroke();

      // Minute Volume bars
      const maxVol = Math.max(...points.map((p) => p.volume || 0), 1);
      const bw = Math.max(1.2, (plotW / 241) * 0.72);
      points.forEach((p, i) => {
        const x = xOfSlot(timeToSlot(p.time));
        const prev = i > 0 ? points[i - 1].price : preClose;
        const vh = Math.max(1, ((p.volume || 0) / maxVol) * (volH - 4));
        ctx.fillStyle = p.price >= prev ? 'rgba(217, 48, 37, 0.55)' : 'rgba(18, 135, 77, 0.55)';
        ctx.fillRect(x - bw / 2, volBot - vh, bw, vh);
      });
      ctx.fillStyle = pal.text;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(fmtVolAxis(maxVol), padL - 6, volTop);

      // Price area gradient
      ctx.save();
      const grad = ctx.createLinearGradient(0, priceTop, 0, priceBot);
      grad.addColorStop(0, 'rgba(37, 99, 235, 0.22)');
      grad.addColorStop(1, 'rgba(37, 99, 235, 0.01)');
      ctx.beginPath();
      points.forEach((p, i) => {
        const x = xOfSlot(timeToSlot(p.time));
        const y = yOf(p.price);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      const lastX = xOfSlot(timeToSlot(points[points.length - 1].time));
      const firstX = xOfSlot(timeToSlot(points[0].time));
      ctx.lineTo(lastX, priceBot);
      ctx.lineTo(firstX, priceBot);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();

      // VWAP average line (gold)
      ctx.save();
      ctx.strokeStyle = pal.gold;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      points.forEach((p, i) => {
        const x = xOfSlot(timeToSlot(p.time));
        const y = yOf(p.avg || p.price);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();

      // Intraday price line (brand blue)
      ctx.save();
      ctx.strokeStyle = pal.brand;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      points.forEach((p, i) => {
        const x = xOfSlot(timeToSlot(p.time));
        const y = yOf(p.price);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();

      // Crosshair
      if (hoverIdx >= 0 && hoverIdx < points.length) {
        const p = points[hoverIdx];
        const cx = Math.round(xOfSlot(timeToSlot(p.time))) + 0.5;
        const cy = Math.round(yOf(p.price)) + 0.5;
        ctx.save();
        ctx.strokeStyle = pal.cross;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, priceTop);
        ctx.lineTo(cx, volBot);
        ctx.moveTo(padL, cy);
        ctx.lineTo(padL + plotW, cy);
        ctx.stroke();
        ctx.restore();
        drawBadge(ctx, p.price.toFixed(2), 2, cy, pal.brand, '#fff', false);
      }
    }

    draw();

    bindPointer(
      canvas,
      (mx) => {
        const rect = canvas.getBoundingClientRect();
        const padL = 52, padR = 52;
        const plotW = Math.max(120, rect.width - padL - padR);
        if (mx < padL || mx > padL + plotW || !points.length) return;
        const targetSlot = ((mx - padL) / plotW) * 240;
        let best = 0, bestD = Infinity;
        for (let i = 0; i < points.length; i++) {
          const d = Math.abs(timeToSlot(points[i].time) - targetSlot);
          if (d < bestD) { bestD = d; best = i; }
        }
        if (best !== hoverIdx) {
          hoverIdx = best;
          draw();
          if (onHover) onHover(points[best], preClose);
        }
      },
      () => {
        if (hoverIdx !== -1) {
          hoverIdx = -1;
          draw();
          if (onHover) onHover(null, preClose);
        }
      }
    );
  }

  // ==================== 3. INTRADAY CUMULATIVE CAPITAL FLOW CURVES ====================
  function renderIntradayFlowChart(canvas, opts) {
    const { rows = [], onHover = null } = opts || {};
    let hoverIdx = -1;

    function draw() {
      const pal = getPalette();
      const { ctx, w, h } = setupCanvas(canvas);
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, w, h);

      if (!rows.length) {
        ctx.fillStyle = pal.text;
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('暂无当日分时资金流曲线', w / 2, h / 2);
        return;
      }

      const padL = 58, padR = 14, padT = 14, padB = 22;
      const plotW = Math.max(120, w - padL - padR);
      const plotH = Math.max(100, h - padT - padB);

      const keys = ['main_net', 'super_net', 'large_net', 'medium_net', 'small_net'];
      let maxAbs = 10;
      rows.forEach((r) => {
        keys.forEach((k) => { maxAbs = Math.max(maxAbs, Math.abs(r[k] || 0)); });
      });
      maxAbs *= 1.15;

      const xOfSlot = (slot) => padL + (slot / 240) * plotW;
      const yOf = (val) => padT + ((maxAbs - val) / (2 * maxAbs)) * plotH;

      // Grid
      ctx.font = '10px -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let g = 0; g <= 4; g++) {
        const val = maxAbs - (2 * maxAbs * g) / 4;
        const y = Math.round(yOf(val)) + 0.5;
        ctx.save();
        ctx.strokeStyle = g === 2 ? pal.cross : pal.grid;
        if (g === 2) ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = g < 2 ? pal.up : (g > 2 ? pal.down : pal.text);
        ctx.fillText(fmtWan(val), padL - 5, y);
      }

      // Time axis
      ctx.fillStyle = pal.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      [{ s: 0, l: '09:30' }, { s: 120, l: '11:30' }, { s: 240, l: '15:00' }].forEach((m) => {
        ctx.fillText(m.l, xOfSlot(m.s), padT + plotH + 6);
      });

      const lines = [
        { k: 'small_net', c: '#14b8a6', lw: 1.2 },
        { k: 'medium_net', c: '#a855f7', lw: 1.2 },
        { k: 'large_net', c: '#3b82f6', lw: 1.4 },
        { k: 'super_net', c: '#f59e0b', lw: 1.5 },
        { k: 'main_net', c: pal.up, lw: 2.2 },
      ];
      lines.forEach(({ k, c, lw }) => {
        ctx.save();
        ctx.strokeStyle = c;
        ctx.lineWidth = lw;
        ctx.beginPath();
        rows.forEach((r, i) => {
          const x = xOfSlot(timeToSlot(r.time));
          const y = yOf(r[k] || 0);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      });

      if (hoverIdx >= 0 && hoverIdx < rows.length) {
        const r = rows[hoverIdx];
        const cx = Math.round(xOfSlot(timeToSlot(r.time))) + 0.5;
        ctx.save();
        ctx.strokeStyle = pal.cross;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, padT);
        ctx.lineTo(cx, padT + plotH);
        ctx.stroke();
        ctx.restore();
      }
    }

    draw();

    bindPointer(
      canvas,
      (mx) => {
        const rect = canvas.getBoundingClientRect();
        const padL = 58, padR = 14;
        const plotW = Math.max(120, rect.width - padL - padR);
        if (mx < padL || mx > padL + plotW || !rows.length) return;
        const targetSlot = ((mx - padL) / plotW) * 240;
        let best = 0, bestD = Infinity;
        for (let i = 0; i < rows.length; i++) {
          const d = Math.abs(timeToSlot(rows[i].time) - targetSlot);
          if (d < bestD) { bestD = d; best = i; }
        }
        if (best !== hoverIdx) {
          hoverIdx = best;
          draw();
          if (onHover) onHover(rows[best]);
        }
      },
      () => {
        if (hoverIdx !== -1) {
          hoverIdx = -1;
          draw();
          if (onHover) onHover(null);
        }
      }
    );
  }

  // ==================== 4. 20-DAY DAILY MAIN CAPITAL FLOW BARS ====================
  function renderDailyFlowChart(canvas, opts) {
    const { rows = [], onHover = null } = opts || {};
    let hoverIdx = -1;

    function draw() {
      const pal = getPalette();
      const { ctx, w, h } = setupCanvas(canvas);
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, w, h);

      if (!rows.length) {
        ctx.fillStyle = pal.text;
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('暂无近期每日资金流数据', w / 2, h / 2);
        return;
      }

      const padL = 58, padR = 14, padT = 14, padB = 24;
      const plotW = Math.max(120, w - padL - padR);
      const plotH = Math.max(100, h - padT - padB);
      const maxAbs = Math.max(...rows.map((r) => Math.abs(r.main_net || 0)), 10) * 1.18;
      const yZero = padT + plotH / 2;
      const yOf = (val) => yZero - (val / maxAbs) * (plotH / 2);

      // Grid
      ctx.font = '10px -apple-system, sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      [maxAbs, maxAbs / 2, 0, -maxAbs / 2, -maxAbs].forEach((val, idx) => {
        const y = Math.round(yOf(val)) + 0.5;
        ctx.save();
        ctx.strokeStyle = idx === 2 ? pal.cross : pal.grid;
        if (idx === 2) ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = val > 0 ? pal.up : (val < 0 ? pal.down : pal.text);
        ctx.fillText(fmtWan(val), padL - 5, y);
      });

      const n = rows.length;
      const stepX = plotW / n;
      const bw = Math.max(4, Math.min(20, stepX * 0.62));

      rows.forEach((r, i) => {
        const cx = padL + (i + 0.5) * stepX;
        const v = r.main_net || 0;
        const y = yOf(v);
        const top = Math.min(y, yZero);
        const bh = Math.max(1.5, Math.abs(y - yZero));
        const isHover = i === hoverIdx;
        ctx.fillStyle = v >= 0
          ? (isHover ? pal.up : 'rgba(217, 48, 37, 0.78)')
          : (isHover ? pal.down : 'rgba(18, 135, 77, 0.78)');
        ctx.fillRect(cx - bw / 2, top, bw, bh);

        if (n <= 10 || i === 0 || i === n - 1 || i % Math.ceil(n / 5) === 0) {
          ctx.fillStyle = pal.text;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText((r.date || '').slice(5), cx, padT + plotH + 6);
        }
      });

      if (hoverIdx >= 0 && hoverIdx < n) {
        const cx = Math.round(padL + (hoverIdx + 0.5) * stepX) + 0.5;
        ctx.save();
        ctx.strokeStyle = pal.cross;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, padT);
        ctx.lineTo(cx, padT + plotH);
        ctx.stroke();
        ctx.restore();
      }
    }

    draw();

    bindPointer(
      canvas,
      (mx) => {
        const rect = canvas.getBoundingClientRect();
        const padL = 58, padR = 14;
        const plotW = Math.max(120, rect.width - padL - padR);
        if (mx < padL || mx > padL + plotW || !rows.length) return;
        const idx = Math.max(0, Math.min(rows.length - 1, Math.floor(((mx - padL) / plotW) * rows.length)));
        if (idx !== hoverIdx) {
          hoverIdx = idx;
          draw();
          if (onHover) onHover(rows[idx]);
        }
      },
      () => {
        if (hoverIdx !== -1) {
          hoverIdx = -1;
          draw();
          if (onHover) onHover(null);
        }
      }
    );
  }

  global.QuantCharts = {
    renderKlineChart,
    renderIntradayChart,
    renderIntradayFlowChart,
    renderDailyFlowChart,
    fmtWan,
    fmtVol,
  };
})(window);
