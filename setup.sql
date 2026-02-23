-- ═══════════════════════════════════════════════════════════
-- 爱壹帆观看历史 - Supabase 数据表初始化
-- 在 Supabase Dashboard → SQL Editor 中运行此脚本
-- ═══════════════════════════════════════════════════════════

-- 1. 创建 records 表
CREATE TABLE IF NOT EXISTS records (
  id            TEXT PRIMARY KEY,       -- 格式: {seriesId}_{episodeId}
  room_code     TEXT NOT NULL,          -- 房间码 (6位)
  series_id     TEXT NOT NULL,
  episode_id    TEXT NOT NULL,
  series_title  TEXT DEFAULT '',
  episode       TEXT DEFAULT '',
  thumbnail     TEXT DEFAULT '',
  url           TEXT DEFAULT '',
  "current_time" INTEGER DEFAULT 0,     -- 当前播放秒数 (需加引号, PostgreSQL 保留字)
  duration      INTEGER DEFAULT 0,      -- 总时长秒数
  progress      INTEGER DEFAULT 0,      -- 进度百分比 0-100
  last_watched  BIGINT DEFAULT 0,       -- 最后观看时间 (毫秒时间戳)
  device        TEXT DEFAULT '',        -- 来源设备
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- 2. 创建索引（加速按房间查询）
CREATE INDEX IF NOT EXISTS idx_records_room_code ON records(room_code);
CREATE INDEX IF NOT EXISTS idx_records_last_watched ON records(last_watched DESC);

-- 3. 启用 Row Level Security（必须开启才能通过 API 访问）
ALTER TABLE records ENABLE ROW LEVEL SECURITY;

-- 4. 创建访问策略：允许所有人读写（个人/家庭项目，房间码本身就是"密码"）
CREATE POLICY "Allow all operations" ON records
  FOR ALL
  USING (true)
  WITH CHECK (true);

-- 5. 启用 Realtime（让网页端能实时收到更新）
ALTER PUBLICATION supabase_realtime ADD TABLE records;
