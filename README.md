# WikiBots

[![Code Analysis](https://github.com/Saoutax/WikiBots/actions/workflows/Code%20Analysis.yaml/badge.svg)](https://github.com/Saoutax/WikiBots/actions/workflows/Code%20Analysis.yaml)

用于多站点的 MediaWiki 机器人脚本仓库，通过 GitHub Actions 定时或手动执行。

## 支持站点

- [萌娘百科](./src/bot/mgp/README.md)
- [求闻百科](./src/bot/qw/README.md)
- [Vocawiki](./src/bot/vjp/README.md)
- [United Earth Wiki](./src/bot/uew/README.md)
- [ElainaWiki](./src/bot/elaina/README.md)

## 开发

使用 Node.js 26 和 `package.json` 指定的 pnpm。安装依赖后按[开发指南](CONTRIBUTING.md)运行离线检查或新增任务。

## 许可

[MIT](./LICENSE)
