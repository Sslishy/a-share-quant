/* A-Share Quant Dashboard SPA (zero-dependency static GitHub Pages app) */
(function () {
  'use strict';

  const STATE = {
    index: null,
    daysCache: {},
    stocksCache: {},
    reviews: null,
    currentTab: 'day',
    currentDate: null,
    sessionFilter: 'all',
    currentStock: null,
    chartMode: 'kline', // 'kline' | 'intraday'
    klinePeriod: 60,    // 30 | 60 | 90
    showMA: true,
    showChip: true,
    showMainCost: true,
    showPlan: true,
    positions: [],
    closedPositions: [],
    serverPositionsPayload: null,
    posLiveQuotes: {},
    posLiveUpdatedAt: null,
    posLocalModified: false,
    editingPosIdx: -1,
    posRefreshing: false,
  };

  const POS_STORAGE_KEY = 'aq_local_positions_v1';
  const POS_SYNC_VER_KEY = 'aq_positions_sync_ver_v1';
  const THEME_STORAGE_KEY = 'aq_theme_v1';

  const FACTOR_LABELS = {
    opening_momentum: '开盘动能',
    volume_surge: '量价主力',
    trend_alignment: '均线拐点',
    breakout_position: '突破/埋伏',
    rsi_health: 'RSI健康',
    volatility_quality: '波动排雷',
    box_breakout_coil: '中枢蓄势',
    elasticity_atr_cap: '市值弹性',
    stealth_main_inflow: '主力暗吸',
    tail_coil_strength: '尾盘承接',
    mild_launch_momentum: '温和启动',
    trend_ma_alignment: '均线共振',
    volume_accumulation: '温和换手',
    tail_strength: '尾盘承接',
    intraday_gain_sweetspot: '日内涨幅',
    volume_turnover_health: '量能换手',
    trend_ma_support: '均线支撑',
    breakout_anti_chase: '防追高',
    rsi_volatility_fit: 'RSI弹性',
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderInlineMd(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  }

  function renderMarkdown(md) {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i].trim();
      if (!line) { i++; continue; }
      if (line.startsWith('### ')) {
        out.push(`<h4 class="md-h3">${renderInlineMd(line.slice(4))}</h4>`);
        i++; continue;
      }
      if (line.startsWith('## ')) {
        out.push(`<h3 class="md-h2">${renderInlineMd(line.slice(3))}</h3>`);
        i++; continue;
      }
      if (line.startsWith('# ')) {
        out.push(`<h2 class="md-h1">${renderInlineMd(line.slice(2))}</h2>`);
        i++; continue;
      }
      if (line.startsWith('> ')) {
        const bq = [];
        while (i < lines.length && lines[i].trim().startsWith('> ')) {
          bq.push(renderInlineMd(lines[i].trim().slice(2)));
          i++;
        }
        out.push(`<blockquote class="md-quote">${bq.join('<br>')}</blockquote>`);
        continue;
      }
      if (line.startsWith('- ')) {
        const items = [];
        while (i < lines.length && lines[i].trim().startsWith('- ')) {
          items.push(`<li>${renderInlineMd(lines[i].trim().slice(2))}</li>`);
          i++;
        }
        out.push(`<ul class="review-changes">${items.join('')}</ul>`);
        continue;
      }
      if (line.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
        const splitRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const headers = splitRow(line);
        i += 2;
        const bodyRows = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          bodyRows.push(splitRow(lines[i]));
          i++;
        }
        out.push(`
          <div class="table-wrap" style="margin:10px 0">
            <table class="data-table">
              <thead><tr>${headers.map((h) => `<th>${renderInlineMd(h)}</th>`).join('')}</tr></thead>
              <tbody>${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${renderInlineMd(c)}</td>`).join('')}</tr>`).join('')}</tbody>
            </table>
          </div>
        `);
        continue;
      }
      out.push(`<p class="md-p">${renderInlineMd(line)}</p>`);
      i++;
    }
    return out.join('');
  }

  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function clsSign(v) {
    if (v == null || !Number.isFinite(Number(v)) || Number(v) === 0) return 'muted';
    return Number(v) > 0 ? 'up' : 'down';
  }

  function fmtPct(v, dec = 2) {
    if (v == null || !Number.isFinite(Number(v))) return '-';
    const n = Number(v);
    return `${n > 0 ? '+' : ''}${n.toFixed(dec)}%`;
  }

  function fmtNum(v, dec = 2) {
    if (v == null || !Number.isFinite(Number(v))) return '-';
    return Number(v).toFixed(dec);
  }

  function fmtWan(v) {
    if (v == null || !Number.isFinite(Number(v))) return '-';
    const n = Number(v);
    const abs = Math.abs(n);
    const sign = n > 0 ? '+' : '';
    if (abs >= 10000) return `${sign}${(n / 10000).toFixed(2)}亿`;
    return `${sign}${n.toFixed(0)}万`;
  }

  function fmtWanAbs(v) {
    if (v == null || !Number.isFinite(Number(v))) return '-';
    const n = Number(v);
    if (Math.abs(n) >= 10000) return `${(n / 10000).toFixed(2)}亿`;
    return `${n.toFixed(0)}万`;
  }

  function statusPill(sim) {
    if (!sim) return '';
    const st = sim.status || '';
    if (st === 'TAKE_PROFIT') return `<span class="pill-tag pill-tp">${esc(sim.status_cn || '触发止盈')}</span>`;
    if (st === 'STOP_LOSS') return `<span class="pill-tag pill-sl">${esc(sim.status_cn || '触发止损')}</span>`;
    if (st === 'UNFILLED') return `<span class="pill-tag pill-neutral">${esc(sim.status_cn || '未成交')}</span>`;
    return `<span class="pill-tag pill-hold">${esc(sim.status_cn || '持仓跟踪')}</span>`;
  }

  async function fetchJson(path) {
    const sep = path.includes('?') ? '&' : '?';
    const resp = await fetch(`${path}${sep}t=${Math.floor(Date.now() / 60000)}`);
    if (!resp.ok) throw new Error(`加载失败 (${resp.status}): ${path}`);
    return resp.json();
  }

  // ==================== THEME ====================
  function initTheme() {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
    updateThemeBtn();
    $('#btnTheme').addEventListener('click', () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (isDark) {
        document.documentElement.removeAttribute('data-theme');
        localStorage.setItem(THEME_STORAGE_KEY, 'light');
      } else {
        document.documentElement.setAttribute('data-theme', 'dark');
        localStorage.setItem(THEME_STORAGE_KEY, 'dark');
      }
      updateThemeBtn();
      if (STATE.currentTab === 'stock' && STATE.currentStock) drawAllStockCharts();
    });
  }

  function updateThemeBtn() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    $('#btnTheme').textContent = isDark ? '☀️' : '🌙';
  }

  // ==================== HEADER & MARKET ====================
  function renderHeaderMarket() {
    const idx = STATE.index;
    if (!idx) return;
    const ms = idx.market_status || {};
    const pills = [];
    if (ms.sh000001) {
      const s = ms.sh000001;
      pills.push(`<span class="mkt-pill">上证 <b class="${clsSign(s.pct_chg)}">${fmtNum(s.price, 2)} (${fmtPct(s.pct_chg)})</b></span>`);
    }
    if (ms.sz399001) {
      const s = ms.sz399001;
      pills.push(`<span class="mkt-pill">深成 <b class="${clsSign(s.pct_chg)}">${fmtNum(s.price, 2)} (${fmtPct(s.pct_chg)})</b></span>`);
    }
    $('#marketPills').innerHTML = pills.join('') || '<span class="mkt-pill muted">休市</span>';

    const fm = idx.formulas || {};
    const mv = fm.morning ? `早盘 v${fm.morning.version}` : '';
    const tv = fm.tail ? `尾盘 v${fm.tail.version}` : '';
    $('#headerVersion').textContent = [mv, tv].filter(Boolean).join(' · ') || '双擎引擎';
    const rollingInfo = getRollingHistoryContext(idx);
    $('#histCount').textContent = String(rollingInfo.twoWeekRows.length);

    // Populate stock selector dropdown
    const sel = $('#stockSelect');
    const dir = idx.stock_directory || [];
    sel.innerHTML = dir.map((s) => {
      const chg = s.pct_chg != null ? ` (${fmtPct(s.pct_chg)})` : '';
      return `<option value="${esc(s.code)}">${esc(s.code)} ${esc(s.name)} ${s.price ? fmtNum(s.price, 2) : ''}${chg}</option>`;
    }).join('');
  }

  // ==================== TAB 1: DAILY PICKS ====================
  async function loadAndRenderDay(dateStr) {
    const idx = STATE.index;
    if (!idx || !idx.days || !idx.days.length) {
      $('#dayContent').innerHTML = '<div class="card"><p class="muted">暂无历史选股数据。</p></div>';
      return;
    }
    const targetDate = (dateStr && idx.days.some((d) => d.date === dateStr)) ? dateStr : idx.latest_date;
    STATE.currentDate = targetDate;

    // Render date pills
    $('#datePills').innerHTML = idx.days.map((d) => {
      const on = d.date === targetDate ? 'on' : '';
      return `<button type="button" class="date-pill ${on}" data-date="${esc(d.date)}">${esc(d.date)}</button>`;
    }).join('');
    $$('#datePills .date-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        location.hash = `#/day/${btn.dataset.date}`;
      });
    });

    if (!STATE.daysCache[targetDate]) {
      $('#dayContent').innerHTML = '<div class="card"><p class="muted"><span class="spinner"></span>正在载入该交易日选股数据…</p></div>';
      try {
        STATE.daysCache[targetDate] = await fetchJson(`data/days/${targetDate}.json`);
      } catch (err) {
        $('#dayContent').innerHTML = `<div class="card"><p class="up">${esc(err.message)}</p></div>`;
        return;
      }
    }
    renderDayContent();
  }

  function setupBadgeHtml(p, session) {
    if (session === 'tail' || p.setup_type === 'tail_coil') {
      return `<span class="pill-tag pill-tail">🌇 尾盘潜伏</span>`;
    }
    if (p.is_ambush || p.setup_type === 'ambush') {
      return `<span class="pill-tag pill-ambush">${esc(p.setup_tag || '🎯 提前埋伏')}</span>`;
    }
    return `<span class="pill-tag pill-breakout">${esc(p.setup_tag || '🚀 主升突破')}</span>`;
  }

  function renderArenaComparison(day) {
    const arena = day && day.version_arena;
    if (!arena) return '';
    const verKeys = Object.keys(arena).sort();
    if (verKeys.length < 2) return '';

    const codeCount = {};
    const codeEngines = {};
    verKeys.forEach((vk) => {
      (arena[vk] || []).forEach((item) => {
        codeCount[item.code] = (codeCount[item.code] || 0) + 1;
        if (!codeEngines[item.code]) codeEngines[item.code] = new Set();
        codeEngines[item.code].add(item.engine_mode || (vk >= '1.3.0' ? 'dual_ambush_regime' : 'classic'));
      });
    });

    const rows = verKeys.map((vk) => {
      const list = arena[vk] || [];
      if (!list.length) return '';
      const first = list[0];
      const isChamp = first.version_status === 'champion' || vk === ((STATE.index && STATE.index.formulas && STATE.index.formulas.morning && STATE.index.formulas.morning.version) || '');
      const cells = [0, 1, 2].map((idx) => {
        const it = list[idx];
        if (!it) return '<td class="muted">-</td>';
        const sim = it.sim || {};
        const tp = it.trade_plan || {};
        const isCrossGen = codeEngines[it.code] && codeEngines[it.code].size >= 2;
        const shared = isCrossGen
          ? ' <span class="pill-tag pill-tp" style="padding:1px 5px;font-size:10px" title="突破版与双模主战版同时选中">🌟跨代共振</span>'
          : (codeCount[it.code] >= 2 ? ' <span class="pill-tag pill-flow-ok" style="padding:1px 4px;font-size:10px" title="同源经典版本同时选中">同系共振</span>' : '');
        const mTag = (it.is_ambush || it.setup_type === 'ambush')
          ? '<span class="pill-tag pill-ambush" style="padding:1px 5px;font-size:10px">🎯埋伏</span>'
          : '<span class="pill-tag pill-breakout" style="padding:1px 5px;font-size:10px">🚀突破</span>';
        return `
          <td>
            <div>
              <a href="#/stock/${esc(it.code)}" class="link-stock">${esc(it.name)}</a>
              <span class="muted num">${esc(it.code)}</span>
              ${mTag}${shared}
            </div>
            <div class="hint num" style="margin:2px 0 0;font-size:11.5px">
              总分 <b>${fmtNum(it.total_score, 1)}</b> · 买 ${fmtNum(tp.buy_price)} · 模拟 <b class="${clsSign(sim.net_ret_pct)}">${fmtPct(sim.net_ret_pct)}</b>
            </div>
          </td>
        `;
      }).join('');

      return `
        <tr>
          <td>
            <b>${isChamp ? '👑 ' : '🏇 '}v${esc(vk)}</b>
            <div class="hint" style="margin:2px 0 0;font-size:11px">${esc(first.version_label || '')}</div>
          </td>
          ${cells}
        </tr>
      `;
    }).join('');

    return `
      <div class="card">
        <div class="card-head">
          <h3>🏇 多版本同台赛马选股对照（每周复盘对比 · 取优去劣）</h3>
          <span class="hint" style="margin:0">同一早盘快照平行打分 · 标注「共振」代表多版本同时看中</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>公式版本</th>
                <th>Top 1 推荐</th>
                <th>Top 2 推荐</th>
                <th>Top 3 推荐</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function regimeBadgeHtml(reg) {
    if (!reg || !reg.code) return '';
    const cls = reg.code === 'BULL_ATTACK'
      ? 'pill-regime-bull'
      : (reg.code === 'BEAR_DEFENSE' ? 'pill-regime-bear' : 'pill-regime-neutral');
    const icon = reg.code === 'BULL_ATTACK' ? '🔥' : (reg.code === 'BEAR_DEFENSE' ? '🛡️' : '⚖️');
    const extra = reg.up_ratio_pct != null ? ` · 红盘 ${Number(reg.up_ratio_pct).toFixed(0)}%` : '';
    return `<span class="pill-tag ${cls}">${icon} ${esc(reg.label || reg.code)}${extra}</span>`;
  }

  function renderPickCard(p, rank, session) {
    const tp = p.trade_plan || {};
    const brief = p.market_brief || {};
    const sim = p.sim || {};
    const livePx = brief.price || p.live_price;
    const liveChg = brief.pct_chg != null ? brief.pct_chg : p.pct_chg;
    const isAmbush = Boolean(p.is_ambush || p.setup_type === 'ambush');

    // Ruler math: map SL -> TP onto [5%, 95%]
    const sl = tp.stop_loss_price || (tp.buy_price * 0.94);
    const sp = tp.sell_price || (tp.buy_price * 1.12);
    const span = Math.max(sp - sl, 0.01);
    const posOf = (v) => Math.max(2, Math.min(98, ((v - sl) / span) * 100));
    const buyL = posOf(tp.buy_low || tp.buy_price);
    const buyR = Math.max(buyL + 4, posOf(tp.buy_high || tp.buy_price));
    const livePos = posOf(livePx);
    const liveDotColor = livePx >= tp.buy_price ? 'var(--up)' : 'var(--down)';

    const factors = p.factors || {};
    const factorRows = Object.entries(factors).map(([k, val]) => `
      <div class="f-row">
        <span class="f-lbl">${esc(FACTOR_LABELS[k] || k)}</span>
        <span class="f-bar"><i style="width:${Math.max(0, Math.min(100, Number(val) || 0))}%"></i></span>
        <span class="f-num num">${Number(val).toFixed(0)}</span>
      </div>
    `).join('');

    const partialInfo = tp.partial_sell_price
      ? `<div class="hint" style="margin:0">次日锁盈参考：<b>${fmtNum(tp.partial_sell_price)}</b> (${fmtPct(tp.partial_tp_pct)}) · 最长 ${tp.max_hold_days || 3} 日</div>`
      : '';

    const reasons = Array.isArray(p.ambush_reasons) ? p.ambush_reasons : [];
    const execMode = tp.execution_mode_cn ? ` · <b>${esc(tp.execution_mode_cn)}</b>` : '';
    const ambushCallout = (reasons.length || tp.execution_mode_cn)
      ? `<div class="ambush-callout ${isAmbush ? 'ambush-highlight' : ''}">${isAmbush ? '🎯 <b>提前埋伏逻辑：</b>' : '🚀 <b>动量逻辑：</b>'}${esc(reasons.join('；'))}${execMode}</div>`
      : '';

    const mc20 = brief.main_cost_20d;
    const vsMc = brief.vs_main_cost_20d_pct;
    const todayMainNet = brief.main_net_today_wan != null ? brief.main_net_today_wan : p.today_main_net_wan;
    const peak2d = p.recent_2d_max_net_wan != null ? p.recent_2d_max_net_wan : brief.recent_2d_max_net_wan;
    const flowStatus = p.flow_status || '';
    const flowOkBadge = (flowStatus.includes('达标'))
      ? ` <span class="pill-tag pill-flow-ok" style="padding:1px 5px;font-size:10px">${esc(flowStatus)}</span>`
      : '';

    const resVers = Array.isArray(p.resonance_versions) ? p.resonance_versions : [];
    const resBadge = resVers.length >= 2
      ? `<span class="pill-tag pill-tp" title="与 ${esc(resVers.join('/'))} 共振选中">🌟 多版共振(${resVers.length})</span>`
      : '';

    return `
      <article class="pick-card ${isAmbush ? 'is-ambush' : ''}">
        <div class="pick-top">
          <div class="pick-title">
            <span class="pick-rank">#${rank}</span>
            <span class="pick-name">${esc(p.name)}</span>
            <span class="pick-code">${esc(p.code)}</span>
            ${setupBadgeHtml(p, session)}
            ${resBadge}
            <span class="pill-tag ${session === 'morning' ? 'pill-morning' : 'pill-tail'}">${session === 'morning' ? '早盘' : '尾盘'} v${esc(p.formula_version || '1.0')}</span>
          </div>
          <div class="score-ring">
            <div class="score-val num">${fmtNum(p.total_score, 1)}</div>
            <div class="score-lbl">量化总分</div>
          </div>
        </div>

        ${ambushCallout}

        <div class="price-hero">
          <div>
            <span class="live-px num ${clsSign(liveChg)}">${fmtNum(livePx, 2)}</span>
            <span class="live-chg num ${clsSign(liveChg)}">${fmtPct(liveChg)}</span>
            <div class="hint" style="margin:2px 0 0;font-size:11px">入选时 ${fmtNum(p.live_price, 2)} · 换手 ${fmtNum(brief.turnover_pct ?? p.turnover_pct, 2)}%</div>
          </div>
          <div class="sim-badge-wrap">
            <div>${statusPill(sim)}</div>
            <div class="num ${clsSign(sim.net_ret_pct)}" style="font-weight:700;margin-top:3px">模拟 ${fmtPct(sim.net_ret_pct)}</div>
          </div>
        </div>

        <div class="plan-grid">
          <div class="plan-cell">
            <span class="k">建议买价</span>
            <span class="v num">${fmtNum(tp.buy_price)}</span>
            <span class="s num">${fmtNum(tp.buy_low)}~${fmtNum(tp.buy_high)}</span>
          </div>
          <div class="plan-cell">
            <span class="k">目标止盈</span>
            <span class="v num up">${fmtNum(tp.sell_price)}</span>
            <span class="s num up">${fmtPct(tp.take_profit_pct)}</span>
          </div>
          <div class="plan-cell">
            <span class="k">纪律止损</span>
            <span class="v num down">${fmtNum(tp.stop_loss_price)}</span>
            <span class="s num down">${fmtPct(tp.stop_loss_pct)}</span>
          </div>
          <div class="plan-cell">
            <span class="k">盈亏比</span>
            <span class="v num">${fmtNum(tp.risk_reward_ratio, 2)}:1</span>
            <span class="s">20日位 ${p.indicators && p.indicators.pos_20d != null ? (p.indicators.pos_20d * 100).toFixed(0) + '%' : '-'}</span>
          </div>
        </div>

        <div class="ruler-wrap">
          <div class="ruler-track">
            <div class="ruler-buy-zone" style="left:${buyL}%;width:${Math.max(3, buyR - buyL)}%"></div>
            <div class="ruler-dot" style="left:${livePos}%;background:${liveDotColor}" title="现价 ${fmtNum(livePx)}"></div>
          </div>
          <div class="ruler-labels num">
            <span>止损 ${fmtNum(sl)}</span>
            <span>买区 ${fmtNum(tp.buy_price)}</span>
            <span>止盈 ${fmtNum(sp)}</span>
          </div>
        </div>
        ${partialInfo}

        <div class="mini-metrics">
          <div class="mini-box">
            <span class="k">今日主力净流入</span>
            <span class="v num ${clsSign(todayMainNet)}">${fmtWan(todayMainNet)}</span>
          </div>
          <div class="mini-box">
            <span class="k">近2日最大净额</span>
            <span class="v num ${clsSign(peak2d)}">${fmtWan(peak2d)}${flowOkBadge}</span>
          </div>
          <div class="mini-box">
            <span class="k">20日主力成本</span>
            <span class="v num gold">${mc20 ? fmtNum(mc20, 2) : '-'}${vsMc != null ? ` <small class="${clsSign(vsMc)}">(${fmtPct(vsMc, 1)})</small>` : ''}</span>
          </div>
          <div class="mini-box">
            <span class="k">筹码获利盘</span>
            <span class="v num ${brief.profit_ratio_pct >= 50 ? 'up' : 'down'}">${brief.profit_ratio_pct != null ? brief.profit_ratio_pct.toFixed(1) + '%' : '-'}</span>
          </div>
        </div>

        <div class="factors-mini">${factorRows}</div>

        <div class="pick-actions">
          <button type="button" class="primary btn-open-stock" data-code="${esc(p.code)}">📊 日线 / 分时 / 资金 / 筹码 →</button>
          <button type="button" class="btn-track-pos" data-code="${esc(p.code)}" data-name="${esc(p.name)}" data-buy="${tp.buy_price || ''}" data-tp="${tp.sell_price || ''}" data-sl="${tp.stop_loss_price || ''}" data-date="${esc(p.date)}">＋ 记持仓</button>
        </div>
      </article>
    `;
  }

  function renderDayContent() {
    const day = STATE.daysCache[STATE.currentDate];
    if (!day) return;
    const sf = STATE.sessionFilter;
    const mList = day.morning || [];
    const ambushList = mList.filter((p) => p.is_ambush || p.setup_type === 'ambush');
    const tList = day.tail || [];
    const regHtml = day.morning_regime ? `<span>🌡 早盘节奏：${regimeBadgeHtml(day.morning_regime)}</span>` : '';

    $('#dayMetaStrip').innerHTML = `
      <span>📅 选股交易日：<b>${esc(day.date)}</b></span>
      <span>🌅 早盘精选：<b>${mList.length}</b> 只（🎯提前埋伏 <b>${ambushList.length}</b> 只）</span>
      <span>🌇 尾盘蓄势：<b>${tList.length}</b> 只</span>
      ${regHtml}
      <span>🕒 数据同步：<b>${esc(day.updated_at || (STATE.index && STATE.index.generated_at) || '-')}</b></span>
    `;

    let html = '';
    if (sf === 'ambush') {
      if (ambushList.length) {
        html += `
          <div class="section-header">
            <h2>🎯 提前埋伏精选（20日低位拐点 / 主力试盘底仓）</h2>
            <span class="pill-tag pill-ambush">提前埋伏 · ${ambushList.length} 只</span>
          </div>
          <div class="picks-grid">
            ${ambushList.map((p, i) => renderPickCard(p, i + 1, 'morning')).join('')}
          </div>
        `;
      } else {
        html = `<div class="card"><p class="muted">该交易日早盘 Top 精选均为「🚀主升突破」模式，暂无「🎯提前埋伏」标的（可切换至「全部」或「尾盘蓄势」查看）。</p></div>`;
      }
    } else {
      if ((sf === 'all' || sf === 'morning') && mList.length) {
        html += `
          <div class="section-header">
            <h2>🌅 早盘双模精选（主升突破 + 提前埋伏）</h2>
            <span class="pill-tag pill-morning">09:33 开盘量化 · Top ${mList.length}</span>
            ${ambushList.length ? `<span class="pill-tag pill-ambush">含 🎯提前埋伏 ${ambushList.length} 只</span>` : ''}
            ${day.morning_regime ? regimeBadgeHtml(day.morning_regime) : ''}
          </div>
          <div class="picks-grid">
            ${mList.map((p, i) => renderPickCard(p, i + 1, 'morning')).join('')}
          </div>
          ${renderArenaComparison(day)}
        `;
      }
      if ((sf === 'all' || sf === 'tail') && tList.length) {
        html += `
          <div class="section-header">
            <h2>🌇 尾盘主力暗吸与中枢潜伏精选</h2>
            <span class="pill-tag pill-tail">14:30 尾盘潜伏 · Top ${tList.length}</span>
          </div>
          <div class="picks-grid">
            ${tList.map((p, i) => renderPickCard(p, i + 1, 'tail')).join('')}
          </div>
          ${day.tail_version_arena ? renderArenaComparison({ version_arena: day.tail_version_arena }) : ''}
        `;
      }
    }
    if (!html) {
      html = `<div class="card"><p class="muted">该日期在当前筛选条件下暂无选股记录。</p></div>`;
    }
    $('#dayContent').innerHTML = html;

    $$('#dayContent .btn-open-stock').forEach((btn) => {
      btn.addEventListener('click', () => {
        location.hash = `#/stock/${btn.dataset.code}`;
      });
    });
    $$('#dayContent .btn-track-pos').forEach((btn) => {
      btn.addEventListener('click', () => {
        prefillPositionForm({
          code: btn.dataset.code,
          name: btn.dataset.name,
          cost: btn.dataset.buy,
          tp: btn.dataset.tp,
          sl: btn.dataset.sl,
          date: btn.dataset.date,
        });
        location.hash = '#/review';
      });
    });
  }

  // ==================== TAB 2: STOCK DEEP DIVE ====================
  async function loadAndRenderStock(code, forceLive = false) {
    const cleanCode = String(code || '').trim();
    if (!cleanCode) return;

    if ($('#stockSelect').querySelector(`option[value="${cleanCode}"]`)) {
      $('#stockSelect').value = cleanCode;
    }

    if (!forceLive && STATE.stocksCache[cleanCode]) {
      STATE.currentStock = STATE.stocksCache[cleanCode];
      renderStockDetail();
      return;
    }

    $('#stockDetailBox').innerHTML = `<div class="card"><p class="muted"><span class="spinner"></span>正在载入 ${esc(cleanCode)} 的日线、分时、资金流与筹码数据…</p></div>`;

    let bundle = null;
    if (!forceLive) {
      try {
        bundle = await fetchJson(`data/stocks/${cleanCode}.json`);
      } catch (_) {
        bundle = null;
      }
    } else {
      bundle = STATE.stocksCache[cleanCode] || null;
      if (!bundle) {
        try { bundle = await fetchJson(`data/stocks/${cleanCode}.json`); } catch (_) { bundle = null; }
      }
    }

    if (!bundle || forceLive) {
      try {
        bundle = await window.QuantLive.refreshStockLive(cleanCode, bundle);
        const rf = bundle._refreshed || {};
        const pts = (bundle.intraday && bundle.intraday.points) || [];
        const lastT = pts.length ? pts[pts.length - 1].time : '';
        if (rf.intraday) {
          toast(`已实时刷新 ${bundle.name}（分时至 ${lastT} · ${pts.length} 根）`);
        } else {
          toast(`已刷新 ${bundle.name} 实时行情，分时接口暂不可用`);
        }
      } catch (err) {
        if (!bundle) {
          $('#stockDetailBox').innerHTML = `<div class="card"><p class="up">未能加载 ${esc(cleanCode)}：${esc(err.message)}</p></div>`;
          return;
        }
        toast('实时接口暂不可用，已显示最近推送快照');
      }
    }

    STATE.stocksCache[cleanCode] = bundle;
    STATE.currentStock = bundle;
    renderStockDetail();
  }

  function renderStockDetail() {
    const s = STATE.currentStock;
    if (!s) return;
    const q = s.quote || {};
    const cf = s.capital_flow || {};
    const cfSum = cf.summary || {};
    const tf = q.today_flow || null;
    const chip = s.chip_cost || {};
    const hz = chip.horizons || {};
    const latestPick = (s.pick_history && s.pick_history[0]) || null;

    $('#stockSourceHint').textContent = `${s.name} (${s.code}) · 数据时间：${s.updated_at || '-'} ${s._live ? '· 实时拉取模式' : '· 静态快照模式（可点右侧按钮实时刷新）'}`;

    // Cost state diagnosis
    let costTag = '<span class="pill-tag pill-neutral">成本评估中</span>';
    if (hz.d20 && hz.d20.vs_main_pct != null) {
      const d = hz.d20.vs_main_pct;
      if (d > 12) costTag = `<span class="pill-tag pill-sl">高于20日主力成本 +${d.toFixed(1)}%（注意获利回吐）</span>`;
      else if (d >= 0) costTag = `<span class="pill-tag pill-tp">高于20日主力成本 +${d.toFixed(1)}%（主力浮盈控盘区）</span>`;
      else if (d >= -6) costTag = `<span class="pill-tag pill-hold">贴近/略低于20日主力成本 ${d.toFixed(1)}%（主力成本支撑区）</span>`;
      else costTag = `<span class="pill-tag pill-tail">显著低于20日主力成本 ${d.toFixed(1)}%（主力被套/弱势区）</span>`;
    }

    // Trade plan banner if picked historically
    let pickBanner = '';
    if (s.pick_history && s.pick_history.length) {
      const rows = s.pick_history.map((h) => {
        const tp = h.trade_plan || {};
        return `
          <tr>
            <td class="num">${esc(h.date)}</td>
            <td>
              <span class="pill-tag ${h.session === 'morning' ? 'pill-morning' : 'pill-tail'}">${h.session === 'morning' ? '早盘' : '尾盘'} v${esc(h.formula_version || '1.0')}</span>
              ${setupBadgeHtml(h, h.session)}
            </td>
            <td class="num"><b>${fmtNum(h.total_score, 1)}</b></td>
            <td class="num">${fmtNum(tp.buy_price)} (${fmtNum(tp.buy_low)}~${fmtNum(tp.buy_high)})</td>
            <td class="num up">${fmtNum(tp.sell_price)} (${fmtPct(tp.take_profit_pct)})</td>
            <td class="num down">${fmtNum(tp.stop_loss_price)} (${fmtPct(tp.stop_loss_pct)})</td>
            <td class="num">${fmtNum(tp.risk_reward_ratio, 2)}:1</td>
            <td>${statusPill(h.sim)}</td>
            <td class="num ${clsSign(h.sim && h.sim.net_ret_pct)}"><b>${fmtPct(h.sim && h.sim.net_ret_pct)}</b></td>
          </tr>
        `;
      }).join('');
      pickBanner = `
        <div class="card">
          <div class="card-head">
            <h3>🎯 量化入选与交易计划记录</h3>
            <button type="button" id="btnStockTrackPos" class="btn-outline">＋ 加入本地持仓</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>入选日</th><th>策略</th><th class="num">总分</th><th class="num">建议买入区间</th><th class="num">止盈目标</th><th class="num">纪律止损</th><th class="num">盈亏比</th><th>状态</th><th class="num">模拟收益</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    // Today's 5-tier inflow/outflow bars
    let flowBarsHtml = '<p class="muted">暂无当日分档流入/流出明细。</p>';
    if (tf) {
      const tiers = [
        { k: 'main', label: '主力资金（超大+大）' },
        { k: 'super_large', label: '超大单' },
        { k: 'large', label: '大单' },
        { k: 'medium', label: '中单' },
        { k: 'small', label: '小单（散户）' },
      ];
      const maxBar = Math.max(
        ...tiers.map((t) => Math.max((tf[t.k] && tf[t.k].inflow) || 0, (tf[t.k] && tf[t.k].outflow) || 0)),
        1
      );
      flowBarsHtml = `
        <div class="flow-breakdown">
          ${tiers.map((t) => {
            const d = tf[t.k] || { inflow: 0, outflow: 0, net: 0, ratio: 0 };
            const wIn = Math.min(100, (d.inflow / maxBar) * 100);
            const wOut = Math.min(100, (d.outflow / maxBar) * 100);
            return `
              <div class="fb-row">
                <div class="fb-head">
                  <span><b>${t.label}</b></span>
                  <span class="num ${clsSign(d.net)}">净额 <b>${fmtWan(d.net)}</b> (${fmtPct(d.ratio)})</span>
                </div>
                <div class="fb-bars">
                  <div class="fb-side left">
                    <span class="num up">入 ${fmtWanAbs(d.inflow)}</span>
                    <div class="fb-track"><div class="fb-fill-in" style="width:${wIn}%"></div></div>
                  </div>
                  <div class="fb-side">
                    <div class="fb-track"><div class="fb-fill-out" style="width:${wOut}%"></div></div>
                    <span class="num down">出 ${fmtWanAbs(d.outflow)}</span>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    // Horizon main-force cost table
    const horizonRows = [
      { k: 'd5', label: '近 5 日' },
      { k: 'd10', label: '近 10 日' },
      { k: 'd20', label: '近 20 日' },
      { k: 'd60', label: '近 60 日' },
    ].map(({ k, label }) => {
      const row = hz[k] || {};
      return `
        <tr>
          <td><b>${label}</b></td>
          <td class="num gold"><b>${fmtNum(row.main_cost)}</b></td>
          <td class="num">${fmtNum(row.vwap)}</td>
          <td class="num ${clsSign(row.vs_main_pct)}"><b>${fmtPct(row.vs_main_pct)}</b></td>
        </tr>
      `;
    }).join('');

    // Recent daily capital flow table (collapsible)
    const dailyFlowRows = (cf.daily || []).slice().reverse().map((r) => `
      <tr>
        <td class="num">${esc(r.date)}</td>
        <td class="num">${fmtNum(r.close)}</td>
        <td class="num ${clsSign(r.pct_chg)}">${fmtPct(r.pct_chg)}</td>
        <td class="num ${clsSign(r.main_net)}"><b>${fmtWan(r.main_net)}</b></td>
        <td class="num ${clsSign(r.main_ratio)}">${fmtPct(r.main_ratio)}</td>
        <td class="num ${clsSign(r.super_net)}">${fmtWan(r.super_net)}</td>
        <td class="num ${clsSign(r.large_net)}">${fmtWan(r.large_net)}</td>
        <td class="num ${clsSign(r.small_net)}">${fmtWan(r.small_net)}</td>
      </tr>
    `).join('');

    $('#stockDetailBox').innerHTML = `
      <div class="card">
        <div class="quote-banner">
          <div class="qb-left">
            <h2>${esc(s.name)} <span class="code-tag">${esc(s.code)}</span></h2>
            <div class="qb-price-row">
              <span class="qb-price num ${clsSign(q.pct_chg)}">${fmtNum(q.price, 2)}</span>
              <span class="qb-chg num ${clsSign(q.pct_chg)}">${fmtPct(q.pct_chg)}</span>
              ${costTag}
            </div>
          </div>
          <div class="qb-stats num">
            <div class="qb-stat"><span class="k">今开 / 昨收</span><span class="v">${fmtNum(q.open)} / ${fmtNum(q.pre_close)}</span></div>
            <div class="qb-stat"><span class="k">最高 / 最低</span><span class="v"><span class="up">${fmtNum(q.high)}</span> / <span class="down">${fmtNum(q.low)}</span></span></div>
            <div class="qb-stat"><span class="k">换手 / 量比</span><span class="v">${fmtNum(q.turnover_pct)}% / ${fmtNum(q.volume_ratio)}</span></div>
            <div class="qb-stat"><span class="k">成交额 / 流通值</span><span class="v">${fmtWanAbs(q.amount_wan)} / ${fmtNum(q.float_cap_yi, 0)}亿</span></div>
          </div>
        </div>
      </div>

      ${pickBanner}

      <!-- 主图：日线 K线 + CYQ 筹码 / 今日分时 -->
      <div class="card">
        <div class="chart-toolbar">
          <div class="chart-tabs" id="mainChartTabs">
            <button type="button" data-mode="kline" class="${STATE.chartMode === 'kline' ? 'on' : ''}">🕯 日线 K 线 + 筹码</button>
            <button type="button" data-mode="intraday" class="${STATE.chartMode === 'intraday' ? 'on' : ''}">⏱ 今日分时图</button>
          </div>
          <div class="chart-controls" id="klineControls" ${STATE.chartMode === 'intraday' ? 'hidden' : ''}>
            <div class="period-btns" id="periodBtns">
              <button type="button" data-p="30" class="${STATE.klinePeriod === 30 ? 'on' : ''}">30日</button>
              <button type="button" data-p="60" class="${STATE.klinePeriod === 60 ? 'on' : ''}">60日</button>
              <button type="button" data-p="90" class="${STATE.klinePeriod === 90 ? 'on' : ''}">90日</button>
            </div>
            <label class="chk-lbl"><input type="checkbox" id="chkMA" ${STATE.showMA ? 'checked' : ''}>均线</label>
            <label class="chk-lbl"><input type="checkbox" id="chkChip" ${STATE.showChip ? 'checked' : ''}>CYQ筹码</label>
            <label class="chk-lbl"><input type="checkbox" id="chkCost" ${STATE.showMainCost ? 'checked' : ''}>主力成本线</label>
            <label class="chk-lbl"><input type="checkbox" id="chkPlan" ${STATE.showPlan ? 'checked' : ''}>买卖计划线</label>
          </div>
        </div>
        <div class="chart-readout" id="mainReadout">移动鼠标或手指悬停图表查看逐日 / 逐分钟明细</div>
        <div class="chart-stage chart-main-wrap">
          <canvas id="mainCanvas"></canvas>
        </div>
        <div class="chart-legend" id="mainLegend"></div>
      </div>

      <!-- 双栏：近期主力成本 & 筹码分布  |  当日资金流入与流出明细 -->
      <div class="analytics-grid">
        <div class="card">
          <div class="card-head">
            <h3>🧱 近期主力成本 &amp; CYQ 筹码分布</h3>
            <span class="hint" style="margin:0">基于120日换手率衰减 + 主力净流入加权</span>
          </div>
          <div class="chip-summary-grid">
            <div class="stat-tile">
              <div class="k">市场平均持仓成本</div>
              <div class="v num gold">${fmtNum(chip.avg_cost)}</div>
              <div class="s num">现价偏离 <b class="${clsSign(chip.vs_avg_cost_pct)}">${fmtPct(chip.vs_avg_cost_pct)}</b></div>
            </div>
            <div class="stat-tile">
              <div class="k">筹码密集主峰价</div>
              <div class="v num">${fmtNum(chip.peak_price)}</div>
              <div class="s num">90%集中度 ${fmtNum(chip.concentration_90_pct)}%</div>
            </div>
          </div>

          <div class="profit-bar-wrap">
            <div class="profit-bar-head num">
              <span class="up">获利筹码 ${fmtNum(chip.profit_ratio_pct, 1)}%</span>
              <span style="color:#60a5fa">套牢筹码 ${fmtNum(chip.trapped_ratio_pct, 1)}%</span>
            </div>
            <div class="profit-bar">
              <div class="p-win" style="width:${Math.max(0, Math.min(100, chip.profit_ratio_pct || 0))}%"></div>
              <div class="p-loss"></div>
            </div>
            <div class="hint num" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px">
              <span>90%成本区间：<b>${chip.range_90 ? chip.range_90.join(' ~ ') : '-'}</b></span>
              <span>70%成本区间：<b>${chip.range_70 ? chip.range_70.join(' ~ ') : '-'}</b>（集中度 ${fmtNum(chip.concentration_70_pct)}%）</span>
            </div>
          </div>

          <div class="table-wrap">
            <table class="data-table compact-table">
              <thead><tr><th>周期</th><th class="num">主力成本</th><th class="num">VWAP均价</th><th class="num">现价偏离</th></tr></thead>
              <tbody>${horizonRows}</tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>💰 当日资金流入与流出明细</h3>
            <span class="hint" style="margin:0">单位：万元（超大单+大单 = 主力）</span>
          </div>
          ${flowBarsHtml}
          <div class="chip-summary-grid" style="margin-top:8px;margin-bottom:0">
            <div class="stat-tile">
              <div class="k">近 5 日主力净流入</div>
              <div class="v num ${clsSign(cfSum.net_5d_wan)}">${fmtWan(cfSum.net_5d_wan)}</div>
              <div class="s">连续 ${cfSum.streak_days > 0 ? `<b class="up">净流入 ${cfSum.streak_days} 日</b>` : (cfSum.streak_days < 0 ? `<b class="down">净流出 ${Math.abs(cfSum.streak_days)} 日</b>` : '0 日')}</div>
            </div>
            <div class="stat-tile">
              <div class="k">近 20 日主力净流入</div>
              <div class="v num ${clsSign(cfSum.net_20d_wan)}">${fmtWan(cfSum.net_20d_wan)}</div>
              <div class="s">20日中净流入 <b>${cfSum.inflow_days_20d ?? '-'} / ${cfSum.total_days ?? '-'}</b> 天</div>
            </div>
          </div>
        </div>
      </div>

      <!-- 双栏图表：近20日主力资金柱状图 | 当日分时资金流曲线 -->
      <div class="analytics-grid">
        <div class="card">
          <div class="card-head">
            <h3>📊 近 20 日主力资金净流入 / 流出</h3>
            <span class="hint num" style="margin:0">10日累计：<b class="${clsSign(cfSum.net_10d_wan)}">${fmtWan(cfSum.net_10d_wan)}</b></span>
          </div>
          <div class="chart-readout" id="dailyFlowReadout">悬停柱状图查看每日主力、超大单、大单、散户净额</div>
          <div class="chart-stage chart-sub-wrap"><canvas id="dailyFlowCanvas"></canvas></div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3>🌊 当日分时主力资金流曲线</h3>
            <span class="hint" style="margin:0">09:30 ~ 15:00 累计净流入</span>
          </div>
          <div class="chart-readout" id="intraFlowReadout">悬停曲线查看分时累计资金动向</div>
          <div class="chart-stage chart-sub-wrap"><canvas id="intraFlowCanvas"></canvas></div>
          <div class="chart-legend">
            <span><i class="lg-dot" style="background:var(--up)"></i>主力</span>
            <span><i class="lg-dot" style="background:#f59e0b"></i>超大单</span>
            <span><i class="lg-dot" style="background:#3b82f6"></i>大单</span>
            <span><i class="lg-dot" style="background:#a855f7"></i>中单</span>
            <span><i class="lg-dot" style="background:#14b8a6"></i>小单</span>
          </div>
        </div>
      </div>

      <div class="card">
        <details>
          <summary style="cursor:pointer;font-weight:600">📋 展开查看近 20 日资金流入/流出明细表</summary>
          <div class="table-wrap" style="margin-top:10px">
            <table class="data-table">
              <thead><tr><th>日期</th><th class="num">收盘价</th><th class="num">涨跌幅</th><th class="num">主力净流入</th><th class="num">主力净占比</th><th class="num">超大单</th><th class="num">大单</th><th class="num">小单</th></tr></thead>
              <tbody>${dailyFlowRows || '<tr><td colspan="8" class="muted">暂无数据</td></tr>'}</tbody>
            </table>
          </div>
        </details>
      </div>
    `;

    // Bind interactive controls
    $$('#mainChartTabs button').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.chartMode = btn.dataset.mode;
        $$('#mainChartTabs button').forEach((b) => b.classList.toggle('on', b.dataset.mode === STATE.chartMode));
        $('#klineControls').hidden = STATE.chartMode === 'intraday';
        drawMainChart();
      });
    });
    $$('#periodBtns button').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.klinePeriod = Number(btn.dataset.p);
        $$('#periodBtns button').forEach((b) => b.classList.toggle('on', Number(b.dataset.p) === STATE.klinePeriod));
        drawMainChart();
      });
    });
    const bindChk = (id, key) => {
      const el = $(id);
      if (el) el.addEventListener('change', () => { STATE[key] = el.checked; drawMainChart(); });
    };
    bindChk('#chkMA', 'showMA');
    bindChk('#chkChip', 'showChip');
    bindChk('#chkCost', 'showMainCost');
    bindChk('#chkPlan', 'showPlan');

    const trackBtn = $('#btnStockTrackPos');
    if (trackBtn && latestPick) {
      trackBtn.addEventListener('click', () => {
        const tp = latestPick.trade_plan || {};
        prefillPositionForm({
          code: s.code,
          name: s.name,
          cost: tp.buy_price || q.price || '',
          tp: tp.sell_price || '',
          sl: tp.stop_loss_price || '',
          date: latestPick.date || '',
        });
        location.hash = '#/review';
      });
    }

    drawAllStockCharts();
  }

  function drawMainChart() {
    const s = STATE.currentStock;
    const canvas = $('#mainCanvas');
    if (!s || !canvas) return;
    const latestPick = (s.pick_history && s.pick_history[0]) || null;

    if (STATE.chartMode === 'kline') {
      const full = s.kline || [];
      const bars = full.slice(-STATE.klinePeriod);
      const last = bars[bars.length - 1];
      const setReadout = (b) => {
        const x = b || last;
        if (!x) return;
        $('#mainReadout').innerHTML = `
          <b>${esc(x.date)}</b>
          <span>开 <b>${fmtNum(x.open)}</b></span>
          <span>高 <b class="up">${fmtNum(x.high)}</b></span>
          <span>低 <b class="down">${fmtNum(x.low)}</b></span>
          <span>收 <b class="${clsSign(x.pct_chg)}">${fmtNum(x.close)} (${fmtPct(x.pct_chg)})</b></span>
          <span>换手 <b>${fmtNum(x.turnover)}%</b></span>
          <span style="color:#f59e0b">MA5 ${fmtNum(x.ma5)}</span>
          <span style="color:#3b82f6">MA10 ${fmtNum(x.ma10)}</span>
          <span style="color:#a855f7">MA20 ${fmtNum(x.ma20)}</span>
        `;
      };
      setReadout(last);
      $('#mainLegend').innerHTML = `
        <span><i class="lg-dot" style="background:#f59e0b"></i>MA5</span>
        <span><i class="lg-dot" style="background:#3b82f6"></i>MA10</span>
        <span><i class="lg-dot" style="background:#a855f7"></i>MA20</span>
        <span><i class="lg-dot" style="background:#06b6d4"></i>MA60</span>
        <span><i class="lg-dot" style="background:var(--gold)"></i>20日主力成本</span>
        <span><i class="lg-dot" style="background:var(--up)"></i>右侧红色=获利筹码</span>
        <span><i class="lg-dot" style="background:#3b82f6"></i>右侧蓝灰=套牢筹码</span>
      `;
      window.QuantCharts.renderKlineChart(canvas, {
        bars,
        chip: s.chip_cost,
        tradePlan: latestPick ? latestPick.trade_plan : null,
        showMA: STATE.showMA,
        showChip: STATE.showChip,
        showMainCost: STATE.showMainCost,
        showPlan: STATE.showPlan,
        onHover: setReadout,
      });
    } else {
      const intra = s.intraday || {};
      const pts = intra.points || [];
      const preClose = intra.pre_close || (s.quote && s.quote.pre_close) || 0;
      const last = pts[pts.length - 1];
      const setIntraReadout = (p, pc) => {
        const x = p || last;
        if (!x) {
          $('#mainReadout').textContent = '暂无分时数据';
          return;
        }
        const pct = pc > 0 ? ((x.price / pc) - 1) * 100 : 0;
        $('#mainReadout').innerHTML = `
          <b>${esc(intra.date || '')} ${esc(x.time)}</b>
          <span>分时价 <b class="${clsSign(pct)}">${fmtNum(x.price)} (${fmtPct(pct)})</b></span>
          <span class="gold">均价(VWAP) <b>${fmtNum(x.avg)}</b></span>
          <span>分钟成交 <b>${window.QuantCharts.fmtVol(x.volume)}</b></span>
        `;
      };
      setIntraReadout(last, preClose);
      $('#mainLegend').innerHTML = `
        <span><i class="lg-dot" style="background:var(--brand)"></i>分时价格</span>
        <span><i class="lg-dot" style="background:var(--gold)"></i>日内均价 (VWAP)</span>
        <span><i class="lg-dot" style="background:var(--muted)"></i>昨收基准 ${fmtNum(preClose)}</span>
      `;
      window.QuantCharts.renderIntradayChart(canvas, {
        intraday: intra,
        onHover: setIntraReadout,
      });
    }
  }

  function drawAllStockCharts() {
    const s = STATE.currentStock;
    if (!s) return;
    drawMainChart();

    const dailyRows = (s.capital_flow && s.capital_flow.daily) || [];
    const dailyCanvas = $('#dailyFlowCanvas');
    if (dailyCanvas) {
      const setDF = (r) => {
        const x = r || dailyRows[dailyRows.length - 1];
        if (!x) return;
        $('#dailyFlowReadout').innerHTML = `
          <b>${esc(x.date)}</b>
          <span>主力 <b class="${clsSign(x.main_net)}">${fmtWan(x.main_net)}</b> (${fmtPct(x.main_ratio)})</span>
          <span>超大单 <b class="${clsSign(x.super_net)}">${fmtWan(x.super_net)}</b></span>
          <span>大单 <b class="${clsSign(x.large_net)}">${fmtWan(x.large_net)}</b></span>
          <span>小单 <b class="${clsSign(x.small_net)}">${fmtWan(x.small_net)}</b></span>
        `;
      };
      setDF(null);
      window.QuantCharts.renderDailyFlowChart(dailyCanvas, { rows: dailyRows, onHover: setDF });
    }

    const intraRows = (s.capital_flow && s.capital_flow.intraday) || [];
    const intraCanvas = $('#intraFlowCanvas');
    if (intraCanvas) {
      const setIF = (r) => {
        const x = r || intraRows[intraRows.length - 1];
        if (!x) return;
        $('#intraFlowReadout').innerHTML = `
          <b>${esc(x.time)}</b>
          <span>主力 <b class="${clsSign(x.main_net)}">${fmtWan(x.main_net)}</b></span>
          <span>超大 <b class="${clsSign(x.super_net)}">${fmtWan(x.super_net)}</b></span>
          <span>大单 <b class="${clsSign(x.large_net)}">${fmtWan(x.large_net)}</b></span>
          <span>中单 <b class="${clsSign(x.medium_net)}">${fmtWan(x.medium_net)}</b></span>
          <span>小单 <b class="${clsSign(x.small_net)}">${fmtWan(x.small_net)}</b></span>
        `;
      };
      setIF(null);
      window.QuantCharts.renderIntradayFlowChart(intraCanvas, { rows: intraRows, onHover: setIF });
    }
  }

  // ==================== TAB 3: HISTORY (ROLLING 2-WEEK WINDOW: LAST WEEK + THIS WEEK) ====================
  function getRollingHistoryContext(idx) {
    const allRows = (idx && idx.history) || [];
    // Compute live Asia/Shanghai (UTC+8) Monday bounds so the window auto-rolls every Monday 00:00
    const now = new Date();
    const shMs = now.getTime() + (now.getTimezoneOffset() + 480) * 60000;
    const sh = new Date(shMs);
    const dayOffset = (sh.getDay() + 6) % 7; // 0=Mon .. 6=Sun
    const thisMonDate = new Date(sh.getFullYear(), sh.getMonth(), sh.getDate() - dayOffset);
    const lastMonDate = new Date(thisMonDate.getFullYear(), thisMonDate.getMonth(), thisMonDate.getDate() - 7);
    const lastSunDate = new Date(thisMonDate.getFullYear(), thisMonDate.getMonth(), thisMonDate.getDate() - 1);
    const thisSunDate = new Date(thisMonDate.getFullYear(), thisMonDate.getMonth(), thisMonDate.getDate() + 6);
    const fmt = (d) => {
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    };

    let win = {
      start_date: fmt(lastMonDate),
      end_date: fmt(thisSunDate),
      last_week_start: fmt(lastMonDate),
      last_week_end: fmt(lastSunDate),
      this_week_start: fmt(thisMonDate),
      this_week_end: fmt(thisSunDate),
    };

    let twoWeekRows = allRows.filter((r) => r.date >= win.start_date && r.date <= win.end_date);
    if (!twoWeekRows.length && idx && idx.rolling_window && idx.rolling_window.start_date) {
      win = idx.rolling_window;
      twoWeekRows = allRows.filter((r) => r.date >= win.start_date && r.date <= win.end_date);
    }
    return { win, twoWeekRows };
  }

  function calcHistoryStats(items) {
    const filled = items.filter((x) => x.sim && x.sim.filled);
    const wins = filled.filter((x) => Number(x.sim.net_ret_pct) > 0);
    const tpCnt = filled.filter((x) => x.sim.status === 'TAKE_PROFIT').length;
    const slCnt = filled.filter((x) => x.sim.status === 'STOP_LOSS').length;
    const sumRet = filled.reduce((acc, x) => acc + Number(x.sim.net_ret_pct || 0), 0);
    const avgRet = filled.length ? sumRet / filled.length : 0;
    return {
      total: items.length,
      filled: filled.length,
      wins: wins.length,
      win_rate_pct: filled.length ? Number(((wins.length / filled.length) * 100).toFixed(1)) : 0,
      tp_count: tpCnt,
      sl_count: slCnt,
      holding_count: filled.length - tpCnt - slCnt,
      avg_ret_pct: Number(avgRet.toFixed(2)),
      sum_ret_pct: Number(sumRet.toFixed(2)),
    };
  }

  function renderHistoryKpisForScope(scopeRows, scopeLabel) {
    const stAll = calcHistoryStats(scopeRows);
    const morningRows = scopeRows.filter((x) => x.session === 'morning');
    const ambushRows = morningRows.filter((x) => x.is_ambush || x.setup_type === 'ambush');
    const tailRows = scopeRows.filter((x) => x.session === 'tail');
    const stM = calcHistoryStats(morningRows);
    const stA = calcHistoryStats(ambushRows);
    const stT = calcHistoryStats(tailRows);

    $('#historyKpis').innerHTML = `
      <div class="kpi-card">
        <div class="k">${esc(scopeLabel)}选股（早盘 / 尾盘）</div>
        <div class="v num">${stAll.total || 0}</div>
        <div class="s">早盘 ${stM.total || 0} 只（🎯埋伏 ${stA.total || 0}）· 尾盘 ${stT.total || 0} 只</div>
      </div>
      <div class="kpi-card">
        <div class="k">模拟总胜率（含千1.5成本）</div>
        <div class="v num ${stAll.win_rate_pct >= 50 ? 'up' : 'down'}">${fmtNum(stAll.win_rate_pct, 1)}%</div>
        <div class="s">盈利 ${stAll.wins || 0} / 已成交 ${stAll.filled || 0}</div>
      </div>
      <div class="kpi-card">
        <div class="k">单笔平均净收益率</div>
        <div class="v num ${clsSign(stAll.avg_ret_pct)}">${fmtPct(stAll.avg_ret_pct)}</div>
        <div class="s">早盘 ${fmtPct(stM.avg_ret_pct)} · 尾盘 ${fmtPct(stT.avg_ret_pct)}</div>
      </div>
      <div class="kpi-card">
        <div class="k">🎯 提前埋伏专项表现</div>
        <div class="v num ${clsSign(stA.avg_ret_pct)}" style="color:var(--purple)">${stA.total ? fmtNum(stA.win_rate_pct, 1) + '%' : '-'}</div>
        <div class="s">样本 ${stA.total || 0} 只 · 均收益 <b class="${clsSign(stA.avg_ret_pct)}">${fmtPct(stA.avg_ret_pct)}</b></div>
      </div>
      <div class="kpi-card">
        <div class="k">止盈 / 止损 / 持仓中</div>
        <div class="v num"><span class="up">${stAll.tp_count || 0}</span> / <span class="down">${stAll.sl_count || 0}</span> / ${stAll.holding_count || 0}</div>
        <div class="s">等权累计贡献 ${fmtPct(stAll.sum_ret_pct)}</div>
      </div>
    `;
  }

  function renderHistory() {
    const idx = STATE.index;
    if (!idx) return;
    filterAndRenderHistoryTable();
  }

  function filterAndRenderHistoryTable() {
    const idx = STATE.index;
    if (!idx) return;
    const { win, twoWeekRows } = getRollingHistoryContext(idx);
    $('#histCount').textContent = String(twoWeekRows.length);
    const rangeEl = $('#histWeekRange');
    if (rangeEl) {
      const shortD = (s) => (s && s.length >= 10 ? s.slice(5) : s);
      rangeEl.textContent = `（上周 ${shortD(win.last_week_start)}~${shortD(win.last_week_end)} · 本周 ${shortD(win.this_week_start)}~${shortD(win.this_week_end)}）`;
    }

    const weekScope = $('#histWeek') ? $('#histWeek').value : 'rolling_2w';
    let scopedRows = twoWeekRows;
    let scopeLabel = '近两周';
    if (weekScope === 'this_week') {
      scopedRows = twoWeekRows.filter((r) => r.date >= win.this_week_start && r.date <= win.this_week_end);
      scopeLabel = '本周';
    } else if (weekScope === 'last_week') {
      scopedRows = twoWeekRows.filter((r) => r.date >= win.last_week_start && r.date <= win.last_week_end);
      scopeLabel = '上周';
    }
    renderHistoryKpisForScope(scopedRows, scopeLabel);

    const kw = ($('#histSearch').value || '').trim().toLowerCase();
    const sess = $('#histSession').value;
    const setupSel = $('#histSetup') ? $('#histSetup').value : 'all';
    const status = $('#histStatus').value;

    const rows = scopedRows.filter((r) => {
      if (sess !== 'all' && r.session !== sess) return false;
      if (setupSel !== 'all') {
        if (setupSel === 'ambush' && !(r.is_ambush || r.setup_type === 'ambush')) return false;
        if (setupSel === 'breakout' && r.setup_type !== 'breakout') return false;
        if (setupSel === 'tail_coil' && r.setup_type !== 'tail_coil' && r.session !== 'tail') return false;
      }
      if (status !== 'all') {
        const s = (r.sim && r.sim.status) || '';
        if (status === 'HOLDING' ? !s.startsWith('HOLDING') : s !== status) return false;
      }
      if (kw && !`${r.code} ${r.name} ${r.date} ${r.setup_tag || ''}`.toLowerCase().includes(kw)) return false;
      return true;
    });

    $('#historyTbody').innerHTML = rows.map((r) => {
      const sim = r.sim || {};
      const isThisWeek = r.date >= win.this_week_start;
      const weekTag = isThisWeek
        ? `<span class="pill-tag pill-morning" style="padding:1px 5px;font-size:10px;margin-left:4px">本周</span>`
        : `<span class="pill-tag pill-neutral" style="padding:1px 5px;font-size:10px;margin-left:4px">上周</span>`;
      const okTag = (r.flow_status && r.flow_status.includes('达标'))
        ? ` <span class="pill-tag pill-flow-ok" style="padding:1px 4px;font-size:10px">达标</span>`
        : '';
      return `
        <tr>
          <td class="num"><a href="#/day/${esc(r.date)}" class="link-stock" style="font-weight:500">${esc(r.date)}</a>${weekTag}</td>
          <td>
            <span class="pill-tag ${r.session === 'morning' ? 'pill-morning' : 'pill-tail'}">${r.session === 'morning' ? '早盘' : '尾盘'}</span>
            ${setupBadgeHtml(r, r.session)}
          </td>
          <td><a href="#/stock/${esc(r.code)}" class="link-stock">${esc(r.name)}</a> <span class="muted num">${esc(r.code)}</span></td>
          <td class="num"><b>${fmtNum(r.total_score, 1)}</b></td>
          <td class="num">${fmtNum(r.buy_price)}</td>
          <td class="num"><span class="up">${fmtNum(r.sell_price)}</span> / <span class="down">${fmtNum(r.stop_loss_price)}</span></td>
          <td class="num ${clsSign(r.live_pct_chg)}"><b>${fmtNum(r.live_price)}</b> <small>(${fmtPct(r.live_pct_chg)})</small></td>
          <td class="num"><span class="${clsSign(r.main_net_today_wan)}">${fmtWan(r.main_net_today_wan)}</span> / <b class="${clsSign(r.recent_2d_max_net_wan)}">${fmtWan(r.recent_2d_max_net_wan)}</b>${okTag}</td>
          <td class="num gold">${r.main_cost_20d ? fmtNum(r.main_cost_20d) : '-'}</td>
          <td>${statusPill(sim)}</td>
          <td class="num ${clsSign(sim.net_ret_pct)}"><b>${fmtPct(sim.net_ret_pct)}</b></td>
          <td><button type="button" class="btn-row-chart" data-code="${esc(r.code)}">看图</button></td>
        </tr>
      `;
    }).join('') || '<tr><td colspan="12" class="muted" style="text-align:center;padding:20px">没有匹配的历史选股记录</td></tr>';

    $$('#historyTbody .btn-row-chart').forEach((btn) => {
      btn.addEventListener('click', () => { location.hash = `#/stock/${btn.dataset.code}`; });
    });
  }

  // ==================== TAB 4: REVIEWS & LIVE PORTFOLIO ====================
  function localTodayStr() {
    const d = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function isEtfItem(p) {
    if (!p) return false;
    if (p.is_etf) return true;
    const c = String(p.code || '').trim();
    return c.startsWith('1') || c.startsWith('5');
  }

  function fmtPx(v, codeOrItem) {
    if (v == null || !Number.isFinite(Number(v))) return '-';
    const n = Number(v);
    const etf = typeof codeOrItem === 'object' ? isEtfItem(codeOrItem) : (String(codeOrItem || '').startsWith('1') || String(codeOrItem || '').startsWith('5'));
    return n.toFixed(etf ? 3 : 2);
  }

  function fmtYuan(v, withSign = false) {
    if (v == null || !Number.isFinite(Number(v))) return '-';
    const n = Number(v);
    const absStr = Math.abs(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (n < 0) return `-${absStr}`;
    return withSign && n > 0 ? `+${absStr}` : absStr;
  }

  function normalizePosItem(raw) {
    const code = String(raw.code || '').trim();
    const shares = Number(raw.shares) || 0;
    const cost = Number(raw.cost != null ? raw.cost : raw.buy_price) || 0;
    const date = String(raw.date || raw.buy_date || '');
    const sellableDate = String(raw.sellable_date || date || '');
    const avail = raw.available_shares != null && raw.available_shares !== ''
      ? Number(raw.available_shares)
      : (sellableDate && localTodayStr() < sellableDate ? 0 : shares);
    const tp = raw.tp != null ? Number(raw.tp) : (raw.take_profit_price != null ? Number(raw.take_profit_price) : null);
    const sl = raw.sl != null ? Number(raw.sl) : (raw.stop_loss_price != null ? Number(raw.stop_loss_price) : null);
    return {
      id: raw.id || `${code}-${date || Date.now()}`,
      code,
      name: String(raw.name || code),
      is_etf: Boolean(raw.is_etf || code.startsWith('1') || code.startsWith('5')),
      shares,
      available_shares: Number.isFinite(avail) ? avail : shares,
      cost,
      date,
      sellable_date: sellableDate,
      tp: Number.isFinite(tp) && tp > 0 ? tp : null,
      sl: Number.isFinite(sl) && sl > 0 ? sl : null,
      atr14_at_entry: Number(raw.atr14_at_entry) || 0,
      breakeven_trigger_pct: Number(raw.breakeven_trigger_pct) || 5.0,
      highest_price_since_entry: Number(raw.highest_price_since_entry) || cost,
      trailing_stop_trigger_pct: Number(raw.trailing_stop_trigger_pct) || 8.0,
      trailing_stop_drawdown_pct: Number(raw.trailing_stop_drawdown_pct) || (code.startsWith('1') || code.startsWith('5') ? 3.0 : 4.0),
      synced_at: raw.synced_at || '',
      note: String(raw.note != null ? raw.note : (raw.notes || '')),
    };
  }

  function updatePosCountBadge() {
    const badge = $('#posCount');
    if (!badge) return;
    const n = STATE.positions.length;
    badge.textContent = String(n);
    badge.hidden = n <= 0;
  }

  function loadLocalPositions() {
    try {
      const raw = localStorage.getItem(POS_STORAGE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      STATE.positions = Array.isArray(arr) ? arr.map(normalizePosItem) : [];
    } catch (_) {
      STATE.positions = [];
    }
    updatePosCountBadge();
  }

  function saveLocalPositions(markModified = true) {
    localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(STATE.positions));
    if (markModified) STATE.posLocalModified = true;
    updatePosCountBadge();
  }

  async function loadServerPositions(forceOverwrite = false) {
    try {
      const resp = await fetch(`data/positions.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) return false;
      const payload = await resp.json();
      if (!payload || !Array.isArray(payload.positions)) return false;

      STATE.serverPositionsPayload = payload;
      STATE.closedPositions = Array.isArray(payload.closed) ? payload.closed : [];

      // Seed snapshot quotes where browser has not yet manually refreshed live quotes
      payload.positions.forEach((p) => {
        if (p.code && p.quote && p.quote.price > 0 && !STATE.posLiveQuotes[p.code]) {
          STATE.posLiveQuotes[p.code] = Object.assign({}, p.quote, { _snapshot: true });
        }
      });

      const serverVer = String(payload.synced_at || payload.generated_at || '');
      const savedVer = localStorage.getItem(POS_SYNC_VER_KEY) || '';
      const shouldAdopt = forceOverwrite || !STATE.positions.length || (serverVer && serverVer !== savedVer);

      if (shouldAdopt) {
        STATE.positions = payload.positions.map(normalizePosItem);
        STATE.posLocalModified = false;
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(STATE.positions));
        if (serverVer) localStorage.setItem(POS_SYNC_VER_KEY, serverVer);
        updatePosCountBadge();
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async function refreshPortfolioQuotes(opts = {}) {
    if (STATE.posRefreshing) return;
    const codes = Array.from(new Set(STATE.positions.map((p) => String(p.code || '').trim()).filter(Boolean)));
    const btn = $('#btnRefreshPos');
    STATE.posRefreshing = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>刷新中…';
    }
    try {
      const res = await window.QuantLive.fetchBatchQuotes(codes, { includeIndices: true });
      const quotes = (res && res.quotes) || {};
      let updatedCnt = 0;
      let dirtyHigh = false;
      const todayStr = localTodayStr();

      STATE.positions.forEach((p) => {
        const q = quotes[p.code];
        if (!q || !(q.price > 0)) return;
        STATE.posLiveQuotes[p.code] = Object.assign({}, q, { _snapshot: false });
        updatedCnt++;
        const hi = Math.max(q.price, q.high || q.price);
        if ((!p.date || todayStr >= p.date) && hi > (Number(p.highest_price_since_entry) || 0)) {
          p.highest_price_since_entry = Number(hi.toFixed(3));
          dirtyHigh = true;
        }
      });

      if (dirtyHigh) {
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(STATE.positions));
      }

      // Also refresh top header market index pills if returned
      if (res && res.indices && STATE.index) {
        STATE.index.market_status = STATE.index.market_status || {};
        ['sh000001', 'sz399001'].forEach((k) => {
          if (res.indices[k] && res.indices[k].price > 0) {
            STATE.index.market_status[k] = Object.assign(STATE.index.market_status[k] || {}, {
              price: res.indices[k].price,
              pct_chg: res.indices[k].pct_chg,
            });
          }
        });
        renderHeaderMarket();
      }

      if (updatedCnt > 0 || !codes.length) {
        STATE.posLiveUpdatedAt = res.updated_at || '';
        renderLocalPositions();
        if (!opts.silent) {
          const shortT = (STATE.posLiveUpdatedAt || '').slice(11);
          toast(codes.length ? `已刷新 ${updatedCnt}/${codes.length} 只持仓实时行情（${shortT}）` : `已刷新大盘行情（${shortT}）`);
        }
      } else if (!opts.silent) {
        toast('未能拉取实时行情，请稍后重试');
      }
    } catch (err) {
      if (!opts.silent) toast('刷新行情失败：' + (err && err.message ? err.message : '网络异常'));
    } finally {
      STATE.posRefreshing = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🔄 刷新实时行情';
      }
    }
  }

  function evaluatePositionMonitor(p, px, q, todayStr) {
    const cost = Number(p.cost) || 0;
    const tp = Number(p.tp) || 0;
    const sl = Number(p.sl) || 0;
    const code = String(p.code || '');
    const isLockedT1 = (p.date === todayStr && Number(p.available_shares) === 0)
      || (Boolean(p.sellable_date) && todayStr < p.sellable_date);
    const canSell = !isLockedT1;

    const prevHigh = Number(p.highest_price_since_entry) || cost;
    const curHigh = Math.max(prevHigh, px, (q && q.high) || px);
    const maxGainPct = cost > 0 ? ((curHigh / cost) - 1) * 100 : 0;
    const ddPct = curHigh > 0 ? Math.max(0, (1 - px / curHigh) * 100) : 0;
    const distTpPct = tp > 0 && px > 0 ? ((tp / px) - 1) * 100 : 999;
    const distSlPct = sl > 0 && px > 0 ? ((sl / px) - 1) * 100 : -999;

    const breakevenTrigger = Number(p.breakeven_trigger_pct) || 5.0;
    const breakevenPrice = cost * 1.005;
    const triggerPct = Number(p.trailing_stop_trigger_pct) || 8.0;
    const baseDd = Number(p.trailing_stop_drawdown_pct) || (isEtfItem(p) ? 3.0 : 4.0);
    let effDd = baseDd;
    if (maxGainPct >= 25.0) effDd = Math.max(2.5, Math.round((baseDd - 1.5) * 10) / 10);
    else if (maxGainPct >= 15.0) effDd = Math.max(3.0, Math.round((baseDd - 1.0) * 10) / 10);

    const trailStopPrice = curHigh * (1 - effDd / 100);
    const trailActive = maxGainPct >= triggerPct;
    const breakevenActive = maxGainPct >= breakevenTrigger;
    const tightened = effDd < baseDd - 0.01;

    const pctChg = q && q.pct_chg != null ? Number(q.pct_chg) : null;
    const limitPct = (code.startsWith('300') || code.startsWith('301') || code.startsWith('688') || code.startsWith('689'))
      ? 19.8
      : ((code.startsWith('8') || code.startsWith('4') || code.startsWith('92')) ? 29.8 : 9.85);
    const isLimitUpSealed = pctChg != null && pctChg >= limitPct && px >= ((q && q.high) || px) - 0.005;

    const baseMeta = {
      canSell,
      curHigh,
      maxGainPct,
      ddPct,
      baseDd,
      effDd,
      triggerPct,
      breakevenTrigger,
      breakevenPrice,
      trailStopPrice,
      trailActive,
      breakevenActive,
      tightened,
      isLimitUpSealed,
    };

    if (isLimitUpSealed) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-tp',
        label: '🔥 封板不卖',
        tip: `当前封板涨停 (+${pctChg.toFixed(2)}%)；次日起自最高点回撤 ${effDd.toFixed(1)}%（约 ${fmtPx(trailStopPrice, p)}）触发移动止盈`,
      });
    }
    if (sl > 0 && px <= sl) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-sl',
        label: canSell ? '🛑 跌破止损' : '🔒 破止损(T+1)',
        tip: `现价已跌破硬止损线 ${fmtPx(sl, p)}`,
      });
    }
    if (canSell && trailActive && ddPct >= effDd) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-hold',
        label: '📉 回撤止盈',
        tip: `最高浮盈 +${maxGainPct.toFixed(1)}% (${fmtPx(curHigh, p)})，现已回撤 ${ddPct.toFixed(2)}% ≥ 阈值 ${effDd.toFixed(1)}%`,
      });
    }
    if (tp > 0 && px >= tp) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-tp',
        label: canSell ? '🎯 触及止盈' : '🔒 达止盈(T+1)',
        tip: `现价已触及目标止盈 ${fmtPx(tp, p)}`,
      });
    }
    if (canSell && breakevenActive && px <= breakevenPrice) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-hold',
        label: '🛡️ 破保本线',
        tip: `曾最高浮盈 +${maxGainPct.toFixed(1)}%，现回落至保本保护线 ${fmtPx(breakevenPrice, p)}（成本+0.5%）`,
      });
    }
    if (canSell && trailActive && ddPct >= effDd * 0.7) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-hold',
        label: '⚡ 逼近回撤',
        tip: `自高点 ${fmtPx(curHigh, p)} 已回撤 ${ddPct.toFixed(2)}%，逼近移动止盈线 ${fmtPx(trailStopPrice, p)} (-${effDd.toFixed(1)}%)`,
      });
    }
    if (canSell && breakevenActive && ddPct >= effDd * 0.85) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-hold',
        label: '⚠️ 冲高回落',
        tip: `最高浮盈 +${maxGainPct.toFixed(1)}% (${fmtPx(curHigh, p)})，现已回撤 ${ddPct.toFixed(2)}%（ATR阈值 ${effDd.toFixed(1)}%），可关注锁盈或守保本线 ${fmtPx(breakevenPrice, p)}`,
      });
    }
    if (tp > 0 && distTpPct <= 2.0) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-hold',
        label: '⚡ 接近止盈',
        tip: `距目标止盈仅差 +${distTpPct.toFixed(1)}%`,
      });
    }
    if (sl > 0 && distSlPct >= -2.0) {
      return Object.assign(baseMeta, {
        isAlert: true,
        cls: 'pill-sl',
        label: '⚠️ 接近止损',
        tip: `距止损仅余 ${distSlPct.toFixed(1)}%`,
      });
    }
    if (!canSell) {
      return Object.assign(baseMeta, {
        isAlert: false,
        cls: 'pill-tail',
        label: '🔒 T+1锁定',
        tip: `今日买入，${p.sellable_date || '次日'}起可卖；过 +${triggerPct}% 启动 -${effDd.toFixed(1)}% 回撤止盈`,
      });
    }
    if (breakevenActive) {
      return Object.assign(baseMeta, {
        isAlert: false,
        cls: 'pill-flow-ok',
        label: '🛡️ 保本护盘',
        tip: `曾浮盈 +${maxGainPct.toFixed(1)}%，保本线已上移至 ${fmtPx(breakevenPrice, p)}；过 +${triggerPct}% 启动 -${effDd.toFixed(1)}% 回撤止盈`,
      });
    }
    return Object.assign(baseMeta, {
      isAlert: false,
      cls: 'pill-neutral',
      label: '✅ 持有观察',
      tip: `硬止损 ${sl ? fmtPx(sl, p) : '-'}；过 +${breakevenTrigger}% 保本，过 +${triggerPct}% 启动 -${effDd.toFixed(1)}% 回撤止盈`,
    });
  }

  function prefillPositionForm(d, editIdx = -1) {
    STATE.editingPosIdx = editIdx;
    $('#posFormWrap').hidden = false;
    $('#pfCode').value = d.code || '';
    $('#pfName').value = d.name || '';
    $('#pfCost').value = d.cost != null ? d.cost : '';
    $('#pfShares').value = d.shares != null ? d.shares : 100;
    if ($('#pfAvail')) {
      $('#pfAvail').value = d.available_shares != null && editIdx >= 0 ? d.available_shares : '';
    }
    $('#pfTp').value = d.tp != null ? d.tp : '';
    $('#pfSl').value = d.sl != null ? d.sl : '';
    if ($('#pfDd')) {
      $('#pfDd').value = d.trailing_stop_drawdown_pct != null ? d.trailing_stop_drawdown_pct : (isEtfItem(d) ? 3.0 : 4.0);
    }
    if ($('#pfTrig')) {
      $('#pfTrig').value = d.trailing_stop_trigger_pct != null ? d.trailing_stop_trigger_pct : 8;
    }
    $('#pfDate').value = d.date || localTodayStr();
    $('#pfNote').value = d.note || '';
    $('#btnSavePos').textContent = editIdx >= 0 ? '保存修改' : '保存持仓';
  }

  function renderLocalPositions() {
    const dirMap = {};
    ((STATE.index && STATE.index.stock_directory) || []).forEach((s) => { dirMap[s.code] = s; });

    const todayStr = localTodayStr();
    const srv = STATE.serverPositionsPayload || {};
    const metaEl = $('#portfolioMetaStrip');
    if (metaEl) {
      const livePart = STATE.posLiveUpdatedAt
        ? `<span><i class="pos-live-dot"></i><b>实时行情已刷新</b>：<b>${esc(STATE.posLiveUpdatedAt)}</b></span>`
        : `<span>🕒 静态行情快照：<b>${esc(srv.generated_at || (STATE.index && STATE.index.generated_at) || '-')}</b>（点右上角「🔄 刷新实时行情」获取盘中最新价）</span>`;
      const syncPart = srv.synced_at
        ? `<span>📋 持仓对账基准：<b>${esc(srv.synced_at)}</b>${STATE.posLocalModified ? ' · <b class="gold">含本机修改</b>' : ''}</span>`
        : '';
      metaEl.innerHTML = `${livePart}${syncPart}`;
    }

    if (!STATE.positions.length) {
      $('#portfolioList').innerHTML = `<p class="hint">暂无在持仓位记录。可点击「🔄 刷新实时行情」、「＋ 记录持仓」或「☁️ 同步快照」载入持仓。</p>`;
      return;
    }

    let totCost = 0;
    let totValue = 0;
    let totPnl = 0;
    let totDayPnl = 0;
    let alertCount = 0;
    let lockedCount = 0;

    const rows = STATE.positions.map((p, idx) => {
      const liveQ = STATE.posLiveQuotes[p.code] || null;
      const dirQ = dirMap[p.code] || null;
      const px = (liveQ && liveQ.price > 0)
        ? Number(liveQ.price)
        : ((dirQ && dirQ.price > 0) ? Number(dirQ.price) : Number(p.cost));
      const pctChg = (liveQ && liveQ.pct_chg != null)
        ? Number(liveQ.pct_chg)
        : ((dirQ && dirQ.pct_chg != null) ? Number(dirQ.pct_chg) : null);
      const preClose = (liveQ && liveQ.pre_close > 0)
        ? Number(liveQ.pre_close)
        : (pctChg != null && pctChg !== -100 ? px / (1 + pctChg / 100) : px);

      const cost = Number(p.cost) || 0;
      const shares = Number(p.shares) || 0;
      const mktVal = px * shares;
      const costVal = cost * shares;
      const pnl = mktVal - costVal;
      const pnlPct = cost > 0 ? ((px / cost) - 1) * 100 : 0;

      // Today's PnL: if bought today, compare against cost; otherwise compare against pre_close
      const isBoughtToday = p.date === todayStr;
      const dayBasePx = isBoughtToday ? cost : preClose;
      const dayPnl = dayBasePx > 0 ? (px - dayBasePx) * shares : 0;
      const dayPct = dayBasePx > 0 ? ((px / dayBasePx) - 1) * 100 : 0;

      totCost += costVal;
      totValue += mktVal;
      totPnl += pnl;
      totDayPnl += dayPnl;

      const mon = evaluatePositionMonitor(p, px, liveQ, todayStr);
      if (mon.isAlert) alertCount++;
      if (!mon.canSell) lockedCount++;

      const avail = !mon.canSell ? 0 : (p.available_shares != null ? Number(p.available_shares) : shares);
      const etfTag = isEtfItem(p) ? ' <span class="pill-tag pill-tail" style="padding:1px 4px;font-size:10px">ETF</span>' : '';

      // Dynamic drawdown cell HTML
      const ddRatio = mon.effDd > 0 ? Math.min(100, (mon.ddPct / mon.effDd) * 100) : 0;
      const meterCls = ddRatio >= 95 ? 'hot' : (ddRatio >= 70 ? 'warn' : '');
      const ddTxtCls = mon.maxGainPct > 0 && ddRatio >= 85 ? 'up' : (mon.maxGainPct > 0 && ddRatio >= 65 ? 'gold' : 'muted');
      let ddSubHtml = '';
      if (mon.trailActive) {
        ddSubHtml = `<div class="hint num" style="margin:0;font-size:11px">卖线 <b>${fmtPx(mon.trailStopPrice, p)}</b> (-${mon.effDd.toFixed(1)}%${mon.tightened ? '收紧' : ''})</div>`;
      } else if (mon.breakevenActive) {
        ddSubHtml = `<div class="hint num" style="margin:0;font-size:11px">保本 <b>${fmtPx(mon.breakevenPrice, p)}</b> · 阈 -${mon.effDd.toFixed(1)}%</div>`;
      } else if (pnlPct < 0) {
        ddSubHtml = `<div class="hint num" style="margin:0;font-size:11px">看止损 ${p.sl ? fmtPx(p.sl, p) : '-'} · 阈 -${mon.effDd.toFixed(1)}%</div>`;
      } else {
        ddSubHtml = `<div class="hint num" style="margin:0;font-size:11px">过+${mon.triggerPct}%启 -${mon.effDd.toFixed(1)}%</div>`;
      }
      const ddCellHtml = `
        <td class="num" title="${esc(mon.tip)}">
          <div>高 <b>${fmtPx(mon.curHigh, p)}</b> · <span class="${ddTxtCls}">回 ${mon.ddPct.toFixed(1)}%</span></div>
          ${mon.maxGainPct > 0 ? `<div class="dd-meter"><i class="${meterCls}" style="width:${ddRatio.toFixed(0)}%"></i></div>` : ''}
          ${ddSubHtml}
        </td>
      `;

      return `
        <tr>
          <td>
            <div>
              <a href="#/stock/${esc(p.code)}" class="link-stock">${esc(p.name || p.code)}</a>
              <span class="muted num">${esc(p.code)}</span>${etfTag}
            </div>
            ${p.note ? `<div class="pos-note-sub" title="${esc(p.note)}">${esc(p.note)}</div>` : ''}
          </td>
          <td class="num">
            <b>${shares.toLocaleString('zh-CN')}</b>
            <div class="hint num" style="margin:0;font-size:11px">可用 ${avail.toLocaleString('zh-CN')}</div>
          </td>
          <td class="num">
            <div><b class="${clsSign(pctChg)}">${fmtPx(px, p)}</b>${pctChg != null ? ` <small class="${clsSign(pctChg)}">(${fmtPct(pctChg)})</small>` : ''}</div>
            <div class="hint num" style="margin:0;font-size:11px">成本 ${Number(cost).toFixed(3)}</div>
          </td>
          <td class="num"><b>${fmtYuan(mktVal)}</b></td>
          <td class="num ${clsSign(dayPnl)}">
            <b>${fmtYuan(dayPnl, true)}</b>
            <div style="font-size:11px">${fmtPct(dayPct)}</div>
          </td>
          <td class="num ${clsSign(pnl)}">
            <b>${fmtYuan(pnl, true)}</b>
            <div style="font-size:11px">${fmtPct(pnlPct)}</div>
          </td>
          ${ddCellHtml}
          <td class="num">
            <span class="up">${p.tp ? fmtPx(p.tp, p) : '-'}</span> / <span class="down">${p.sl ? fmtPx(p.sl, p) : '-'}</span>
          </td>
          <td><span class="pill-tag ${mon.cls}" title="${esc(mon.tip)}">${mon.label}</span></td>
          <td>
            <div class="pos-actions-cell">
              <button type="button" class="btn-edit-pos" data-idx="${idx}">改</button>
              <button type="button" class="danger btn-del-pos" data-idx="${idx}">删</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    const totPct = totCost > 0 ? (totPnl / totCost) * 100 : 0;
    const prevValue = totValue - totDayPnl;
    const totDayPct = prevValue > 0 ? (totDayPnl / prevValue) * 100 : 0;

    // Closed / archived positions collapsible table
    let closedHtml = '';
    if (STATE.closedPositions && STATE.closedPositions.length) {
      const cRows = STATE.closedPositions.map((c) => {
        const rp = c.realized_pnl_yuan != null ? `<b class="${clsSign(c.realized_pnl_yuan)}">${fmtYuan(c.realized_pnl_yuan, true)}元</b>` : '<span class="muted">-</span>';
        return `
          <tr>
            <td><a href="#/stock/${esc(c.code)}" class="link-stock">${esc(c.name || c.code)}</a> <span class="muted num">${esc(c.code)}</span></td>
            <td class="num">${esc(c.buy_date || '-')}</td>
            <td class="num">${esc(c.closed_date || '-')}</td>
            <td class="num">${rp}</td>
            <td class="muted" style="white-space:normal">${esc(c.notes || c.note || '')}</td>
          </tr>
        `;
      }).join('');
      closedHtml = `
        <details style="margin-top:12px">
          <summary style="cursor:pointer;font-size:13px;color:var(--muted);font-weight:600">📦 查看已清仓 / 历史归档记录（${STATE.closedPositions.length} 条）</summary>
          <div class="table-wrap" style="margin-top:8px">
            <table class="data-table compact-table">
              <thead><tr><th>标的</th><th class="num">买入日</th><th class="num">清仓/归档日</th><th class="num">记录盈亏</th><th>说明</th></tr></thead>
              <tbody>${cRows}</tbody>
            </table>
          </div>
        </details>
      `;
    }

    $('#portfolioList').innerHTML = `
      <div class="pos-summary-grid">
        <div class="stat-tile">
          <div class="k">持仓总市值</div>
          <div class="v num">${fmtYuan(totValue)} <small style="font-size:12px;font-weight:500">元</small></div>
          <div class="s num">在持 <b>${STATE.positions.length}</b> 只 · 持仓成本 ${fmtYuan(totCost)} 元</div>
        </div>
        <div class="stat-tile">
          <div class="k">累计持仓浮盈</div>
          <div class="v num ${clsSign(totPnl)}">${fmtYuan(totPnl, true)} <small style="font-size:12px;font-weight:600">(${fmtPct(totPct)})</small></div>
          <div class="s">按当前最新价对比持仓成本</div>
        </div>
        <div class="stat-tile">
          <div class="k">当日参考盈亏</div>
          <div class="v num ${clsSign(totDayPnl)}">${fmtYuan(totDayPnl, true)} <small style="font-size:12px;font-weight:600">(${fmtPct(totDayPct)})</small></div>
          <div class="s">旧仓按昨收 · 今日新仓按成交成本</div>
        </div>
        <div class="stat-tile">
          <div class="k">风控预警 / T+1 锁定</div>
          <div class="v num">${alertCount > 0 ? `<span class="up">${alertCount} 只预警</span>` : '<span class="muted">0 预警</span>'}</div>
          <div class="s">今日 T+1 锁定 <b>${lockedCount}</b> 只 · 可卖 <b>${STATE.positions.length - lockedCount}</b> 只</div>
        </div>
      </div>
      <div class="pos-rule-strip">
        📐 <b>动态回撤风控纪律</b>：按个股日均波幅 <b>ATR%</b> 设定专属回撤卖点（3.0%~5.0%）｜浮盈 <b>≥5%</b> 启保本线（成本+0.5%）｜浮盈 <b>≥8%</b> 启移动回撤止盈｜浮盈 <b>≥15%</b> 回撤自动收紧 <b>1%</b>｜<b>涨停封板不卖</b>（悬停可看详情，点「改」可自定义）
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>标的 / 备注</th>
              <th class="num">持仓 / 可用</th>
              <th class="num">现价 / 成本</th>
              <th class="num">市值(元)</th>
              <th class="num">当日盈亏</th>
              <th class="num">累计盈亏</th>
              <th class="num">最高 / 回撤风控</th>
              <th class="num">止盈 / 止损</th>
              <th>监控状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      ${closedHtml}
    `;

    $$('#portfolioList .btn-edit-pos').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.idx);
        const item = STATE.positions[i];
        if (item) prefillPositionForm(item, i);
      });
    });
    $$('#portfolioList .btn-del-pos').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.positions.splice(Number(btn.dataset.idx), 1);
        saveLocalPositions(true);
        renderLocalPositions();
        toast('已删除持仓记录');
      });
    });
  }

  async function loadAndRenderReviews() {
    if (!STATE.serverPositionsPayload) {
      await loadServerPositions(false);
    }
    renderLocalPositions();
    if (!STATE.reviews) {
      try {
        STATE.reviews = await fetchJson('data/reviews.json');
      } catch (err) {
        $('#reviewsBox').innerHTML = `<div class="card"><p class="up">${esc(err.message)}</p></div>`;
        return;
      }
    }
    const rv = STATE.reviews;
    const mf = rv.current_morning_formula || {};
    const tf = rv.current_tail_formula || {};

    const renderWeights = (title, f, cls) => {
      const w = f.factor_weights || {};
      const bars = Object.entries(w).map(([k, val]) => `
        <div class="f-row" style="font-size:13px;margin-bottom:6px">
          <span class="f-lbl" style="width:74px">${esc(FACTOR_LABELS[k] || k)}</span>
          <span class="f-bar" style="height:8px"><i style="width:${Math.min(100, val * 300)}%"></i></span>
          <span class="f-num num" style="width:46px">${(val * 100).toFixed(1)}%</span>
        </div>
      `).join('');
      return `
        <div class="card">
          <div class="card-head">
            <h3>${title}</h3>
            <span class="pill-tag ${cls}">v${esc(f.version || '-')} · ${esc(f.updated_at || '')}</span>
          </div>
          ${bars}
          <p class="hint">${esc(f.description || '')}</p>
        </div>
      `;
    };

    const histCards = (rv.formula_history || []).map((h) => `
      <div class="card">
        <div class="card-head">
          <h3>🧬 早盘公式 v${esc(h.version)}（${esc(h.date)}）</h3>
          ${h.week ? `<span class="pill-tag pill-tail">${esc(h.week)}</span>` : ''}
        </div>
        <p style="margin:0 0 6px;font-size:14px">${renderInlineMd(h.reason || '')}</p>
        ${h.changes && h.changes.length ? `<ul class="review-changes">${h.changes.map((c) => `<li>${renderInlineMd(c)}</li>`).join('')}</ul>` : ''}
      </div>
    `).join('');

    const reportCards = (rv.weekly_reports || []).map((rep) => `
      <div class="card">
        <details open>
          <summary style="cursor:pointer;font-weight:700;font-size:15px">📑 周度复盘报告：${esc(rep.week)}</summary>
          <div class="md-rendered" style="margin-top:10px">${renderMarkdown(rep.markdown)}</div>
        </details>
      </div>
    `).join('');

    const renderVerBoard = (board, titleText) => {
      if (!board || !board.length) return '';
      const aRows = board.slice().reverse().map((v) => {
        const stBadge = v.status === 'champion'
          ? '<span class="pill-tag pill-tp">👑 主战冠军</span>'
          : (v.status === 'eliminated'
            ? '<span class="pill-tag pill-neutral">❌ 已淘汰</span>'
            : '<span class="pill-tag pill-tail">🏇 活跃赛马</span>');
        const pros = (v.strengths || []).slice(0, 2).join('；') || '-';
        const cons = ((v.eliminated_flaws && v.eliminated_flaws.length) ? v.eliminated_flaws : (v.known_flaws || [])).slice(0, 2).join('；') || '-';
        const ambExtra = v.ambush_count != null ? ` <small class="muted">(🎯${v.ambush_count})</small>` : '';
        return `
          <tr>
            <td><b>v${esc(v.version)}</b><div class="hint" style="margin:1px 0 0;font-size:11px">${esc(v.label)}</div></td>
            <td>${stBadge}</td>
            <td class="num">${v.filled || 0}${ambExtra}</td>
            <td class="num ${v.win_rate_pct >= 50 ? 'up' : 'muted'}"><b>${v.filled ? fmtNum(v.win_rate_pct, 1) + '%' : '-'}</b></td>
            <td class="num ${clsSign(v.avg_ret_pct)}"><b>${v.filled ? fmtPct(v.avg_ret_pct) : '-'}</b></td>
            <td class="num ${clsSign(v.sum_ret_pct)}">${v.filled ? fmtPct(v.sum_ret_pct) : '-'}</td>
            <td style="white-space:normal;min-width:190px;font-size:12px">✅ ${esc(pros)}</td>
            <td style="white-space:normal;min-width:190px;font-size:12px">🔧 ${esc(v.eliminated_reason || cons)}</td>
          </tr>
        `;
      }).join('');
      return `
        <div class="card">
          <div class="card-head">
            <h3>${titleText}</h3>
            <span class="hint" style="margin:0">每周复盘横向对比实盘表现 · 取优合成新版本 · 淘汰落后版本与缺陷参数</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>公式版本</th>
                  <th>赛马状态</th>
                  <th class="num">成交样本</th>
                  <th class="num">模拟胜率</th>
                  <th class="num">均净收益</th>
                  <th class="num">累计收益</th>
                  <th>保留优势（取优）</th>
                  <th>已淘汰/待检缺点</th>
                </tr>
              </thead>
              <tbody>${aRows}</tbody>
            </table>
          </div>
        </div>
      `;
    };

    const arenaHtml = renderVerBoard(rv.arena_leaderboard || [], '🌅 早盘多版本赛马池 &amp; 优胜劣汰追踪')
      + renderVerBoard(rv.tail_arena_leaderboard || [], '🌇 尾盘多版本赛马池 &amp; 优胜劣汰追踪');

    $('#reviewsBox').innerHTML = `
      ${arenaHtml}
      <div class="analytics-grid">
        ${renderWeights('🌅 当前早盘主战公式权重', mf, 'pill-morning')}
        ${renderWeights('🌇 当前尾盘蓄势公式权重', tf, 'pill-tail')}
      </div>
      ${histCards}
      ${reportCards}
    `;
  }

  // ==================== ROUTING & EVENTS ====================
  function showTab(tab) {
    STATE.currentTab = tab;
    $$('.view').forEach((v) => { v.hidden = v.id !== `view-${tab}`; });
    $$('#tabs a').forEach((a) => { a.classList.toggle('on', a.dataset.tab === tab); });
  }

  async function handleRoute() {
    const hash = (location.hash || '#/day').replace(/^#\/?/, '');
    const parts = hash.split('/').filter(Boolean);
    const tab = parts[0] || 'day';

    if (tab === 'day') {
      showTab('day');
      await loadAndRenderDay(parts[1]);
    } else if (tab === 'stock') {
      showTab('stock');
      const defaultCode = (STATE.index && STATE.index.stock_directory && STATE.index.stock_directory[0] && STATE.index.stock_directory[0].code) || '603236';
      await loadAndRenderStock(parts[1] || (STATE.currentStock && STATE.currentStock.code) || defaultCode, false);
    } else if (tab === 'history') {
      showTab('history');
      renderHistory();
    } else if (tab === 'review') {
      showTab('review');
      await loadAndRenderReviews();
    } else {
      location.hash = '#/day';
    }
  }

  function bindGlobalEvents() {
    // Session switcher on Day tab
    $$('#sessionSwitch button').forEach((btn) => {
      btn.addEventListener('click', () => {
        STATE.sessionFilter = btn.dataset.session;
        $$('#sessionSwitch button').forEach((b) => b.classList.toggle('on', b.dataset.session === STATE.sessionFilter));
        renderDayContent();
      });
    });

    // Header quick search
    $('#quickSearchForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const q = ($('#quickSearchInput').value || '').trim();
      if (!q) return;
      if (/^\d{6}$/.test(q)) {
        location.hash = `#/stock/${q}`;
        return;
      }
      const match = ((STATE.index && STATE.index.stock_directory) || []).find(
        (s) => s.code.includes(q) || s.name.includes(q)
      );
      if (match) {
        location.hash = `#/stock/${match.code}`;
      } else {
        toast('请输入6位股票代码，或已入选股票名称');
      }
    });

    // Stock tab selector & arbitrary 6-digit live lookup & live refresh
    $('#stockSelect').addEventListener('change', (e) => {
      location.hash = `#/stock/${e.target.value}`;
    });
    $('#stockCodeForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = ($('#stockCodeInput').value || '').trim();
      if (!/^\d{6}$/.test(code)) {
        toast('请输入合法的 6 位 A 股代码');
        return;
      }
      location.hash = `#/stock/${code}`;
    });
    $('#btnLiveRefresh').addEventListener('click', () => {
      const code = (STATE.currentStock && STATE.currentStock.code) || $('#stockSelect').value;
      if (code) loadAndRenderStock(code, true);
    });

    // History filters
    ['#histSearch', '#histWeek', '#histSession', '#histSetup', '#histStatus'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.addEventListener('input', filterAndRenderHistoryTable);
      el.addEventListener('change', filterAndRenderHistoryTable);
    });

    // Live portfolio controls & form
    $('#btnRefreshPos').addEventListener('click', () => {
      refreshPortfolioQuotes({ silent: false });
    });
    $('#btnSyncServerPos').addEventListener('click', async () => {
      const ok = await loadServerPositions(true);
      renderLocalPositions();
      if (ok) {
        toast(`已重新载入云端同步持仓（${STATE.positions.length} 只）`);
        refreshPortfolioQuotes({ silent: true });
      } else {
        toast('未检测到云端持仓快照文件');
      }
    });
    $('#btnAddPos').addEventListener('click', () => prefillPositionForm({}, -1));
    $('#btnCancelPos').addEventListener('click', () => {
      STATE.editingPosIdx = -1;
      $('#posFormWrap').hidden = true;
    });
    $('#btnSavePos').addEventListener('click', () => {
      const code = ($('#pfCode').value || '').trim();
      const cost = Number($('#pfCost').value);
      const shares = Number($('#pfShares').value);
      if (!/^\d{6}$/.test(code) || !(cost > 0) || !(shares > 0)) {
        toast('请填写有效的 6 位代码、成本价与股数');
        return;
      }
      const dateStr = $('#pfDate').value || localTodayStr();
      const todayStr = localTodayStr();
      const availRaw = $('#pfAvail') ? $('#pfAvail').value.trim() : '';
      const availVal = availRaw !== ''
        ? Math.max(0, Math.min(shares, Number(availRaw)))
        : (dateStr === todayStr ? 0 : shares);
      const nextDay = (() => {
        if (dateStr !== todayStr || availVal > 0) return dateStr;
        const d = new Date(dateStr + 'T00:00:00');
        d.setDate(d.getDate() + 1);
        const pad = (x) => String(x).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      })();

      const prevItem = STATE.editingPosIdx >= 0 ? STATE.positions[STATE.editingPosIdx] : null;
      const ddVal = $('#pfDd') ? Number($('#pfDd').value) : 0;
      const trigVal = $('#pfTrig') ? Number($('#pfTrig').value) : 0;
      const entry = normalizePosItem({
        id: prevItem ? prevItem.id : `${code}-${dateStr.replace(/-/g, '')}`,
        code,
        name: ($('#pfName').value || '').trim() || (prevItem && prevItem.name) || code,
        cost,
        shares,
        available_shares: availVal,
        tp: Number($('#pfTp').value) || null,
        sl: Number($('#pfSl').value) || null,
        atr14_at_entry: prevItem ? prevItem.atr14_at_entry : 0,
        breakeven_trigger_pct: prevItem ? prevItem.breakeven_trigger_pct : 5.0,
        trailing_stop_trigger_pct: trigVal > 0 ? trigVal : (prevItem ? prevItem.trailing_stop_trigger_pct : 8.0),
        trailing_stop_drawdown_pct: ddVal > 0 ? ddVal : (prevItem ? prevItem.trailing_stop_drawdown_pct : (code.startsWith('1') || code.startsWith('5') ? 3.0 : 4.0)),
        date: dateStr,
        sellable_date: nextDay,
        highest_price_since_entry: prevItem ? Math.max(prevItem.highest_price_since_entry || cost, cost) : cost,
        note: ($('#pfNote').value || '').trim(),
      });

      if (STATE.editingPosIdx >= 0 && STATE.editingPosIdx < STATE.positions.length) {
        STATE.positions[STATE.editingPosIdx] = entry;
        toast(`已更新持仓 ${entry.name} (${code})`);
      } else {
        STATE.positions.unshift(entry);
        toast(`已记录持仓 ${entry.name} (${code})`);
      }
      STATE.editingPosIdx = -1;
      saveLocalPositions(true);
      $('#posFormWrap').hidden = true;
      renderLocalPositions();
      if (!STATE.posLiveQuotes[code]) {
        refreshPortfolioQuotes({ silent: true });
      }
    });
    $('#btnExportPos').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(STATE.positions, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `a-share-positions-${localTodayStr()}.json`;
      a.click();
    });
    $('#btnImportPos').addEventListener('click', () => $('#importPosFile').click());
    $('#importPosFile').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.positions) ? parsed.positions : null);
        if (!arr) throw new Error('JSON 必须是数组或包含 positions 数组');
        STATE.positions = arr.filter((x) => !x.status || x.status === 'open').map(normalizePosItem);
        saveLocalPositions(true);
        renderLocalPositions();
        toast(`已导入 ${STATE.positions.length} 条持仓记录`);
        refreshPortfolioQuotes({ silent: true });
      } catch (err) {
        toast('导入失败：' + err.message);
      }
      e.target.value = '';
    });

    // Redraw canvas charts on window resize
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (STATE.currentTab === 'stock' && STATE.currentStock) drawAllStockCharts();
      }, 150);
    });

    window.addEventListener('hashchange', handleRoute);
  }

  async function boot() {
    initTheme();
    loadLocalPositions();
    bindGlobalEvents();
    try {
      const [idx] = await Promise.all([
        fetchJson('data/index.json'),
        loadServerPositions(false),
      ]);
      STATE.index = idx;
      renderHeaderMarket();
    } catch (err) {
      $('#dayContent').innerHTML = `<div class="card"><p class="up">无法加载看板索引 data/index.json：${esc(err.message)}。请先运行 publish_web.py 生成数据并使用 HTTP 服务打开。</p></div>`;
      return;
    }
    await handleRoute();
  }

  boot();
})();
