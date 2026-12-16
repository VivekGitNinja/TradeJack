'use strict';
/* TradeJack live demo engine.
   Ports the production analytics (server/src/services/analyticsService.js),
   rule engine (ruleEngineService.js) and AI formulas (ai-service/ml_engine.py:
   sigmoid goal probability, risk rules, recommendation templates) to the browser.
   Forecast: Holt linear trend (production Python service uses ARIMA). */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MS_DAY = 86400000;
function localISO(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

/* ---------------- currency ---------------- */
const CURRENCIES = {
  USD: { symbol: '$', locale: 'en-US', rate: 1 },
  EUR: { symbol: '€', locale: 'de-DE', rate: 0.92 },
  INR: { symbol: '₹', locale: 'en-IN', rate: 88.5 },
  GBP: { symbol: '£', locale: 'en-GB', rate: 0.79 },
  JPY: { symbol: '¥', locale: 'ja-JP', rate: 155 },
  AUD: { symbol: 'A$', locale: 'en-AU', rate: 1.52 },
  CAD: { symbol: 'C$', locale: 'en-CA', rate: 1.36 },
  SGD: { symbol: 'S$', locale: 'en-SG', rate: 1.34 },
};
let currency = 'USD';
function conv(usd) { return usd * CURRENCIES[currency].rate; }
function money(usd, digits = 0) {
  const c = CURRENCIES[currency];
  return new Intl.NumberFormat(c.locale, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(conv(usd));
}
function moneyShort(usd) {
  const v = conv(usd); const c = CURRENCIES[currency];
  const abs = Math.abs(v);
  if (currency === 'INR') {
    if (abs >= 1e7) return c.symbol + (v / 1e7).toFixed(2) + ' Cr';
    if (abs >= 1e5) return c.symbol + (v / 1e5).toFixed(1) + ' L';
    if (abs >= 1e3) return c.symbol + (v / 1e3).toFixed(1) + 'k';
  }
  if (abs >= 1e6) return c.symbol + (v / 1e6).toFixed(2) + 'M';
  if (abs >= 1e3) return c.symbol + (v / 1e3).toFixed(1) + 'k';
  return c.symbol + Math.round(v);
}

/* ---------------- state ---------------- */
const LS_KEY = 'tj_state_v1';
function seedGoals() {
  const now = new Date();
  const add = m => { const d = new Date(now); d.setMonth(d.getMonth() + m); return d.toISOString().slice(0, 10); };
  return [
    { id: 'g1', title: 'Emergency Fund', targetAmount: 15000, currentAmount: 4200, deadline: add(8) },
    { id: 'g2', title: 'MacBook Pro', targetAmount: 2499, currentAmount: 900, deadline: add(5) },
    { id: 'g3', title: 'Japan Trip', targetAmount: 4500, currentAmount: 1600, deadline: add(11) },
  ];
}
let state = null;
function loadState() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) { state = JSON.parse(raw); if (state && Array.isArray(state.txs)) { if (!state.budgets) state.budgets = seedBudgets(); return; } }
  } catch (e) { /* fresh */ }
  state = { txs: SEED_TX.map(t => ({ ...t })), goals: seedGoals(), budgets: seedBudgets(), readInsights: {}, currency: 'USD', seq: 10000 };
  saveState();
}
function saveState() { try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {} }
function seedBudgets() {
  return { Housing: 1600, Groceries: 450, Entertainment: 250, Shopping: 300, Utilities: 220, Subscriptions: 60 };
}

/* ---------------- analytics (port) ---------------- */
const monthKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const r2 = n => Math.round(n * 100) / 100;
function foldMonthly(txs) {
  const by = {};
  for (const t of txs) {
    const k = monthKey(new Date(t.date + 'T00:00:00'));
    if (!by[k]) by[k] = { month: k, income: 0, expense: 0, net: 0 };
    if (t.type === 'income') { by[k].income += t.amount; by[k].net += t.amount; }
    else { by[k].expense += t.amount; by[k].net -= t.amount; }
  }
  return Object.values(by).sort((a, b) => a.month.localeCompare(b.month)).map(m => ({ ...m, income: r2(m.income), expense: r2(m.expense), net: r2(m.net) }));
}
function mondayOf(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); const day = x.getDay(); x.setDate(x.getDate() - day + (day === 0 ? -6 : 1)); return x; }
function foldWeekly(txs, weeksBack = 12) {
  const thisMon = mondayOf(new Date());
  const buckets = [];
  for (let i = weeksBack - 1; i >= 0; i--) {
    const s = new Date(thisMon); s.setDate(s.getDate() - i * 7);
    buckets.push({ weekStart: localISO(s), t: s.getTime(), income: 0, expense: 0, net: 0 });
  }
  for (const t of txs) {
    const m = mondayOf(new Date(t.date + 'T00:00:00')).getTime();
    const b = buckets.find(w => w.t === m); if (!b) continue;
    if (t.type === 'income') { b.income += t.amount; b.net += t.amount; } else { b.expense += t.amount; b.net -= t.amount; }
  }
  return buckets.map(({ weekStart, income, expense, net }) => ({ weekStart, income: r2(income), expense: r2(expense), net: r2(net) }));
}
const within = (date, days) => new Date(date + 'T00:00:00').getTime() >= Date.now() - days * MS_DAY;
function windowTotals(txs, days) {
  let income = 0, expense = 0;
  for (const t of txs) { if (!within(t.date, days)) continue; if (t.type === 'income') income += t.amount; else expense += t.amount; }
  return { income: r2(income), expense: r2(expense), net: r2(income - expense) };
}
function categoryBreakdown(txs, days = 90) {
  const map = {}; let total = 0;
  for (const t of txs) {
    if (t.type !== 'expense' || !within(t.date, days)) continue;
    const c = (t.category || 'Other').trim() || 'Other';
    map[c] = (map[c] || 0) + t.amount; total += t.amount;
  }
  const rows = Object.entries(map).map(([category, amount]) => ({
    category, amount: r2(amount), percentOfExpense: total > 0 ? Math.round(amount / total * 1000) / 10 : 0,
  })).sort((a, b) => b.amount - a.amount);
  return { rows, totalExpense: r2(total) };
}
function coefVar(values) {
  if (!values.length) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean === 0) return 0;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}
function getAnalytics() {
  const txs = state.txs;
  const monthlyTrend = foldMonthly(txs);
  const allTime = txs.reduce((a, t) => { if (t.type === 'income') a.income += t.amount; else a.expense += t.amount; return a; }, { income: 0, expense: 0 });
  allTime.income = r2(allTime.income); allTime.expense = r2(allTime.expense); allTime.net = r2(allTime.income - allTime.expense);
  const last90 = windowTotals(txs, 90), last30 = windowTotals(txs, 30);
  const ratio = (inc, net) => inc > 0 ? Math.round(net / inc * 1000) / 1000 : null;
  const cat = categoryBreakdown(txs, 90);
  const incomeLast6 = monthlyTrend.slice(-6).map(m => m.income);
  const avgMonthlyNet = monthlyTrend.length ? r2(monthlyTrend.slice(-3).reduce((s, m) => s + m.net, 0) / Math.min(3, monthlyTrend.length)) : 0;
  return {
    totals: { allTime, last90Days: last90, last30Days: last30 },
    savingsRatio: { allTime: ratio(allTime.income, allTime.net), last90Days: ratio(last90.income, last90.net) },
    categoryExpensesLast90Days: cat.rows, categoryExpenseTotalLast90Days: cat.totalExpense,
    monthlyTrend, weeklyTrend: foldWeekly(txs, 12),
    incomeVolatilityLast6Months: Math.round(coefVar(incomeLast6) * 1000) / 1000,
    monthlyIncomeLast6: monthlyTrend.slice(-6).map(m => ({ month: m.month, income: m.income })),
    avgMonthlyNet,
  };
}

