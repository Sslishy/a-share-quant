/* Browser-side live A-share fetcher (Tencent CORS/JSONP + EastMoney JSONP) + client-side CYQ chip calculator */
(function (global) {
  'use strict';

  let cbSeq = 1;

  function isEtfCode(code) {
    const c = String(code || '').trim();
    return c.startsWith('1') || c.startsWith('5');
  }

  function toSecid(code) {
    const c = String(code || '').trim();
    const isSh = c.startsWith('6') || c.startsWith('5') || (c.startsWith('9') && !c.startsWith('92'));
    return `${isSh ? '1' : '0'}.${c}`;
  }

  function toSymbol(code) {
    const c = String(code || '').trim();
    if (/^(sh|sz|bj)\d{6}$/i.test(c)) return c.toLowerCase();
    if (c.startsWith('6') || c.startsWith('5') || (c.startsWith('9') && !c.startsWith('92'))) return 'sh' + c;
    if (c.startsWith('0') || c.startsWith('1') || c.startsWith('2') || c.startsWith('3')) return 'sz' + c;
    return 'bj' + c;
  }

  function jsonp(url, params, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      const cbName = `__qcb_${Date.now()}_${cbSeq++}`;
      const qs = new URLSearchParams(Object.assign({}, params, { cb: cbName, _t: String(Date.now()) }));
      const script = document.createElement('script');
      let done = false;

      const cleanup = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { delete global[cbName]; } catch (_) { global[cbName] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
      };

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('实时接口请求超时'));
      }, timeoutMs);

      global[cbName] = (payload) => {
        cleanup();
        resolve(payload);
      };

      script.onerror = () => {
        cleanup();
        reject(new Error('实时接口网络不可用'));
      };
      script.src = `${url}?${qs.toString()}`;
      document.head.appendChild(script);
    });
  }

  function scriptVar(url, varName, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (script.parentNode) script.parentNode.removeChild(script);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('脚本接口超时'));
      }, timeoutMs);

      script.onload = () => {
        const val = global[varName];
        try { delete global[varName]; } catch (_) { global[varName] = undefined; }
        cleanup();
        if (val !== undefined) resolve(val);
        else reject(new Error('脚本接口无数据'));
      };
      script.onerror = () => {
        cleanup();
        reject(new Error('脚本接口加载失败'));
      };
      script.src = url;
      document.head.appendChild(script);
    });
  }

  async function fetchJsonCors(url, timeoutMs = 7000) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const sep = url.includes('?') ? '&' : '?';
      const resp = await fetch(`${url}${sep}_t=${Date.now()}`, {
        signal: ctrl ? ctrl.signal : undefined,
        cache: 'no-store',
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function num(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function round(v, dec = 2) {
    const m = Math.pow(10, dec);
    return Math.round(v * m) / m;
  }

  function parseTencentMinutePayload(payload, sym, sourceTag) {
    const sdata = payload && payload.data && payload.data[sym];
    if (!sdata) return null;
    const qt = (sdata.qt && sdata.qt[sym]) || [];
    const preClose = num(qt[4]);
    const rawDate = String((sdata.data && sdata.data.date) || '');
    const dateStr = rawDate.length === 8
      ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
      : '';
    const rows = (sdata.data && sdata.data.data) || [];
    const points = [];
    let prevVol = 0;
    let prevAmt = 0;
    for (const line of rows) {
      const parts = String(line).trim().split(/\s+/);
      if (parts.length < 4) continue;
      const tRaw = parts[0];
      const hhmm = tRaw.length === 4 ? `${tRaw.slice(0, 2)}:${tRaw.slice(2, 4)}` : tRaw;
      if (hhmm < '09:30' || hhmm > '15:00') continue;
      const price = num(parts[1]);
      if (price <= 0) continue;
      const cumVol = num(parts[2]); // cumulative lots (手)
      const cumAmt = num(parts[3]); // cumulative RMB
      const volDelta = Math.max(0, cumVol - prevVol);
      const amtDelta = Math.max(0, cumAmt - prevAmt);
      const avgPx = cumVol > 0 ? cumAmt / (cumVol * 100) : price;
      prevVol = cumVol;
      prevAmt = cumAmt;
      points.push({
        time: hhmm,
        price: round(price, 3),
        avg: round(avgPx, 3),
        volume: round(volDelta, 1),
        amount: round(amtDelta, 1),
      });
    }
    if (!points.length) return null;
    return {
      date: dateStr,
      pre_close: round(preClose > 0 ? preClose : points[0].price, 3),
      source: sourceTag,
      points,
    };
  }

  async function fetchLiveIntraday(code) {
    const sym = toSymbol(code);

    // 1. Primary: Tencent proxy CORS JSON (fast, ACAO: *, immune to EastMoney 502)
    const qqUrls = [
      { url: `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/minute/query?code=${sym}`, tag: 'live-tencent-proxy' },
      { url: `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${sym}`, tag: 'live-tencent-web' },
    ];
    for (const item of qqUrls) {
      try {
        const payload = await fetchJsonCors(item.url, 6500);
        const parsed = parseTencentMinutePayload(payload, sym, item.tag);
        if (parsed && parsed.points.length) return parsed;
      } catch (_) {
        // try next source
      }
    }

    // 2. Fallback: Tencent script-var loader (in case CORS fetch is blocked by proxy/extension)
    try {
      const vName = `__qq_min_${sym}_${cbSeq++}`;
      const payload = await scriptVar(
        `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/minute/query?code=${sym}&_var=${vName}&_t=${Date.now()}`,
        vName,
        6500
      );
      const parsed = parseTencentMinutePayload(payload, sym, 'live-tencent-jsonp');
      if (parsed && parsed.points.length) return parsed;
    } catch (_) {}

    // 3. Fallback: EastMoney trends2 JSONP
    const secid = toSecid(code);
    for (const host of ['push2.eastmoney.com', 'push2delay.eastmoney.com']) {
      try {
        const payload = await jsonp(`https://${host}/api/qt/stock/trends2/get`, {
          secid,
          fields1: 'f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f11,f12,f13',
          fields2: 'f51,f52,f53,f54,f55,f56,f57,f58',
          ndays: '1',
        }, 5000);
        const d = payload && payload.data;
        const trends = (d && d.trends) || [];
        const points = [];
        let dateStr = '';
        for (const line of trends) {
          const p = line.split(',');
          if (p.length < 8) continue;
          const parts = p[0].split(' ');
          if (!dateStr && parts.length > 1) dateStr = parts[0];
          const hhmm = parts[parts.length - 1];
          if (hhmm < '09:30') continue;
          const price = num(p[2]);
          if (price <= 0) continue;
          points.push({
            time: hhmm,
            price: round(price, 3),
            avg: round(num(p[7], price), 3),
            volume: round(num(p[5]), 1),
            amount: round(num(p[6]), 1),
          });
        }
        if (points.length) {
          return { date: dateStr, pre_close: round(num(d && d.preClose), 3), source: 'live-eastmoney', points };
        }
      } catch (_) {}
    }

    throw new Error('分时接口暂不可用');
  }

  async function emRequest(url, params, timeoutMs = 5500) {
    const qs = new URLSearchParams(params);
    try {
      return await fetchJsonCors(`${url}?${qs.toString()}`, timeoutMs);
    } catch (_) {
      return await jsonp(url, params, timeoutMs);
    }
  }

  async function fetchLiveQuoteAndFlow(code) {
    const secid = toSecid(code);
    const fields = 'f43,f44,f45,f46,f47,f48,f50,f57,f58,f59,f60,f116,f117,f137,f138,f139,f140,f141,f142,f143,f144,f145,f146,f147,f148,f149,f162,f167,f168,f170,f193,f194,f195,f196,f197';
    for (const host of ['push2.eastmoney.com', 'push2delay.eastmoney.com']) {
      try {
        const payload = await emRequest(`https://${host}/api/qt/stock/get`, { secid, fields }, 5500);
        const d = payload && payload.data;
        if (!d || !num(d.f43)) continue;
        const dec = Math.max(1, Math.min(4, Math.round(num(d.f59, isEtfCode(code) ? 3 : 2))));
        const pxScale = Math.pow(10, dec);
        const toWan = (k) => round(num(d[k]) / 10000, 2);
        const superIn = toWan('f138'), superOut = toWan('f139'), superNet = toWan('f140');
        const largeIn = toWan('f141'), largeOut = toWan('f142'), largeNet = toWan('f143');
        const medIn = toWan('f144'), medOut = toWan('f145'), medNet = toWan('f146');
        const smallIn = toWan('f147'), smallOut = toWan('f148'), smallNet = toWan('f149');
        return {
          code: String(d.f57 || code),
          name: String(d.f58 || code),
          price: round(num(d.f43) / pxScale, 3),
          high: round(num(d.f44) / pxScale, 3),
          low: round(num(d.f45) / pxScale, 3),
          open: round(num(d.f46) / pxScale, 3),
          pre_close: round(num(d.f60) / pxScale, 3),
          volume_lots: round(num(d.f47), 1),
          amount_wan: round(num(d.f48) / 10000, 2),
          volume_ratio: round(num(d.f50) / 100, 2),
          turnover_pct: round(num(d.f168) / 100, 2),
          pct_chg: round(num(d.f170) / 100, 2),
          total_cap_yi: round(num(d.f116) / 1e8, 2),
          float_cap_yi: round(num(d.f117) / 1e8, 2),
          pe_ttm: d.f162 !== '-' ? round(num(d.f162) / 100, 2) : -1,
          pb: d.f167 !== '-' ? round(num(d.f167) / 100, 2) : -1,
          today_flow: {
            main: { inflow: round(superIn + largeIn, 2), outflow: round(superOut + largeOut, 2), net: toWan('f137'), ratio: round(num(d.f193) / 100, 2) },
            super_large: { inflow: superIn, outflow: superOut, net: superNet, ratio: round(num(d.f194) / 100, 2) },
            large: { inflow: largeIn, outflow: largeOut, net: largeNet, ratio: round(num(d.f195) / 100, 2) },
            medium: { inflow: medIn, outflow: medOut, net: medNet, ratio: round(num(d.f196) / 100, 2) },
            small: { inflow: smallIn, outflow: smallOut, net: smallNet, ratio: round(num(d.f197) / 100, 2) },
          },
        };
      } catch (_) {}
    }

    // Fallback: Tencent qt.gtimg.cn script variable
    const sym = toSymbol(code);
    const raw = await scriptVar(`https://qt.gtimg.cn/q=${sym}&_t=${Date.now()}`, `v_${sym}`, 6000);
    const parts = String(raw || '').split('~');
    if (parts.length < 45 || !num(parts[3])) throw new Error('未找到该股票实时行情');
    return {
      code,
      name: parts[1] || code,
      price: round(num(parts[3]), 3),
      pre_close: round(num(parts[4]), 3),
      open: round(num(parts[5]), 3),
      high: round(num(parts[33]), 3),
      low: round(num(parts[34]), 3),
      pct_chg: round(num(parts[32]), 2),
      volume_lots: round(num(parts[36]), 1),
      amount_wan: round(num(parts[37]), 2),
      turnover_pct: round(num(parts[38]), 2),
      pe_ttm: parts[39] ? round(num(parts[39]), 2) : -1,
      float_cap_yi: round(num(parts[44]), 2),
      total_cap_yi: round(num(parts[45]), 2),
      volume_ratio: parts[49] ? round(num(parts[49]), 2) : 1,
      today_flow: null,
    };
  }

  async function fetchLiveIntradayFlow(code) {
    const secid = toSecid(code);
    for (const host of ['push2.eastmoney.com', 'push2delay.eastmoney.com']) {
      try {
        const payload = await jsonp(`https://${host}/api/qt/stock/fflow/kline/get`, {
          secid,
          lmt: '0',
          klt: '1',
          fields1: 'f1,f2,f3,f7',
          fields2: 'f51,f52,f53,f54,f55,f56',
        }, 4500);
        const klines = (payload && payload.data && payload.data.klines) || [];
        if (klines.length) {
          return klines.map((line) => {
            const p = line.split(',');
            const hhmm = p[0].includes(' ') ? p[0].split(' ').pop() : p[0];
            return {
              time: hhmm,
              main_net: round(num(p[1]) / 10000, 2),
              small_net: round(num(p[2]) / 10000, 2),
              medium_net: round(num(p[3]) / 10000, 2),
              large_net: round(num(p[4]) / 10000, 2),
              super_net: round(num(p[5]) / 10000, 2),
            };
          });
        }
      } catch (_) {}
    }
    return [];
  }

  async function fetchLiveDailyFlow(code, days = 20) {
    const secid = toSecid(code);
    const payload = await emRequest('https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get', {
      secid,
      lmt: String(days),
      klt: '101',
      fields1: 'f1,f2,f3,f7',
      fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63',
    }, 6000);
    const klines = (payload && payload.data && payload.data.klines) || [];
    return klines.map((line) => {
      const p = line.split(',');
      return {
        date: p[0],
        main_net: round(num(p[1]) / 10000, 2),
        small_net: round(num(p[2]) / 10000, 2),
        medium_net: round(num(p[3]) / 10000, 2),
        large_net: round(num(p[4]) / 10000, 2),
        super_net: round(num(p[5]) / 10000, 2),
        main_ratio: round(num(p[6]), 2),
        small_ratio: round(num(p[7]), 2),
        medium_ratio: round(num(p[8]), 2),
        large_ratio: round(num(p[9]), 2),
        super_ratio: round(num(p[10]), 2),
        close: round(num(p[11]), 3),
        pct_chg: round(num(p[12]), 2),
      };
    });
  }

  function attachMAs(bars) {
    const closes = bars.map((b) => b.close);
    bars.forEach((b, i) => {
      const prevC = i > 0 ? closes[i - 1] : b.open;
      if (b.pct_chg == null || !Number.isFinite(b.pct_chg)) {
        b.pct_chg = prevC > 0 ? round((b.close / prevC - 1) * 100, 2) : 0;
      }
      [5, 10, 20, 60].forEach((w) => {
        if (i + 1 >= w) {
          let s = 0;
          for (let j = i + 1 - w; j <= i; j++) s += closes[j];
          b['ma' + w] = round(s / w, 3);
        } else {
          b['ma' + w] = null;
        }
      });
    });
    return bars;
  }

  async function fetchLiveKline(code, days = 120) {
    const sym = toSymbol(code);
    // 1. Primary: Tencent proxy newfqkline (CORS ACAO: *, includes exact turnover & amount_wan!)
    try {
      const payload = await fetchJsonCors(
        `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=${sym},day,,,${days},qfq`,
        7000
      );
      const sdata = (payload && payload.data && payload.data[sym]) || {};
      const rawRows = sdata.qfqday || sdata.day || [];
      if (rawRows.length) {
        const bars = rawRows.filter((r) => r.length >= 6).map((row) => {
          const o = num(row[1]), c = num(row[2]), h = num(row[3]), l = num(row[4]);
          const vol = num(row[5]);
          const turnover = row.length > 7 ? num(row[7]) : 0;
          let amtWan = row.length > 8 ? num(row[8]) : 0;
          if (amtWan <= 0 && vol > 0 && c > 0) amtWan = round(vol * 100 * ((o + c + h + l) / 4) / 10000, 2);
          return {
            date: String(row[0]),
            open: round(o, 3),
            close: round(c, 3),
            high: round(h, 3),
            low: round(l, 3),
            volume: round(vol, 2),
            turnover: round(turnover, 3),
            amount_wan: round(amtWan, 2),
            pct_chg: null,
          };
        });
        return attachMAs(bars);
      }
    } catch (_) {}

    // 2. Fallback: EastMoney JSONP
    const secid = toSecid(code);
    const payload = await jsonp('https://push2his.eastmoney.com/api/qt/stock/kline/get', {
      secid,
      fields1: 'f1,f2,f3',
      fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
      klt: '101',
      fqt: '1',
      lmt: String(days),
      end: '20500101',
    }, 6000);
    const klines = (payload && payload.data && payload.data.klines) || [];
    const bars = klines.map((line) => {
      const p = line.split(',');
      return {
        date: p[0],
        open: round(num(p[1]), 3),
        close: round(num(p[2]), 3),
        high: round(num(p[3]), 3),
        low: round(num(p[4]), 3),
        volume: round(num(p[5]), 2),
        amount_wan: round(num(p[6]) / 10000, 2),
        pct_chg: round(num(p[8]), 2),
        turnover: round(num(p[10]), 3),
      };
    });
    return attachMAs(bars);
  }

  function computeChipJS(kline, flowDaily, curPrice, bins = 64) {
    if (!kline || !kline.length) return {};
    let minP = Infinity, maxP = -Infinity;
    kline.forEach((b) => {
      if (b.low > 0 && b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
    });
    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return {};
    minP *= 0.98;
    maxP *= 1.02;
    if (maxP <= minP) maxP = minP + 1;
    const step = (maxP - minP) / bins;
    const prices = Array.from({ length: bins }, (_, i) => minP + (i + 0.5) * step);
    let dist = new Array(bins).fill(0);
    const avgVol = kline.slice(-20).reduce((a, b) => a + (b.volume || 0), 0) / Math.max(1, kline.slice(-20).length);

    kline.forEach((b, idx) => {
      const avgP = (b.open + b.close * 2 + b.high + b.low) / 5;
      let to = (b.turnover || 0) / 100;
      if (to <= 0) {
        const rel = avgVol > 0 ? (b.volume || 0) / avgVol : 1;
        to = Math.min(0.25, Math.max(0.005, 0.025 * rel));
      }
      const decay = Math.max(0, 1 - Math.min(0.95, to));
      if (idx > 0) dist = dist.map((v) => v * decay);
      const weights = new Array(bins).fill(0);
      let wSum = 0;
      const sLo = Math.max(avgP - b.low, step * 0.6);
      const sHi = Math.max(b.high - avgP, step * 0.6);
      for (let i = 0; i < bins; i++) {
        const p = prices[i];
        if (p >= b.low - step * 0.5 && p <= b.high + step * 0.5) {
          const w = p <= avgP ? Math.max(0.05, 1 - (avgP - p) / sLo) : Math.max(0.05, 1 - (p - avgP) / sHi);
          weights[i] = w;
          wSum += w;
        }
      }
      if (wSum <= 0) {
        let best = 0;
        for (let i = 1; i < bins; i++) if (Math.abs(prices[i] - avgP) < Math.abs(prices[best] - avgP)) best = i;
        weights[best] = 1;
        wSum = 1;
      }
      const addMass = idx === 0 ? 1 : Math.min(0.95, to);
      for (let i = 0; i < bins; i++) {
        if (weights[i] > 0) dist[i] += addMass * (weights[i] / wSum);
      }
    });

    const tot = dist.reduce((a, b) => a + b, 0);
    if (tot <= 0) return {};
    const norm = dist.map((v) => v / tot);
    const refP = curPrice > 0 ? curPrice : kline[kline.length - 1].close;
    let avgCost = 0, profit = 0, peakIdx = 0;
    for (let i = 0; i < bins; i++) {
      avgCost += prices[i] * norm[i];
      if (prices[i] <= refP) profit += norm[i] * 100;
      if (norm[i] > norm[peakIdx]) peakIdx = i;
    }
    const qPrice = (q) => {
      let acc = 0;
      for (let i = 0; i < bins; i++) { acc += norm[i]; if (acc >= q) return prices[i]; }
      return prices[bins - 1];
    };
    const p05 = qPrice(0.05), p95 = qPrice(0.95), p15 = qPrice(0.15), p85 = qPrice(0.85);
    const flowMap = {};
    (flowDaily || []).forEach((r) => { flowMap[r.date] = r; });

    const calcWin = (n) => {
      const sub = kline.slice(-n);
      let totAmt = 0, totSh = 0, mfNum = 0, mfDen = 0;
      sub.forEach((b) => {
        const typ = (b.open + b.close * 2 + b.high + b.low) / 5;
        let dv = typ;
        if (b.amount_wan > 0 && b.volume > 0) {
          const v = (b.amount_wan * 10000) / (b.volume * 100);
          if (v >= b.low * 0.85 && v <= b.high * 1.15) dv = v;
        }
        totAmt += dv * Math.max(b.volume, 1) * 100;
        totSh += Math.max(b.volume, 1) * 100;
        const fr = flowMap[b.date];
        let w = Math.max(b.volume, 1);
        if (fr) {
          w = fr.main_net > 0 ? w * (1 + Math.min(2.5, Math.abs(fr.main_ratio || 0) / 10))
            : w * Math.max(0.35, 1 - Math.min(0.65, Math.abs(fr.main_ratio || 0) / 25));
        }
        mfNum += dv * w;
        mfDen += w;
      });
      const vwap = round(totSh > 0 ? totAmt / totSh : refP, 2);
      const mc = round(mfDen > 0 ? mfNum / mfDen : vwap, 2);
      return { vwap, main_cost: mc, vs_main_pct: mc > 0 ? round((refP / mc - 1) * 100, 2) : 0 };
    };

    const maxW = Math.max(...norm, 1e-6);
    const histogram = prices.map((p, i) => ({
      price: round(p, 2),
      weight: round(norm[i] * 100, 3),
      rel: round(norm[i] / maxW, 3),
    })).filter((x) => x.rel >= 0.01);

    return {
      current_price: round(refP, 2),
      avg_cost: round(avgCost, 2),
      vs_avg_cost_pct: avgCost > 0 ? round((refP / avgCost - 1) * 100, 2) : 0,
      peak_price: round(prices[peakIdx], 2),
      profit_ratio_pct: round(profit, 1),
      trapped_ratio_pct: round(Math.max(0, 100 - profit), 1),
      range_90: [round(p05, 2), round(p95, 2)],
      concentration_90_pct: round(((p95 - p05) / Math.max(p95 + p05, 1e-6)) * 100, 2),
      range_70: [round(p15, 2), round(p85, 2)],
      concentration_70_pct: round(((p85 - p15) / Math.max(p85 + p15, 1e-6)) * 100, 2),
      horizons: { d5: calcWin(5), d10: calcWin(10), d20: calcWin(20), d60: calcWin(60) },
      histogram,
    };
  }

  function summarizeFlow(daily) {
    const dl = (daily || []).slice(-20);
    const sum = (arr) => round(arr.reduce((a, b) => a + (b.main_net || 0), 0), 2);
    let streak = 0;
    if (dl.length) {
      const sign = dl[dl.length - 1].main_net >= 0 ? 1 : -1;
      for (let i = dl.length - 1; i >= 0; i--) {
        if ((dl[i].main_net >= 0 && sign > 0) || (dl[i].main_net < 0 && sign < 0)) streak += sign;
        else break;
      }
    }
    return {
      net_5d_wan: sum(dl.slice(-5)),
      net_10d_wan: sum(dl.slice(-10)),
      net_20d_wan: sum(dl),
      inflow_days_20d: dl.filter((r) => r.main_net > 0).length,
      total_days: dl.length,
      streak_days: streak,
    };
  }

  async function refreshStockLive(code, existingBundle) {
    const [quoteRes, intraRes, intraFlowRes, dailyFlowRes, klineRes] = await Promise.allSettled([
      fetchLiveQuoteAndFlow(code),
      fetchLiveIntraday(code),
      fetchLiveIntradayFlow(code),
      fetchLiveDailyFlow(code, 20),
      fetchLiveKline(code, 120),
    ]);

    const base = existingBundle ? JSON.parse(JSON.stringify(existingBundle)) : {
      code,
      symbol: toSymbol(code),
      secid: toSecid(code),
      name: code,
      pick_history: [],
      quote: {},
      kline: [],
      intraday: { points: [] },
      capital_flow: { daily: [], intraday: [], summary: {} },
      chip_cost: {},
    };

    const refreshed = { quote: false, intraday: false, kline: false, intraFlow: false, dailyFlow: false };

    if (quoteRes.status === 'fulfilled' && quoteRes.value) {
      const prevFlow = base.quote && base.quote.today_flow;
      base.quote = quoteRes.value;
      if (!base.quote.today_flow && prevFlow) {
        base.quote.today_flow = prevFlow;
      }
      base.name = quoteRes.value.name || base.name;
      refreshed.quote = true;
    } else if (!existingBundle && intraRes.status !== 'fulfilled') {
      throw quoteRes.reason || new Error('拉取实时行情失败');
    }

    if (intraRes.status === 'fulfilled' && intraRes.value && intraRes.value.points.length) {
      base.intraday = intraRes.value;
      refreshed.intraday = true;
    }
    if (intraFlowRes.status === 'fulfilled' && intraFlowRes.value && intraFlowRes.value.length) {
      base.capital_flow = base.capital_flow || {};
      base.capital_flow.intraday = intraFlowRes.value;
      refreshed.intraFlow = true;
    }
    if (dailyFlowRes.status === 'fulfilled' && dailyFlowRes.value && dailyFlowRes.value.length) {
      base.capital_flow = base.capital_flow || {};
      base.capital_flow.daily = dailyFlowRes.value;
      refreshed.dailyFlow = true;
    }
    if (klineRes.status === 'fulfilled' && klineRes.value && klineRes.value.length) {
      base.kline_full = klineRes.value;
      base.kline = klineRes.value.slice(-90);
      refreshed.kline = true;
    }

    const todayDate = (base.intraday && base.intraday.date) || (base.kline && base.kline.length ? base.kline[base.kline.length - 1].date : '');
    // Merge today's live flow into daily list
    const tf = base.quote && base.quote.today_flow;
    if (tf && todayDate) {
      const dl = (base.capital_flow && base.capital_flow.daily) ? base.capital_flow.daily.slice() : [];
      const entry = {
        date: todayDate,
        main_net: tf.main.net,
        small_net: tf.small.net,
        medium_net: tf.medium.net,
        large_net: tf.large.net,
        super_net: tf.super_large.net,
        main_ratio: tf.main.ratio,
        small_ratio: tf.small.ratio,
        medium_ratio: tf.medium.ratio,
        large_ratio: tf.large.ratio,
        super_ratio: tf.super_large.ratio,
        close: base.quote.price,
        pct_chg: base.quote.pct_chg,
      };
      if (dl.length && dl[dl.length - 1].date === todayDate) dl[dl.length - 1] = entry;
      else if (!dl.length || todayDate > dl[dl.length - 1].date) dl.push(entry);
      base.capital_flow.daily = dl.slice(-20);
    }

    if (base.capital_flow && base.capital_flow.daily) {
      base.capital_flow.summary = summarizeFlow(base.capital_flow.daily);
    }

    // Recompute latest K-line bar & CYQ chip/main-force cost
    if (base.kline && base.kline.length && base.quote && base.quote.price > 0) {
      const last = base.kline[base.kline.length - 1];
      if (todayDate && last.date === todayDate) {
        last.close = base.quote.price;
        last.high = Math.max(last.high, base.quote.high || base.quote.price);
        last.low = Math.min(last.low, base.quote.low || base.quote.price);
        last.volume = base.quote.volume_lots || last.volume;
        last.turnover = base.quote.turnover_pct || last.turnover;
        last.pct_chg = base.quote.pct_chg;
      }
      base.chip_cost = computeChipJS(base.kline_full || base.kline, (base.capital_flow && base.capital_flow.daily) || [], base.quote.price);
    }

    const now = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    base.updated_at = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())} (实时)`;
    base._live = true;
    base._refreshed = refreshed;
    return base;
  }

  function parseTencentQtRaw(raw, codeFallback) {
    const parts = String(raw || '').split('~');
    if (parts.length < 36 || !num(parts[3])) return null;
    const price = round(num(parts[3]), 3);
    const preClose = round(num(parts[4]), 3);
    const pctChg = parts[32] !== '' && parts[32] != null
      ? round(num(parts[32]), 2)
      : (preClose > 0 ? round((price / preClose - 1) * 100, 2) : 0);
    return {
      code: String(parts[2] || codeFallback || '').trim(),
      name: parts[1] || String(codeFallback || ''),
      price,
      pre_close: preClose,
      open: round(num(parts[5]), 3),
      high: round(num(parts[33]), 3),
      low: round(num(parts[34]), 3),
      pct_chg: pctChg,
      volume_lots: round(num(parts[36]), 1),
      amount_wan: round(num(parts[37]), 2),
      turnover_pct: round(num(parts[38]), 2),
      quote_time: parts[30] || '',
    };
  }

  function loadTencentBatchScript(symbols, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      if (!symbols.length) {
        resolve({});
        return;
      }
      const script = document.createElement('script');
      let done = false;
      const cleanup = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (script.parentNode) script.parentNode.removeChild(script);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('批量行情请求超时'));
      }, timeoutMs);

      script.onload = () => {
        const out = {};
        symbols.forEach((sym) => {
          const vKey = `v_${sym}`;
          if (global[vKey] !== undefined) {
            out[sym] = global[vKey];
            try { delete global[vKey]; } catch (_) { global[vKey] = undefined; }
          }
        });
        cleanup();
        resolve(out);
      };
      script.onerror = () => {
        cleanup();
        reject(new Error('批量行情接口加载失败'));
      };
      script.src = `https://qt.gtimg.cn/q=${symbols.join(',')}&_t=${Date.now()}`;
      document.head.appendChild(script);
    });
  }

  async function fetchBatchQuotes(codes, opts = {}) {
    const cleanCodes = Array.from(new Set((codes || []).map((c) => String(c || '').trim()).filter(Boolean)));
    const includeIndices = opts.includeIndices !== false;
    const symMap = {};
    const symbols = [];
    cleanCodes.forEach((c) => {
      const sym = toSymbol(c);
      symMap[sym] = c;
      if (!symbols.includes(sym)) symbols.push(sym);
    });
    if (includeIndices) {
      ['sh000001', 'sz399001'].forEach((idxSym) => {
        if (!symbols.includes(idxSym)) symbols.push(idxSym);
      });
    }

    const quotes = {};
    const indices = {};

    try {
      const rawMap = await loadTencentBatchScript(symbols, 7500);
      Object.entries(rawMap).forEach(([sym, raw]) => {
        const parsed = parseTencentQtRaw(raw, symMap[sym] || sym.slice(2));
        if (!parsed) return;
        if (sym === 'sh000001' || sym === 'sz399001') {
          indices[sym] = parsed;
        }
        if (symMap[sym]) {
          quotes[symMap[sym]] = parsed;
        }
      });
    } catch (_) {
      // Fall through to individual fallback below
    }

    // Fallback for any code not resolved in batch
    const missing = cleanCodes.filter((c) => !quotes[c]);
    if (missing.length) {
      const resList = await Promise.allSettled(missing.map((c) => fetchLiveQuoteAndFlow(c)));
      resList.forEach((res, i) => {
        if (res.status === 'fulfilled' && res.value && res.value.price > 0) {
          quotes[missing[i]] = res.value;
        }
      });
    }

    const now = new Date();
    const pad = (x) => String(x).padStart(2, '0');
    const updated_at = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    return { quotes, indices, updated_at };
  }

  global.QuantLive = {
    refreshStockLive,
    fetchBatchQuotes,
    fetchLiveQuoteAndFlow,
    isEtfCode,
    toSecid,
    toSymbol,
  };
})(window);
