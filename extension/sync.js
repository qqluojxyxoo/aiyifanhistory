/**
 * SupabaseSync - Supabase REST API 同步助手
 *
 * 使用 Supabase PostgREST API 进行增删改查，无需引入 SDK。
 * 表名: records
 * 主键: id (格式: {seriesId}_{episodeId})
 * 筛选: room_code 字段
 */
'use strict';

class SupabaseSync {
  /**
   * @param {string} url     - Supabase 项目 URL (如 https://xxxx.supabase.co)
   * @param {string} anonKey - Supabase 公开 anon key
   */
  constructor(url, anonKey) {
    this.restUrl = `${url}/rest/v1`;
    this.anonKey = anonKey;
  }

  /** 通用请求头 */
  _headers(extra = {}) {
    return {
      'apikey': this.anonKey,
      'Authorization': `Bearer ${this.anonKey}`,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  /** 将 camelCase 记录转为 snake_case 行 */
  _toRow(roomCode, record) {
    return {
      id: `${record.seriesId}_${record.episodeId}`,
      room_code: roomCode,
      series_id: record.seriesId,
      episode_id: record.episodeId,
      series_title: record.seriesTitle || '',
      episode: record.episode || '',
      thumbnail: record.thumbnail || '',
      url: record.url || '',
      current_time: record.currentTime || 0,
      duration: record.duration || 0,
      progress: record.progress || 0,
      last_watched: record.lastWatched || Date.now(),
      device: record.device || 'Chrome 扩展',
    };
  }

  /** 将 snake_case 行转为 camelCase 记录 */
  _fromRow(row) {
    return {
      seriesId:    row.series_id,
      episodeId:   row.episode_id,
      seriesTitle: row.series_title,
      episode:     row.episode,
      thumbnail:   row.thumbnail,
      url:         row.url,
      currentTime: Number(row.current_time) || 0,
      duration:    Number(row.duration) || 0,
      progress:    Number(row.progress) || 0,
      lastWatched: Number(row.last_watched) || 0,
      device:      row.device || '',
    };
  }

  // ─── CRUD 操作 ─────────────────────────────────────────────

  /** 创建或更新一条观看记录（upsert） */
  async upsert(roomCode, record) {
    const row = this._toRow(roomCode, record);
    try {
      const resp = await fetch(`${this.restUrl}/records`, {
        method: 'POST',
        headers: this._headers({
          'Prefer': 'resolution=merge-duplicates,return=minimal',
        }),
        body: JSON.stringify(row),
      });
      if (!resp.ok) {
        console.error('[SupabaseSync] upsert 失败:', resp.status, await resp.text());
        return null;
      }
      return row;
    } catch (err) {
      console.error('[SupabaseSync] upsert 网络错误:', err);
      return null;
    }
  }

  /** 获取房间内所有观看记录 */
  async listRecords(roomCode) {
    try {
      const resp = await fetch(
        `${this.restUrl}/records?room_code=eq.${encodeURIComponent(roomCode)}&order=last_watched.desc&limit=500`,
        { headers: this._headers() }
      );
      if (!resp.ok) {
        console.error('[SupabaseSync] listRecords 失败:', resp.status);
        return [];
      }
      const rows = await resp.json();
      return rows.map(r => this._fromRow(r));
    } catch (err) {
      console.error('[SupabaseSync] listRecords 网络错误:', err);
      return [];
    }
  }

  /** 删除一条观看记录 */
  async deleteRecord(roomCode, seriesId, episodeId) {
    const id = `${seriesId}_${episodeId}`;
    try {
      const resp = await fetch(
        `${this.restUrl}/records?id=eq.${encodeURIComponent(id)}&room_code=eq.${encodeURIComponent(roomCode)}`,
        { method: 'DELETE', headers: this._headers() }
      );
      if (!resp.ok) {
        console.error('[SupabaseSync] deleteRecord 失败:', resp.status);
        return false;
      }
      return true;
    } catch (err) {
      console.error('[SupabaseSync] deleteRecord 网络错误:', err);
      return false;
    }
  }

  /** 删除房间内所有观看记录 */
  async deleteAllRecords(roomCode) {
    try {
      const resp = await fetch(
        `${this.restUrl}/records?room_code=eq.${encodeURIComponent(roomCode)}`,
        { method: 'DELETE', headers: this._headers() }
      );
      if (!resp.ok) {
        console.error('[SupabaseSync] deleteAllRecords 失败:', resp.status);
        return false;
      }
      return true;
    } catch (err) {
      console.error('[SupabaseSync] deleteAllRecords 网络错误:', err);
      return false;
    }
  }
}