/* ---------------- forecast engine ---------------- */
function linregForecast(values) {
  const n = values.length;
  if (n < 2) return { value: n ? values[0] : null, method: 'mean_fallback', slope: 0 };
  const mx = (n - 1) / 2, my = values.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  values.forEach((y, x) => { num += (x - mx) * (y - my); den += (x - mx) ** 2; });
  const slope = den ? num / den : 0;
  return { value: my + slope * (n - mx), method: 'linear_regression', slope };
}
function holtForecast(values) {
  const n = values.length;
  if (!n) return { value: null, method: 'none', slope: null };
  if (n < 4) return linregForecast(values);
  const alpha = 0.6, beta = 0.3;
  let level = values[0], trend = values[1] - values[0];
  for (let i = 1; i < n; i++) {
    const prevLevel = level;
    level = alpha * values[i] + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }
  return { value: level + trend, method: 'holt_trend', slope: trend };
}
const sigmoid = x => 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, x))));
function completeMonths(monthly) {
  const cur = monthKey(new Date());
  return monthly.filter(m => m.month < cur);
}
function buildPredictions(a) {
  const complete = completeMonths(a.monthlyTrend);
  const expenses = complete.map(m => m.expense), nets = complete.map(m => m.net), incomes = complete.map(m => m.income);
  const n = complete.length;
  if (!n) return { empty: true };
  const expF = holtForecast(expenses), netF = holtForecast(nets);
  const nextExp = expF.value != null ? Math.max(0, expF.value) : null;
  const nextNet = netF.value;
  const avgIncome3 = incomes.slice(-3).reduce((s, v) => s + v, 0) / Math.min(3, n);
  const risks = [];
  if (nextExp != null && avgIncome3 > 0 && nextExp > avgIncome3 * 1.05) risks.push({ code: 'predicted_expense_exceeds_income', title: 'Projected overspend', severity: 'high', message: `Next-month expense trend (~${money(nextExp)}) is above your recent average monthly income (~${money(avgIncome3)}).` });
  if (a.incomeVolatilityLast6Months >= 0.4) risks.push({ code: 'income_instability', title: 'Volatile income', severity: 'medium', message: 'Income swings are elevated. Keep a larger emergency buffer and avoid locking new fixed costs.' });
  if (expF.slope != null && expF.slope > 0 && n >= 4) risks.push({ code: 'expense_trend_rising', title: 'Rising expense trend', severity: 'medium', message: 'Monthly expenses are trending upward. Review subscriptions and variable categories.' });
  const predSave = Math.max(0, nextNet != null ? nextNet : (nets.slice(-3).reduce((s, v) => s + v, 0) / Math.min(3, n)));
  const now = Date.now();
  const goalForecasts = state.goals.map(g => {
    const remaining = Math.max(0, g.targetAmount - g.currentAmount);
    const monthsLeft = Math.max(1, (new Date(g.deadline + 'T00:00:00').getTime() - now) / MS_DAY / 30);
    const required = remaining > 0 ? remaining / monthsLeft : 0;
    let prob, predMonths;
    if (remaining <= 0) { prob = 1; predMonths = 0; }
    else if (predSave <= 0) { prob = 0.05; predMonths = null; }
    else { predMonths = remaining / predSave; prob = sigmoid((predSave - required) / (required + 1e-6)); }
    return { goal_id: g.id, title: g.title, probability_on_time: Math.round(prob * 1000) / 1000, predicted_months_to_complete: predMonths != null ? Math.round(predMonths * 100) / 100 : null, required_monthly_save: r2(required), predicted_monthly_save: r2(predSave) };
  });
  const recs = [];
  const top = a.categoryExpensesLast90Days[0];
  if (top && top.percentOfExpense >= 25) recs.push({ title: 'Optimize a dominant category', priority: top.percentOfExpense >= 35 ? 'high' : 'medium', category: 'spending', message: `${top.category} is roughly ${Math.round(top.percentOfExpense)}% of recent spending. Try a 10% reduction experiment for 30 days.` });
  if (nextNet != null && nextNet < 0) recs.push({ title: 'Boost savings trajectory', priority: 'high', category: 'savings', message: 'Forecasted net savings next month is negative. Automate a small transfer on payday before discretionary spend.' });
  else if (nextNet != null && nextNet > 0 && avgIncome3 > 0 && nextNet / avgIncome3 < 0.15) recs.push({ title: 'Increase savings rate', priority: 'medium', category: 'savings', message: 'Modeled savings are under 15% of recent average income next month. Incrementally raise auto-save by 2–5%.' });
  if (expF.slope != null && expF.slope < 0) recs.push({ title: 'Keep the downward expense trend', priority: 'low', category: 'spending', message: 'Expenses are trending down. Lock wins by freezing any freed subscriptions.' });
  if (!recs.length) recs.push({ title: 'Stay consistent', priority: 'low', category: 'general', message: 'Patterns look stable. Re-run analysis monthly after new transactions.' });
  return {
    empty: false, historyMonths: n, complete,
    expense_forecast: { next_month: nextExp != null ? r2(nextExp) : null, method: expF.method },
    savings_forecast: { next_month_net: nextNet != null ? r2(nextNet) : null, trend_slope: netF.slope != null ? r2(netF.slope) : null, method: netF.method },
    goal_forecasts: goalForecasts, risks, ml_recommendations: recs,
  };
}

/* ---------------- insights rule engine (port) ---------------- */
function evaluateInsights(a) {
  const insights = [];
  const last90 = a.totals.last90Days, ratio90 = a.savingsRatio.last90Days;
  const cats = a.categoryExpensesLast90Days, totalCat = a.categoryExpenseTotalLast90Days;
  if (last90.income > 0 && last90.expense > last90.income) insights.push({ code: 'overspend_vs_income_90d', title: 'Spending exceeds income', priority: 'high', insightType: 'savings', message: 'In the last 90 days your expenses are higher than your income. Prioritize essential categories and pause discretionary spending until cash flow is positive.' });
  if (last90.income > 0 && ratio90 != null && ratio90 < 0.2) insights.push({ code: 'low_savings_rate_90d', title: 'Savings rate below 20%', priority: ratio90 < 0.1 ? 'high' : 'medium', insightType: 'savings', message: `Your savings rate is about ${Math.round(ratio90 * 100)}% of income over the last 90 days. Aim for at least 20% to build a buffer and reach goals faster — try trimming recurring subscriptions or variable categories first.` });
  if (last90.income <= 0 && last90.expense > 0) insights.push({ code: 'no_income_logged_90d', title: 'No income recorded recently', priority: 'medium', insightType: 'income_pattern', message: 'There is no income in the last 90 days but expenses exist. Log salary or other inflows so insights and savings rate stay accurate.' });
  const foodRe = /food|grocer|dining|restaurant|eat|lunch|coffee/i;
  let foodPct = 0; for (const row of cats) if (foodRe.test(row.category)) foodPct += row.percentOfExpense;
  if (totalCat > 0 && foodPct >= 20) { const suggest = Math.max(5, Math.round(foodPct * 0.1)); insights.push({ code: 'food_share_elevated', title: 'Food spending is a large share', priority: foodPct >= 35 ? 'high' : 'medium', insightType: 'category', message: `About ${Math.round(foodPct)}% of your last-90-day expenses are food-related. Try reducing that slice by around ${suggest}% by cooking more meals at home or setting a weekly dining-out cap.` }); }
  for (const row of cats) {
    if (!totalCat) break;
    if (row.percentOfExpense >= 30) insights.push({ code: `category_dominant_${row.category}`.replace(/\s+/g, '_').slice(0, 64), title: `High spending: ${row.category}`, priority: row.percentOfExpense >= 40 ? 'high' : 'medium', insightType: 'spending', message: `${row.category} represents about ${row.percentOfExpense}% of your expenses in the last 90 days. Review recurring charges in this bucket and set a tighter monthly limit.` });
  }
  if (a.incomeVolatilityLast6Months >= 0.35 && a.monthlyIncomeLast6.length >= 4) insights.push({ code: 'irregular_income_pattern', title: 'Irregular income pattern', priority: 'medium', insightType: 'income_pattern', message: 'Your monthly income fluctuates quite a bit. Build a minimum baseline budget using your lower months and keep a separate buffer for variable months.' });
  const now = Date.now();
  for (const g of state.goals) {
    const deadline = new Date(g.deadline + 'T00:00:00').getTime();
    const remaining = Math.max(0, g.targetAmount - (g.currentAmount || 0));
    const progress = g.targetAmount > 0 ? (g.currentAmount || 0) / g.targetAmount * 100 : 0;
    const daysLeft = (deadline - now) / MS_DAY;
    if (daysLeft > 0 && daysLeft <= 60 && progress < 60) insights.push({ code: `goal_at_risk_${g.id}`, title: `Goal needs attention: ${g.title}`, priority: daysLeft <= 30 ? 'high' : 'medium', insightType: 'goal', message: `"${g.title}" is under 60% complete with ${Math.ceil(daysLeft)} days left. Increase contributions or extend the deadline after reviewing cash flow.` });
    if (remaining > 0 && deadline < now) insights.push({ code: `goal_overdue_${g.id}`, title: `Overdue goal: ${g.title}`, priority: 'high', insightType: 'goal', message: `The deadline for "${g.title}" has passed with ${money(remaining)} still to go. Update the target date or adjust the goal amount to stay realistic.` });
  }
  if (!insights.length) insights.push({ code: 'all_clear_snapshot', title: 'Finances look steady', priority: 'low', insightType: 'savings', message: 'No major rule-based alerts right now. Keep logging transactions weekly so trends and savings rate stay meaningful.' });
  return insights;
}

