# TAPD 待办（Orca 侧栏插件）

基于 `Dbraum/tapd-for-orca` 精简的独立 Orca 插件，专注于「我的待办」浏览与状态流转：

- 仅保留**我的待办**（跨项目聚合需求、缺陷、任务与看板卡片，支持按项目、类型、更新时间筛选和排序）。
- 移除项目工单切换、工单新建/编辑、发表评论以及新建/启动工作区功能（仅需 `secrets:own` 权限）。
- 详情页将**属性**置于**描述**上方，展示 `TAPD-R/B/T{id}` **对象 ID** 并支持一键复制，自动反查**父需求 / 关联需求**、**发布计划**、**迭代**名称，点击状态徽章即可通过胶囊列表流转状态，同时保留描述/图片预览、只读关联任务列表、只读评论与外链跳转。

## 开发与验证

```sh
npm install
npm run check
npm run build
npm test
npm run package
orca plugin validate dist --json
```

## 加载到 Orca

```sh
npm run package
orca plugin dev load dist
```

或者直接安装本地打包目录：

```sh
orca plugin install ./dist
```

首次加载/安装时 Orca 会列出权限清单与 `--approve <fingerprint>` 命令，按提示确认即可。
