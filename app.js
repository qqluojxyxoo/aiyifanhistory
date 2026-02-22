/**
 * 爱壹帆观看历史 - PWA 主逻辑
 * Firebase Firestore 实时同步 + 房间管理 + 书签工具生成
 */

'use strict';

// ═══════════════════════════════════════════════════════════
// Firebase 配置 (请替换为你的真实配置)
// ═══════════════════════════════════════════════════════════
const FIREBASE_CONFIG = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

// ═══════════════════════════════════════════════════════════
// 初始化 Firebase
// ═══════════════════════════════════════════════════════════
firebase.initializeApp(FIREBASE_CONFIG);
const db = firebase.firestore();

// ═══════════════════════════════════════════════════════════
// 全局状态
// ═══════════════════════════════════════════════════════════
let roomCode = localStorage.getItem('roomCode') || '';
let allRecords = [];
let searchQuery = '';
let unsubscribe = null; // Firestore onSnapshot 取消订阅函数
let currentView = 'history'; // 当前底部导航选中项

// ═══════════════════════════════════════════════════════════
// 时间格式化工具
// ═══════════════════════════════════════════════════════════

function fmtSecs(secs) {
  if (!secs || isNaN(secs)) return '00:00';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  if (h > 0) return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
  return [m, s].map(v => String(v).padStart(2, '0')).join(':');
}

