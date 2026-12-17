/*!
 * bpm.js — BPM 测速模块（Tap Tempo）
 * 纯原生 JS，无依赖，可直接合并进 music-helper。
 *
 * 必需 DOM：
 *   #bpm-result  <span>   显示 BPM
 *   #tap-btn     <button> 测速按钮
 * 可选 DOM：
 *   #tap-reset、#bpm-count、#bpm-stability、#bpm-hint
 *
 * 对外接口：window.BPMTapper
 *   init()             手动初始化（动态插入 DOM 时用）
 *   reset()            清空本轮测速
 *   getState()         读取当前状态，便于调试
 *   computeBPM(taps)   纯计算函数，便于单元测试
 */
(function (global) {
  'use strict';

  var MIN_BPM = 25;
  var MAX_BPM = 300;
  var MIN_TAP_GAP = 60000 / MAX_BPM; // 200ms，过滤误触/连点
  var MAX_TAP_GAP = 60000 / MIN_BPM; // 2400ms，超过就当新一轮
  var MAX_TAPS = 12;                 // 最多保留 12 次点击
  var SAMPLE_INTERVALS = 8;          // 用最近 8 个间隔计算

  var initialized = false;
  var resetHandler = null;
  var state = null;

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function getIntervals(taps) {
    var intervals = [];
    if (!Array.isArray(taps)) return intervals;
    for (var i = 1; i < taps.length; i += 1) {
      var gap = taps[i] - taps[i - 1];
      if (gap >= MIN_TAP_GAP && gap <= MAX_TAP_GAP) {
        intervals.push(gap);
      }
    }
    return intervals;
  }

  function median(values) {
    if (!values.length) return 0;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var middle = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[middle];
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function average(values) {
    if (!values.length) return 0;
    return values.reduce(function (sum, value) { return sum + value; }, 0) / values.length;
  }

  /**
   * 用“相邻点击间隔的中位数”算 BPM。
   * 中位数比平均数抗干扰：漏点一次产生的双倍间隔，不会把结果带偏。
   */
  function computeBPM(taps) {
    var intervals = getIntervals(taps);
    if (!intervals.length) return null;
    var recent = intervals.slice(-SAMPLE_INTERVALS);
    var msPerBeat = median(recent);
    if (!msPerBeat) return null;
    return clamp(Math.round(60000 / msPerBeat), MIN_BPM, MAX_BPM);
  }

  /**
   * 稳定度 = 100 - 2 × 变异系数，限制在 0~100。
   * 只是给用户一个“拍得稳不稳”的直观反馈，不参与 BPM 计算。
   */
  function computeStability(taps) {
    var intervals = getIntervals(taps);
    if (intervals.length < 3) return null;
    var recent = intervals.slice(-SAMPLE_INTERVALS);
    var mean = average(recent);
    if (!mean) return null;
    var variance = recent.reduce(function (sum, value) {
      var diff = value - mean;
      return sum + diff * diff;
    }, 0) / recent.length;
    var coefficient = Math.sqrt(variance) / mean;
    return clamp(Math.round((1 - coefficient * 2) * 100), 0, 100);
  }

  function stabilityLabel(score) {
    if (score == null) return '稳定度 --';
    if (score >= 90) return '稳定度 ' + score + '% · 很稳';
    if (score >= 75) return '稳定度 ' + score + '% · 较稳';
    return '稳定度 ' + score + '% · 再跟紧';
  }

  function init() {
    if (initialized) return global.BPMTapper;

    var resultEl = document.getElementById('bpm-result');
    var tapBtn = document.getElementById('tap-btn');
    if (!resultEl || !tapBtn) return null;

    initialized = true;

    var countEl = document.getElementById('bpm-count');
    var stabilityEl = document.getElementById('bpm-stability');
    var hintEl = document.getElementById('bpm-hint');
    var resetBtn = document.getElementById('tap-reset');
    var backLink = document.getElementById('bpm-back');
    var displayEl = resultEl.parentElement;
    var rootEl = document.getElementById('bpm-module') || tapBtn;

    state = {
      taps: [],
      tapCount: 0,
      lastTapAt: 0
    };
    var lastEmittedBpm = null;
    var tooFastTimer = null;

    function render() {
      var bpm = computeBPM(state.taps);
      var stability = computeStability(state.taps);

      resultEl.textContent = bpm == null ? '—' : String(bpm);
      resultEl.dataset.bpm = bpm == null ? '' : String(bpm);
      resultEl.classList.toggle('is-empty', bpm == null);

      // 给“节拍器”模块留的联动口：监听 document 的 bpmchange 事件即可
      if (bpm == null) lastEmittedBpm = null;
      if (bpm != null && bpm !== lastEmittedBpm) {
        lastEmittedBpm = bpm;
        document.dispatchEvent(new CustomEvent('bpmchange', { detail: { bpm: bpm } }));
      }

      if (displayEl && bpm != null) {
        displayEl.classList.remove('is-updated');
        void displayEl.offsetWidth; // 强制重排，让动画重新触发
        displayEl.classList.add('is-updated');
      }

      if (countEl) {
        countEl.textContent = state.tapCount === 0
          ? '已点击 0 次'
          : '已点击 ' + state.tapCount + ' 次';
      }
      if (stabilityEl) {
        stabilityEl.textContent = stabilityLabel(stability);
      }
      if (hintEl) {
        if (state.tapCount === 0) {
          hintEl.textContent = '跟着音乐点击按钮，或直接按空格；至少 2 次出结果，4 次以上更稳。';
        } else if (state.tapCount === 1) {
          hintEl.textContent = '再点一次就能算出 BPM。';
        } else {
          hintEl.textContent = '继续点击会更准；停顿超过 2.4 秒会自动开始新一轮。';
        }
      }
    }

    function pulse() {
      tapBtn.classList.remove('is-tapping');
      void tapBtn.offsetWidth;
      tapBtn.classList.add('is-tapping');
    }

    function showTooFastHint() {
      if (!hintEl) return;
      hintEl.textContent = '点得太快了：测速上限是 ' + MAX_BPM + ' BPM。';
      if (tooFastTimer) clearTimeout(tooFastTimer);
      tooFastTimer = setTimeout(function () {
        tooFastTimer = null;
        render();
      }, 1400);
    }

    function handleTap() {
      var now = performance.now();

      // 同一轮里 200ms 内的重复事件当作误触，也意味着超过 300 BPM
      if (state.taps.length && now - state.lastTapAt < MIN_TAP_GAP) {
        showTooFastHint();
        return;
      }

      if (tooFastTimer) {
        clearTimeout(tooFastTimer);
        tooFastTimer = null;
      }

      // 停顿超过 2.4 秒：上一轮作废，从这次点击重新开始
      if (state.taps.length && now - state.lastTapAt > MAX_TAP_GAP) {
        state.taps = [];
        state.tapCount = 0;
        lastEmittedBpm = null;
      }

      state.taps.push(now);
      state.tapCount += 1;
      if (state.taps.length > MAX_TAPS) state.taps.shift();
      state.lastTapAt = now;

      render();
      pulse();
    }

    function reset() {
      state.taps = [];
      state.tapCount = 0;
      state.lastTapAt = 0;
      lastEmittedBpm = null;
      if (tooFastTimer) {
        clearTimeout(tooFastTimer);
        tooFastTimer = null;
      }
      render();
      if (hintEl) hintEl.textContent = '已重置。跟着音乐重新点击即可。';
    }

    function isSpaceKey(event) {
      return event.code === 'Space' || event.key === ' ' || event.key === 'Spacebar';
    }

    function isTypingTarget(target) {
      return !!(target && target.closest && target.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""]'
      ));
    }

    function isOtherControl(target) {
      if (!target || !target.closest) return false;
      // 焦点在 TAP 按钮上时交给浏览器原生的 click，避免空格触发两次
      if (target === tapBtn) return true;
      return !!target.closest('button, a, input, textarea, select, [role="button"]');
    }

    function isVisible(element) {
      return !!(element && (element.offsetWidth || element.offsetHeight || element.getClientRects().length));
    }

    function handleKeydown(event) {
      if (!isSpaceKey(event) || event.repeat) return;
      if (!isVisible(rootEl)) return;
      if (isTypingTarget(event.target) || isOtherControl(event.target)) return;
      event.preventDefault();
      handleTap();
    }

    function handleBack(event) {
      var backEvent = new CustomEvent('bpmback', {
        bubbles: true,
        cancelable: true,
        detail: { target: 'home' }
      });
      // 总项目如果是单页应用，监听 bpmback 并 preventDefault 即可接管返回
      if (!backLink.dispatchEvent(backEvent)) {
        event.preventDefault();
      }
    }

    resetHandler = reset;
    tapBtn.addEventListener('click', handleTap);
    if (resetBtn) resetBtn.addEventListener('click', reset);
    if (backLink) backLink.addEventListener('click', handleBack);
    document.addEventListener('keydown', handleKeydown);
    render();

    return global.BPMTapper;
  }

  global.BPMTapper = {
    init: init,
    reset: function () {
      if (resetHandler) resetHandler();
    },
    getState: function () {
      if (!state) return null;
      return {
        taps: state.taps.slice(),
        tapCount: state.tapCount,
        bpm: computeBPM(state.taps),
        stability: computeStability(state.taps)
      };
    },
    computeBPM: computeBPM,
    computeStability: computeStability,
    config: {
      MIN_BPM: MIN_BPM,
      MAX_BPM: MAX_BPM,
      MAX_TAP_GAP: MAX_TAP_GAP,
      MAX_TAPS: MAX_TAPS,
      SAMPLE_INTERVALS: SAMPLE_INTERVALS
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
