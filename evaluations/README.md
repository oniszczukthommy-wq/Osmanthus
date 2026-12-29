# 验证清单

[从零安装](../docs/REPRODUCE.md)　/　[当前 CI 记录](https://github.com/oniszczukthommy-wq/Osmanthus/actions/workflows/windows.yml)　/　[样曲操作](../docs/SHOWCASE.md)

在仓库根目录执行。Python 命令使用已安装对应依赖的解释器。所有示例都不需要付费密钥。测试使用独立的干净副本，可避免个人工程和现有配置影响结果。

| 范围 | 命令 | 核对什么 |
| --- | --- | --- |
| 展示材料 | `python evaluations/check_public.py` | 相对链接、源码入口、展示素材清单、试听起点与 MP3 音轨 |
| 本地工作台 | `python tests/test_portable_startup.py` | 空白启动、静态资源、样曲、临时工程、混音导出、字幕、重启恢复与停止 |
| 工作区隔离 | `python services/music/test_workbench_root.py` | 默认数据根、复制安装、自定义作品库、引擎位置与子进程传递 |
| 演唱谱任务 | `python music-workbench/validation/vocal-score-20261024/test_score_jobs.py` | 用临时生成的歌曲检查重复提交、任务恢复与谱面文件校验 |
| 音乐、分析和审片 | `python -m unittest discover -s services/music -p "test_*.py"` | 先装 [requirements-test.txt](../music-workbench/requirements-test.txt)，校验生成、工程、测量、节拍与审片 |
| 音乐前端 | `node --test apps/music-studio/test*.mjs tests/*.test.mjs services/music/visualizer/test*.mjs` | 播放器、对听、歌词特效、镜头范围与撤销 |
| MV 画布 | 在 `mv-studio` 中执行 `node --test --test-concurrency=1 test/*.test.mjs` | 模拟供应商、预算、冲突、恢复、本地媒体编码 |
| 转谱 | 在 `services/transcription` 中执行 `python -m unittest test_staff_pipeline test_staff_harmonics test_staff_engrave` | 使用[转谱环境](../docs/staff.md)，核对音高、节拍与导出 |
| 共享网关 | `node --test music-workbench/tools/test_osmanthus_share_gateway.mjs` | 临时网关的访问控制和流式代理 |

## 用一个例子检查时间与编辑范围

1. 在[在线试听室](https://oniszczukthommy-wq.github.io/Osmanthus/)和本地 `examples/index.html` 分别播放 A，拖到 4 秒左右，切换 B。B 的文件时间应比共同进度多约 0.72 秒。打开循环，拖至结尾，核对 B 从 0.72 秒重新播放。进入「创作过程」后声音应停止，两张截图均可放大。
2. 启动工作台，打开[节拍 MV](http://127.0.0.1:8603/visualizer/beat-mv.html)，导入[公开样曲](../apps/music-studio/assets/style-previews/chinese-pop.mp3)，选「高能片段」与「律动」。记下第 2、3、4 镜的时间。选择第 3 镜试改，先取消一次，核对原画面不变。
3. 重新打开导演组，应用「仅这镜」。核对其他镜头和切点，撤销后再导出。素材不同、浏览器显示比例不同，像素可以不同。
4. 人工复核导出视频是否有声音、画面及预期修改。FFprobe 只能确认轨道、时长和编码，不能判定音乐质量。

测试结果请分别记录通过、失败和跳过。缺少本地样本或可选模型时的跳过，不计为通过。自动测试不代表云端生成质量、歌词理解或视频审片准确率。
