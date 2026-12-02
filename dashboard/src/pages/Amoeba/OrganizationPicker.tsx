import { useMemo, useState } from "react";
import { Button, Empty, Input, Modal, Tree } from "antd";
import { Network } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { AmoebaDepartmentNode } from "../../api/modules/amoeba";
import { buildDepartmentTree } from "../../utils/departmentTree";
import styles from "./index.module.less";

export default function OrganizationPicker({
  departments,
  value,
  onSelect,
}: {
  departments: AmoebaDepartmentNode[];
  value: number | null;
  onSelect: (id: number | null) => void;
}) {
  const { t } = useTranslation();
  const [treeFilter, setTreeFilter] = useState("");
  const [organizationOpen, setOrganizationOpen] = useState(false);
  const [treeExpanded, setTreeExpanded] = useState<React.Key[] | null>(null);
  const { tree: treeData, rootKeys } = useMemo(
    () => buildDepartmentTree(departments, treeFilter),
    [departments, treeFilter],
  );

  function openOrganizationPicker() {
    if (value !== null) {
      const parents = new Map(
        departments.map((node) => [node.department_id, node.parent_id]),
      );
      const expanded = new Set<React.Key>(treeExpanded ?? rootKeys);
      for (let parent = parents.get(value); parent != null; ) {
        expanded.add(parent);
        parent = parents.get(parent);
      }
      setTreeExpanded([...expanded]);
    }
    setTreeFilter("");
    setOrganizationOpen(true);
  }

  function choose(id: number | null) {
    onSelect(id);
    setOrganizationOpen(false);
  }

  return (
    <>
      <Button
        aria-label={t("amoeba.workspace.organization")}
        className={styles.organizationTrigger}
        aria-haspopup="dialog"
        aria-expanded={organizationOpen}
        title={t("amoeba.workspace.organization")}
        icon={<Network size={16} aria-hidden />}
        onClick={openOrganizationPicker}
      />
      <Modal
        centered
        width={440}
        wrapClassName={styles.organizationDialogWrap}
        classNames={{
          content: styles.organizationDialog,
          body: styles.organizationBody,
        }}
        title={t("amoeba.workspace.organization")}
        open={organizationOpen}
        footer={null}
        onCancel={() => setOrganizationOpen(false)}
      >
        <div className={styles.organizationPicker}>
          <Input.Search
            allowClear
            aria-label={t("amoeba.tree.search")}
            placeholder={t("amoeba.tree.search")}
            value={treeFilter}
            onChange={(e) => setTreeFilter(e.target.value)}
          />
          <button
            type="button"
            className={styles.allItem}
            aria-pressed={value === null}
            onClick={() => choose(null)}
          >
            {t("amoeba.tree.all")}
          </button>
          <div className={styles.organizationTree}>
            {treeData.length ? (
              <Tree
                blockNode
                showLine={{ showLeafIcon: false }}
                treeData={treeData}
                expandedKeys={
                  treeFilter.trim()
                    ? departments.map((node) => node.department_id)
                    : treeExpanded ?? rootKeys
                }
                onExpand={(keys) => {
                  if (!treeFilter.trim()) setTreeExpanded(keys);
                }}
                selectedKeys={value === null ? [] : [value]}
                onSelect={(_, { node }) => choose(Number(node.key))}
              />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={t("amoeba.tree.empty")}
              />
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
