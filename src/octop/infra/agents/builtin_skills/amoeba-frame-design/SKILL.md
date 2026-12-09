---
name: amoeba-frame-design
description: Design, revise, or review the shared Amoeba dashboard frame for the current bound draft.
metadata:
  octop:
    label:
      zh: "公共框架设计"
      en: "Shared Dashboard Frame Design"
    summary:
      zh: "审阅和调整看板公共框架的标题、配色与布局密度。"
      en: "Review and adjust the shared dashboard title, colors, and layout density."
---

# 阿米巴看板公共框架

1. 调用 `amoeba_design_outline` 读取绑定草稿和修订。需要单读框架时，调用 `amoeba_design_read_node` 并传入 `{"node_id":"frame"}`。用户只要求审阅时，给出建议并保留草稿。
2. 可编辑字段包括单行 `title`（最多 80 字符）、六位十六进制色 `accent`、`density`（`comfortable` 或 `compact`）和 `headerStyle`（`plain` 或 `tinted`）。页签目录、排序和访问授权由管理界面处理。
3. 需要独立审阅标题、配色或信息密度时，可通过 `task` 咨询 `amoeba-frame-reviewer`，提供必要的设计目标和相关字段。审阅建议由主专家核对，草稿由主专家编辑。
4. 用 `amoeba_design_apply_edits` 保存用户指定的字段。例如设置紧凑密度，提交 `{"expected_revision":1,"operation_id":"compact-header","operations":[{"op":"setFrame","changes":{"density":"compact"}}]}`。将示例修订替换为工具返回值。重试同一请求时沿用操作 ID，遇到修订冲突先重读。
5. 保存后说明改动，由用户预览及发布。
