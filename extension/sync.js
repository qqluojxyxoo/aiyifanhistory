/**
 * FirebaseSync - Firestore REST API 同步助手
 *
 * 使用 Firestore REST API 进行增删改查，无需引入 Firebase SDK。
 * 文档路径: rooms/{roomCode}/records/{seriesId}_{episodeId}
 */
'use strict';

class FirebaseSync {
  /**
   * @param {string} projectId - Firebase 项目 ID
   * @param {string} apiKey    - Firebase Web API Key
   */
  constructor(projectId, apiKey) {
    this.projectId = projectId;
    this.apiKey = apiKey;
    this.baseUrl = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
  }

  // ─── 字段转换 ──────────────────────────────────────────────

  /**
   * 将普通 JS 对象转为 Firestore 字段格式
   * @param {Object} obj - 普通 JS 对象
   * @returns {Object} Firestore fields 对象
   */
  toFirestoreDoc(obj) {
    const fields = {};
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'string') {
        fields[key] = { stringValue: value };
      } else if (typeof value === 'number') {
        // 判断整数还是浮点
        if (Number.isInteger(value)) {
          fields[key] = { integerValue: String(value) };
        } else {
          fields[key] = { doubleValue: value };
        }
      } else if (typeof value === 'boolean') {
        fields[key] = { booleanValue: value };
      } else if (value === null || value === undefined) {
        fields[key] = { nullValue: null };
      } else {
        // 其他类型统一转为字符串
        fields[key] = { stringValue: String(value) };
      }
    }
    return fields;
  }

  /**
   * 将 Firestore 文档字段转回普通 JS 对象
   * @param {Object} doc - Firestore 文档（含 fields 字段）
   * @returns {Object} 普通 JS 对象
   */
  fromFirestoreDoc(doc) {
    if (!doc || !doc.fields) return {};
    const obj = {};
    for (const [key, valueObj] of Object.entries(doc.fields)) {
      if ('stringValue' in valueObj) {
        obj[key] = valueObj.stringValue;
      } else if ('integerValue' in valueObj) {
        obj[key] = parseInt(valueObj.integerValue, 10);
      } else if ('doubleValue' in valueObj) {
        obj[key] = valueObj.doubleValue;
      } else if ('booleanValue' in valueObj) {
        obj[key] = valueObj.booleanValue;
      } else if ('nullValue' in valueObj) {
        obj[key] = null;
      } else if ('timestampValue' in valueObj) {
        obj[key] = new Date(valueObj.timestampValue).getTime();
      } else {
        obj[key] = null;
      }
    }
    return obj;
  }

  // ─── CRUD 操作 ─────────────────────────────────────────────

  /**
   * 创建或更新一条观看记录（PATCH upsert）
   * @param {string} roomCode - 房间码
   * @param {Object} record   - 观看记录对象
   */
  async upsert(roomCode, record) {
    const docId = `${record.seriesId}_${record.episodeId}`;
    const url = `${this.baseUrl}/rooms/${roomCode}/records/${docId}?key=${this.apiKey}`;
    const body = {
      fields: this.toFirestoreDoc(record),
    };

    try {
      const resp = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        console.error('[FirebaseSync] upsert 失败:', resp.status, errText);
        return null;
      }

      const data = await resp.json();
      return this.fromFirestoreDoc(data);
    } catch (err) {
      console.error('[FirebaseSync] upsert 网络错误:', err);
      return null;
    }
  }

  /**
   * 获取房间内所有观看记录
   * @param {string} roomCode - 房间码
   * @returns {Array} 记录数组
   */
  async listRecords(roomCode) {
    const url = `${this.baseUrl}/rooms/${roomCode}/records?pageSize=500&key=${this.apiKey}`;

    try {
      const resp = await fetch(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!resp.ok) {
        const errText = await resp.text();
        console.error('[FirebaseSync] listRecords 失败:', resp.status, errText);
        return [];
      }

      const data = await resp.json();
      if (!data.documents) return [];

      return data.documents.map((doc) => this.fromFirestoreDoc(doc));
    } catch (err) {
      console.error('[FirebaseSync] listRecords 网络错误:', err);
      return [];
    }
  }

  /**
   * 删除一条观看记录
   * @param {string} roomCode  - 房间码
   * @param {string} seriesId  - 剧集 ID
   * @param {string} episodeId - 集数 ID
   */
  async deleteRecord(roomCode, seriesId, episodeId) {
    const docId = `${seriesId}_${episodeId}`;
    const url = `${this.baseUrl}/rooms/${roomCode}/records/${docId}?key=${this.apiKey}`;

    try {
      const resp = await fetch(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!resp.ok) {
        const errText = await resp.text();
        console.error('[FirebaseSync] deleteRecord 失败:', resp.status, errText);
        return false;
      }

      return true;
    } catch (err) {
      console.error('[FirebaseSync] deleteRecord 网络错误:', err);
      return false;
    }
  }

  /**
   * 删除房间内所有观看记录
   * @param {string} roomCode - 房间码
   */
  async deleteAllRecords(roomCode) {
    try {
      // 先获取所有记录
      const url = `${this.baseUrl}/rooms/${roomCode}/records?pageSize=500&key=${this.apiKey}`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!resp.ok) {
        console.error('[FirebaseSync] deleteAllRecords - 获取列表失败');
        return false;
      }

      const data = await resp.json();
      if (!data.documents || data.documents.length === 0) return true;

      // 逐个删除
      const deletePromises = data.documents.map((doc) => {
        // doc.name 格式: projects/.../documents/rooms/{roomCode}/records/{docId}
        const deleteUrl = `https://firestore.googleapis.com/v1/${doc.name}?key=${this.apiKey}`;
        return fetch(deleteUrl, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
        });
      });

      await Promise.all(deletePromises);
      console.log(`[FirebaseSync] 已删除 ${data.documents.length} 条云端记录`);
      return true;
    } catch (err) {
      console.error('[FirebaseSync] deleteAllRecords 网络错误:', err);
      return false;
    }
  }
}
