/**
 * records.js —— 练习记录模块
 *
 * 功能：保存 / 获取 / 清空 / 今日目标进度 / 多视图图表（周/月/月热力图）
 *
 * 架构（前后端分离）：
 *   - 优先 fetch 后端接口：
 *       POST   /api/save_record   保存单条记录
 *       GET    /api/get_records   获取全部记录
 *       DELETE /api/clear_records 清空全部记录（预留，尽力而为）
 *   - 后端不可用时自动降级到 localStorage：
 *       key: musicRecords（记录数组）
 *       key: musicGoal    （今日目标，单位分钟）
 *
 * 依赖：全局 echarts（由 records/index.html 通过 <script defer> 引入）。
 *       若 echarts 未加载，图表不可用，但保存 / 进度等交互仍正常。
 */
'use strict';

console.log('[records] 脚本加载完成');

// ---------------------------------------------------------------
// 常量与工具函数
// ---------------------------------------------------------------

const RECORDS_KEY = 'musicRecords';
const GOAL_KEY = 'musicGoal';
const MAX_MINUTES_PER_DAY = 1440; // 24 小时

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

// 与全站一致的靛蓝配色
const COLOR_PRIMARY = '#4f46e5';
const COLOR_LIGHT = '#a5b4fc';
const COLOR_BG = '#eef2ff';

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function getToday() {
  return formatDate(new Date());
}

function weekdayName(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  return WEEKDAYS[d.getDay()];
}

function readLocalRecords() {
  try {
    const raw = localStorage.getItem(RECORDS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    console.warn('[records] 读取本地记录失败：', e);
    return [];
  }
}

function writeLocalRecords(records) {
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
  } catch (e) {
    console.error('[records] 写入本地记录失败：', e);
  }
}

function getGoal() {
  try {
    const v = Number(localStorage.getItem(GOAL_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch (e) {
    return 0;
  }
}

function setGoal(value) {
  try {
    localStorage.setItem(GOAL_KEY, String(value));
  } catch (e) {
    console.warn('[records] 写入目标失败：', e);
  }
}

/** 按日期聚合，保留乐器明细供 tooltip 使用 */
function aggregateByDate(records) {
  const map = {};
  (records || []).forEach((r) => {
    if (!r || !r.date) return;
    const dateStr = r.date;
    const minutes = Number(r.duration) || 0;
    const inst = (r.instrument || '其他').trim() || '其他';
    if (!map[dateStr]) map[dateStr] = { total: 0, breakdown: {} };
    map[dateStr].total += minutes;
    map[dateStr].breakdown[inst] = (map[dateStr].breakdown[inst] || 0) + minutes;
  });
  return map;
}

/** 基于日期种子生成稳定的伪随机时长（热力图 mock 用） */
function mockDurationForDay(day) {
  const x = Math.sin(day * 12.9898) * 43758.5453;
  const rand = x - Math.floor(x);
  return rand < 0.3 ? 0 : Math.round(rand * 120);
}

// ---------------------------------------------------------------
// 预留接口（fetch + localStorage 降级）
// ---------------------------------------------------------------

async function saveRecord(record) {
  try {
    const res = await fetch('/api/save_record', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    });
    if (!res.ok) throw new Error(`后端返回异常状态码：${res.status}`);
    return { ok: true, source: 'server' };
  } catch (err) {
    console.warn('[records] 后端不可用，降级到本地存储：', err);
    const records = readLocalRecords();
    records.push(record);
    writeLocalRecords(records);
    return { ok: true, source: 'local' };
  }
}

async function getRecords() {
  try {
    const res = await fetch('/api/get_records');
    if (!res.ok) throw new Error(`后端返回异常状态码：${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('后端返回的数据格式不正确');
    return data;
  } catch (err) {
    console.warn('[records] 后端不可用，读取本地存储：', err);
    return readLocalRecords();
  }
}

async function clearRecords() {
  try {
    localStorage.removeItem(RECORDS_KEY);
  } catch (e) {
    console.warn('[records] 清空本地记录失败：', e);
  }
  try {
    await fetch('/api/clear_records', { method: 'DELETE' });
  } catch (err) {
    console.warn('[records] 后端清空接口不可用（未就绪或未实现）：', err);
  }
}

// ---------------------------------------------------------------
// Toast 提示
// ---------------------------------------------------------------

function showToast(message, type = 'success') {
  let toast = document.getElementById('record-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'record-toast';
    toast.style.cssText =
      'position:fixed;top:24px;left:50%;transform:translateX(-50%);pointer-events:none;' +
      'padding:10px 20px;border-radius:10px;color:#fff;font-size:14px;' +
      'font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;' +
      'font-weight:500;z-index:9999;opacity:0;transition:opacity .3s;' +
      'box-shadow:0 8px 20px rgba(0,0,0,.15);';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  const colors = { success: '#10b981', error: '#ef4444', info: '#4f46e5' };
  toast.style.background = colors[type] || colors.success;
  toast.style.opacity = '1';
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toast.style.opacity = '0'; }, 2000);
}

// ---------------------------------------------------------------
// 图表渲染（ECharts · 多套 option）
// ---------------------------------------------------------------

let chartInstance = null;
let currentView = 'week';

function barGradient() {
  return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: COLOR_PRIMARY },
    { offset: 1, color: COLOR_LIGHT },
  ]);
}

function baseXAxis(data, axisLabelExtra) {
  return {
    type: 'category',
    data: data,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: Object.assign({ color: '#6b7280' }, axisLabelExtra || {}),
  };
}

function baseYAxis() {
  return {
    type: 'value',
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: '#9ca3af' },
    splitLine: { show: true, lineStyle: { color: '#e5e7eb', type: 'dashed' } },
  };
}

function formatTooltip(dateStr, entry) {
  if (!entry || entry.total <= 0) {
    return `<strong>${dateStr}（${weekdayName(dateStr)}）</strong><br/>今日未练习`;
  }
  const rows = Object.entries(entry.breakdown)
    .map(([inst, mins]) => `${inst}：${mins} 分钟`)
    .join('<br/>');
  return `<strong>${dateStr}（${weekdayName(dateStr)}）· 共 ${entry.total} 分钟</strong><br/>${rows}`;
}

function buildWeekOption(records) {
  const agg = aggregateByDate(records);
  const labels = [], dates = [], values = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const dateStr = formatDate(d);
    labels.push(`${d.getMonth() + 1}月${d.getDate()}日`);
    dates.push(dateStr);
    values.push(agg[dateStr] ? agg[dateStr].total : 0);
  }
  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params) => {
        const p = Array.isArray(params) ? params[0] : params;
        return formatTooltip(dates[p.dataIndex], agg[dates[p.dataIndex]]);
      },
    },
    grid: { left: 44, right: 20, top: 30, bottom: 30 },
    xAxis: baseXAxis(labels),
    yAxis: baseYAxis(),
    series: [{
      type: 'bar', data: values, barWidth: '45%',
      itemStyle: { borderRadius: [4, 4, 0, 0], color: barGradient() },
    }],
  };
}

function buildMonthOption(records) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate();
  const agg = aggregateByDate(records);
  const labels = [], dates = [], values = [];
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${pad(month)}-${pad(day)}`;
    labels.push(`${day}日`);
    dates.push(dateStr);
    values.push(agg[dateStr] ? agg[dateStr].total : 0);
  }
  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params) => {
        const p = Array.isArray(params) ? params[0] : params;
        return formatTooltip(dates[p.dataIndex], agg[dates[p.dataIndex]]);
      },
    },
    grid: { left: 44, right: 20, top: 30, bottom: 30 },
    xAxis: baseXAxis(labels, { interval: 'auto' }),
    yAxis: baseYAxis(),
    series: [{
      type: 'bar', data: values, barWidth: '50%',
      itemStyle: { borderRadius: [4, 4, 0, 0], color: barGradient() },
    }],
  };
}

