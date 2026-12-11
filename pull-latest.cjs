const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const root = __dirname;

function findGit() {
  const candidates = [];
  if (process.env.GIT_EXE) candidates.push(process.env.GIT_EXE);
  const located = spawnSync("where.exe", ["git"], { encoding: "utf8", windowsHide: true });
  if (!located.error && located.status === 0)
    candidates.push(...located.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
  if (process.env.USERPROFILE) {
    candidates.push(path.join(process.env.USERPROFILE, ".cache/codex-runtimes/codex-primary-runtime/dependencies/native/git/cmd/git.exe"));
    candidates.push(path.join(process.env.USERPROFILE, "scoop/apps/git/current/cmd/git.exe"));
  }
  candidates.push("C:/Program Files/Git/cmd/git.exe", "C:/Program Files (x86)/Git/cmd/git.exe");
  return candidates.find(candidate => fs.existsSync(candidate));
}
const git = findGit();
if (!git) throw new Error("找不到 Git。请安装 Git，或将 git.exe 加入 PATH。也可设置 GIT_EXE 指向 git.exe。");
function run(args, options = {}) {
  const result = spawnSync(git, args, { cwd: root, encoding: "utf8", windowsHide: true, ...options });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  return result.status ?? 1;
}
if (run(["rev-parse", "--is-inside-work-tree"], { stdio: ["ignore", "pipe", "pipe"] }) !== 0)
  throw new Error("当前目录不是 Git 仓库。");
if (run(["diff", "--quiet", "--diff-filter=U"]) !== 0)
  throw new Error("仓库已有未解决冲突，请先解决后再拉取。");

const foodPath = path.join(root, "data/foods.json");
const localFoods = JSON.parse(fs.readFileSync(foodPath, "utf8"));
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "qingpan-pull-"));
const backupPath = path.join(backupDir, "foods.json");
fs.copyFileSync(foodPath, backupPath);
let stashed = false;
try {
  const stash = spawnSync(git, ["stash", "push", "--include-untracked", "-m", "pull-latest automatic backup"], { cwd: root, encoding: "utf8", windowsHide: true });
  if (stash.error) throw stash.error;
  if (stash.status !== 0) throw new Error(stash.stderr || "无法安全备份本地修改。");
  stashed = /Saved working directory|No local changes to save/i.test(stash.stdout + stash.stderr);
  process.stdout.write(stash.stdout || stash.stderr);

  if (run(["pull", "--ff-only", "origin", "main"]) !== 0)
    throw new Error("拉取失败；本地改动仍保存在 Git stash 中。");

  let applyFailed = false;
  if (stashed) {
    const apply = spawnSync(git, ["stash", "apply", "--index"], { cwd: root, encoding: "utf8", windowsHide: true });
    if (apply.stdout) process.stdout.write(apply.stdout);
    if (apply.stderr) process.stderr.write(apply.stderr);
    if (apply.error) throw apply.error;
    applyFailed = apply.status !== 0;
  }

  // Always merge from the newly pulled catalog, then overlay local records by stable ID.
  const current = JSON.parse(spawnSync(git, ["show", "HEAD:data/foods.json"], { cwd: root, encoding: "utf8", windowsHide: true }).stdout);
  const byId = new Map(current.foods.map(food => [food.id, food]));
  for (const food of localFoods.foods) byId.set(food.id, food);
  current.foods = [...byId.values()];
  fs.writeFileSync(foodPath, JSON.stringify(current, null, 2) + "\n", "utf8");

  const unresolved = spawnSync(git, ["diff", "--name-only", "--diff-filter=U"], { cwd: root, encoding: "utf8", windowsHide: true });
  const conflicted = unresolved.stdout.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
  if (conflicted.includes("data/foods.json")) run(["add", "--", "data/foods.json"]);
  if (conflicted.includes("data/foods.js")) run(["add", "--", "data/foods.js"]);
  if (applyFailed && conflicted.some(name => name !== "data/foods.json" && name !== "data/foods.js"))
    process.stdout.write("注意：其他本地文件存在合并冲突，请运行 git status 检查；原始备份仍在 Git stash 中。\n");

  const build = spawnSync(process.execPath, ["build.cjs"], { cwd: root, stdio: "inherit", windowsHide: true });
  if (build.error) throw build.error;
  if (build.status !== 0) throw new Error("拉取完成，但构建失败；本地数据文件仍已保留。");
  run(["log", "-1", "--oneline"]);
  process.stdout.write("更新完成。本地食物与其他修改已保留；未上传任何内容。\n");
} finally {
  fs.rmSync(backupDir, { recursive: true, force: true });
}
