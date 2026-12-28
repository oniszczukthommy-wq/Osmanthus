# 工程导览

[项目展示](SHOWCASE.md)　/　[角色分工](../agents/README.md)　/　[升级与兼容](MIGRATION.md)　/　[如何验证](../evaluations/README.md)

## 从一条请求读起

```mermaid
flowchart TD
    UI["音乐前端 · apps/music-studio"] --> M["音乐服务 · Python · 8603"]
    Roles["音乐角色 · agents/music"] <--> UI
    M --> Local["本地工程 / 版本 / 任务"]
    M --> Score["转谱子进程 · services/transcription"]
    M --> Beat["节拍与审片 · services/music/visualizer"]
    M -->|/mv/| MV["MV 画布 · Node.js · 8792"]
    M --> VS["视频配乐 · Python · 8626"]
    M -. 用户确认 .-> MusicAPI["百炼或音潮"]
    Beat -. 可选 .-> ReviewAPI["多模态审片"]
    MV -. 可选 .-> FilmAPI["分镜 / 图像 / 视频服务"]
```

端口为本机默认值。[启动器](../music-workbench/tools/osmanthus_web.py) 统一解析解释器、环境变量、端口和服务状态。MV 画布也可以[独立运行](../mv-studio/README.md)。节拍 MV 属于音乐服务，浏览器在本机绘制画面，和云端视频生成分开。

| 从这里开始 | 接着读 | 关注的问题 |
| --- | --- | --- |
| [首页](../apps/music-studio/studio.html) · [表单](../apps/music-studio/aec.js) | [四个角色](../agents/music/aec-ensemble.js) · [共享听评](../mv-studio/public/guihua-assistant.js) | 草稿、试听和正式修改如何分离 |
| [HTTP 路由](../services/music/server.py) | [服务选择](../services/music/music_providers.py) · [百炼](../services/music/happyshrimp.py) · [音潮适配](../music-workbench/validation/yinchao-streaming-20261024/server.py) | 不同模型的参数与能力边界 |
| [双版本](../services/music/generation_pairs.py) | [任务恢复](../services/music/workflow.py) · [调用计数](../services/music/paid_usage.py) | 重启后怎样避免重复提交 |
| [工程状态](../services/music/project.py) | [预览缓存](../services/music/preview_cache.py) · [写入失败回滚](PROJECT_STORAGE.md) | 编辑、撤销和导出使用哪个版本 |
| [转谱任务](../services/music/staff_jobs.py) | [分析与制谱](../services/transcription/staff_pipeline.py) · [节奏后处理](../services/transcription/staff_rhythm.py) | 如何隔离模型环境，何时可复用分析结果 |
| [音频分析](../services/music/visualizer/beatmap.py) | [切镜](../services/music/visualizer/web/beat-plan.js) · [本地导演组](../services/music/visualizer/web/beat-crew.js) | 谁负责音乐时间，谁能改镜头 |
| [MV 服务](../mv-studio/server.mjs) | [导演组](../mv-studio/mv-crew.mjs) · [画布冲突处理](CANVAS_SAVING.md) | 如何保留锁镜，处理多个页面同时保存 |
| [配乐服务](../video-score/server.py) | [音乐工作台内的混音](../services/music/soundtrack.py) | 视频配乐与已有歌曲混音的入口 |

## 代码、资源和用户数据

- **只读资源**　界面与内置曲风样例在 [apps/music-studio](../apps/music-studio)，和弦数据在 [services/music/resources](../services/music/resources)。对外的静态资源 URL 保持不变。试听室按[固定文件清单](../services/music/example_assets.py)提供。
- **运行数据**　[studio_paths.py](../services/music/studio_paths.py) 区分安装目录与作品目录。`MUSIC_WORKBENCH_ROOT` 可换作品库，不能改变页面脚本或转谱子进程的来源。沿用旧工程位置，详见[升级说明](MIGRATION.md)。
- **依赖**　[music-workbench](../music-workbench) 保存启动工具、Python 依赖和兼容的可选引擎。旧验证录音、用户项目、权重和运行环境不随源码发布。[第三方组件](../THIRD_PARTY_NOTICES.md)与[公开样曲](../apps/music-studio/assets/style-previews/CREDITS.md)分别署名。
- **测试**　模块旁的 `test_*.py` 和 `test*.mjs` 负责局部回归。[tests](../tests) 验证跨进程启动、媒体交付和界面集成。[evaluations](../evaluations) 核对对外展示的文件和可复现性。