/* ---------------- planner engines ---------------- */
function currentMonthSpend() {
  const cur = monthKey(new Date());
  const map = {};
  for (const t of state.txs) {
    if (t.type !== 'expense' || !t.date.startsWith(cur)) continue;
    map[t.category] = (map[t.category] || 0) + t.amount;
  }
  return map;
}
function healthScore(a, pred) {
  const ratio = a.savingsRatio.last90Days;
  const savings = ratio == null ? 40 : Math.max(0, Math.min(100, ratio / 0.3 * 100));
  const complete = completeMonths(a.monthlyTrend);
  const avgExp = complete.length ? complete.reduce((s, m) => s + m.expense, 0) / complete.length : 0;
  const slope = pred.empty ? 0 : (holtForecast(complete.map(m => m.expense)).slope || 0);
  const trend = slope <= 0 ? 100 : Math.max(0, 100 - (avgExp ? slope / avgExp * 300 : 0));
  const volatility = (1 - Math.min(1, a.incomeVolatilityLast6Months / 0.6)) * 100;
  const goals = pred.goal_forecasts && pred.goal_forecasts.length ? pred.goal_forecasts.reduce((s, g) => s + g.probability_on_time, 0) / pred.goal_forecasts.length * 100 : 50;
  const spend = currentMonthSpend();
  const cats = Object.keys(state.budgets || {});
  const withinBudget = cats.length ? cats.filter(c => (spend[c] || 0) <= state.budgets[c]).length / cats.length * 100 : 70;
  const score = Math.round(savings * 0.35 + trend * 0.2 + volatility * 0.15 + goals * 0.2 + withinBudget * 0.1);
  const label = score >= 80 ? 'Excellent' : score >= 65 ? 'Good' : score >= 50 ? 'Fair' : 'Needs work';
  return { score, label, parts: { savings: Math.round(savings), trend: Math.round(trend), volatility: Math.round(volatility), goals: Math.round(goals), budget: Math.round(withinBudget) } };
}
function anomalies() {
  const byCat = {};
  for (const t of state.txs) { if (t.type === 'expense') (byCat[t.category] = byCat[t.category] || []).push(t); }
  const out = [];
  for (const [cat, list] of Object.entries(byCat)) {
    if (list.length < 8) continue;
    const mean = list.reduce((s, t) => s + t.amount, 0) / list.length;
    const sd = Math.sqrt(list.reduce((s, t) => s + (t.amount - mean) ** 2, 0) / list.length);
    if (!sd) continue;
    for (const t of list) {
      const z = (t.amount - mean) / sd;
      if (z > 2.2 && t.amount > 150) out.push({ tx: t, z: Math.round(z * 10) / 10, mean: r2(mean) });
    }
  }
  return out.sort((a, b) => b.tx.amount - a.tx.amount).slice(0, 3);
}
function recurringGroups() {
  const groups = {};
  const MONTHS = /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/gi;
  const normDesc = d => d.replace(MONTHS, '').replace(/\d+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  for (const t of state.txs) {
    if ((t.kind || 'one_time') !== 'recurring') continue;
    const key = t.type + '|' + t.category + '|' + normDesc(t.description);
    (groups[key] = groups[key] || []).push(t);
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Object.values(groups).map(list => {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));
    const gaps = [];
    for (let i = 1; i < sorted.length; i++) gaps.push((new Date(sorted[i].date) - new Date(sorted[i - 1].date)) / MS_DAY);
    gaps.sort((a, b) => a - b);
    const cadence = gaps.length ? Math.max(1, Math.round(gaps[Math.floor(gaps.length / 2)])) : 30;
    const avg = r2(sorted.reduce((s, t) => s + t.amount, 0) / sorted.length);
    let next = new Date(sorted[sorted.length - 1].date + 'T00:00:00');
    while (next < today) next.setDate(next.getDate() + cadence);
    const cleanName = sorted[0].description.replace(/\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/gi, '').replace(/\s+/g, ' ').trim();
    return { name: cleanName ? cleanName[0].toUpperCase() + cleanName.slice(1) : sorted[0].category, category: sorted[0].category, type: sorted[0].type, count: sorted.length, avg, cadence, nextDue: localISO(next), monthlyEq: r2(avg * 30 / cadence) };
  }).sort((a, b) => b.monthlyEq - a.monthlyEq);
}
function upcoming30(groups) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const horizon = new Date(today); horizon.setDate(horizon.getDate() + 30);
  const items = [];
  for (const g of groups) {
    let d = new Date(g.nextDue + 'T00:00:00');
    while (d <= horizon) {
      items.push({ date: localISO(d), name: g.name, category: g.category, amount: g.avg, type: g.type });
      d = new Date(d); d.setDate(d.getDate() + g.cadence);
    }
  }
  items.sort((a, b) => a.date.localeCompare(b.date));
  const totals = items.reduce((a, i) => { a[i.type] += i.amount; return a; }, { income: 0, expense: 0 });
  return { items, totals: { income: r2(totals.income), expense: r2(totals.expense) } };
}
function netWorthSeries(a) {
  let run = 0;
  return a.monthlyTrend.map(m => { run = r2(run + m.net); return { month: m.month, value: run }; });
}
function annualSummary(a) {
  const year = String(new Date().getFullYear());
  const months = a.monthlyTrend.filter(m => m.month.startsWith(year));
  const complete = completeMonths(months);
  const totals = months.reduce((t, m) => ({ income: t.income + m.income, expense: t.expense + m.expense, net: t.net + m.net }), { income: 0, expense: 0, net: 0 });
  const best = complete.length ? [...complete].sort((x, y) => y.net - x.net)[0] : null;
  const worst = complete.length ? [...complete].sort((x, y) => x.net - y.net)[0] : null;
  const catMap = {};
  for (const t of state.txs) { if (t.type === 'expense' && t.date.startsWith(year)) catMap[t.category] = (catMap[t.category] || 0) + t.amount; }
  const topCat = Object.entries(catMap).sort((x, y) => y[1] - x[1])[0];
  return { year, totals: { income: r2(totals.income), expense: r2(totals.expense), net: r2(totals.net) }, best, worst, topCat: topCat ? { category: topCat[0], amount: r2(topCat[1]) } : null };
}
function whatIf(cuts, extraIncome) {
  const a = getAnalytics();
  const complete = completeMonths(a.monthlyTrend);
  const monthCat = {};
  for (const t of state.txs) {
    if (t.type !== 'expense') continue;
    const k = t.date.slice(0, 7);
    (monthCat[k] = monthCat[k] || {})[t.category] = ((monthCat[k] || {})[t.category] || 0) + t.amount;
  }
  const adjExp = complete.map(m => {
    let cut = 0;
    for (const [cat, pct] of Object.entries(cuts)) cut += ((monthCat[m.month] || {})[cat] || 0) * pct / 100;
    return Math.max(0, m.expense - cut);
  });
  const adjNet = complete.map((m, i) => m.income + extraIncome - adjExp[i]);
  const expF = holtForecast(adjExp), netF = holtForecast(adjNet);
  const predSave = Math.max(0, netF.value != null ? netF.value : 0);
  const now = Date.now();
  const goals = state.goals.map(g => {
    const remaining = Math.max(0, g.targetAmount - g.currentAmount);
    const monthsLeft = Math.max(1, (new Date(g.deadline + 'T00:00:00').getTime() - now) / MS_DAY / 30);
    const required = remaining > 0 ? remaining / monthsLeft : 0;
    const prob = remaining <= 0 ? 1 : predSave <= 0 ? 0.05 : sigmoid((predSave - required) / (required + 1e-6));
    return { title: g.title, prob: Math.round(prob * 100) };
  });
  return { nextExp: expF.value != null ? r2(Math.max(0, expF.value)) : null, nextNet: netF.value != null ? r2(netF.value) : null, goals };
}

/* ---------------- charts (SVG) ---------------- */
const CAT_COLORS = ['#0B3D2E', '#12B76A', '#C9A227', '#7FB069', '#D64545', '#A8861B', '#6B7A70', '#0E5A42'];
function monthlyChart(a, pred) {
  const months = a.monthlyTrend.slice(-12);
  if (!months.length) return '<p style="color:var(--ink45)">No transactions yet.</p>';
  const W = 760, H = 280, padL = 8, padB = 34, padT = 16;
  const plotW = W - padL * 2, plotH = H - padB - padT;
  const fcExp = pred && !pred.empty ? pred.expense_forecast.next_month : null;
  const maxV = Math.max(...months.map(m => Math.max(m.income, m.expense)), fcExp || 0) * 1.12;
  const n = months.length + (fcExp != null ? 1 : 0);
  const slot = plotW / n, bw = Math.min(20, slot * 0.32);
  const y = v => padT + plotH - (v / maxV) * plotH;
  let bars = '', labels = '', netPts = [];
  months.forEach((m, i) => {
    const cx = padL + slot * i + slot / 2;
    bars += `<rect x="${cx - bw - 2}" y="${y(m.income)}" width="${bw}" height="${padT + plotH - y(m.income)}" rx="3" fill="#12B76A"><title>${m.month} income ${money(m.income)}</title></rect>`;
    bars += `<rect x="${cx + 2}" y="${y(m.expense)}" width="${bw}" height="${padT + plotH - y(m.expense)}" rx="3" fill="#D64545" opacity=".82"><title>${m.month} expense ${money(m.expense)}</title></rect>`;
    if (m.month < monthKey(new Date())) netPts.push(`${cx},${y(Math.max(0, m.net))}`);
    labels += `<text x="${cx}" y="${H - 12}" text-anchor="middle" font-size="10" fill="#6B7A70" font-family="IBM Plex Mono">${m.month.slice(2)}</text>`;
  });
  let fc = '';
  if (fcExp != null) {
    const cx = padL + slot * months.length + slot / 2;
    fc = `<rect x="${cx + 2}" y="${y(fcExp)}" width="${bw}" height="${padT + plotH - y(fcExp)}" rx="3" fill="none" stroke="#D64545" stroke-width="1.6" stroke-dasharray="4 3"><title>Forecast expense ${money(fcExp)}</title></rect>` +
      `<text x="${cx}" y="${H - 12}" text-anchor="middle" font-size="10" fill="#A8861B" font-family="IBM Plex Mono">fcst</text>`;
  }
  const grid = [0.25, 0.5, 0.75, 1].map(f => `<line x1="${padL}" x2="${W - padL}" y1="${padT + plotH * (1 - f)}" y2="${padT + plotH * (1 - f)}" stroke="#EEE8DB"/>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Monthly income and expense chart">${grid}${bars}${fc}<polyline points="${netPts.join(' ')}" fill="none" stroke="#C9A227" stroke-width="2.4" stroke-linejoin="round"/>${labels}</svg>`;
}
function weeklyChart(a) {
  const weeks = a.weeklyTrend;
  const W = 760, H = 200, padL = 8, padB = 30, padT = 14;
  const plotW = W - padL * 2, plotH = H - padB - padT;
  const maxV = Math.max(...weeks.map(w => w.expense), 1) * 1.15;
  const x = i => padL + plotW * (weeks.length < 2 ? 0.5 : i / (weeks.length - 1));
  const y = v => padT + plotH - (v / maxV) * plotH;
  const line = weeks.map((w, i) => `${x(i)},${y(w.expense)}`).join(' ');
  const area = `${padL},${padT + plotH} ${line} ${x(weeks.length - 1)},${padT + plotH}`;
  const labels = weeks.map((w, i) => i % 3 === 0 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="#6B7A70" font-family="IBM Plex Mono">${w.weekStart.slice(5)}</text>` : '').join('');
  const dots = weeks.map((w, i) => `<circle cx="${x(i)}" cy="${y(w.expense)}" r="3" fill="#0B3D2E"><title>Week of ${w.weekStart}: expense ${money(w.expense)}, net ${money(w.net)}</title></circle>`).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Weekly expense trend"><polygon points="${area}" fill="rgba(18,183,106,.13)"/><polyline points="${line}" fill="none" stroke="#0B8A50" stroke-width="2.4" stroke-linejoin="round"/>${dots}${labels}</svg>`;
}
function ring(pct, color) {
  const r = 38, c = 2 * Math.PI * r, off = c * (1 - Math.min(1, Math.max(0, pct / 100)));
  return `<svg class="ring" viewBox="0 0 92 92"><circle cx="46" cy="46" r="${r}" fill="none" stroke="#EEE8DB" stroke-width="9"/><circle cx="46" cy="46" r="${r}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}" transform="rotate(-90 46 46)"/><text x="46" y="52" text-anchor="middle" font-family="IBM Plex Mono" font-weight="700" font-size="17" fill="#0B3D2E">${Math.round(pct)}%</text></svg>`;
}
function sparkline(values, w = 240, h = 44) {
  if (values.length < 2) return '';
  const max = Math.max(...values), min = Math.min(...values), range = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1) * w).toFixed(1)},${(h - 4 - (v - min) / range * (h - 10)).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;margin-top:8px"><polyline points="${pts}" fill="none" stroke="#12B76A" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
}

