import { useMemo, useState, type Key } from "react";
import { Checkbox, Empty, Input, Modal, Space, Tree } from "antd";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AmoebaDepartmentNode } from "../../api/modules/amoeba";
import { buildDepartmentTree } from "../../utils/departmentTree";
import styles from "./SharedBoardEditor.module.less";

type Props = {
  open: boolean;
  title: string;
  onClose: () => void;
  afterClose?: () => void;
} & (
  | {
      kind: "list";
      options: Array<{ id: string; name: string }>;
      value: string[];
      onConfirm: (ids: string[]) => void;
    }
  | {
      kind: "departments";
      options: AmoebaDepartmentNode[];
      value: number[];
      onConfirm: (ids: number[]) => void;
    }
);

export default function SharedBoardAudiencePicker(props: Props) {
  const { t } = useTranslation();
  const { open, title, onClose, afterClose } = props;
  const [filter, setFilter] = useState("");
  const [checked, setChecked] = useState<Key[]>(() => {
    const available = new Set<Key>(
      props.kind === "departments"
        ? props.options.map((department) => department.department_id)
        : props.options.map((option) => option.id),
    );
    return props.value.filter((id) => available.has(id));
  });
  const [expanded, setExpanded] = useState<Key[]>(() => {
    if (props.kind !== "departments") return [];
    const parents = new Map(
      props.options.map((department) => [
        department.department_id,
        department.parent_id,
      ]),
    );
    const keys = new Set(
      props.options
        .filter((department) => department.parent_id === null)
        .map((department) => department.department_id),
    );
    for (const id of props.value) {
      for (
        let parent = parents.get(id);
        parent != null && !keys.has(parent);
        parent = parents.get(parent)
      ) {
        keys.add(parent);
      }
    }
    return [...keys];
  });
  const search = filter.trim().toLowerCase();
  const departments = props.kind === "departments" ? props.options : null;
  const tree = useMemo(
    () => (departments ? buildDepartmentTree(departments, search).tree : []),
    [departments, search],
  );
  const visibleOptions =
    props.kind === "list"
      ? props.options.filter((option) =>
          option.name.toLowerCase().includes(search),
        )
      : [];

  function toggle(id: Key, next: boolean) {
    setChecked((current) =>
      next ? [...current, id] : current.filter((key) => key !== id),
    );
  }

  function confirm() {
    if (props.kind === "departments") {
      props.onConfirm(
        checked.filter((key): key is number => typeof key === "number"),
      );
    } else {
      props.onConfirm(
        checked.filter((key): key is string => typeof key === "string"),
      );
    }
  }

  return (
    <Modal
      centered
      width={440}
      open={open}
      title={title}
      onCancel={onClose}
      afterClose={afterClose}
      onOk={confirm}
      okText={t("common.confirm")}
      cancelText={t("common.cancel")}
      footer={(_, { CancelBtn, OkBtn }) => (
        <div className={styles.pickerFooter}>
          <span role="status">
            {t("amoeba.sharedBoards.selectedCount", { count: checked.length })}
          </span>
          <Space size={8}>
            <CancelBtn />
            <OkBtn />
          </Space>
        </div>
      )}
    >
      <Input
        autoFocus
        allowClear
        prefix={<Search size={15} aria-hidden />}
        aria-label={t("amoeba.sharedBoards.searchOptions")}
        placeholder={t("amoeba.sharedBoards.searchOptions")}
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <div className={styles.pickerResults}>
        {tree.length > 0 ? (
          <Tree
            aria-label={title}
            blockNode
            checkable
            checkStrictly
            selectable={false}
            showLine={{ showLeafIcon: false }}
            treeData={tree}
            checkedKeys={checked}
            expandedKeys={
              search ? departments?.map((node) => node.department_id) : expanded
            }
            onExpand={setExpanded}
            onCheck={(_, { node, checked }) => toggle(node.key, checked)}
          />
        ) : visibleOptions.length ? (
          <div className={styles.pickerList} role="group" aria-label={title}>
            {visibleOptions.map((option) => (
              <Checkbox
                className={styles.pickerOption}
                key={option.id}
                checked={checked.includes(option.id)}
                onChange={(event) => toggle(option.id, event.target.checked)}
              >
                {option.name}
              </Checkbox>
            ))}
          </div>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t("amoeba.sharedBoards.noOptions")}
          />
        )}
      </div>
    </Modal>
  );
}
