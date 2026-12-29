# 参与桂花音乐

[安装工作台](docs/REPRODUCE.md) · [模块导览](docs/ARCHITECTURE.md) · [验证清单](evaluations/README.md)

1. 从 `main` 创建分支。先复现要改的行为，再补一个最小回归用例。修复用户数据相关问题请使用临时目录和合成数据。
2. 使用 `python evaluations/check_public.py` 核对文档和示例。按改动范围运行[对应测试](evaluations/README.md)。涉及数据路径或静态资源时，运行跨平台启动自检。
3. 提交前运行 `git diff --cached --check`，检查文件列表和提交作者邮箱。希望隐藏个人邮箱时，在 GitHub 邮箱设置中找到自己的 noreply 地址，再用 `git config --local user.email` 设置本仓库的提交邮箱。
4. Pull Request 中说明用户能看到的变化、验证方法、跳过项和兼容风险。有界面变更时可附无私人内容的前后截图。

不要提交密钥、账本、私人歌曲、模型权重、运行目录或未获授权的素材。接入供应商时，请分别说明发送的数据、计费触发条件、失败恢复策略和离线测试方式。新增第三方代码和媒体时保留许可与署名。

## 提交与合并

本地提交可用 `git log -1 --format="%ae %ce"` 核对作者和提交者邮箱。GitHub 网页合并使用账号的邮箱设置。需要保留本地提交身份时，可在主分支规则允许且同一提交已通过检查后，快进到该提交，保持原有提交记录。

## 更新试听室

[在线试听室](https://oniszczukthommy-wq.github.io/Osmanthus/) 通过 `gh-pages` 分支独立发布。先从已验证的源码提交导出站点，再核对该分支的差异。下面的命令在空目录中准备文件，不会推送。

```sh
python evaluations/check_public.py
mkdir listening-site
git archive HEAD:examples index.html demo.js studio.css media/studio.png media/arrange.png media/original.mp3 media/radio.mp3 | tar -x -C listening-site
touch listening-site/.nojekyll
```

用这八个文件更新发布分支的根目录。发布后在桌面和手机上检查播放、A/B 切换、拖动进度、循环和截图浏览。
