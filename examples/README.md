# 桂花试听室

[看操作截图](../docs/SHOWCASE.md)　·　[直接听 A](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/original.mp3)　·　[直接听 B](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/radio.mp3)　·　[有声成片](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/beat-mv.mp4)

[下载仓库 ZIP](https://github.com/oniszczukthommy-wq/Osmanthus/archive/refs/heads/main.zip)，解压后双击 `examples/index.html`。也可以单独复制完整的 `examples` 文件夹。无需 npm、服务器、账号或密钥。GitHub 文件页只显示源代码。

- **对听**　播放过程中点 A 或 B，或拖动波形。B 版多留了 720 毫秒前奏，切换时按共同的片段时钟定位。
- **创作过程**　查看工作台的四张实际截图。这里展示操作步骤，编辑功能在[工作台](../README.md#运行工作台)里。
- **看成片**　播放本地导出的节拍 MV。切换页面会暂停上一段声音。

## 素材与处理

[心跳的声音](https://freemusicarchive.org/music/adeline-yeo-hp/single/xintiaodeshengyin/) · Adeline Yeo (HP) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。使用仓库中已节选、调整音量、淡入淡出及编码的 [华语流行样曲](../apps/music-studio/assets/style-previews/chinese-pop.mp3)。[原始署名记录](../apps/music-studio/assets/style-previews/CREDITS.md)

两份 MP3 为同源处理示例，便于隔离音色差异。A 取 2.09 至 15.61 秒，B 取 1.37 至 15.61 秒，均有短淡入淡出。B 另经 460 Hz 高通、2800 与 3000 Hz 低通、增益和限幅。波形取自 A 的 120 个等长窗口峰值。试听室不生成歌曲、不请求模型、不读取个人作品。

`media/beat-mv.mp4` 来自工作台用样曲实际导出的 720p 文件，缩为 896 × 504、24 fps，保留音轨。`media/preview.gif` 是成片的无声节选。时间线选段长 13.52 秒，容器时长因编码对齐略有差异。