function fmtAgo(ts) {
  const diff = Date.now() - ts;
  const mins  = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days  = Math.floor(diff / 86400000);
  if (mins  < 1)  return '刚刚';
  if (mins  < 60) return `${mins} 分钟前`;
  if (hours < 24) return `${hours} 小时前`;
  if (days  < 7)  return `${days} 天前`;
  const d = new Date(ts);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

function fmtDateLabel(ts) {
  const d   = new Date(ts);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDay   = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.floor((startOfToday - startOfDay) / 86400000);
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (diffDays  <  7) return `${diffDays} 天前`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

// ═══════════════════════════════════════════════════════════
// HTML 转义
// ═══════════════════════════════════════════════════════════

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ═══════════════════════════════════════════════════════════
// Toast 通知
// ═══════════════════════════════════════════════════════════

function showToast(message, type) {
  type = type || 'success';
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = 'toast toast-' + type;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(function() {
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  }, 2600);
}

// ═══════════════════════════════════════════════════════════
// 房间管理
// ═══════════════════════════════════════════════════════════

function generateRoomCode() {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var code = '';
  for (var i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function createRoom() {
  roomCode = generateRoomCode();
  localStorage.setItem('roomCode', roomCode);
  showToast('房间已创建: ' + roomCode);
  enterApp();
}

function joinRoom(code) {
  code = (code || '').trim().toUpperCase();
  if (!code || code.length < 4) {
    showToast('请输入有效的房间码', 'error');
    return;
  }
  roomCode = code;
  localStorage.setItem('roomCode', roomCode);
  showToast('已加入房间: ' + roomCode);
  enterApp();
}

function leaveRoom() {
  if (unsubscribe) {
    unsubscribe();
    unsubscribe = null;
  }
  roomCode = '';
  allRecords = [];
  searchQuery = '';
  localStorage.removeItem('roomCode');
  showView('room');
  showToast('已退出房间', 'info');
}

// ═══════════════════════════════════════════════════════════
// Firestore 实时监听
// ═══════════════════════════════════════════════════════════

function startListening() {
  if (unsubscribe) unsubscribe();

  unsubscribe = db.collection('rooms').doc(roomCode).collection('records')
    .orderBy('lastWatched', 'desc')
    .onSnapshot(function(snapshot) {
      allRecords = snapshot.docs.map(function(doc) {
        return doc.data();
      });
      // 类型转换，确保数值字段正确
      allRecords.forEach(function(r) {
        r.currentTime = Number(r.currentTime) || 0;
        r.duration    = Number(r.duration)    || 0;
        r.progress    = Number(r.progress)    || 0;
        r.lastWatched = Number(r.lastWatched) || 0;
      });
      filterAndRender();
    }, function(error) {
      console.error('Firestore listener error:', error);
      showToast('同步失败，请检查网络连接', 'error');
    });
}

// ═══════════════════════════════════════════════════════════
// 删除记录
// ═══════════════════════════════════════════════════════════

function deleteRecord(seriesId, episodeId) {
  var docId = seriesId + '_' + episodeId;
  db.collection('rooms').doc(roomCode).collection('records').doc(docId).delete()
    .then(function() {
      showToast('已删除');
    })
    .catch(function(err) {
      console.error('Delete error:', err);
      showToast('删除失败', 'error');
    });
}

function clearAllRecords() {
  if (!allRecords.length) {
    showToast('没有记录可清空', 'info');
    return;
  }
  if (!confirm('确定清空全部 ' + allRecords.length + ' 条观看记录吗？此操作不可恢复。')) {
    return;
  }
  db.collection('rooms').doc(roomCode).collection('records').get()
    .then(function(snapshot) {
      var batch = db.batch();
      snapshot.docs.forEach(function(doc) {
        batch.delete(doc.ref);
      });
      return batch.commit();
    })
    .then(function() {
      showToast('已清空全部记录');
    })
    .catch(function(err) {
      console.error('Clear error:', err);
      showToast('清空失败', 'error');
    });
}

// ═══════════════════════════════════════════════════════════
// 过滤 & 渲染
// ═══════════════════════════════════════════════════════════

function filterAndRender() {
  var records = allRecords;
  if (searchQuery) {
    var q = searchQuery.toLowerCase();
    records = records.filter(function(item) {
      return (item.seriesTitle || '').toLowerCase().indexOf(q) !== -1;
    });
  }
  render(records);
}

function render(records) {
  var wrap  = document.getElementById('listWrap');
  var count = document.getElementById('recordCount');

  wrap.innerHTML = '';

  if (!records || records.length === 0) {
    count.textContent = searchQuery ? '无匹配结果' : '';
    var empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML =
      '<div class="empty-icon">' + (searchQuery ? '🔍' : '📺') + '</div>' +
      '<p class="empty-title">' + (searchQuery ? '未找到匹配的记录' : '暂无观看记录') + '</p>' +
      '<p class="empty-hint">' + (searchQuery ? '换个关键词试试' : '前往爱壹帆播放视频后，使用书签工具或 Chrome 扩展记录进度') + '</p>';
    wrap.appendChild(empty);
    return;
  }

  count.textContent = '共 ' + records.length + ' 条';

  var lastLabel = '';
  records.forEach(function(item) {
    var label = fmtDateLabel(item.lastWatched);
    if (label !== lastLabel) {
      lastLabel = label;
      var sep = document.createElement('div');
      sep.className = 'date-label';
      sep.textContent = label;
      wrap.appendChild(sep);
    }
    wrap.appendChild(buildItem(item));
  });
}

function buildItem(item) {
  var div = document.createElement('div');
  div.className = 'history-item';

  var progress  = Math.min(100, Math.max(0, item.progress || 0));
  var isDone    = progress >= 95;
  var timeInfo  = item.duration > 0
    ? fmtSecs(item.currentTime) + ' / ' + fmtSecs(item.duration)
    : '';
  var episodeTxt = item.episode ? '第 ' + item.episode + ' 集' : '未知集数';

  // Thumbnail
  var thumbWrap = document.createElement('div');
  thumbWrap.className = 'thumb-wrap';

  if (item.thumbnail) {
    var img = document.createElement('img');
    img.className = 'thumb-img';
    img.src = item.thumbnail;
    img.alt = '';
    img.loading = 'lazy';
    img.onerror = function() {
      img.style.display = 'none';
      var ph = document.createElement('div');
      ph.className = 'thumb-placeholder';
      ph.textContent = '🎬';
      thumbWrap.insertBefore(ph, img);
    };
    thumbWrap.appendChild(img);
  } else {
    var ph = document.createElement('div');
    ph.className = 'thumb-placeholder';
    ph.textContent = '🎬';
    thumbWrap.appendChild(ph);
  }

  // Progress bar on thumbnail
  var progWrap = document.createElement('div');
  progWrap.className = 'thumb-progress';
  var progFill = document.createElement('div');
  progFill.className = 'thumb-progress-fill';
  progFill.style.width = progress + '%';
  progWrap.appendChild(progFill);
  thumbWrap.appendChild(progWrap);

  if (isDone) {
    var badge = document.createElement('div');
    badge.className = 'badge-done';
    badge.textContent = '已看完';
    thumbWrap.appendChild(badge);
  }

  // Info section
  var info = document.createElement('div');
  info.className = 'item-info';
  var infoHTML =
    '<div class="item-title">' + escHtml(item.seriesTitle || '未知剧名') + '</div>' +
    '<div class="item-episode">' + escHtml(episodeTxt) + '</div>';
  if (timeInfo) {
    infoHTML += '<div class="item-time">看到 ' + escHtml(timeInfo) + ' (' + progress + '%)</div>';
  }
  infoHTML += '<div class="item-meta"><span class="item-ago">' + fmtAgo(item.lastWatched) + '</span></div>';
  info.innerHTML = infoHTML;

  // Delete button
  var btnDel = document.createElement('button');
  btnDel.className = 'btn-del';
  btnDel.title = '删除此记录';
  btnDel.textContent = '\u00D7';
  btnDel.addEventListener('click', function(e) {
    e.stopPropagation();
    if (item.seriesId && item.episodeId) {
      deleteRecord(item.seriesId, item.episodeId);
    }
  });

  div.appendChild(thumbWrap);
  div.appendChild(info);
  div.appendChild(btnDel);

  // Click to open video
  div.addEventListener('click', function() {
    if (item.url) {
      window.open(item.url, '_blank');
    }
  });

  return div;
}

// ═══════════════════════════════════════════════════════════
// 书签工具生成
// ═══════════════════════════════════════════════════════════

function generateBookmarklet() {
  var projectId = FIREBASE_CONFIG.projectId;
  var apiKey    = FIREBASE_CONFIG.apiKey;
  var rc        = roomCode;

  // The bookmarklet JS code (minified)
  var code = [
    '(function(){',
    'try{',
    // Check if on yfsp play page
    'var loc=window.location;',
    'if(loc.hostname.indexOf("yfsp")===-1||loc.pathname.indexOf("/play/")===-1){',
    'alert("请在爱壹帆播放页使用此书签");return;}',

    // Extract seriesId from URL path
    'var pm=loc.pathname.match(/\\/play\\/([^/?#]+)/);',
    'var seriesId=pm?pm[1]:"";',
    'if(!seriesId){alert("无法获取剧集ID");return;}',

    // Extract episodeId from query param
    'var sp=new URLSearchParams(loc.search);',
    'var episodeId=sp.get("id")||"";',
    'if(!episodeId){alert("无法获取集数ID");return;}',

    // Extract title and episode from document.title
    'var t=document.title||"";',
    'var seriesTitle="",episode="";',
    'var tm=t.match(/^(.+?)-(\\d+)-/);',
    'if(tm){seriesTitle=tm[1].trim();episode=tm[2];}',
    'else{seriesTitle=t.replace(/-免费在线观看.*$/,"").trim();}',

    // Extract thumbnail
    'var ogImg=document.querySelector("meta[property=\\"og:image\\"]");',
    'var thumbnail=ogImg?ogImg.getAttribute("content"):"";',

    // Get video progress
    'var v=document.getElementById("video_player");',
    'if(!v||!v.duration||isNaN(v.duration)){',
    'var vids=Array.from(document.querySelectorAll("video")).filter(function(x){return x.duration>60&&!isNaN(x.duration);});',
    'vids.sort(function(a,b){return b.duration-a.duration;});',
    'v=vids[0]||null;}',

    'var currentTime=0,duration=0,progress=0;',
    'if(v&&v.duration>0){',
    'currentTime=Math.floor(v.currentTime);',
    'duration=Math.floor(v.duration);',
    'progress=Math.round((currentTime/duration)*100);}',

    // Build Firestore REST PATCH URL
    'var projectId="' + projectId + '";',
    'var apiKeyVal="' + apiKey + '";',
    'var roomCode="' + rc + '";',
    'var docId=seriesId+"_"+episodeId;',
    'var url="https://firestore.googleapis.com/v1/projects/"+projectId+"/databases/(default)/documents/rooms/"+roomCode+"/records/"+docId+"?updateMask.fieldPaths=seriesId&updateMask.fieldPaths=episodeId&updateMask.fieldPaths=seriesTitle&updateMask.fieldPaths=episode&updateMask.fieldPaths=thumbnail&updateMask.fieldPaths=url&updateMask.fieldPaths=currentTime&updateMask.fieldPaths=duration&updateMask.fieldPaths=progress&updateMask.fieldPaths=lastWatched&key="+apiKeyVal;',

    // Build document body
    'var body={fields:{',
    'seriesId:{stringValue:seriesId},',
    'episodeId:{stringValue:episodeId},',
    'seriesTitle:{stringValue:seriesTitle},',
    'episode:{stringValue:episode},',
    'thumbnail:{stringValue:thumbnail},',
    'url:{stringValue:loc.href},',
    'currentTime:{integerValue:String(currentTime)},',
    'duration:{integerValue:String(duration)},',
    'progress:{integerValue:String(progress)},',
    'lastWatched:{integerValue:String(Date.now())}',
    '}};',

    // Send PATCH request
    'fetch(url,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})',
    '.then(function(r){',
    'if(!r.ok)throw new Error("HTTP "+r.status);',

    // Show success toast
    'var d=document.createElement("div");',
    'd.style.cssText="position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:#059669;color:#fff;padding:12px 24px;border-radius:8px;z-index:2147483647;font-size:15px;font-family:-apple-system,sans-serif;box-shadow:0 4px 24px rgba(0,0,0,0.5);white-space:nowrap;";',
    'd.textContent="已记录: "+seriesTitle+" 第"+episode+"集 ("+progress+"%)";',
    'document.body.appendChild(d);',
    'setTimeout(function(){d.remove();},3000);',
    '})',
    '.catch(function(e){',
    'var d=document.createElement("div");',
    'd.style.cssText="position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:#dc2626;color:#fff;padding:12px 24px;border-radius:8px;z-index:2147483647;font-size:15px;font-family:-apple-system,sans-serif;box-shadow:0 4px 24px rgba(0,0,0,0.5);white-space:nowrap;";',
    'd.textContent="记录失败: "+e.message;',
    'document.body.appendChild(d);',
    'setTimeout(function(){d.remove();},3000);',
    '});',

    '}catch(ex){alert("书签工具出错: "+ex.message);}',
    '})()'
  ].join('');

  return 'javascript:void(' + encodeURIComponent(code) + ')';
}

function updateBookmarkletUI() {
  var bkmCode = document.getElementById('bkmCode');
  var bkmDragLink = document.getElementById('bkmDragLink');
  var bkmWarning = document.getElementById('bkmWarning');

  // Check if Firebase is configured
  var isConfigured = FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.apiKey.indexOf('YOUR_') === -1;

  if (!isConfigured) {
    bkmWarning.style.display = 'flex';
    bkmCode.textContent = '请先在 app.js 中配置 Firebase 信息';
    bkmDragLink.href = '#';
    return;
  }

  bkmWarning.style.display = 'none';

  if (!roomCode) {
    bkmCode.textContent = '请先创建或加入房间';
    bkmDragLink.href = '#';
    return;
  }

  var bookmarkletUrl = generateBookmarklet();
  bkmCode.textContent = bookmarkletUrl;
  bkmDragLink.href = bookmarkletUrl;
}

// ═══════════════════════════════════════════════════════════
// 视图导航
// ═══════════════════════════════════════════════════════════

function showView(viewName) {
  // Hide all views
  var views = document.querySelectorAll('.view');
  for (var i = 0; i < views.length; i++) {
    views[i].style.display = 'none';
  }

  if (viewName === 'room') {
    document.getElementById('viewRoom').style.display = 'flex';
    return;
  }

  if (viewName === 'history') {
    document.getElementById('viewHistory').style.display = 'flex';
    currentView = 'history';
  } else if (viewName === 'bookmarklet') {
    document.getElementById('viewBookmarklet').style.display = 'flex';
    currentView = 'bookmarklet';
    updateBookmarkletUI();
  } else if (viewName === 'settings') {
    document.getElementById('viewSettings').style.display = 'flex';
    currentView = 'settings';
    document.getElementById('settingsRoomCode').textContent = roomCode || '------';
  }

  // Update nav buttons active state across all navs
  var navBtns = document.querySelectorAll('.nav-btn');
  for (var j = 0; j < navBtns.length; j++) {
    var btn = navBtns[j];
    if (btn.dataset.view === currentView) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  }
}

function enterApp() {
  showView('history');
  startListening();
}

// ═══════════════════════════════════════════════════════════
// 剪贴板工具
// ═══════════════════════════════════════════════════════════

function copyToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function() {
      showToast('已复制到剪贴板');
    }).catch(function() {
      fallbackCopy(text);
    });
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  var ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  try {
    document.execCommand('copy');
    showToast('已复制到剪贴板');
  } catch (e) {
    showToast('复制失败，请手动复制', 'error');
  }
  document.body.removeChild(ta);
}

// ═══════════════════════════════════════════════════════════
// 事件绑定
// ═══════════════════════════════════════════════════════════

function initEvents() {
  // --- Room View ---
  document.getElementById('btnCreate').addEventListener('click', createRoom);

  document.getElementById('btnJoin').addEventListener('click', function() {
    var code = document.getElementById('inputJoin').value;
    joinRoom(code);
  });

  document.getElementById('inputJoin').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
      joinRoom(this.value);
    }
  });

  // Auto-uppercase the input
  document.getElementById('inputJoin').addEventListener('input', function() {
    this.value = this.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  });

  // --- History View ---
  document.getElementById('searchInput').addEventListener('input', function(e) {
    searchQuery = e.target.value.trim();
    document.getElementById('btnClearSearch').style.display = searchQuery ? 'block' : 'none';
    filterAndRender();
  });

  document.getElementById('btnClearSearch').addEventListener('click', function() {
    var input = document.getElementById('searchInput');
    input.value = '';
    searchQuery = '';
    document.getElementById('btnClearSearch').style.display = 'none';
    filterAndRender();
    input.focus();
  });

  document.getElementById('btnClear').addEventListener('click', function() {
    clearAllRecords();
  });

  // --- Bottom Navigation ---
  var navBtns = document.querySelectorAll('.nav-btn');
  for (var i = 0; i < navBtns.length; i++) {
    navBtns[i].addEventListener('click', function() {
      var view = this.dataset.view;
      if (view) showView(view);
    });
  }

  // --- Back buttons ---
  document.getElementById('btnBackFromBookmarklet').addEventListener('click', function() {
    showView('history');
  });

  document.getElementById('btnBackFromSettings').addEventListener('click', function() {
    showView('history');
  });

  // --- Bookmarklet View ---
  document.getElementById('btnCopyBookmarklet').addEventListener('click', function() {
    var isConfigured = FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.apiKey.indexOf('YOUR_') === -1;
    if (!isConfigured) {
      showToast('请先配置 Firebase', 'error');
      return;
    }
    if (!roomCode) {
      showToast('请先创建或加入房间', 'error');
      return;
    }
    copyToClipboard(generateBookmarklet());
  });

  // --- Settings View ---
  document.getElementById('btnCopyRoomCode').addEventListener('click', function() {
    if (roomCode) {
      copyToClipboard(roomCode);
    }
  });

  document.getElementById('btnClearAll').addEventListener('click', function() {
    clearAllRecords();
  });

  document.getElementById('btnLeaveRoom').addEventListener('click', function() {
    if (confirm('确定退出房间吗？退出后本地不保留数据。')) {
      leaveRoom();
    }
  });
}

// ═══════════════════════════════════════════════════════════
// 启动
// ═══════════════════════════════════════════════════════════

function init() {
  initEvents();

  if (roomCode) {
    enterApp();
  } else {
    showView('room');
  }
}

// DOM Ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
