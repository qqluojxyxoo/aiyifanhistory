/**
 * popup.js - 弹窗主逻辑
 *
 * 负责：
 * 1. 房间码管理（创建 / 加入 / 退出 / 复制）
 * 2. 加载本地历史 + 云端历史 → 合并 → 渲染
 * 3. 搜索过滤
 * 4. 删除单条 / 清空全部
 * 5. 日期分组与相对时间显示
 */
'use strict';

(function () {
  // ─── 常量 ────────────────────────────────────────────────
  const STORAGE_KEY = 'yfsp_history';

  // ─── DOM 元素引用 ─────────────────────────────────────────
  const $ = (sel) => document.querySelector(sel);
  const syncDot = $('#syncDot');
  const settingsBtn = $('#settingsBtn');
  const clearAllBtn = $('#clearAllBtn');
  const settingsPanel = $('#settingsPanel');
  const roomInfo = $('#roomInfo');
  const setupCard = $('#setupCard');
  const roomCodeDisplay = $('#roomCodeDisplay');
  const copyRoomBtn = $('#copyRoomBtn');
  const copyText = $('#copyText');
  const leaveRoomBtn = $('#leaveRoomBtn');
  const createRoomBtn = $('#createRoomBtn');
  const joinRoomBtn = $('#joinRoomBtn');
  const joinInputWrap = $('#joinInputWrap');
  const joinInput = $('#joinInput');
  const joinConfirmBtn = $('#joinConfirmBtn');
  const searchInput = $('#searchInput');
  const historyList = $('#historyList');
  const emptyState = $('#emptyState');
  const footerText = $('#footerText');

  // ─── 状态 ─────────────────────────────────────────────────
  let currentRoomCode = null;
  let allRecords = []; // 合并后的完整记录列表
  let settingsOpen = false;
  let supabaseConfigured = false;

  // ─── 初始化 ────────────────────────────────────────────────
  async function init() {
    // 检查 Supabase 配置
    supabaseConfigured =
      SUPABASE_CONFIG &&
      SUPABASE_CONFIG.supabaseUrl &&
      SUPABASE_CONFIG.supabaseUrl !== 'YOUR_SUPABASE_URL';

    // 读取房间码
    const data = await chrome.storage.local.get('roomCode');
    currentRoomCode = data.roomCode || null;

    // 更新同步状态指示
    updateSyncDot();

    // 绑定事件
    bindEvents();

    // 加载并渲染历史
    await loadAndRender();
  }

  // ─── 事件绑定 ──────────────────────────────────────────────
  function bindEvents() {
    // 设置按钮
    settingsBtn.addEventListener('click', toggleSettings);

    // 清空全部
    clearAllBtn.addEventListener('click', confirmClearAll);

    // 房间管理
    createRoomBtn.addEventListener('click', createRoom);
    joinRoomBtn.addEventListener('click', showJoinInput);
    joinConfirmBtn.addEventListener('click', joinRoom);
    joinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') joinRoom();
    });
    copyRoomBtn.addEventListener('click', copyRoomCode);
    leaveRoomBtn.addEventListener('click', leaveRoom);

    // 搜索
    searchInput.addEventListener('input', renderList);
  }

  // ─── 同步状态指示 ──────────────────────────────────────────
  function updateSyncDot() {
    if (currentRoomCode && supabaseConfigured) {
      syncDot.classList.add('connected');
      syncDot.title = `已连接 · 房间 ${currentRoomCode}`;
    } else {
      syncDot.classList.remove('connected');
      syncDot.title = currentRoomCode ? '未配置 Supabase' : '未设置房间';
    }
  }

  // ─── 设置面板开关 ──────────────────────────────────────────
  function toggleSettings() {
    settingsOpen = !settingsOpen;
    settingsPanel.style.display = settingsOpen ? 'block' : 'none';

    if (settingsOpen) {
      updateSettingsUI();
    }
  }

  function updateSettingsUI() {
    if (currentRoomCode) {
      roomInfo.style.display = 'block';
      setupCard.style.display = 'none';
      roomCodeDisplay.textContent = currentRoomCode;
    } else {
      roomInfo.style.display = 'none';
      setupCard.style.display = 'block';
      joinInputWrap.style.display = 'none';
    }
  }

  // ─── 房间码管理 ────────────────────────────────────────────

  /** 生成随机6位大写字母数字房间码 */
  function generateRoomCode() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  async function createRoom() {
    currentRoomCode = generateRoomCode();
    await chrome.storage.local.set({ roomCode: currentRoomCode });
    updateSyncDot();
    updateSettingsUI();
    showToast(`房间已创建: ${currentRoomCode}`);
    // 创建后立即尝试同步
    await loadAndRender();
  }

  function showJoinInput() {
    joinInputWrap.style.display = 'flex';
    joinInput.value = '';
    joinInput.focus();
  }

  async function joinRoom() {
    const code = joinInput.value.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      showToast('请输入6位字母数字房间码');
      return;
    }
    currentRoomCode = code;
    await chrome.storage.local.set({ roomCode: currentRoomCode });
    updateSyncDot();
    updateSettingsUI();
    showToast(`已加入房间: ${currentRoomCode}`);
    // 加入后同步云端数据
    await loadAndRender();
  }

  async function copyRoomCode() {
    if (!currentRoomCode) return;
    try {
      await navigator.clipboard.writeText(currentRoomCode);
      copyText.textContent = '已复制';
      setTimeout(() => {
        copyText.textContent = '复制';
      }, 2000);
    } catch (e) {
      showToast('复制失败');
    }
  }

  async function leaveRoom() {
    currentRoomCode = null;
    await chrome.storage.local.remove('roomCode');
    updateSyncDot();
    updateSettingsUI();
    showToast('已退出房间');
    await loadAndRender();
  }

  // ─── 加载数据并渲染 ───────────────────────────────────────
  async function loadAndRender() {
    // 显示加载状态
    historyList.innerHTML =
      '<div class="loading-spinner"><div class="spinner"></div></div>';

    try {
      // 1. 加载本地记录
      const localData = await chrome.storage.local.get(STORAGE_KEY);
      const localHistory = localData[STORAGE_KEY] || {};
      const localRecords = Object.values(localHistory);

      // 2. 加载云端记录（如果有房间码且 Supabase 已配置）
      let cloudRecords = [];
      if (currentRoomCode && supabaseConfigured) {
        try {
          const sync = new SupabaseSync(
            SUPABASE_CONFIG.supabaseUrl,
            SUPABASE_CONFIG.supabaseKey
          );
          cloudRecords = await sync.listRecords(currentRoomCode);
        } catch (err) {
          console.error('[popup] 获取云端记录失败:', err);
        }
      }

      // 3. 合并去重
      allRecords = mergeRecords(localRecords, cloudRecords);

      // 4. 将合并结果写回本地
      const mergedMap = {};
      allRecords.forEach((r) => {
        mergedMap[`${r.seriesId}_${r.episodeId}`] = r;
      });
      await chrome.storage.local.set({ [STORAGE_KEY]: mergedMap });

      // 5. 更新底部文本
      footerText.textContent = `共 ${allRecords.length} 条记录${currentRoomCode ? ' · 房间 ' + currentRoomCode : ''}`;

      // 6. 渲染列表
      renderList();
    } catch (err) {
      console.error('[popup] 加载数据失败:', err);
      historyList.innerHTML =
        '<div class="empty-state"><p>加载失败，请重试</p></div>';
    }
  }

  /**
   * 合并本地和云端记录，以 seriesId+episodeId 去重，
   * 保留 lastWatched 最新的那条。
   */
  function mergeRecords(localRecords, cloudRecords) {
    const map = new Map();

    // 先放入本地记录
    localRecords.forEach((r) => {
      const key = `${r.seriesId}_${r.episodeId}`;
      map.set(key, r);
    });

    // 再用云端记录覆盖（如果更新）
    cloudRecords.forEach((r) => {
      const key = `${r.seriesId}_${r.episodeId}`;
      const existing = map.get(key);
      if (!existing || (r.lastWatched && r.lastWatched > existing.lastWatched)) {
        map.set(key, r);
      }
    });

    return Array.from(map.values());
  }

  // ─── 渲染列表 ─────────────────────────────────────────────
  function renderList() {
    const query = searchInput.value.trim().toLowerCase();

    // 过滤
    let filtered = allRecords;
    if (query) {
      filtered = allRecords.filter(
        (r) =>
          (r.seriesTitle || '').toLowerCase().includes(query) ||
          (r.episode || '').includes(query)
      );
    }

    // 按 lastWatched 降序排列
    filtered.sort((a, b) => (b.lastWatched || 0) - (a.lastWatched || 0));

    // 清空列表
    historyList.innerHTML = '';

    if (filtered.length === 0) {
      historyList.innerHTML = `
        <div class="empty-state" id="emptyState">
          <div class="empty-icon">📺</div>
          <p>${query ? '没有匹配的记录' : '还没有观看记录'}</p>
          <p class="empty-sub">${query ? '试试其他关键词' : '去 yfsp.tv 看点什么吧'}</p>
        </div>
      `;
      return;
    }

    // 按日期分组
    const groups = groupByDate(filtered);

    groups.forEach((group) => {
      // 日期标题
      const titleEl = document.createElement('div');
      titleEl.className = 'date-group-title';
      titleEl.textContent = group.label;
      historyList.appendChild(titleEl);

      // 该分组下的记录
      group.items.forEach((record) => {
        historyList.appendChild(createHistoryItem(record));
      });
    });
  }

  /**
   * 按日期分组：今天 / 昨天 / X天前
   */
  function groupByDate(records) {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterdayStart = todayStart - 86400000;

    const groups = new Map();

    records.forEach((r) => {
      const t = r.lastWatched || 0;
      let label;

      if (t >= todayStart) {
        label = '今天';
      } else if (t >= yesterdayStart) {
        label = '昨天';
      } else {
        const daysAgo = Math.floor((todayStart - t) / 86400000) + 1;
        label = `${daysAgo} 天前`;
      }

      if (!groups.has(label)) {
        groups.set(label, []);
      }
      groups.get(label).push(r);
    });

    return Array.from(groups.entries()).map(([label, items]) => ({
      label,
      items,
    }));
  }

  /**
   * 创建单条历史记录 DOM 元素
   */
  function createHistoryItem(record) {
    const item = document.createElement('div');
    item.className = 'history-item';

    const progress = record.progress || 0;
    const currentTimeStr = formatTime(record.currentTime || 0);
    const durationStr = formatTime(record.duration || 0);
    const relativeTime = getRelativeTime(record.lastWatched);

    // 设备图标
    const deviceIcon = record.device === 'iPad Safari' ? '📱' : '💻';

    item.innerHTML = `
      <div class="thumb-wrap">
        <img src="${escapeHtml(record.thumbnail || '')}" alt="" loading="lazy"
             onerror="this.style.display='none'">
        <div class="thumb-progress" style="width: ${progress}%"></div>
        <span class="episode-badge">第${escapeHtml(record.episode || '?')}集</span>
      </div>
      <div class="item-info">
        <div class="item-title" title="${escapeHtml(record.seriesTitle || '')}">${escapeHtml(record.seriesTitle || '未知标题')}</div>
        <div class="item-meta">
          <span class="item-time-info">${currentTimeStr} / ${durationStr}</span>
          <span class="item-progress-text">${progress}%</span>
        </div>
        <div class="item-meta">
          <span class="item-device">${deviceIcon} ${escapeHtml(record.device || '')}</span>
          <span class="item-relative-time">${relativeTime}</span>
        </div>
      </div>
      <button class="delete-btn" title="删除此记录">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    `;

    // 点击打开 URL
    item.addEventListener('click', (e) => {
      if (e.target.closest('.delete-btn')) return;
      if (record.url) {
        chrome.tabs.create({ url: record.url });
      }
    });

    // 删除按钮
    item.querySelector('.delete-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteRecord(record);
    });

    return item;
  }

  // ─── 删除操作 ──────────────────────────────────────────────

  async function deleteRecord(record) {
    const key = `${record.seriesId}_${record.episodeId}`;

    try {
      // 从本地删除
      const data = await chrome.storage.local.get(STORAGE_KEY);
      const history = data[STORAGE_KEY] || {};
      delete history[key];
      await chrome.storage.local.set({ [STORAGE_KEY]: history });

      // 从云端删除
      if (currentRoomCode && supabaseConfigured) {
        try {
          const sync = new SupabaseSync(
            SUPABASE_CONFIG.supabaseUrl,
            SUPABASE_CONFIG.supabaseKey
          );
          await sync.deleteRecord(currentRoomCode, record.seriesId, record.episodeId);
        } catch (err) {
          console.error('[popup] 云端删除失败:', err);
        }
      }

      // 从内存中移除并重新渲染
      allRecords = allRecords.filter(
        (r) => `${r.seriesId}_${r.episodeId}` !== key
      );
      renderList();
      showToast('已删除');
    } catch (err) {
      console.error('[popup] 删除失败:', err);
      showToast('删除失败');
    }
  }

  function confirmClearAll() {
    // 创建确认对话框
    const overlay = document.createElement('div');
    overlay.className = 'confirm-overlay';
    overlay.innerHTML = `
      <div class="confirm-dialog">
        <p>确定要清空所有观看历史吗？</p>
        <p style="font-size: 12px; color: var(--text3); margin-top: -8px;">
          ${currentRoomCode ? '本地和云端记录都会被删除' : '此操作不可撤销'}
        </p>
        <div class="confirm-actions">
          <button class="btn btn-secondary" id="cancelClear">取消</button>
          <button class="btn btn-primary" id="confirmClear">确定清空</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#cancelClear').addEventListener('click', () => {
      overlay.remove();
    });

    overlay.querySelector('#confirmClear').addEventListener('click', async () => {
      overlay.remove();
      await clearAll();
    });

    // 点击遮罩层关闭
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.remove();
    });
  }

  async function clearAll() {
    try {
      // 清空本地
      await chrome.storage.local.set({ [STORAGE_KEY]: {} });

      // 清空云端
      if (currentRoomCode && supabaseConfigured) {
        try {
          const sync = new SupabaseSync(
            SUPABASE_CONFIG.supabaseUrl,
            SUPABASE_CONFIG.supabaseKey
          );
          await sync.deleteAllRecords(currentRoomCode);
        } catch (err) {
          console.error('[popup] 云端清空失败:', err);
        }
      }

      allRecords = [];
      renderList();
      footerText.textContent = '共 0 条记录';
      showToast('历史已清空');
    } catch (err) {
      console.error('[popup] 清空失败:', err);
      showToast('清空失败');
    }
  }

  // ─── 工具函数 ──────────────────────────────────────────────

  /** 格式化秒数为 HH:MM:SS 或 MM:SS */
  function formatTime(seconds) {
    seconds = Math.floor(seconds || 0);
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  /** 获取相对时间描述 */
  function getRelativeTime(timestamp) {
    if (!timestamp) return '';
    const now = Date.now();
    const diff = now - timestamp;

    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return '刚刚';
    if (minutes < 60) return `${minutes} 分钟前`;
    if (hours < 24) return `${hours} 小时前`;
    if (days < 30) return `${days} 天前`;
    if (days < 365) return `${Math.floor(days / 30)} 个月前`;
    return `${Math.floor(days / 365)} 年前`;
  }

  /** HTML 转义 */
  function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  /** 显示 Toast 通知 */
  function showToast(message) {
    // 移除已有的 toast
    const existing = document.querySelector('.toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.style.transition = 'opacity 0.3s';
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 300);
    }, 2000);
  }

  // ─── 启动 ─────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', init);
})();
