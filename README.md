# Loom 内容工作台

多 Agent 种草内容平台。可以维护产品、采集作品和热点、从参考内容创建工作流，并跟踪创作进度。

## 本地启动

### Docker 开发环境

在项目根目录运行：

```powershell
docker compose up -d --build
docker compose ps
```

工作台：`http://localhost:5173`；API 文档：`http://localhost:8000/docs`；MinIO 管理台：`http://localhost:19001`（开发账号 `loom_dev`，密码 `loom_dev_password`）。PostgreSQL、Redis、MinIO API 分别仅绑定本机端口 `15432`、`16379`、`19000`，避免与其他项目冲突。容器内部仍使用标准端口。数据保存在 Docker 命名卷中，停止容器不会清空数据。

```powershell
docker compose logs -f api
docker compose down
```

开发容器使用源码挂载。采集器代码更新后用 `docker compose restart collector` 重新加载。Compose 中的固定口令只供本机开发。`docker compose down -v` 会删除开发数据卷，请仅在明确需要重置数据时使用。

首次启动后，在终端创建管理员（交互输入密码，不会写入配置文件）：

```powershell
docker compose exec api python -m app.cli create-admin --username admin
```

随后打开工作台登录，在“成员与授权”中创建产品分组、成员账号并授权。已登录用户可在右上角修改密码，修改后需重新登录。现有未分组的历史产品仅管理员可见；新产品必须选择分组。若不使用 Docker，可在 `backend` 目录运行 `.venv\Scripts\python -m app.cli create-admin --username admin`。

### 不使用 Docker

后端（Python 3.12）：

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
Copy-Item .env.example .env
.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

前端（Node 22）：

```powershell
cd frontend
npm install
npm run dev
```

浏览器打开 `http://localhost:5173`。API 文档位于 `http://localhost:8000/docs`。

本地默认使用 SQLite 以便快速启动；设置 `DATABASE_URL` 后可切换 PostgreSQL。当前已加入开发阶段的账号登录与产品分组授权，服务仍限制为 `development` 环境，不适合直接部署给团队使用。

## 当前范围

账号与产品授权、产品维护与图片、聊天式素材入口、模型/预算/Prompt/Skill/MCP配置、混合推荐、后台文章/剧本/分镜候选、局部编辑、人工配图、按需文本审核、内容库及下载已加入开发实现。

Agent 后台使用 LangGraph、Celery 和 Redis，运行状态、outbox 与内容版本保存在 PostgreSQL。无密钥、无预算或未发布配置时不会调用模型。

管理员在「采集来源」选择「IT 之家日榜」或「澎湃新闻热榜」，立即采集或开启定时执行。系统自动筛选近 72 小时发布、有正文和配图的上榜文章，排除视频，无需指定关键词或账号。「热点信息大厅」默认展示近期热门，另有历史图文和授权笔记导入。详见[作品采集与导入](docs/数据采集第一版.md)。

管理员和创作者可在「热点信息大厅 → 图文详情 → AI 分析」查看已有报告，或选择本地选题模板。只有确认授权和计费后才会把标题与正文提交给已发布的热点分析主模型。选择「用此选题创作」将写作方向和原文分开保存。详见[热点分析与选题](docs/数据采集第一版.md#热点分析与选题)。

运行全局检查：`powershell -File scripts/check.ps1`。后端依赖锁定于`backend/requirements.lock`，前端使用`package-lock.json`。模型自动测试使用受控响应，真实供应商尚待管理员配置后联调。

仍未整体验收：自动美工生图、图像/视频理解、完整Agent工具执行、更多来源与两周覆盖验证、推荐质量校准、保留期清理和生产安全加固。详见[开发进度与验收记录](docs/开发进度与验收记录.md)。

项目文档入口：[docs/README.md](docs/README.md)。其中包含[产品需求文档](docs/产品方案-多Agent热点内容创作平台.md)、[前后端技术方案](docs/技术方案-Python-React多Agent内容平台.md)和[项目架构与目录约定](docs/项目架构与目录约定.md)。
