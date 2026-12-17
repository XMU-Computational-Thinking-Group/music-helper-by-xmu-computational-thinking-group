/* =========================================================
 * 乐谱管理   js/score.js
 * ---------------------------------------------------------
 * 功能：
 *   1. 填名称 + 选 PDF，点一次「保存乐谱」一起存下来
 *   2. 点列表预览，点「全屏阅读」在页面内整屏看谱（不新开页面）
 *   3. 全屏时左上角可返回列表，右上角可返回首页
 *
 * 数据先存在浏览器本地（IndexedDB），接后端时只要改
 * loadFromStorage() 和 persist() 两个函数。
 * ======================================================= */
(function () {
  'use strict';

  /* ---------------- 存储配置 ---------------- */
  var DB_NAME = 'music-helper';
  var DB_VERSION = 1;
  var STORE_NAME = 'scores';

  /* ---------------- 模块状态 ---------------- */
  var state = {
    items: [],          // [{ id, name, size, createdAt, blob }]
    selectedId: null,   // 当前选中的乐谱
    pendingFile: null,  // 刚选中、还没保存的 PDF
    currentUrl: null,   // 当前预览用的 blob 地址
    viewerOpen: false,  // 全屏层是否打开
    storageMode: 'memory',
    db: null,
    started: false
  };

  var el = {};
  var toastTimer = null;

  /* =================== 小工具 =================== */

  function $(id) {
    return document.getElementById(id);
  }

  function hasClass(node, name) {
    return !!(node && node.classList && node.classList.contains(name));
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function formatSize(bytes) {
    if (!bytes) return '0 KB';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function formatDate(ts) {
    var d = new Date(ts || Date.now());
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function toast(message) {
    if (!el.toast) return;
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.toast.classList.remove('show');
    }, 2200);
  }

  function findItem(id) {
    for (var i = 0; i < state.items.length; i += 1) {
      if (state.items[i].id === id) return state.items[i];
    }
    return null;
  }

  function isDuplicate(name) {
    var lower = name.toLowerCase();
    return state.items.some(function (it) {
      return it.name.toLowerCase() === lower;
    });
  }

  /* =================== 存储层 =================== */
  /* IndexedDB 在「双击 html 直接打开」时可能被浏览器禁用，
     这时自动降级为内存模式，页面照常可用，只是刷新会清空。 */

  function openDB() {
    return new Promise(function (resolve, reject) {
      var req;
      try {
        req = window.indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }
      req.onupgradeneeded = function (event) {
        var db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
      req.onblocked = function () { reject(new Error('IndexedDB 被其他页面占用')); };
    });
  }

  function dbGetAll() {
    return new Promise(function (resolve, reject) {
      var tx = state.db.transaction(STORE_NAME, 'readonly');
      var req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function dbPut(item) {
    return new Promise(function (resolve, reject) {
      var tx = state.db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  function dbDelete(id) {
    return new Promise(function (resolve, reject) {
      var tx = state.db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  function persist(item) {
    if (state.storageMode !== 'indexeddb' || !state.db) return;
    dbPut(item).catch(function (err) {
      console.warn('[乐谱管理] 写入本地数据库失败：', err);
    });
  }

  function loadFromStorage() {
    return openDB().then(function (db) {
      state.db = db;
      state.storageMode = 'indexeddb';
      return dbGetAll().then(function (all) {
        // 老版本可能存过「只有名字没有文件」的记录，这里直接丢掉
        state.items = all.filter(function (it) { return !!it.blob; });
        state.items.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      });
    }).catch(function (err) {
      console.warn('[乐谱管理] 无法使用本地数据库，改为内存模式：', err);
      state.storageMode = 'memory';
      state.items = [];
    });
  }

  /* =================== 渲染 =================== */

  function renderList() {
    var ul = el.list;
    if (!ul) return;
    ul.innerHTML = '';

    if (state.items.length === 0) {
      var empty = document.createElement('li');
      empty.className = 'score-empty';
      empty.textContent = '还没有乐谱。填好名称、选好 PDF，点「保存乐谱」就会出现在这里。';
      ul.appendChild(empty);
      return;
    }

    state.items.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'score-item' + (item.id === state.selectedId ? ' is-selected' : '');
      li.setAttribute('data-id', item.id);
      li.setAttribute('tabindex', '0');

      var icon = document.createElement('span');
      icon.className = 'score-item-icon';
      icon.textContent = '📄';

      var main = document.createElement('div');
      main.className = 'score-item-main';

      var name = document.createElement('span');
      name.className = 'score-item-name';
      name.textContent = item.name;

      var meta = document.createElement('span');
      meta.className = 'score-item-meta';
      meta.textContent = formatSize(item.size) + ' · ' + formatDate(item.createdAt);

      main.appendChild(name);
      main.appendChild(meta);

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'score-item-del';
      del.title = '删除这份乐谱';
      del.textContent = '✕';
      del.addEventListener('click', function (event) {
        event.stopPropagation();
        removeScore(item.id);
      });

      li.appendChild(icon);
      li.appendChild(main);
      li.appendChild(del);
      ul.appendChild(li);
    });
  }

  function renderSelect() {
    var sel = el.select;
    if (!sel) return;
    sel.innerHTML = '';

    if (state.items.length === 0) {
      var none = document.createElement('option');
      none.value = '';
      none.textContent = '（暂无乐谱）';
      sel.appendChild(none);
      sel.disabled = true;
      return;
    }

    sel.disabled = false;
    var placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '切换乐谱…';
    sel.appendChild(placeholder);

    state.items.forEach(function (item) {
      var opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.name;
      sel.appendChild(opt);
    });

    sel.value = state.selectedId || '';
  }

  function renderCount() {
    if (el.count) el.count.textContent = state.items.length + ' 份';
  }

  function renderAll() {
    renderList();
    renderSelect();
    renderCount();
    updateStorageHint();
  }

  function updateStorageHint() {
    if (!el.storageHint) return;
    if (state.storageMode === 'indexeddb') {
      el.storageHint.textContent = '已保存在本机浏览器 · 刷新不丢';
      el.storageHint.classList.remove('is-warn');
    } else {
      el.storageHint.textContent = '预览模式 · 刷新后清空';
      el.storageHint.classList.add('is-warn');
    }
  }

  function updateFileHint() {
    if (!el.fileHint) return;
    if (state.pendingFile) {
      el.fileHint.textContent = '已选择：' + state.pendingFile.name +
        '（' + formatSize(state.pendingFile.size) + '）';
      el.fileHint.classList.add('is-strong');
    } else {
      el.fileHint.textContent = '名称和 PDF 填好后，点下面的按钮一起保存。';
      el.fileHint.classList.remove('is-strong');
    }
  }

  /* =================== 预览 / 全屏 =================== */

  // 把选中的乐谱塞进右侧预览框
  function updateReader(item) {
    var oldUrl = state.currentUrl;
    state.currentUrl = null;

    if (item && item.blob) {
      var url = URL.createObjectURL(item.blob);
      state.currentUrl = url;
      if (el.inlineFrame) el.inlineFrame.src = url;
      if (el.inlineWrap) el.inlineWrap.classList.add('has-doc');
    } else {
      if (el.inlineFrame) el.inlineFrame.removeAttribute('src');
      if (el.inlineWrap) el.inlineWrap.classList.remove('has-doc');
    }

    if (el.caption) el.caption.textContent = item ? item.name : '预览';
    if (el.fullscreenBtn) el.fullscreenBtn.disabled = !(item && item.blob);

    if (oldUrl) URL.revokeObjectURL(oldUrl);
  }

  // 只改「选中」样式，不重建列表：这样双击第二次点击还能落在同一个元素上
  function highlightSelected() {
    if (!el.list) return;
    var nodes = el.list.children;
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      if (!hasClass(node, 'score-item')) continue;
      if (node.getAttribute('data-id') === state.selectedId) {
        node.classList.add('is-selected');
      } else {
        node.classList.remove('is-selected');
      }
    }
  }

  function selectScore(id) {
    var item = findItem(id);
    if (!item) return;
    if (state.selectedId === item.id) return;

    state.selectedId = item.id;
    highlightSelected();
    renderSelect();
    updateReader(item);

    // 全屏时切换乐谱：两边的阅读器一起换
    if (state.viewerOpen) {
      if (el.viewerTitle) el.viewerTitle.textContent = item.name;
      if (el.viewerFrame && state.currentUrl) el.viewerFrame.src = state.currentUrl;
    }
  }

  function clearSelection() {
    state.selectedId = null;
    renderList();
    renderSelect();
    updateReader(null);
  }

  function openViewer() {
    var item = findItem(state.selectedId);
    if (!item || !item.blob || !state.currentUrl) {
      toast('先选中一份乐谱');
      return;
    }

    if (el.viewerTitle) el.viewerTitle.textContent = item.name;
    if (el.select) el.select.value = item.id;
    if (el.viewerFrame) el.viewerFrame.src = state.currentUrl;

    el.viewer.classList.add('is-open');
    el.viewer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('viewer-open');
    state.viewerOpen = true;

    if (el.viewerClose && el.viewerClose.focus) el.viewerClose.focus();
  }

  function closeViewer() {
    if (!state.viewerOpen) return;

    state.viewerOpen = false;
    el.viewer.classList.remove('is-open');
    el.viewer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('viewer-open');
    if (el.viewerFrame) el.viewerFrame.removeAttribute('src');

    if (el.fullscreenBtn) el.fullscreenBtn.focus();
  }

  /* =================== 增删 =================== */

  function saveScore() {
    var name = (el.nameInput.value || '').trim();

    if (!name) {
      toast('请先填写乐谱名称');
      el.nameInput.focus();
      return;
    }
    if (isDuplicate(name)) {
      toast('已经有同名乐谱了，换个名字吧');
      el.nameInput.focus();
      return;
    }
    if (!state.pendingFile) {
      toast('请选择一个 PDF 乐谱文件');
      el.fileSelect.focus();
      return;
    }

    var file = state.pendingFile;
    // 有的系统给的文件类型是空的，包一层保证浏览器认得是 PDF
    var blob = (file.type === 'application/pdf')
      ? file
      : new Blob([file], { type: 'application/pdf' });

    var item = {
      id: uid(),
      name: name,
      size: file.size,
      createdAt: Date.now(),
      blob: blob
    };

    state.items.unshift(item);
    resetForm();
    renderAll();
    selectScore(item.id);
    persist(item);

    toast('已保存《' + name + '》');
  }

  function resetForm() {
    el.nameInput.value = '';
    el.fileSelect.value = '';
    state.pendingFile = null;
    updateFileHint();
  }

  function removeScore(id) {
    var item = findItem(id);
    if (!item) return;
    if (!window.confirm('确定删除《' + item.name + '》吗？')) return;

    state.items = state.items.filter(function (it) { return it.id !== id; });

    if (state.selectedId === id) {
      state.selectedId = null;
      if (state.viewerOpen) closeViewer();
      updateReader(null);
    }

    if (state.storageMode === 'indexeddb' && state.db) {
      dbDelete(id).catch(function (err) {
        console.warn('[乐谱管理] 删除本地记录失败：', err);
      });
    }

    renderAll();
    toast('已删除《' + item.name + '》');
  }

  /* =================== 事件 =================== */

  function eventItem(event) {
    var node = event.target;
    while (node && node !== el.list && !hasClass(node, 'score-item')) {
      node = node.parentNode;
    }
    return (node && node !== el.list && hasClass(node, 'score-item')) ? node : null;
  }

  function bindEvents() {
    el.saveBtn.addEventListener('click', saveScore);

    el.nameInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveScore();
      }
    });

    el.fileSelect.addEventListener('change', function (event) {
      var file = event.target.files && event.target.files[0];
      if (!file) {
        state.pendingFile = null;
        updateFileHint();
        return;
      }
      if (!/\.pdf$/i.test(file.name)) {
        toast('只支持 PDF 文件');
        event.target.value = '';
        state.pendingFile = null;
        updateFileHint();
        return;
      }
      state.pendingFile = file;
      updateFileHint();
    });

    // 单击预览，双击全屏
    el.list.addEventListener('click', function (event) {
      var li = eventItem(event);
      if (li) selectScore(li.getAttribute('data-id'));
    });

    el.list.addEventListener('dblclick', function (event) {
      var li = eventItem(event);
      if (!li) return;
      selectScore(li.getAttribute('data-id'));
      openViewer();
    });

    el.list.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      var li = eventItem(event);
      if (!li) return;
      event.preventDefault();
      selectScore(li.getAttribute('data-id'));
      openViewer();
    });

    if (el.fullscreenBtn) {
      el.fullscreenBtn.addEventListener('click', openViewer);
    }

    if (el.viewerClose) {
      el.viewerClose.addEventListener('click', closeViewer);
    }

    if (el.select) {
      el.select.addEventListener('change', function () {
        if (el.select.value) {
          selectScore(el.select.value);
        } else {
          clearSelection();
        }
      });
    }

    // 全屏时按 Esc 退出
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && state.viewerOpen) closeViewer();
    });
  }

  /* =================== 启动 =================== */

  function init() {
    if (state.started) return;
    state.started = true;

    el = {
      nameInput: $('score-name-input'),
      fileSelect: $('file-select'),
      fileHint: $('score-file-hint'),
      saveBtn: $('score-file-save'),
      list: $('score-list'),
      count: $('score-count'),
      storageHint: $('score-storage-hint'),
      toast: $('score-toast'),
      caption: $('score-reader-caption'),
      inlineFrame: $('pdf-reader'),
      inlineWrap: $('score-reader-frame'),
      fullscreenBtn: $('score-fullscreen'),
      viewer: $('score-viewer'),
      viewerFrame: $('viewer-pdf'),
      viewerTitle: $('viewer-title'),
      viewerClose: $('viewer-close'),
      select: $('score-select')
    };

    // 页面上找不到模块就不初始化，避免影响别的页面
    if (!el.list || !el.saveBtn) {
      console.warn('[乐谱管理] 找不到乐谱模块，跳过初始化');
      return;
    }

    bindEvents();
    updateFileHint();

    loadFromStorage().then(function () {
      renderAll();
      updateReader(null);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // 给其他脚本留的手动入口
  window.ScoreModule = { init: init };
})();
