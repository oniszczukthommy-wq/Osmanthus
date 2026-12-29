# 创作角色怎样协作

[操作说明](../docs/ASSISTANTS.md)　/　[导演组与审片](../mv-studio/GUIDED-MV.md)　/　[工程导览](../docs/ARCHITECTURE.md)

## 音乐工作台

[首页角色](music/aec-ensemble.js)与[共享面板](../mv-studio/public/guihua-assistant.js)交接作品编号、版本、片段范围、备注和修改方案。对草稿的改动先预览，写入时检查来源状态。当前音乐侧四个角色尚未全部接入独立推理模型。

| 角色 | 现在能做什么 | 哪一步留给创作者 |
| --- | --- | --- |
| 创作总监 | 整理歌词、分段、交给编曲 | 选定文字后写入草稿 |
| 音乐制作人 | 本地和弦试奏，调整乐器、速度，保存修改方案 | 采用编曲，或明确确认发起百炼修订 |
| 作品评审 | 双版本选段、同步歌词定位、测量 RMS 与采样峰值 | 亲自听、选版本、写听感 |
| MV 导演 | 沿用选版、时间和听感，编辑与保存分镜笔记 | 决定进入哪种 MV 制作流程 |

[音频测量](../services/music/music_measure.py)只描述电平。不同伴奏、演唱或情感的优劣不能从这些数值推出。空库里的[试听示例](../examples/README.md)只读演示文件，切换版本不会创建或激活工程。

## MV 工作台

**MV 工作室** 默认使用[序曲](../mv-studio/public/mv-workflow.js)，也能切换到[画布](../mv-studio/public/mv-creation.js)。桂花负责蓝图与脚本，Nova 负责角色和场景，Sage 负责故事板与合成。这三位界面角色共用[本地工程](../mv-studio/public/mv-workflow-domain.js)，使用既有素材和规则，没有接入新的推理模型。[浏览器合成](../mv-studio/public/mv-workflow-media.js)按镜头读取选定的视频和原曲。

**云端制作与历史审片** 保留原有[六个角色](../mv-studio/mv-unit.mjs)和[复审流程](../mv-studio/mv-unit-review.mjs)。制作前另行确认，多个角色可共享同一模型。详见[操作与配置](../mv-studio/GUIDED-MV.md#mv-工作室)。

### 节拍 MV 及原有试排

- **本地试排**　[节拍分析](../services/music/visualizer/beatmap.py)提供切点。[编排器](../services/music/visualizer/web/beat-crew.js)根据节奏、歌词和相邻场景给出提案。可以试听、锁镜、限定应用范围和撤销。
- **文字提案**　[分镜导演、摄影美术、剪辑审片](../mv-studio/mv-crew.mjs)依次检查文字方案。由[适配器](../mv-studio/mv-crew-provider.mjs)选择已配置服务。这一步还没有成片可看。
- **导出后审片**　[本地检测](../services/music/visualizer/film_evidence.py)检查黑帧、静止、近似静音和边界。用户确认后，[云端适配器](../services/music/visualizer/film_cloud.py)发送含声音的视频副本等材料。[审片流程](../services/music/visualizer/film_review.py)将时间点和证据关联到镜头，再给出处理建议。
- **复核**　先看原镜与提案。只有创作者确定范围后才应用，重新导出后可复审。拍点缺失、短促瑕疵和细小物体都可能影响结果。

成片审片接收带时间表的 2–60 秒短片，最多 12 镜。最长边 832 像素、每秒请求采样 4 帧。一次最多三次模型调用，可能计费。[输入、配置和限制](../mv-studio/GUIDED-MV.md#成片审片与复审)
