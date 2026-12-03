/**
 * 教资小册 · 极简后端（按目录分文件存储）
 * data/<模块目录>/<题目>.json，一题一文件；无需数据库
 * 启动：node server.js（或 npm start），默认 http://127.0.0.1:8765
 */
const fs = require("fs");
const path = require("path");
const express = require("express");

const PORT = Number(process.env.PORT || 8765);
const DATA_DIR = path.join(__dirname, "data");
const LEGACY_FILE = path.join(DATA_DIR, "notes.json");

/* 与 index.html 中 MODULES 的顺序保持一致，用于生成可读的目录名 */
const MODULE_NAMES = [
  "程序控制结构", "算法与算法描述", "数据结构", "数据与大数据", "多媒体数字化",
  "信息系统", "信息安全", "信息社会", "网络技术", "计算机与信息技术基础"
];

const FIELDS = ["focus", "difficulty", "s1", "s2", "s3", "s4", "script"];

fs.mkdirSync(DATA_DIR, { recursive: true });

/* ---------- 路径与文件名 ---------- */
function safeText(s){
  return String(s || "未命名")
    .replace(/[\\/:*?"<>|]/g, "／")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "未命名";
}

function parseKey(key){
  const i = key.indexOf("|");
  const mid = i > 0 ? key.slice(0, i) : "misc";
  return { mid, name: i > 0 ? key.slice(i + 1) : key };
}

function moduleDirName(mid, moduleName){
  const base = mid.replace(/[^a-zA-Z0-9_-]/g, "") || "misc";
  const name = moduleName || MODULE_NAMES[Number((/^m(\d+)$/.exec(base) || [])[1])] || "";
  return name ? `${base}_${safeText(name)}` : base;
}

/* 若该模块已有目录（如迁移生成的），沿用旧目录，避免出现两个同名模块目录 */
function resolveDir(mid, moduleName){
  const target = moduleDirName(mid, moduleName);
  if (fs.existsSync(path.join(DATA_DIR, target))) return target;
  try{
    const hit = fs.readdirSync(DATA_DIR, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name)
      .find(n => n === mid || n.startsWith(mid + "_"));
    if (hit) return hit;
  }catch(e){}
  return target;
}

function fileOf(key, moduleName){
  const { mid, name } = parseKey(key);
  return path.join(DATA_DIR, resolveDir(mid, moduleName), safeText(name) + ".json");
}

function writeJson(file, obj){
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

function saveOne(key, rec, moduleName){
  const { mid, name } = parseKey(key);
  const file = fileOf(key, moduleName);
  writeJson(file, {
    key,
    module: moduleName || MODULE_NAMES[Number((/^m(\d+)/.exec(mid) || [])[1])] || "",
    name,
    updated_at: new Date().toISOString(),
    focus: rec.focus || "", difficulty: rec.difficulty || "",
    s1: rec.s1 || "", s2: rec.s2 || "", s3: rec.s3 || "",
    s4: rec.s4 || "", script: rec.script || ""
  });
  return file;
}

/* ---------- 读取 ---------- */
function loadAll(){
  const notes = {};
  const dirs = fs.readdirSync(DATA_DIR, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^m\d+(_|$)/.test(d.name));

  dirs.forEach(dir => {
    const full = path.join(DATA_DIR, dir.name);
    fs.readdirSync(full)
      .filter(f => f.endsWith(".json") && !f.startsWith("_") && !f.endsWith(".tmp"))
      .forEach(f => {
        try{
          const obj = JSON.parse(fs.readFileSync(path.join(full, f), "utf8"));
          if (!obj || !obj.key) return;
          const rec = {};
          FIELDS.forEach(k => { rec[k] = obj[k] || ""; });
          notes[obj.key] = rec;
        }catch(e){
          console.warn("跳过损坏文件：" + f);
        }
      });
  });
  return notes;
}

/* 旧版单文件 data/notes.json → 按题目拆分，完成后改名留档 */
function migrateLegacy(){
  if (!fs.existsSync(LEGACY_FILE)) return;
  try{
    const old = JSON.parse(fs.readFileSync(LEGACY_FILE, "utf8")) || {};
    let count = 0;
    Object.keys(old).forEach(key => {
      if (!/^m\d+\|/.test(key)) return;
      saveOne(key, old[key] || {}, "");
      count++;
    });
    fs.renameSync(LEGACY_FILE, LEGACY_FILE + ".migrated");
    console.log(`✔ 已迁移旧数据 ${count} 条到按题目拆分的文件`);
  }catch(e){
    console.warn("旧数据迁移失败：" + e.message);
  }
}
migrateLegacy();

const app = express();
app.use(express.json({ limit: "4mb" }));

/* 全部逐字稿：{ "m0|选择结构": { s1, s2, s3, s4, script } } */
app.get("/api/notes", (req, res) => {
  res.json(loadAll());
});

/* 单条保存：friendly 的 module 字段仅用于生成目录名，不参与内容 */
app.post("/api/notes/:key", (req, res) => {
  const key = decodeURIComponent(req.params.key);
  const body = req.body || {};
  try{
    const file = saveOne(key, body, body.module || "");
    res.json({ ok: true, key, file: path.relative(__dirname, file) });
  }catch(e){
    res.status(500).json({ ok: false, message: e.message });
  }
});

/* 批量保存（首次上传本地草稿时用） */
app.post("/api/notes", (req, res) => {
  const payload = req.body || {};
  const map = payload.notes && typeof payload.notes === "object" ? payload.notes : payload;
  const modules = payload.modules || {};
  const keys = Object.keys(map).filter(k => k !== "modules");
  try{
    keys.forEach(k => saveOne(k, map[k] || {}, modules[parseKey(k).mid] || ""));
    res.json({ ok: true, saved: keys.length });
  }catch(e){
    res.status(500).json({ ok: false, message: e.message });
  }
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    storage: "json-per-topic",
    dir: DATA_DIR,
    topics: Object.keys(loadAll()).length
  });
});

/* 禁止通过 HTTP 直接下载 data 下的文件 */
app.use("/data", (req, res) => res.status(404).end());
app.use(express.static(__dirname, { extensions: ["html"] }));

app.listen(PORT, "0.0.0.0", () => {
  const count = Object.keys(loadAll()).length;
  const nets = require("os").networkInterfaces();
  const lan = Object.values(nets).flat().find(n => n && n.family === "IPv4" && !n.internal);
  console.log(`\n教资小册已启动： http://127.0.0.1:${PORT}`);
  if (lan) console.log(`局域网访问（手机同 Wi-Fi）： http://${lan.address}:${PORT}`);
  console.log(`数据目录：${DATA_DIR}（当前 ${count} 个题目文件）\n`);
});
