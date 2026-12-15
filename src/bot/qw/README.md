[![QW daily](https://github.com/Saoutax/WikiBots/actions/workflows/QW%20daily.yaml/badge.svg)](https://github.com/Saoutax/WikiBots/actions/workflows/QW%20daily.yaml)

|                      任务                       |    时间    |                                                    内容                                                    |
| :---------------------------------------------: | :--------: | :--------------------------------------------------------------------------------------------------------: |
|         [archive-tea](./archive-tea.ts)         | 每天 00:53 |                                       存档茶馆中 7 天无回复的讨论串                                        |
|        [archive-rfrd](./archive-rfrd.ts)        | 每天 01:24 |                                       存档版本删除提报中已处理的提报                                       |
|        [archive-rfes](./archive-rfes.ts)        | 每天 01:48 |                                       存档条目署名申请中已处理的申请                                       |
|         [archive-rfr](./archive-rfr.ts)         | 每天 02:25 |                                      存档各权限申请板块中已处理的申请                                      |
|          [archive-cv](./archive-cv.ts)          | 每天 02:50 |                                         存档侵权提报中已处理的提报                                         |
|  [archive-notability](./archive-notability.ts)  | 每天 03:17 |                                        存档关注度提报中已处理的提报                                        |
|    [archive-file-csd](./archive-file-csd.ts)    | 每天 03:49 |                                     存档文件快速删除提报中已处理的提报                                     |
|         [archive-fac](./archive-fac.ts)         | 每天 04:17 |                                         存档内容评选中已结束的评选                                         |
|      [isbn-normalise](./isbn-normalise.ts)      | 每天 04:49 | 增量规范化主命名空间页面的 ISBN 模板与书源链接（与 lintFix 共用定时触发时段，定时运行时等待 lintFix 结束） |
|            [lint-fix](./lint-fix.ts)            | 每天 04:49 |                                自动修复最近 1 天主命名空间页面的 Lint 问题                                 |
|       [internal-link](./internal-link.ts)       |  手动执行  |                                        移除已弃用的内部链接助手模板                                        |
| [internal-link-exist](./internal-link-exist.ts) |  手动执行  |               处理「有蓝链却未移除内部链接助手模板的页面」分类：移除残留模板，无模板时零编辑               |
|           [null-edit](./null-edit.ts)           |  手动执行  |                                        对指定分类下的页面批量零编辑                                        |
