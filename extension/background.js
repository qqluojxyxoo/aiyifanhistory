/**
 * background.js - Service Worker
 *
 * 负责：
 * 1. 接收 content.js 发来的 syncRecord 消息
 * 2. 读取 roomCode，如果存在则通过 SupabaseSync 同步到云端
 * 3. 安装时输出日志
 */
'use strict';

// 导入配置和同步模块
importScripts('config.js', 'sync.js');

// ─── 安装事件 ────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener((details) => {
  console.log('[爱壹帆联网版] 扩展已安装/更新:', details.reason);
});

// ─── 消息监听 ────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'syncRecord') {
    handleSyncRecord(message.record)
      .then((result) => sendResponse({ success: true, result }))
      .catch((err) => {
        console.error('[background] syncRecord 失败:', err);
        sendResponse({ success: false, error: err.message });
      });
    // 返回 true 以支持异步 sendResponse
    return true;
  }

  if (message.action === 'deleteRecord') {
    handleDeleteRecord(message.seriesId, message.episodeId)
      .then((result) => sendResponse({ success: result }))
      .catch((err) => {
        console.error('[background] deleteRecord 失败:', err);
        sendResponse({ success: false, error: err.message });
      });
    return true;
  }

  if (message.action === 'deleteAllRecords') {
    handleDeleteAllRecords()
      .then((result) => sendResponse({ success: result }))
      .catch((err) => {
        console.error('[background] deleteAllRecords 失败:', err);
        sendResponse({ success: false, error: err.message });
      });
    return true;
  }

  if (message.action === 'fetchCloudRecords') {
    handleFetchCloudRecords()
      .then((records) => sendResponse({ success: true, records }))
      .catch((err) => {
        console.error('[background] fetchCloudRecords 失败:', err);
        sendResponse({ success: false, records: [], error: err.message });
      });
    return true;
  }
});

// ─── 同步处理函数 ────────────────────────────────────────────

/**
 * 同步一条记录到云端
 */
async function handleSyncRecord(record) {
  // 检查 Supabase 配置是否已填写
  if (!SUPABASE_CONFIG.supabaseUrl || SUPABASE_CONFIG.supabaseUrl === 'YOUR_SUPABASE_URL') {
    console.warn('[background] Supabase 尚未配置，跳过云同步');
    return null;
  }

  // 获取房间码
  const { roomCode } = await chrome.storage.local.get('roomCode');
  if (!roomCode) {
    console.log('[background] 尚未设置房间码，跳过云同步');
    return null;
  }

  const sync = new SupabaseSync(SUPABASE_CONFIG.supabaseUrl, SUPABASE_CONFIG.supabaseKey);
  return await sync.upsert(roomCode, record);
}

/**
 * 从云端删除一条记录
 */
async function handleDeleteRecord(seriesId, episodeId) {
  if (!SUPABASE_CONFIG.supabaseUrl || SUPABASE_CONFIG.supabaseUrl === 'YOUR_SUPABASE_URL') {
    return false;
  }

  const { roomCode } = await chrome.storage.local.get('roomCode');
  if (!roomCode) return false;

  const sync = new SupabaseSync(SUPABASE_CONFIG.supabaseUrl, SUPABASE_CONFIG.supabaseKey);
  return await sync.deleteRecord(roomCode, seriesId, episodeId);
}

/**
 * 删除云端所有记录
 */
async function handleDeleteAllRecords() {
  if (!SUPABASE_CONFIG.supabaseUrl || SUPABASE_CONFIG.supabaseUrl === 'YOUR_SUPABASE_URL') {
    return false;
  }

  const { roomCode } = await chrome.storage.local.get('roomCode');
  if (!roomCode) return false;

  const sync = new SupabaseSync(SUPABASE_CONFIG.supabaseUrl, SUPABASE_CONFIG.supabaseKey);
  return await sync.deleteAllRecords(roomCode);
}

/**
 * 从云端获取所有记录
 */
async function handleFetchCloudRecords() {
  if (!SUPABASE_CONFIG.supabaseUrl || SUPABASE_CONFIG.supabaseUrl === 'YOUR_SUPABASE_URL') {
    return [];
  }

  const { roomCode } = await chrome.storage.local.get('roomCode');
  if (!roomCode) return [];

  const sync = new SupabaseSync(SUPABASE_CONFIG.supabaseUrl, SUPABASE_CONFIG.supabaseKey);
  return await sync.listRecords(roomCode);
}