function netWorthChart(series) {
  if (series.length < 2) return '<p style="color:var(--ink45)">Not enough history.</p>';
  const W = 760, H = 220, padL = 30, padR = 30, padB = 30, padT = 14;
  const plotW = W - padL - padR, plotH = H - padB - padT;
  const vals = series.map(s => s.value);
  const maxV = Math.max(...vals) * 1.08, minV = Math.min(0, Math.min(...vals));
  const x = i => padL + plotW * (i / (series.length - 1));
  const y = v => padT + plotH - ((v - minV) / (maxV - minV || 1)) * plotH;
  const line = series.map((s, i) => `${x(i)},${y(s.value)}`).join(' ');
  const area = `${padL},${y(Math.max(minV, 0))} ${line} ${x(series.length - 1)},${y(Math.max(minV, 0))}`;
  const labels = series.map((s, i) => { if (!(i % 6 === 0 || i === series.length - 1)) return ''; const anchor = i === 0 ? 'start' : i === series.length - 1 ? 'end' : 'middle'; return `<text x="${x(i)}" y="${H - 8}" text-anchor="${anchor}" font-size="9.5" fill="#6B7A70" font-family="IBM Plex Mono">${s.month.slice(2)}</text>`; }).join('');
  const last = series[series.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Net worth timeline"><polygon points="${area}" fill="rgba(201,162,39,.16)"/><polyline points="${line}" fill="none" stroke="#A8861B" stroke-width="2.6" stroke-linejoin="round"/><circle cx="${x(series.length - 1)}" cy="${y(last.value)}" r="4.5" fill="#0B3D2E"><title>${last.month}: ${money(last.value)}</title></circle>${labels}</svg>`;
}
function healthGauge(score) {
  const W = 190, H = 108;
  const frac = Math.max(0, Math.min(1, score / 100));
  const color = score >= 65 ? '#12B76A' : score >= 50 ? '#D98E04' : '#D64545';
  return `<svg viewBox="0 0 ${W} ${H}" style="width:190px;height:auto" role="img" aria-label="Financial health score ${score} of 100"><path d="M14 96 A82 82 0 0 1 176 96" fill="none" stroke="#EEE8DB" stroke-width="14" stroke-linecap="round"/><path d="M14 96 A82 82 0 0 1 176 96" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round" stroke-dasharray="258" stroke-dashoffset="${258 - 258 * frac}"/><text x="95" y="82" text-anchor="middle" font-family="Inter" font-weight="800" font-size="34" fill="#0B3D2E">${score}</text><text x="95" y="102" text-anchor="middle" font-family="IBM Plex Mono" font-size="9" fill="#6B7A70">/ 100</text></svg>`;
}

/* ---------------- views ---------------- */
function sevBadge(p) { return `<span class="sev ${p}">${p}</span>`; }
function renderDashboard() {
  const a = getAnalytics(); const pred = buildPredictions(a);
  const ratio90 = a.savingsRatio.last90Days;
  const goalAvg = pred.goal_forecasts && pred.goal_forecasts.length ? Math.round(pred.goal_forecasts.reduce((s, g) => s + g.probability_on_time, 0) / pred.goal_forecasts.length * 100) : null;
  $('tab-dashboard').innerHTML = `
    <div class="kpi-grid">
      <div class="panel kpi"><h3>Net tracked (all time)</h3><div class="n ${a.totals.allTime.net >= 0 ? '' : 'neg'}">${money(a.totals.allTime.net)}</div><div class="d">${money(a.totals.allTime.income)} in · ${money(a.totals.allTime.expense)} out across ${state.txs.length} transactions</div></div>
      <div class="panel kpi"><h3>Savings rate · 90 days</h3><div class="n">${ratio90 != null ? Math.round(ratio90 * 100) + '%' : '—'}</div><div class="d">${money(a.totals.last90Days.net)} net on ${money(a.totals.last90Days.income)} income (last 90 days)</div></div>
      <div class="panel kpi"><h3>Forecast · next month</h3><div class="n">${pred.empty ? '—' : money(pred.expense_forecast.next_month)}</div><div class="d">${pred.empty ? 'Add transactions to unlock forecasts' : `expenses · net ${money(pred.savings_forecast.next_month_net)} (${pred.expense_forecast.method.replace('_', ' ')})`}</div></div>
      <div class="panel kpi"><h3>Goal health</h3><div class="n">${goalAvg != null ? goalAvg + '%' : '—'}</div><div class="d">average on-time probability across ${state.goals.length} goals · avg monthly net ${money(a.avgMonthlyNet)}</div></div>
    </div>
    <div class="grid-2b">
      <div class="panel"><h3>Financial health score</h3>
        <div class="health-wrap" style="margin-top:14px">${healthGauge(healthScore(a, pred).score)}
          <div class="health-parts">
            <span>Savings rate <b>${healthScore(a, pred).parts.savings}/100</b></span>
            <span>Expense trend <b>${healthScore(a, pred).parts.trend}/100</b></span>
            <span>Income stability <b>${healthScore(a, pred).parts.volatility}/100</b></span>
            <span>Goal outlook <b>${healthScore(a, pred).parts.goals}/100</b></span>
            <span>Budget adherence <b>${healthScore(a, pred).parts.budget}/100</b></span>
            <span>Overall <b>${healthScore(a, pred).label}</b></span>
          </div>
        </div>
        <p style="font-size:13.5px;color:var(--ink70);margin-top:14px;line-height:1.6">${(() => { const h = healthScore(a, pred); const weakest = Object.entries(h.parts).sort((x, y) => x[1] - y[1])[0]; const tips = { savings: 'Biggest lever: savings rate. Push it toward 30% by trimming the dominant category.', trend: 'Biggest lever: expense trend. Freeze one subscription to bend the curve.', volatility: 'Biggest lever: income stability. A 3-month buffer smooths the swings.', goals: 'Biggest lever: goal outlook. A small monthly top-up moves probabilities fast.', budget: 'Biggest lever: budget adherence. Rebalance one category budget in Planner.' }; return tips[weakest[0]]; })()}</p>
      </div>
      <div class="panel"><h3>Net worth timeline · cumulative savings</h3><div class="chart-box">${netWorthChart(netWorthSeries(a))}</div>
        <div class="chart-legend"><span>Running total of monthly net across ${a.monthlyTrend.length} months</span></div></div>
    </div>
    <div class="grid-2">
      <div class="panel"><h3>Monthly income vs expense</h3><div class="chart-box">${monthlyChart(a, pred)}</div>
        <div class="chart-legend"><span><i style="background:#12B76A"></i>Income</span><span><i style="background:#D64545"></i>Expense</span><span><i style="background:#C9A227"></i>Net savings</span><span>dashed = forecast · current month in progress</span></div></div>
      <div class="panel"><h3>Where money went · 90 days</h3><div style="margin-top:16px">${a.categoryExpensesLast90Days.length ? a.categoryExpensesLast90Days.map((c, i) => `<div class="cat-row"><div class="cl"><span>${esc(c.category)}</span><span class="num">${money(c.amount)} · ${c.percentOfExpense}%</span></div><div class="cat-bar"><i style="width:${c.percentOfExpense}%;background:${CAT_COLORS[i % CAT_COLORS.length]}"></i></div></div>`).join('') : '<p style="color:var(--ink45)">No expenses in the last 90 days.</p>'}</div></div>
    </div>
    <div class="grid-2b">
      <div class="panel dark"><h3>AI forecast</h3>
        ${pred.empty ? '<p class="fc-note">Log at least one month of transactions to unlock the forecast engine.</p>' : `
        <div class="fc-row">
          <div><div class="fc-big">${money(pred.expense_forecast.next_month)}</div><div class="fc-lbl">Next-month expenses</div></div>
          <div><div class="fc-big" style="color:${pred.savings_forecast.next_month_net >= 0 ? '#5BE8AC' : '#FF9A8F'}">${money(pred.savings_forecast.next_month_net)}</div><div class="fc-lbl">Next-month net savings</div></div>
        </div>
        <p class="fc-note">Engine: ${pred.expense_forecast.method.replace('_', ' ')} over ${pred.historyMonths} complete months (browser demo; production Python service runs ARIMA). Income volatility (6m): ${a.incomeVolatilityLast6Months}.</p>
        <div style="margin-top:16px;border-top:1px solid rgba(255,255,255,.14);padding-top:14px">
          <div class="fc-lbl" style="margin:0 0 10px">Goal on-time probabilities</div>
          ${pred.goal_forecasts.map(g => `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:5px 0;font-size:13.5px"><span>${esc(g.title)}</span><span style="display:flex;align-items:center;gap:9px"><span style="display:inline-block;width:90px;height:6px;border-radius:99px;background:rgba(255,255,255,.14);overflow:hidden"><i style="display:block;height:100%;width:${Math.round(g.probability_on_time * 100)}%;background:${g.probability_on_time >= 0.65 ? '#5BE8AC' : g.probability_on_time >= 0.4 ? '#E8C15A' : '#FF9A8F'}"></i></span><b class="num">${Math.round(g.probability_on_time * 100)}%</b></span></div>`).join('')}
        </div>
        <div style="margin-top:6px">${pred.ml_recommendations.map(r => `<div class="risk ${r.priority}" style="background:rgba(255,255,255,.06);border-color:rgba(255,255,255,.16)"><div><b style="color:#fff">${esc(r.title)}</b><p style="color:rgba(234,244,238,.8)">${esc(r.message)}</p></div>${sevBadge(r.priority)}</div>`).join('')}</div>`}
      </div>
      <div class="panel"><h3>Risk flags</h3>
        ${pred.empty || !pred.risks.length ? '<p style="color:var(--ink70);margin-top:14px;font-size:14.5px">No active risk flags. Cash-flow trend, income volatility and expense slope all look controlled.</p>' : pred.risks.map(r => `<div class="risk ${r.severity}"><div><b>${esc(r.title)}</b><p>${esc(r.message)}</p></div>${sevBadge(r.severity)}</div>`).join('')}
        ${anomalies().length ? `<h3 style="margin-top:22px">Unusual expenses detected</h3>${anomalies().map(an => `<div class="risk medium"><div><b>${esc(an.tx.description)}</b><p>${money(an.tx.amount, 2)} in ${esc(an.tx.category)} on ${an.tx.date} — ${an.z}σ above your ${esc(an.tx.category)} average of ${money(an.mean)}.</p></div>${sevBadge('medium')}</div>`).join('')}` : ''}
        <h3 style="margin-top:26px">Weekly expense trend · 12 weeks</h3>
        <div class="chart-box">${weeklyChart(a)}</div>
      </div>
    </div>`;
}
function goalForecastMap(pred) { const m = {}; (pred.goal_forecasts || []).forEach(g => m[g.goal_id] = g); return m; }
function renderGoals() {
  const a = getAnalytics(); const pred = buildPredictions(a); const fm = goalForecastMap(pred);
  const cards = state.goals.map(g => {
    const pct = g.targetAmount > 0 ? Math.min(100, g.currentAmount / g.targetAmount * 100) : 0;
    const f = fm[g.id];
    const prob = f ? Math.round(f.probability_on_time * 100) : null;
    const probColor = prob == null ? 'var(--ink45)' : prob >= 65 ? 'var(--emD)' : prob >= 40 ? 'var(--amb)' : 'var(--red)';
    const daysLeft = Math.ceil((new Date(g.deadline + 'T00:00:00').getTime() - Date.now()) / MS_DAY);
    return `<div class="panel goal-card">
      <div class="top"><div><h4>${esc(g.title)}</h4><div class="dl">Deadline ${g.deadline} · ${daysLeft > 0 ? daysLeft + ' days left' : 'overdue'}</div></div>${prob != null ? `<div style="text-align:right"><div class="prob" style="color:${probColor}">${prob}%</div><div class="fc-lbl" style="color:var(--ink45)">on-time</div></div>` : ''}</div>
      <div class="ring-wrap">${ring(pct, prob != null && prob < 40 ? '#D64545' : '#12B76A')}
        <div class="goal-meta"><b class="num">${money(g.currentAmount)}</b> of <b class="num">${money(g.targetAmount)}</b><br>
        Remaining <b class="num">${money(Math.max(0, g.targetAmount - g.currentAmount))}</b><br>
        ${f ? `Needs <b class="num">${money(f.required_monthly_save)}/mo</b><br>Predicted save <b class="num">${money(f.predicted_monthly_save)}/mo</b>${f.predicted_months_to_complete != null ? `<br>At current pace: <b>${f.predicted_months_to_complete} months</b>` : ''}` : ''}</div>
      </div>
      <div class="goal-actions">
        <button class="btn btn-green btn-sm" data-contrib="${g.id}">+ Contribute</button>
        <button class="btn btn-ghost btn-sm" data-edit-goal="${g.id}">Edit</button>
        <button class="btn btn-danger btn-sm" data-del-goal="${g.id}">Delete</button>
      </div>
      <div id="contrib-${g.id}"></div>
    </div>`;
  }).join('');
  $('tab-goals').innerHTML = `
    <div class="goal-grid">${cards || '<div class="panel"><p style="color:var(--ink70)">No goals yet — create your first below.</p></div>'}</div>
    <div class="panel" style="margin-top:16px"><h3 id="goalFormTitle">New goal</h3>
      <form id="goalForm"><input type="hidden" id="gfId">
        <div class="form-grid">
          <div class="field"><label for="gfTitle">Title</label><input class="input" id="gfTitle" required placeholder="e.g. Emergency Fund"></div>
          <div class="field"><label for="gfTarget">Target (USD)</label><input class="input" id="gfTarget" type="number" min="1" step="any" required></div>
          <div class="field"><label for="gfCurrent">Saved so far (USD)</label><input class="input" id="gfCurrent" type="number" min="0" step="any" value="0"></div>
          <div class="field"><label for="gfDeadline">Deadline</label><input class="input" id="gfDeadline" type="date" required></div>
        </div>
        <div style="display:flex;gap:9px;margin-top:16px;flex-wrap:wrap"><button class="btn btn-green btn-sm" type="submit">Save goal</button><button class="btn btn-ghost btn-sm" type="button" id="gfCancel" style="display:none">Cancel edit</button></div>
        <div class="form-msg" id="gfMsg"></div>
      </form>
    </div>`;
  $('goalForm').addEventListener('submit', e => {
    e.preventDefault();
    const id = $('gfId').value;
    const data = { title: $('gfTitle').value.trim(), targetAmount: parseFloat($('gfTarget').value), currentAmount: parseFloat($('gfCurrent').value || 0), deadline: $('gfDeadline').value };
    if (!data.title || !(data.targetAmount > 0) || !data.deadline) { $('gfMsg').className = 'form-msg err'; $('gfMsg').textContent = 'Fill title, a positive target and a deadline.'; return; }
    if (id) { const g = state.goals.find(x => x.id === id); Object.assign(g, data); }
    else state.goals.push({ id: 'g' + (++state.seq), ...data });
    saveState(); renderAll(); switchTab('goals');
  });
  $('gfCancel').addEventListener('click', () => renderGoals());
  document.querySelectorAll('[data-edit-goal]').forEach(b => b.addEventListener('click', () => {
    const g = state.goals.find(x => x.id === b.dataset.editGoal); if (!g) return;
    $('gfId').value = g.id; $('gfTitle').value = g.title; $('gfTarget').value = g.targetAmount; $('gfCurrent').value = g.currentAmount; $('gfDeadline').value = g.deadline;
    $('goalFormTitle').textContent = 'Edit goal'; $('gfCancel').style.display = '';
    $('goalForm').scrollIntoView({ behavior: 'smooth' });
  }));
  document.querySelectorAll('[data-del-goal]').forEach(b => b.addEventListener('click', () => {
    state.goals = state.goals.filter(x => x.id !== b.dataset.delGoal); saveState(); renderAll(); switchTab('goals');
  }));
  document.querySelectorAll('[data-contrib]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.contrib;
    $(`contrib-${id}`).innerHTML = `<form class="form-grid" style="grid-template-columns:1fr auto;align-items:end"><div class="field"><label>Amount (USD)</label><input class="input" type="number" min="1" step="any" id="cv-${id}" placeholder="250"></div><button class="btn btn-green btn-sm" type="submit">Add</button></form>`;
    $(`contrib-${id}`).querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const v = parseFloat($(`cv-${id}`).value); if (!(v > 0)) return;
      const g = state.goals.find(x => x.id === id); g.currentAmount = Math.min(g.targetAmount, r2(g.currentAmount + v));
      saveState(); renderAll(); switchTab('goals');
    });
  }));
}
let txPage = 0; const TX_PAGE_SIZE = 15;
function renderTransactions() {
  const q = ($('txSearch')?.value || '').toLowerCase();
  const typeF = $('txType')?.value || 'all';
  const filtered = [...state.txs].sort((a, b) => b.date.localeCompare(a.date)).filter(t =>
    (typeF === 'all' || t.type === typeF) &&
    (!q || `${t.description} ${t.category}`.toLowerCase().includes(q)));
  const pages = Math.max(1, Math.ceil(filtered.length / TX_PAGE_SIZE));
  if (txPage >= pages) txPage = pages - 1;
  const rows = filtered.slice(txPage * TX_PAGE_SIZE, txPage * TX_PAGE_SIZE + TX_PAGE_SIZE);
  $('tab-transactions').innerHTML = `
    <div class="panel">
      <div style="display:flex;justify-content:space-between;gap:14px;flex-wrap:wrap;align-items:center">
        <h3>Transactions · ${filtered.length} shown</h3>
        <div class="tx-tools">
          <input class="input" id="txSearch" placeholder="Search description or category" value="${esc(q)}" style="min-width:220px">
          <select class="input" id="txType"><option value="all"${typeF === 'all' ? ' selected' : ''}>All types</option><option value="income"${typeF === 'income' ? ' selected' : ''}>Income</option><option value="expense"${typeF === 'expense' ? ' selected' : ''}>Expense</option></select>
          <label class="btn btn-ghost btn-sm" style="cursor:pointer">Import CSV<input type="file" id="csvFile" accept=".csv" style="display:none"></label>
          <button class="btn btn-ghost btn-sm" id="csvExport">Export CSV</button>
        </div>
      </div>
      <div id="csvMsg"></div>
      <div style="overflow-x:auto"><table class="tx-table"><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Kind</th><th>Amount</th><th></th></tr></thead>
      <tbody>${rows.map(t => `<tr><td class="num">${t.date}</td><td>${esc(t.description)}</td><td>${esc(t.category)}</td><td><span class="kind">${esc(t.kind || 'one_time')}</span></td><td class="amt ${t.type === 'income' ? 'pos' : 'neg'}">${t.type === 'income' ? '+' : '−'}${money(t.amount, 2)}</td><td style="white-space:nowrap"><button class="icon-btn" data-edit-tx="${t.id}">Edit</button> <button class="icon-btn" data-del-tx="${t.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="6" style="color:var(--ink45)">No transactions match.</td></tr>'}</tbody></table></div>
      <div class="pager"><button class="icon-btn" id="txPrev" ${txPage === 0 ? 'disabled' : ''}>← Prev</button><span>Page ${txPage + 1} of ${pages}</span><button class="icon-btn" id="txNext" ${txPage >= pages - 1 ? 'disabled' : ''}>Next →</button></div>
    </div>
    <div class="panel" style="margin-top:16px"><h3 id="txFormTitle">Add transaction</h3>
      <form id="txForm"><input type="hidden" id="tfId">
        <div class="form-grid">
          <div class="field"><label for="tfType">Type</label><select class="input" id="tfType"><option value="expense">Expense</option><option value="income">Income</option></select></div>
          <div class="field"><label for="tfAmount">Amount (USD)</label><input class="input" id="tfAmount" type="number" min="0.01" step="any" required></div>
          <div class="field"><label for="tfCategory">Category</label><input class="input" id="tfCategory" required placeholder="Groceries" list="catList"><datalist id="catList">${[...new Set(state.txs.map(t => t.category))].map(c => `<option value="${esc(c)}">`).join('')}</datalist></div>
          <div class="field"><label for="tfDate">Date</label><input class="input" id="tfDate" type="date" required></div>
          <div class="field"><label for="tfDesc">Description</label><input class="input" id="tfDesc" placeholder="Weekly grocery run"></div>
          <div class="field"><label for="tfKind">Kind</label><select class="input" id="tfKind"><option value="one_time">One-time</option><option value="recurring">Recurring</option></select></div>
        </div>
        <div style="display:flex;gap:9px;margin-top:16px;flex-wrap:wrap"><button class="btn btn-green btn-sm" type="submit">Save transaction</button><button class="btn btn-ghost btn-sm" type="button" id="tfCancel" style="display:none">Cancel edit</button></div>
        <div class="form-msg" id="tfMsg"></div>
      </form>
    </div>`;
  $('txSearch').addEventListener('input', () => { txPage = 0; renderTransactions(); const el = $('txSearch'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
  $('txType').addEventListener('change', () => { txPage = 0; renderTransactions(); });
  $('txPrev')?.addEventListener('click', () => { txPage--; renderTransactions(); $('tab-transactions').scrollIntoView({ behavior: 'smooth' }); });
  $('txNext')?.addEventListener('click', () => { txPage++; renderTransactions(); $('tab-transactions').scrollIntoView({ behavior: 'smooth' }); });
  $('csvFile').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    f.text().then(text => {
      const res = importCsv(text);
      const m = $('csvMsg');
      m.innerHTML = `<div class="form-msg ${res.errors.length ? 'err' : 'ok'}">Imported ${res.added} transactions${res.errors.length ? ` · ${res.errors.length} rows skipped (${esc(res.errors[0])})` : ''}.</div>`;
      if (res.added) { saveState(); renderAll(); switchTab('transactions'); $('csvMsg').innerHTML = `<div class="form-msg ok">Imported ${res.added} transactions${res.errors.length ? ` · ${res.errors.length} rows skipped` : ''}.</div>`; }
    });
  });
  $('csvExport').addEventListener('click', () => {
    const head = 'type,amount,category,date,description,transactionkind';
    const lines = [...state.txs].sort((a, b) => a.date.localeCompare(b.date)).map(t => [t.type, t.amount, `"${String(t.category).replace(/"/g, '""')}"`, t.date, `"${String(t.description).replace(/"/g, '""')}"`, t.kind || 'one_time'].join(','));
    const blob = new Blob([[head, ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'tradejack-transactions.csv'; a.click(); URL.revokeObjectURL(a.href);
  });
  $('tfDate').value = new Date().toISOString().slice(0, 10);
  $('txForm').addEventListener('submit', e => {
    e.preventDefault();
    const id = $('tfId').value;
    const data = { type: $('tfType').value, amount: parseFloat($('tfAmount').value), category: $('tfCategory').value.trim(), date: $('tfDate').value, description: $('tfDesc').value.trim() || $('tfCategory').value.trim(), kind: $('tfKind').value };
    if (!(data.amount > 0) || !data.category || !data.date) { $('tfMsg').className = 'form-msg err'; $('tfMsg').textContent = 'Amount, category and date are required.'; return; }
    if (id) { const t = state.txs.find(x => x.id === id); Object.assign(t, data); }
    else state.txs.push({ id: 't' + (++state.seq), ...data });
    saveState(); renderAll(); switchTab('transactions');
  });
  $('tfCancel').addEventListener('click', () => renderTransactions());
  document.querySelectorAll('[data-edit-tx]').forEach(b => b.addEventListener('click', () => {
    const t = state.txs.find(x => x.id === b.dataset.editTx); if (!t) return;
    $('tfId').value = t.id; $('tfType').value = t.type; $('tfAmount').value = t.amount; $('tfCategory').value = t.category; $('tfDate').value = t.date; $('tfDesc').value = t.description; $('tfKind').value = t.kind || 'one_time';
    $('txFormTitle').textContent = 'Edit transaction'; $('tfCancel').style.display = '';
    $('txForm').scrollIntoView({ behavior: 'smooth' });
  }));
  document.querySelectorAll('[data-del-tx]').forEach(b => b.addEventListener('click', () => {
    state.txs = state.txs.filter(x => x.id !== b.dataset.delTx); saveState(); renderAll(); switchTab('transactions');
  }));
}
function importCsv(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return { added: 0, errors: ['empty file'] };
  const head = lines[0].split(',').map(h => h.trim().toLowerCase());
  const idx = n => head.indexOf(n);
  const need = ['type', 'amount', 'category', 'date'];
  if (need.some(n => idx(n) < 0)) return { added: 0, errors: ['header must include type,amount,category,date'] };
  let added = 0; const errors = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const type = (cells[idx('type')] || '').trim().toLowerCase();
    const amount = parseFloat(cells[idx('amount')]);
    const category = (cells[idx('category')] || '').trim();
    const date = (cells[idx('date')] || '').trim();
    if (!['income', 'expense'].includes(type) || !(amount > 0) || !category || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { errors.push(`line ${i + 1}`); continue; }
    state.txs.push({ id: 't' + (++state.seq), type, amount: r2(amount), category, date, description: (cells[idx('description')] || category).trim(), kind: (cells[idx('transactionkind')] || 'one_time').trim() || 'one_time' });
    added++;
  }
  return { added, errors };
}
function splitCsvLine(line) {
  const out = []; let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; }
    else if (c === ',' && !inQ) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur); return out;
}
function renderPlanner() {
  const a = getAnalytics(); const pred = buildPredictions(a);
  const spend = currentMonthSpend();
  const curLabel = new Date().toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const budgetCats = [...new Set([...Object.keys(state.budgets || {}), ...Object.keys(spend)])];
  const budgetRows = budgetCats.map(c => {
    const budget = state.budgets[c] || 0;
    const used = spend[c] || 0;
    const pct = budget > 0 ? used / budget * 100 : 0;
    const status = budget <= 0 ? ['warn', 'No budget'] : pct > 100 ? ['over', 'Over budget'] : pct >= 80 ? ['warn', 'Near limit'] : ['ok', 'On track'];
    const barColor = pct > 100 ? '#D64545' : pct >= 80 ? '#D98E04' : '#12B76A';
    return `<div class="budget-row"><div class="budget-top"><b>${esc(c)}</b><span style="display:flex;gap:10px;align-items:center"><span class="pill ${status[0]}" data-budget-pill="${esc(c)}">${status[1]}</span><span class="budget-edit"><input class="input" type="number" min="0" step="any" value="${budget || ''}" placeholder="Budget $" data-budget="${esc(c)}" aria-label="Monthly budget for ${esc(c)}"></span></span></div>
      <div class="budget-bar"><i data-budget-bar="${esc(c)}" style="width:${Math.min(100, pct)}%;background:${barColor}"></i></div>
      <div class="budget-meta"><span data-budget-caption="${esc(c)}"><b class="num">${money(used)}</b> spent of <b class="num">${budget ? money(budget) : '—'}</b></span><span data-budget-meta="${esc(c)}">${budget ? Math.round(pct) + '% used · ' + (pct > 100 ? money(used - budget) + ' over' : money(budget - used) + ' left') : 'set a budget to track'}</span></div></div>`;
  }).join('');
  const groups = recurringGroups();
  const up = upcoming30(groups);
  const recTotal = groups.filter(g => g.type === 'expense').reduce((s, g) => s + g.monthlyEq, 0);
  const topCats = a.categoryExpensesLast90Days.slice(0, 3).map(c => c.category);
  const baseProbs = {}; (pred.goal_forecasts || []).forEach(g => baseProbs[g.title] = Math.round(g.probability_on_time * 100));
  const ann = annualSummary(a);
  $('tab-planner').innerHTML = `
    <div class="grid-2b" style="margin-top:0">
      <div class="panel"><h3>Monthly budgets · ${curLabel} so far</h3>
        <div style="margin-top:8px">${budgetRows}</div>
        <p style="font-size:12.5px;color:var(--ink70);margin-top:12px">Type a new budget to preview the bar live; press Enter or click away to save. Budgets feed the health score.</p>
      </div>
      <div class="panel"><h3>Recurring & subscriptions</h3>
        <p style="font-size:14px;color:var(--ink70);margin-top:12px">Recurring expenses total <b class="num">${money(recTotal)}/month</b> across ${groups.filter(g => g.type === 'expense').length} expense commitments${groups.some(g => g.type === 'income') ? ', plus recurring income tracked below' : ''}.</p>
        <div style="margin-top:6px">${groups.map(g => `<div class="rec-row"><div><b>${esc(g.name)}</b><div class="sub2">${esc(g.category)} · every ~${g.cadence} days · next ${g.nextDue} · ${g.count}× seen</div></div><div style="text-align:right"><div class="num ${g.type === 'income' ? 'pos' : ''}" style="font-weight:700">${g.type === 'income' ? '+' : '−'}${money(g.avg)}</div><div class="sub2">${money(g.monthlyEq)}/mo</div></div></div>`).join('') || '<p style="color:var(--ink45)">No recurring transactions yet. Mark transactions as Recurring to track them here.</p>'}</div>
        ${groups.length ? (() => { const inc = groups.filter(g => g.type === 'income').reduce((s, g) => s + g.monthlyEq, 0); const exp = groups.filter(g => g.type === 'expense'); const cov = recTotal > 0 ? inc / recTotal : 0; const mx = Math.max(...exp.map(g => g.monthlyEq), 1); return `<div style="margin-top:16px;border-top:1px solid var(--line2);padding-top:14px"><div class="fc-lbl" style="color:var(--ink70);margin:0 0 10px">Monthly commitment load</div>${exp.map(g => `<div style="display:grid;grid-template-columns:110px 1fr 70px;gap:10px;align-items:center;margin:7px 0"><span style="font-size:13px">${esc(g.name)}</span><span style="height:8px;border-radius:99px;background:var(--line2);overflow:hidden"><i style="display:block;height:100%;width:${g.monthlyEq / mx * 100}%;background:#A8861B;border-radius:99px"></i></span><span class="num" style="font-size:12.5px;text-align:right">${money(g.monthlyEq)}</span></div>`).join('')}<p style="font-size:13.5px;color:var(--ink70);margin-top:12px;line-height:1.6">Recurring income covers your fixed commitments <b>${cov.toFixed(1)}×</b> over — ${cov >= 3 ? 'a comfortable cushion.' : cov >= 1.5 ? 'workable, but keep an eye on new subscriptions.' : 'tight; consider trimming a commitment.'}</p></div>`; })() : ''}
      </div>
    </div>
    <div class="grid-2b">
      <div class="panel"><h3>Next 30 days · projected cash flow</h3>
        <div class="fc-row" style="margin-top:14px">
          <div><div class="num" style="font-size:26px;font-weight:800;color:var(--emD)">+${money(up.totals.income)}</div><div class="fc-lbl" style="color:var(--ink45)">Expected in</div></div>
          <div><div class="num" style="font-size:26px;font-weight:800;color:var(--red)">−${money(up.totals.expense)}</div><div class="fc-lbl" style="color:var(--ink45)">Expected out</div></div>
          <div><div class="num" style="font-size:26px;font-weight:800;color:var(--green)">${money(up.totals.income - up.totals.expense)}</div><div class="fc-lbl" style="color:var(--ink45)">Projected net</div></div>
        </div>
        <div style="margin-top:10px">${up.items.slice(0, 8).map(i => `<div class="up-row"><span><b>${esc(i.name)}</b> <span style="color:var(--ink45)">· ${i.date}</span></span><span class="num ${i.type === 'income' ? 'pos' : 'neg'}" style="font-weight:700">${i.type === 'income' ? '+' : '−'}${money(i.amount)}</span></div>`).join('') || '<p style="color:var(--ink45)">Nothing due in the next 30 days.</p>'}</div>
      </div>
      <div class="panel"><h3>${ann.year} in review</h3>
        <div class="fc-row" style="margin-top:14px">
          <div><div class="num" style="font-size:26px;font-weight:800;color:var(--green)">${money(ann.totals.net)}</div><div class="fc-lbl" style="color:var(--ink45)">Saved this year</div></div>
          <div><div class="num" style="font-size:26px;font-weight:800;color:var(--green)">${money(ann.totals.income)}</div><div class="fc-lbl" style="color:var(--ink45)">Income</div></div>
          <div><div class="num" style="font-size:26px;font-weight:800;color:var(--green)">${money(ann.totals.expense)}</div><div class="fc-lbl" style="color:var(--ink45)">Expenses</div></div>
        </div>
        <div style="margin-top:16px;font-size:14px;color:var(--ink70);line-height:1.9">
          ${ann.best ? `Best complete month: <b>${ann.best.month}</b> (net ${money(ann.best.net)})<br>` : ''}
          ${ann.worst ? `Weakest complete month: <b>${ann.worst.month}</b> (net ${money(ann.worst.net)})<br>` : ''}
          ${ann.topCat ? `Biggest category: <b>${esc(ann.topCat.category)}</b> (${money(ann.topCat.amount)})` : ''}
        </div>
        <div style="margin-top:16px"><div class="fc-lbl" style="color:var(--ink70);margin:0 0 8px">Monthly net · ${ann.year}</div>
        <div style="display:flex;gap:5px;height:78px">${(() => { const ms = a.monthlyTrend.filter(m => m.month.startsWith(ann.year)); const mxPos = Math.max(...ms.map(x => x.net), 1); const mxNeg = Math.max(...ms.map(x => -x.net), 1); return ms.map(m => { const posH = m.net >= 0 ? Math.max(4, m.net / mxPos * 42) : 0; const negH = m.net < 0 ? Math.max(4, -m.net / mxNeg * 16) : 0; return `<div style="flex:1;display:flex;flex-direction:column;align-items:center"><div style="height:44px;display:flex;align-items:flex-end;width:100%">${posH ? `<div title="${m.month}: ${money(m.net)}" style="width:100%;height:${posH}px;border-radius:4px 4px 0 0;background:#12B76A"></div>` : ''}</div><div style="width:100%;height:1px;background:var(--line)"></div><div style="height:18px;width:100%">${negH ? `<div title="${m.month}: ${money(m.net)}" style="width:100%;height:${negH}px;border-radius:0 0 4px 4px;background:#D64545"></div>` : ''}</div><span style="font-family:var(--fm);font-size:8.5px;color:var(--ink45);margin-top:2px">${m.month.slice(5)}</span></div>`; }).join(''); })()}</div></div>
      </div>
    </div>
    <div class="panel" style="margin-top:16px"><h3>What-if simulator</h3>
      <p style="font-size:14.5px;color:var(--ink70);margin-top:10px;max-width:680px">Drag the sliders to test decisions before living them. The forecast and goal probabilities recompute instantly on your adjusted history.</p>
      <div class="grid-2b" style="margin-top:6px">
        <div>
          ${topCats.map(c => `<div class="slider-row"><label>Cut ${esc(c)} spending <output id="wi-out-${esc(c)}">0%</output></label><input type="range" min="0" max="50" step="5" value="0" data-wi-cut="${esc(c)}"></div>`).join('')}
          <div class="slider-row"><label>Extra monthly income <output id="wi-out-income">$0</output></label><input type="range" min="0" max="2000" step="50" value="0" id="wiIncome"></div>
        </div>
        <div id="wiResult"></div>
      </div>
    </div>`;
  document.querySelectorAll('[data-budget]').forEach(inp => {
    inp.addEventListener('input', () => {
      const v = parseFloat(inp.value); const used = spend[inp.dataset.budget] || 0;
      const bar = document.querySelector(`[data-budget-bar="${inp.dataset.budget}"]`);
      const meta = document.querySelector(`[data-budget-meta="${inp.dataset.budget}"]`);
      if (bar && v > 0) { const pct = used / v * 100; bar.style.width = Math.min(100, pct) + '%'; bar.style.background = pct > 100 ? '#D64545' : pct >= 80 ? '#D98E04' : '#12B76A'; if (meta) meta.textContent = Math.round(pct) + '% used · ' + (pct > 100 ? money(used - v) + ' over' : money(v - used) + ' left'); const pill = document.querySelector(`[data-budget-pill="${inp.dataset.budget}"]`); if (pill) { const st = pct > 100 ? ['over', 'Over budget'] : pct >= 80 ? ['warn', 'Near limit'] : ['ok', 'On track']; pill.className = 'pill ' + st[0]; pill.textContent = st[1]; } const cap = document.querySelector(`[data-budget-caption="${inp.dataset.budget}"]`); if (cap) cap.innerHTML = `<b class="num">${money(used)}</b> spent of <b class="num">${money(v)}</b>`; }
    });
    inp.addEventListener('change', () => {
      const v = parseFloat(inp.value);
      if (v > 0) state.budgets[inp.dataset.budget] = v; else delete state.budgets[inp.dataset.budget];
      saveState(); renderPlanner(); renderDashboard();
    });
  });
  const runWi = () => {
    const cuts = {};
    document.querySelectorAll('[data-wi-cut]').forEach(sl => { cuts[sl.dataset.wiCut] = parseFloat(sl.value); $('wi-out-' + sl.dataset.wiCut).textContent = sl.value + '%'; });
    const extra = parseFloat($('wiIncome').value);
    $('wi-out-income').textContent = money(extra);
    const r = whatIf(cuts, extra);
    $('wiResult').innerHTML = `<div class="fc-row" style="margin-top:2px">
        <div><div class="num" style="font-size:28px;font-weight:800;color:var(--green)">${r.nextExp != null ? money(r.nextExp) : '—'}</div><div class="fc-lbl" style="color:var(--ink45)">Forecast expenses</div></div>
        <div><div class="num" style="font-size:28px;font-weight:800;color:${r.nextNet >= 0 ? 'var(--emD)' : 'var(--red)'}">${r.nextNet != null ? money(r.nextNet) : '—'}</div><div class="fc-lbl" style="color:var(--ink45)">Forecast net</div></div>
      </div>
      <div style="margin-top:14px">${r.goals.map(g => { const base = baseProbs[g.title]; const d = base != null ? g.prob - base : 0; return `<div class="up-row"><span><b>${esc(g.title)}</b></span><span><b class="num">${g.prob}%</b> on-time ${d ? `<span class="${d > 0 ? 'pos' : 'neg'}">(${d > 0 ? '+' : ''}${d})</span>` : ''}</span></div>`; }).join('')}</div>
      <div style="margin-top:14px;border-top:1px solid var(--line2);padding-top:12px">
        <div class="up-row"><span>Baseline forecast</span><span class="num">${money(pred.expense_forecast.next_month)} exp · ${money(pred.savings_forecast.next_month_net)} net</span></div>
        <div class="up-row"><span>Simulated change</span><span class="num ${(r.nextNet - pred.savings_forecast.next_month_net) >= 0 ? 'pos' : 'neg'}">${(r.nextNet - pred.savings_forecast.next_month_net) >= 0 ? '+' : ''}${money(r.nextNet - pred.savings_forecast.next_month_net)}/mo net</span></div>
      </div>
      <p style="font-size:12.5px;color:var(--ink70);margin-top:10px">Deltas vs your current trajectory. Simulation only — nothing is saved.</p>`;
  };
  document.querySelectorAll('[data-wi-cut]').forEach(sl => sl.addEventListener('input', runWi));
  $('wiIncome').addEventListener('input', runWi);
  runWi();
}
function renderInsights() {
  const a = getAnalytics(); const insights = evaluateInsights(a);
  const unread = insights.filter(i => !state.readInsights[i.code]).length;
  const badge = $('insightBadge'); badge.style.display = unread ? '' : 'none'; badge.textContent = unread;
  $('tab-insights').innerHTML = `
    <div class="panel"><h3>Insights · rule engine over your last 90 days</h3>
    ${insights.map(i => `<div class="insight ${state.readInsights[i.code] ? 'read' : ''}"><div style="flex:1"><b>${esc(i.title)}</b><p>${esc(i.message)}</p><span class="cat">${esc(i.insightType.replace('_', ' '))}</span></div><div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end">${sevBadge(i.priority)}${state.readInsights[i.code] ? '' : `<button class="icon-btn" data-read="${esc(i.code)}">Mark read</button>`}</div></div>`).join('')}
    </div>`;
  document.querySelectorAll('[data-read]').forEach(b => b.addEventListener('click', () => {
    state.readInsights[b.dataset.read] = true; saveState(); renderInsights();
  }));
}

/* ---------------- shell ---------------- */
function renderAll() { renderDashboard(); renderGoals(); renderTransactions(); renderPlanner(); renderInsights(); renderLandingStats(); }
function switchTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  ['dashboard', 'goals', 'transactions', 'planner', 'insights'].forEach(n => $('tab-' + n).style.display = n === name ? '' : 'none');
  $('appTitle').textContent = { dashboard: 'Dashboard', goals: 'Goals', transactions: 'Transactions', planner: 'Planner', insights: 'Insights' }[name];
}
function enterDemo() { document.body.classList.add('in-app'); window.scrollTo({ top: 0 }); switchTab('dashboard'); }
function exitDemo() { document.body.classList.remove('in-app'); window.scrollTo({ top: 0 }); }
function renderLandingStats() {
  const a = getAnalytics(); const pred = buildPredictions(a);
  const ratio90 = a.savingsRatio.last90Days;
  $('heroStats').innerHTML = `
    <div class="hstat"><div class="n"><em>${state.txs.length}</em></div><div class="l">Demo transactions</div></div>
    <div class="hstat"><div class="n"><em>${ratio90 != null ? Math.round(ratio90 * 100) + '%' : '—'}</em></div><div class="l">Savings rate · 90d</div></div>
    <div class="hstat"><div class="n"><em>${pred.empty ? '—' : moneyShort(pred.expense_forecast.next_month)}</em></div><div class="l">Next-month forecast</div></div>
    <div class="hstat"><div class="n"><em>${state.goals.length}</em></div><div class="l">Goals tracked</div></div>`;
  const nets = completeMonths(a.monthlyTrend).slice(-12).map(m => m.net);
  $('floatCard').innerHTML = `<div class="t">Net savings · last 90 days</div><div class="big">${money(a.totals.last90Days.net)}</div><div class="d">savings rate ${ratio90 != null ? Math.round(ratio90 * 100) + '%' : '—'} · chart: monthly net, 12m</div>${sparkline(nets)}`;
  $('bentoForecast').textContent = pred.empty ? '—' : money(pred.expense_forecast.next_month);
  $('bentoSpark').innerHTML = sparkline(completeMonths(a.monthlyTrend).slice(-14).map(m => m.expense), 320, 52);
  $('bentoMonths').textContent = pred.empty ? '—' : pred.historyMonths;
  $('bentoNet').textContent = moneyShort(a.avgMonthlyNet);
  const items = a.categoryExpensesLast90Days.map(c => `${c.category.toUpperCase()} <b>${c.percentOfExpense}%</b>`);
  const months = completeMonths(a.monthlyTrend).slice(-3).map(m => `${m.month} NET <b class="${m.net >= 0 ? '' : 'dn'}">${moneyShort(m.net)}</b>`);
  const all = [...items, ...months, `SAVINGS RATE <b>${ratio90 != null ? Math.round(ratio90 * 100) + '%' : '—'}</b>`, `FORECAST <b>${pred.empty ? '—' : moneyShort(pred.expense_forecast.next_month)}</b>`];
  $('tickerTrack').innerHTML = all.map(t => `<span>${t}</span>`).join('') + all.map(t => `<span>${t}</span>`).join('');
}
document.addEventListener('DOMContentLoaded', () => {
  loadState();
  currency = state.currency || 'USD';
  const sel = $('currencySel');
  sel.innerHTML = Object.keys(CURRENCIES).map(c => `<option value="${c}"${c === currency ? ' selected' : ''}>${c} ${CURRENCIES[c].symbol}</option>`).join('');
  sel.addEventListener('change', () => { currency = sel.value; state.currency = currency; saveState(); renderAll(); });
  renderAll();
  ['heroDemoBtn', 'bandDemoBtn', 'navDemoBtn', 'footDemoBtn'].forEach(id => $(id)?.addEventListener('click', e => { e.preventDefault(); enterDemo(); }));
  $('exitDemoBtn').addEventListener('click', exitDemo);
  $('brandHome').addEventListener('click', e => { e.preventDefault(); exitDemo(); });
  $('resetDemoBtn').addEventListener('click', () => {
    state = { txs: SEED_TX.map(t => ({ ...t })), goals: seedGoals(), budgets: seedBudgets(), readInsights: {}, currency, seq: 10000 };
    saveState(); txPage = 0; renderAll(); switchTab('dashboard');
  });
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.1 });
  document.querySelectorAll('.rv').forEach(el => io.observe(el));
});
