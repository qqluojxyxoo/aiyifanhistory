/**
 * content.js - 内容脚本
 *
 * 注入到 yfsp.tv 页面，负责：
 * 1. 检测正确的 video 元素 (id="video_player")
 * 2. 从页面 meta 标签和 URL 提取视频信息
 * 3. 每 20 秒自动保存观看进度到 chrome.storage.local
 * 4. 发送消息给 background.js 触发云同步
 * 5. 重新访问时显示续播提示
 * 6. 拦截 SPA 导航 (pushState / replaceState / popstate)
 * 7. 页面关闭前保存最终进度
 */
'use strict';

(function () {
  // ─── 常量 ─────────────────────────────────────────────────
  const SAVE_INTERVAL = 20000; // 20秒保存一次
  const STORAGE_KEY = 'yfsp_history';
  const RESUME_DISMISS_TIME = 10000; // 续播提示10秒后消失

  // ─── 状态变量 ──────────────────────────────────────────────
  let currentVideo = null;
  let saveTimer = null;
  let currentUrl = location.href;
  let resumePromptShown = false;

  // ─── 获取主视频元素 ────────────────────────────────────────
  /**
   * yfsp.tv 页面有多个 <video> 元素，真正的播放器 id="video_player"。
   * 优先通过 id 获取，其次找时长最长且 > 60 秒的 video。
   */
  function getMainVideo() {
    const byId = document.getElementById('video_player');
    if (byId && byId.duration > 0 && !isNaN(byId.duration)) return byId;

    const best = Array.from(document.querySelectorAll('video'))
      .filter((v) => v.duration > 60 && !isNaN(v.duration))
      .sort((a, b) => b.duration - a.duration)[0];

    return best || null;
  }

  // ─── 提取视频信息 ──────────────────────────────────────────
  /**
   * 从页面 URL 和 meta 标签提取结构化的视频数据
   */
  function extractVideoInfo() {
    const url = location.href;

    // 从 URL 提取 seriesId：/play/{seriesId}
    const seriesMatch = url.match(/\/play\/(\d+)/);
    if (!seriesMatch) return null;
    const seriesId = seriesMatch[1];

    // 从 URL 提取 episodeId：?id={episodeId}
    const params = new URLSearchParams(location.search);
    const episodeId = params.get('id') || '0';

    // 从 og:title 提取标题和集数
    // 格式示例: "天机试炼场-02-免费在线观看-爱壹帆国际版"
    let seriesTitle = '未知标题';
    let episode = '01';

    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) {
      const titleContent = ogTitle.getAttribute('content') || '';
      const titleMatch = titleContent.match(/^(.+?)-(\d+)-/);
      if (titleMatch) {
        seriesTitle = titleMatch[1];
        episode = titleMatch[2];
      } else {
        // 备用：直接用 og:title 截断
        seriesTitle = titleContent.split('-')[0] || '未知标题';
      }
    }

    // 缩略图
    const ogImage = document.querySelector('meta[property="og:image"]');
    const thumbnail = ogImage ? ogImage.getAttribute('content') || '' : '';

    return {
      seriesId,
      episodeId,
      seriesTitle,
      episode,
      thumbnail,
      url,
    };
  }

  // ─── 构建完整记录 ─────────────────────────────────────────
  /**
   * 结合视频信息和播放进度，构建一条完整的观看记录
   */
  function buildRecord(videoInfo, video) {
    const currentTime = Math.floor(video.currentTime || 0);
    const duration = Math.floor(video.duration || 0);
    const progress = duration > 0 ? Math.round((currentTime / duration) * 100) : 0;

    return {
      seriesId: videoInfo.seriesId,
      episodeId: videoInfo.episodeId,
      seriesTitle: videoInfo.seriesTitle,
      episode: videoInfo.episode,
      thumbnail: videoInfo.thumbnail,
      url: videoInfo.url,
      currentTime,
      duration,
      progress,
      lastWatched: Date.now(),
      device: 'Chrome 扩展',
    };
  }

  // ─── 保存到本地 ────────────────────────────────────────────
  /**
   * 将记录保存到 chrome.storage.local，并触发云同步
   */
  async function saveRecord(record) {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      const history = data[STORAGE_KEY] || {};

      const key = `${record.seriesId}_${record.episodeId}`;
      history[key] = record;

      await chrome.storage.local.set({ [STORAGE_KEY]: history });

      // 触发后台云同步
      try {
        chrome.runtime.sendMessage(
          { action: 'syncRecord', record },
          (response) => {
            if (chrome.runtime.lastError) {
              // service worker 可能未就绪，忽略此错误
              return;
            }
          }
        );
      } catch (e) {
        // 消息发送失败时静默处理
      }
    } catch (err) {
      console.error('[content] 保存记录失败:', err);
    }
  }

  // ─── 定时保存 ─────────────────────────────────────────────
  /**
   * 执行一次保存（如果视频正在播放）
   */
  function doSave() {
    const video = getMainVideo();
    if (!video) return;

    const info = extractVideoInfo();
    if (!info) return;

    // 只在有播放进度时保存
    if (video.currentTime > 0) {
      const record = buildRecord(info, video);
      saveRecord(record);
    }
  }

  /**
   * 开始定时保存循环
   */
  function startSaveLoop() {
    stopSaveLoop();
    saveTimer = setInterval(doSave, SAVE_INTERVAL);
  }

  /**
   * 停止定时保存
   */
  function stopSaveLoop() {
    if (saveTimer) {
      clearInterval(saveTimer);
      saveTimer = null;
    }
  }

  // ─── 续播提示 ──────────────────────────────────────────────
  /**
   * 检查是否有保存的进度，如果有则显示续播提示
   */
  async function checkResume() {
    if (resumePromptShown) return;

    const info = extractVideoInfo();
    if (!info) return;

    const key = `${info.seriesId}_${info.episodeId}`;

    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      const history = data[STORAGE_KEY] || {};
      const saved = history[key];

      if (!saved) return;

      // 条件：保存时间 > 30s，进度 > 5%，进度 < 95%
      if (saved.currentTime <= 30 || saved.progress <= 5 || saved.progress >= 95) return;

      // 等待 video 元素就绪
      waitForVideo((video) => {
        showResumePrompt(video, saved);
      });
    } catch (err) {
      console.error('[content] 检查续播失败:', err);
    }
  }

  /**
   * 轮询等待 #video_player 就绪
   */
  function waitForVideo(callback) {
    let attempts = 0;
    const maxAttempts = 30; // 最多等30秒

    const poll = setInterval(() => {
      attempts++;
      const video = getMainVideo();

      if (video && video.readyState >= 1) {
        clearInterval(poll);
        callback(video);
      } else if (attempts >= maxAttempts) {
        clearInterval(poll);
      }
    }, 1000);
  }

  /**
   * 显示续播浮动提示条
   */
  function showResumePrompt(video, saved) {
    resumePromptShown = true;

    // 如果已有提示条，先移除
    const existing = document.getElementById('yfsp-resume-prompt');
    if (existing) existing.remove();

    const timeStr = formatTime(saved.currentTime);
    const prompt = document.createElement('div');
    prompt.id = 'yfsp-resume-prompt';
    prompt.innerHTML = `
      <div class="yfsp-resume-inner">
        <span class="yfsp-resume-text">
          上次看到 <strong>${timeStr}</strong>（${saved.progress}%）
        </span>
        <button class="yfsp-resume-btn" id="yfsp-resume-yes">继续播放</button>
        <button class="yfsp-resume-close" id="yfsp-resume-no">✕</button>
      </div>
    `;

    // 注入样式
    const style = document.createElement('style');
    style.textContent = `
      #yfsp-resume-prompt {
        position: fixed;
        bottom: 20px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 999999;
        animation: yfsp-slide-up 0.3s ease;
      }
      @keyframes yfsp-slide-up {
        from { opacity: 0; transform: translateX(-50%) translateY(20px); }
        to   { opacity: 1; transform: translateX(-50%) translateY(0); }
      }
      .yfsp-resume-inner {
        display: flex;
        align-items: center;
        gap: 12px;
        background: linear-gradient(135deg, #1a1a3e 0%, #16213e 100%);
        border: 1px solid rgba(233, 69, 96, 0.4);
        border-radius: 12px;
        padding: 12px 20px;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(10px);
      }
      .yfsp-resume-text {
        color: #f3f4f6;
        font-size: 14px;
        white-space: nowrap;
      }
      .yfsp-resume-text strong {
        color: #e94560;
      }
      .yfsp-resume-btn {
        background: #e94560;
        color: white;
        border: none;
        border-radius: 8px;
        padding: 8px 16px;
        font-size: 14px;
        cursor: pointer;
        font-weight: 600;
        white-space: nowrap;
        transition: background 0.2s;
      }
      .yfsp-resume-btn:hover {
        background: #d63851;
      }
      .yfsp-resume-close {
        background: none;
        border: none;
        color: #9ca3af;
        font-size: 18px;
        cursor: pointer;
        padding: 4px 8px;
        line-height: 1;
        transition: color 0.2s;
      }
      .yfsp-resume-close:hover {
        color: #f3f4f6;
      }
    `;
    document.head.appendChild(style);
    document.body.appendChild(prompt);

    // 继续播放按钮
    document.getElementById('yfsp-resume-yes').addEventListener('click', () => {
      video.currentTime = saved.currentTime;
      video.play().catch(() => {});
      prompt.remove();
    });

    // 关闭按钮
    document.getElementById('yfsp-resume-no').addEventListener('click', () => {
      prompt.remove();
    });

    // 10秒后自动消失
    setTimeout(() => {
      if (prompt.parentNode) {
        prompt.style.transition = 'opacity 0.3s';
        prompt.style.opacity = '0';
        setTimeout(() => prompt.remove(), 300);
      }
    }, RESUME_DISMISS_TIME);
  }

  /**
   * 格式化秒数为 HH:MM:SS 或 MM:SS
   */
  function formatTime(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  // ─── SPA 导航拦截 ──────────────────────────────────────────
  /**
   * 拦截 pushState / replaceState / popstate，
   * 在 SPA 路由变化时重新初始化追踪
   */
  function interceptNavigation() {
    // 保存原始方法
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = function (...args) {
      // 先保存当前进度
      doSave();
      const result = originalPushState.apply(this, args);
      onUrlChange();
      return result;
    };

    history.replaceState = function (...args) {
      const result = originalReplaceState.apply(this, args);
      onUrlChange();
      return result;
    };

    window.addEventListener('popstate', () => {
      doSave();
      onUrlChange();
    });
  }

  /**
   * URL 发生变化时的处理
   */
  function onUrlChange() {
    const newUrl = location.href;
    if (newUrl === currentUrl) return;

    currentUrl = newUrl;
    resumePromptShown = false;

    // 延迟一下让页面加载新内容
    setTimeout(() => {
      init();
    }, 1500);
  }

  // ─── 页面关闭时保存 ────────────────────────────────────────
  window.addEventListener('beforeunload', () => {
    doSave();
  });

  // ─── 初始化 ────────────────────────────────────────────────
  function init() {
    // 只在播放页面运行 (/play/ 路径)
    if (!location.pathname.includes('/play/')) return;

    // 检查续播
    checkResume();

    // 等待视频元素出现后开始追踪
    waitForVideo((video) => {
      currentVideo = video;
      startSaveLoop();

      // 视频结束时保存一次
      video.addEventListener('ended', doSave);
      // 暂停时保存一次
      video.addEventListener('pause', doSave);
    });
  }

  // ─── 启动 ─────────────────────────────────────────────────
  interceptNavigation();
  init();

  console.log('[爱壹帆联网版] 内容脚本已加载');
})();