function buildHeatmapOption(records) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const daysInMonth = new Date(year, month, 0).getDate();
  const agg = aggregateByDate(records);

  const data = [];
  let hasReal = false;
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${pad(month)}-${pad(day)}`;
    let value = agg[dateStr] ? agg[dateStr].total : 0;
    if (value > 0) hasReal = true;
    data.push([dateStr, value]);
  }
  if (!hasReal) {
    data.forEach((item, idx) => { item[1] = mockDurationForDay(idx + 1); });
  }
  const maxVal = Math.max(1, ...data.map((d) => d[1]));

  return {
    tooltip: { formatter: (p) => `${p.data[0]}<br/>练习 ${p.data[1]} 分钟` },
    visualMap: {
      min: 0, max: maxVal, orient: 'horizontal', left: 'center', bottom: 0,
      textStyle: { color: '#6b7280' },
      inRange: { color: [COLOR_BG, COLOR_LIGHT, COLOR_PRIMARY] },
    },
    calendar: {
      top: 50, left: 30, right: 20, cellSize: ['auto', 20],
      range: `${year}-${pad(month)}`, splitLine: { show: false },
      itemStyle: { color: COLOR_BG, borderWidth: 3, borderColor: '#ffffff' },
      yearLabel: { show: false },
      monthLabel: { show: true, nameMap: 'ZH', color: '#4f46e5', fontWeight: 'bold' },
      dayLabel: { nameMap: ['日', '一', '二', '三', '四', '五', '六'], color: '#6b7280' },
    },
    series: [{ type: 'heatmap', coordinateSystem: 'calendar', data: data }],
  };
}

function buildEmptyOption() {
  return {
    title: {
      text: '暂无练习记录', left: 'center', top: 'middle',
      textStyle: { color: '#9ca3af', fontSize: 15 },
    },
    xAxis: { show: false }, yAxis: { show: false }, series: [],
  };
}

function renderChart(records) {
  const el = document.getElementById('practice-chart');
  if (!el) return;
  if (typeof echarts === 'undefined') {
    console.warn('[records] ECharts 未加载，图表不可用');
    return;
  }
  if (!chartInstance) chartInstance = echarts.init(el);

  let option;
  if (currentView === 'heatmap') option = buildHeatmapOption(records);
  else if (!records || records.length === 0) option = buildEmptyOption();
  else if (currentView === 'month') option = buildMonthOption(records);
  else option = buildWeekOption(records);

  chartInstance.setOption(option, true);
}

window.addEventListener('resize', () => {
  if (chartInstance) chartInstance.resize();
});

// ---------------------------------------------------------------
// 今日进度
// ---------------------------------------------------------------

function updateProgress(records) {
  const goal = getGoal();
  const today = getToday();
  const done = (records || [])
    .filter((r) => r.date === today)
    .reduce((sum, r) => sum + (Number(r.duration) || 0), 0);
  const pct = goal > 0 ? Math.min(100, Math.round((done / goal) * 100)) : 0;
  const reached = goal > 0 && done >= goal;

  const bar = document.getElementById('progress-bar');
  if (bar) {
    bar.style.width = `${pct}%`;
    bar.style.background = reached ? '#10b981' : COLOR_PRIMARY;
  }
  const label = document.getElementById('progress-label');
  if (label) {
    label.textContent = goal > 0
      ? (reached
        ? `今日已完成 ${done} / ${goal} 分钟，目标达成`
        : `今日已完成 ${done} / ${goal} 分钟（${pct}%）`)
      : `今日已完成 ${done} 分钟（请先设置今日目标）`;
  }
}

// ---------------------------------------------------------------
// 页面交互
// ---------------------------------------------------------------

let currentRecords = [];

async function refreshChart() {
  currentRecords = await getRecords();
  renderChart(currentRecords);
  updateProgress(currentRecords);
}

async function handleSave(e) {
  if (e) e.preventDefault();

  const instrumentInput = document.getElementById('instrument-input');
  const durationInput = document.getElementById('duration-input');
  if (!instrumentInput || !durationInput) {
    console.error('[records] 未找到输入框元素');
    showToast('页面结构异常，请刷新重试', 'error');
    return;
  }

  const instrument = instrumentInput.value.trim();
  const durationRaw = durationInput.value.trim();
  const duration = Number(durationRaw);

  // 未填写 / 非数字 / 0 分钟
  if (!instrument || durationRaw === '' || !Number.isFinite(duration) || duration === 0) {
    showToast('请填写完整', 'error');
    return;
  }
  // 超过 24 小时 或 小于 0
  if (duration < 0 || duration > MAX_MINUTES_PER_DAY) {
    showToast('一天的练习时间不能超过 24 小时哦！', 'error');
    return;
  }

  try {
    const record = { instrument, duration, date: getToday() };
    await saveRecord(record);
    showToast('保存成功', 'success');
    durationInput.value = '';
    await refreshChart();
  } catch (err) {
    console.error('[records] 保存失败：', err);
    showToast('保存失败，请重试', 'error');
  }
}

async function handleClear(e) {
  if (e) e.preventDefault();
  if (!window.confirm('确定要清空所有记录吗？')) return;
  try {
    await clearRecords();
    showToast('已清空所有记录', 'success');
    await refreshChart();
  } catch (err) {
    console.error('[records] 清空失败：', err);
    showToast('清空失败，请重试', 'error');
  }
}

function switchView(view) {
  currentView = view;
  document.querySelectorAll('.records-container .chart-tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.view === view);
  });
  renderChart(currentRecords);
}

function initGoalInput() {
  const goalInput = document.getElementById('goal-input');
  const goal = getGoal();
  if (goalInput) goalInput.value = goal > 0 ? goal : '';
}

function bind(id, event, handler) {
  const el = document.getElementById(id);
  if (!el) {
    console.error(`[records] 未找到元素 #${id}，${event} 事件未绑定`);
    return;
  }
  el.addEventListener(event, handler);
}

function init() {
  bind('save-record-btn', 'click', handleSave);
  bind('clear-btn', 'click', handleClear);
  bind('goal-input', 'input', (e) => {
    const v = Number(e.target.value);
    if (e.target.value.trim() === '') {
      try { localStorage.removeItem(GOAL_KEY); } catch (err) {}
    } else if (Number.isFinite(v) && v > 0) {
      setGoal(v);
    }
    updateProgress(currentRecords);
  });

  document.querySelectorAll('.records-container .chart-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchView(tab.dataset.view));
  });

  initGoalInput();
  refreshChart();
}

// 确保 DOM 渲染完成后再绑定事件
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}

// ECharts 由 head 里 defer 引入：若此刻未就绪，等 load 后补渲染
if (typeof echarts === 'undefined') {
  if (document.readyState === 'complete') {
    console.warn('[records] ECharts 未加载，图表不可用');
  } else {
    window.addEventListener('load', () => {
      if (typeof echarts !== 'undefined' && !chartInstance) {
        renderChart(currentRecords);
      }
    });
  }
}
