# Loom 内容工作台

面向微信公众号的新闻与家庭议题编辑工作台。从热点或授权素材选题，核对原文、独立撰稿、编辑审稿，再由管理员存入微信草稿箱。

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

随后打开工作台登录，在“成员与授权”中创建创作者账号。公众号写稿不需要产品分组。使用产品库时再创建分组并授权。已登录用户可在右上角修改密码，修改后需重新登录。现有未分组的历史产品仅管理员可见；新产品必须选择分组。若不使用 Docker，可在 `backend` 目录运行 `.venv\Scripts\python -m app.cli create-admin --username admin`。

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

## 公众号文章

首次使用 AI 写稿时，在「Agent 配置」添加文本模型及价格，设置每日预算，进入「Agent 管理 → 文章创作」保存并发布。热点分析和内容审核可分别启用。旧版提示词不会自动覆盖。若原配置要求商业植入或三篇候选，请先备份自定义要求，点击「恢复内置提示词」，合并团队要求后保存并发布。升级时在任务空闲时重启 API 和 worker。

[创作小镇](http://localhost:5173/entry)以海边小镇全景展示公众号写稿流程。点击建筑、店员或下方的对话气泡，可在角色弹窗里查看工位和编辑稿件。关闭弹窗会保留当前页面上的输入。素材确认后，送件员把包裹送到写作工坊，初稿生成或手动保存后送到审稿书屋，确认定稿后送至稿件邮局。可拖动旋转视角，用加减按钮缩放，点击准星复位。暂停动画时包裹直接到站。浏览器不支持 WebGL 2 时自动使用工位导航。

1. 在[公众号写稿](http://localhost:5173/entry)填入事件名称、参考标题和有权使用的原文或事实记录。链接仅记录来源。敏感信息请在提交前匿名化。也可从热点信息大厅打开图文，点「开始创作」或在「AI 分析」中选择选题，核对正文并确认权限。
2. 点击「生成公众号初稿」。默认按事实改写，可手动调整题材和角度，或用「结构仿写」借鉴行文节奏。新闻以已知进展、时间线、来源和读者影响为主。家庭争议梳理分歧与责任边界，注明单方说法，避免虚构和暴露身份。确认后调用已发布的文章创作主模型一次，按现有预算计费，跳过选品。
3. 在编辑台对照原文核对初稿，可编辑段落、上传自己的配图或按需做 AI 审核。审核会将已确认的参考正文与稿件交给模型比对，检查标题和段落，不联网查证。修改文字后先保存新版本，再上传配图。点击「定稿送往邮局」并确认后，点「公众号预览与存稿」，或从[稿件库](http://localhost:5173/contents)打开已保存文章。预览会提示原文未出现的数字、相同标题、整段重合（至少 24 字）或连续重合片段（至少 32 字）。比对忽略空白，无法判定原创性或代替核查授权。
4. 未接入微信时可复制正文到公众平台，另填标题并插入图片。已接入时由管理员核对目标账号、摘要和图文，上传封面或选用正文配图，按需附加来源链接，确认后存入微信草稿箱。最终预览、声明和发布由编辑在[微信公众平台](https://mp.weixin.qq.com/)完成。

### 接入一个公众号

管理员打开[稿件库](http://localhost:5173/contents)右上角的「公众号设置」，填写显示名、AppID 和 AppSecret，点击「验证并保存」。验证只向微信请求访问凭据，不上传文章。请另外核对公众号的素材与草稿接口权限、服务器出口 IP 白名单。每个团队连接一个公众号，更换 AppID 需要重填密钥，验证失败会保留原配置。断开连接会删除工作台保存的凭据，微信后台的素材和草稿会保留。

AppSecret 复用模型连接的加密存储，密钥文件默认为 `backend/.secrets/model.key`，或由 `LOOM_MODEL_KEY_FILE` 指定。请与数据库分开保管备份，不要把密钥放入提示词或版本库。已有工作台升级代码时请在创作任务空闲时重启 `worker`。

接入使用[稳定版接口凭据](https://developers.weixin.qq.com/doc/offiaccount/Basic_Information/getStableAccessToken.html)、[永久素材及正文图片](https://developers.weixin.qq.com/doc/offiaccount/Asset_Management/Adding_Permanent_Assets.html)和[新建草稿](https://developers.weixin.qq.com/doc/offiaccount/Draft_Box/Add_draft.html)。封面写入微信永久素材库，之后草稿创建失败也可能保留。工作台不会自动群发。

按公众号和文章版本记录提交结果。明确失败后可修正并重试。提交中断或微信未返回明确结果时，同版本会锁定，请先核对草稿箱和素材库。确认未创建时可修订文章另存新版本再提交。存稿后的微信端修改及发布状态不回写工作台。

## 当前范围

产品库移至「配置」，旧的推荐、编剧、分镜可在「Agent 配置 → 选品与视频」维护。新建页右上角可切换到其他创作类型。公众号路径不调用这些 Agent。

Agent 后台使用 LangGraph、Celery 和 Redis，运行状态、outbox 与内容版本保存在 PostgreSQL。无密钥、无预算或未发布配置时不会调用模型。

管理员在「采集来源」点「启用缺失栏目」，即可定时采集中国妇女网、中新网、中工网和光明网的文章。也可单独添加栏目、调整频率或立即采集。已配置的来源保留原开关。IT 之家和澎湃热榜仍只收近 72 小时有配图的上榜文章。

在[热点信息大厅](http://localhost:5173/hotspots)按题材、来源及关键词选文章。点「改写」或「仿写」，核对原文、题材和角度，确认素材使用权限及模型费用后直接生成一篇公众号稿，跳过选品。详见[作品采集与导入](docs/数据采集第一版.md)。

管理员和创作者可在「热点信息大厅 → 图文详情 → AI 分析」查看已有报告，或选择本地选题模板。只有确认授权和计费后才会把标题与正文提交给已发布的热点分析主模型。选择「用此选题创作」将写作方向和原文分开保存。详见[热点分析与选题](docs/数据采集第一版.md#热点分析与选题)。

运行全局检查：`powershell -File scripts/check.ps1`。后端依赖锁定于`backend/requirements.lock`，前端使用`package-lock.json`。模型自动测试使用受控响应，真实供应商尚待管理员配置后联调。

仍未整体验收：自动美工生图、图像/视频理解、完整Agent工具执行、更多来源与两周覆盖验证、推荐质量校准、保留期清理和生产安全加固。详见[开发进度与验收记录](docs/开发进度与验收记录.md)。

项目文档入口：[docs/README.md](docs/README.md)。其中包含[产品需求文档](docs/产品方案-多Agent热点内容创作平台.md)、[前后端技术方案](docs/技术方案-Python-React多Agent内容平台.md)和[项目架构与目录约定](docs/项目架构与目录约定.md)。
