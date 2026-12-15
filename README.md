# Mori Tab

中文新标签页，默认在本机使用。松林壁纸、时钟、搜索、分组和拖拽文件夹都在扩展内运行。需要多设备同步、自动获取网站图标或 Pi 时，可以连接自己的服务。

![Mori Tab 本机桌面](docs/desktop.png)

## 在 Google Chrome 和 Microsoft Edge 中使用

准备 Node.js 24.2 或更高版本、pnpm 10 和 zip 命令。在项目根目录构建。

```sh
pnpm install --frozen-lockfile
pnpm build:chrome
pnpm build:extension
```

在对应的扩展管理页开启开发者模式，点击“加载已解压的扩展程序”，选择下列目录。

| 浏览器 | 管理页 | 扩展目录 |
|---|---|---|
| Chrome | `chrome://extensions/` | `release/chrome/extension/` |
| Edge | `edge://extensions/` | `extension/` |

按 Ctrl+T 或 ⌘T 打开新标签页。首次安装无需登录和网站授权。

- 点击“添加图标”，输入网址与名称，上传或粘贴图片。留空时使用文字图标。
- 拖到另一个图标中央停留约半秒，亮起后释放即可创建文件夹。点击文件夹标题改名。拖出至只剩一个图标时自动解散。
- 在搜索框左侧切换引擎，选择“本站”仅检索自己的快捷方式。Chrome 版通过 `chrome.search` 使用浏览器默认引擎，手动切换只对当前页生效。两个版本都不更改地址栏搜索。
- 在左下角调整图标、搜索和壁纸，点击头像打开设备与备份。卸载、换浏览器或切换安装方式前请先导出本机桌面。

## 可选的自托管服务

本机开发可使用 `pnpm build && pnpm start`，访问 http://127.0.0.1:18276/ 。首次绑定凭证在 `.data/bootstrap.txt`。服务端使用 SQLite、独立图片文件和明文历史快照。浏览器会缓存桌面副本和待上传操作。

使用 Docker Compose 时，先在源码目录运行以下命令。镜像使用构建好的网页，默认仅绑定主机回环地址，数据在命名卷 `mori-data`。

```sh
pnpm build
docker compose up -d --build
docker compose exec web cat /data/bootstrap.txt
```

1. 通过你自己的受信任 HTTPS 反向代理连接本机 18276 端口，保留根路径和 `/api/`。AI 进度使用 SSE，代理需要允许流式响应。私有服务可限制在自己的网络内。
2. 在网页输入首次绑定凭证，扫码绑定验证器，输入六位动态码。之后新设备使用新的动态码登录，设备有效期为 30 天。该方案是单因素登录。请保护服务器数据卷和明文恢复码。
3. 在扩展左上角打开“设备与备份”，输入服务的 HTTPS 根地址并授权。扩展只请求所填主机。本机和同步桌面相互独立。可以退出设备或撤销授权，切回本机。
4. 可选的模型配置在“设置 → AI 模型”中填写。使用自己信任的 HTTPS 接口。选择官方 DeepSeek 的 deepseek-flash 或 deepseek-v4-pro 时使用 Pi 读取公开网站，返回多个标题及图标。未配置时仍可手动添加。不要把密码或私人访问参数写入自然语言指令。

多设备上传按操作去重，前台每 20 秒或重新联网时检查服务版本。同一图标的并发编辑以后到服务端的操作为准。不要在离线队列未提交时清除浏览器数据。

## 备份与测试

在设备与备份中导出 JSON，含桌面和图片。恢复会替换当前工作区，请先备份。NAS 明文快照位于数据卷中的 `sync/desktop.json`，历史位于 `sync/history/`，图片位于 `sync/assets/`。不要直接编辑快照。整机备份请停服并妥善保管完整数据卷，包括数据库和独立主密钥。备份、凭证和私人地址请勿提交到 GitHub。

`pnpm test` 运行单元测试，`pnpm test:chrome` 在临时 Chrome 配置中加载发行 ZIP，验证搜索、离线使用和备份恢复。`pnpm test:extension` 使用本机 Edge 和独立临时数据库验证插件，`pnpm e2e` 使用 Chrome 和临时实例测试网页。测试不会连接使用者的自托管服务器。松林壁纸可用 `pnpm art` 重新绘制。

[隐私政策](PRIVACY.md) · [MIT 许可证](LICENSE) · [反馈](https://github.com/wplct/mori-tab-oss/issues)
