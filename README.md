# 📈 A股量化选股看板（纯静态 GitHub Pages 版）

与 `english-reader` 采用完全一致的纯静态架构：无需后端、无需构建、无外部 CDN 依赖，直接部署在 **GitHub Pages** 即可在电脑和手机上随时查看。

## 核心功能

- **🎯 每日选股（早盘动量 + 尾盘蓄势）**：按交易日一键切换当日及全部历史选股，卡片直观展示建议买入区间、止盈/止损价、盈亏比、六大因子得分、模拟 T+1 收益、今日主力净流入与 20 日主力成本。
- **📊 个股深度图表**：
  - **日线 K 线 + CYQ 筹码分布**：30/60/90 日前复权 K 线、MA5/10/20/60、成交量，右侧同步停靠 CYQ 筹码分布峰（红色获利盘 / 蓝灰套牢盘），支持叠加 20 日主力成本线与量化买卖/止盈/止损计划线。
  - **今日分时图**：标准 A 股 `09:30–15:00` 分时价格线 + 均价线（VWAP）+ 昨收基准 + 分钟成交量。
  - **近期主力成本**：市场平均持仓成本、筹码主峰价、90%/70% 筹码集中度、近 5/10/20/60 日主力加权成本及现价偏离度。
  - **资金流入与流出**：当日主力/超大单/大单/中单/小单流入流出双向对比、当日分时累计资金流曲线、近 20 日主力净流入柱状图与明细表。
  - **⚡ 盘中实时刷新与任意代码直查**：交易时段可一键刷新实时分时与资金，也可输入任意 6 位 A 股代码即时看图。
- **🗂 历史战绩**：全量历史选股记录、胜率、单笔平均收益与状态筛选。
- **🧪 复盘与本地持仓**：周度复盘报告、公式权重迭代记录，以及仅保存在本机浏览器的私有持仓跟踪本。

## GitHub Pages 部署（一次性配置）

1. 在 GitHub（`Sslishy` 账号下）新建一个空仓库，例如 `a-share-quant`。
2. 在本地绑定远端并首次推送：
   ```bash
   cd /home/slishy/.gemini/antigravity/scratch/a-share-quant/web
   git remote add origin git@github.com:Sslishy/a-share-quant.git
   git push -u origin main
   ```
3. 打开仓库 **Settings → Pages → Build and deployment → Source: Deploy from a branch → `main` / `/ (root)` → Save**。
4. 之后每次定时运行 `daily_pick.py`、`tail_pick.py`、`weekly_review.py` 或手动执行 `python3 scripts/publish_web.py`，都会自动刷新数据并 `git push` 到网站。

## 本地预览

```bash
cd /home/slishy/.gemini/antigravity/scratch/a-share-quant/web
python3 -m http.server 8080
# 打开 http://localhost:8080
```
