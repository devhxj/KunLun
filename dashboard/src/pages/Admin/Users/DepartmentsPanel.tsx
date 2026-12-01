import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  App,
  Button,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Tree,
  type TreeDataNode,
  type TreeProps,
} from "antd";
import {
  Building2,
  Cpu,
  Folder,
  Fuel,
  LandPlot,
  Map as MapIcon,
  Plus,
} from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import {
  departmentDataLevels,
  departmentsApi,
  type Department,
  type DepartmentDataLevel,
  type DepartmentMove,
} from "../../../api/modules/departments";
import { apiErrorMessage } from "../../../utils/apiError";
import { TabPanelHeader } from "../../Settings/AdvancedSettings/TabPanelHeader";
import DepartmentProfilePanel from "./DepartmentProfilePanel";
import styles from "./index.module.less";

type Edit = { mode: "create" | "rename"; target: Department | null };
interface PendingMove {
  source: Department;
  target: Department;
  move: DepartmentMove;
  finalStep: boolean;
}
const levelIcons = {
  province: MapIcon,
  branch: Building2,
  area: LandPlot,
  station: Fuel,
  terminal: Cpu,
  unset: Folder,
};

function buildTree(departments: Department[], t: TFunction): TreeDataNode[] {
  const roots: TreeDataNode[] = [];
  const nodes = new Map(
    departments.map(({ department_id, name, data_level, is_jiaguan }) => {
      const level = data_level ?? "unset";
      const Icon = levelIcons[level];
      const label = t(`adminUsers.departments.dataLevels.${level}`);
      return [
        department_id,
        {
          key: department_id,
          title: name,
          className: is_jiaguan ? styles.jiaguanDepartment : undefined,
          icon: (
            <Icon
              className={styles.departmentLevelIcon}
              size={16}
              role="img"
              aria-label={label}
            >
              <title>{label}</title>
            </Icon>
          ),
          children: [] as TreeDataNode[],
        },
      ];
    }),
  );
  for (const { department_id, parent_id } of departments) {
    const node = nodes.get(department_id)!;
    if (parent_id === null) roots.push(node);
    else nodes.get(parent_id)?.children.push(node);
  }
  return roots;
}

export default function DepartmentsPanel() {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<React.Key[] | null>(null);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [levelTarget, setLevelTarget] = useState<Department | null>(null);
  const [dataLevel, setDataLevel] = useState<DepartmentDataLevel | null>(null);
  const [loadingLevel, setLoadingLevel] = useState(false);
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    void departmentsApi
      .list()
      .then((rows) => {
        if (cancelled) return;
        setDepartments(rows);
        setSelectedId((current) =>
          rows.some((row) => row.department_id === current) ? current : null,
        );
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const tree = useMemo(() => buildTree(departments, t), [departments, t]);
  const rootKeys = tree.map((node) => node.key);
  const selected = departments.find((row) => row.department_id === selectedId);
  const hasChildren = departments.some((row) => row.parent_id === selectedId);
  const parent = departments.find(
    (row) => row.department_id === selected?.parent_id,
  );
  const byId = useMemo(
    () => new Map(departments.map((row) => [row.department_id, row])),
    [departments],
  );
  const crossesParent =
    pendingMove &&
    pendingMove.move.source_parent_id !== pendingMove.move.parent_id;

  function parentPath(id: number | null) {
    const parts: string[] = [];
    let row = id === null ? undefined : byId.get(id);
    while (row) {
      parts.unshift(row.name);
      row = row.parent_id === null ? undefined : byId.get(row.parent_id);
    }
    return parts.join(" / ") || t("adminUsers.departments.drag.root");
  }

  const onDrop: NonNullable<TreeProps["onDrop"]> = (info) => {
    const source = byId.get(Number(info.dragNode.key));
    const target = byId.get(Number(info.node.key));
    if (!source || !target || info.dragNodesKeys.includes(target.department_id))
      return;
    const targetIndex = Number(info.node.pos.split("-").pop());
    const position = !info.dropToGap
      ? "inside"
      : info.dropPosition < targetIndex
      ? "before"
      : "after";
    const parentId =
      position === "inside" ? target.department_id : target.parent_id;
    if (source.parent_id === parentId) {
      const siblings = departments.filter((row) => row.parent_id === parentId);
      const from = siblings.indexOf(source);
      const to =
        position === "inside"
          ? siblings.length
          : siblings.indexOf(target) + Number(position === "after");
      if (from === to || from + 1 === to) return;
    }
    setPendingMove({
      source,
      target,
      move: {
        source_parent_id: source.parent_id,
        parent_id: parentId,
        target_id: target.department_id,
        position,
      },
      finalStep: false,
    });
  };

  async function confirmMove() {
    if (!pendingMove || busy) return;
    if (crossesParent && !pendingMove.finalStep) {
      setPendingMove({ ...pendingMove, finalStep: true });
      return;
    }
    setBusy(true);
    try {
      await departmentsApi.move(
        pendingMove.source.department_id,
        pendingMove.move,
      );
      const parentId = pendingMove.move.parent_id;
      if (parentId !== null)
        setExpanded((keys) => [...new Set([...(keys ?? rootKeys), parentId])]);
    } catch (error) {
      void message.error(apiErrorMessage(error, t("common.saveFailed"), t));
    } finally {
      setPendingMove(null);
      setReload((value) => value + 1);
      setBusy(false);
    }
  }

  function openEditor(mode: Edit["mode"], target: Department | null) {
    setName(mode === "rename" ? target?.name ?? "" : "");
    setEdit({ mode, target });
  }

  async function openDataLevel(target: Department) {
    setLoadingLevel(true);
    try {
      const profile = await departmentsApi.profile(target.department_id);
      setDataLevel(profile.data_level);
      setLevelTarget(target);
    } catch (error) {
      void message.error(
        apiErrorMessage(
          error,
          t("adminUsers.departments.profileLoadFailed"),
          t,
        ),
      );
    } finally {
      setLoadingLevel(false);
    }
  }

  async function saveDataLevel() {
    if (!levelTarget || busy) return;
    setBusy(true);
    try {
      await departmentsApi.setDataLevel(levelTarget.department_id, dataLevel);
      setLevelTarget(null);
      setReload((value) => value + 1);
    } catch (error) {
      void message.error(apiErrorMessage(error, t("common.saveFailed"), t));
    } finally {
      setBusy(false);
    }
  }

  async function setJiaguan(target: Department) {
    if (busy) return;
    const isJiaguan = !target.is_jiaguan;
    setBusy(true);
    try {
      await departmentsApi.setJiaguan(target.department_id, isJiaguan);
      setDepartments((current) =>
        current.map((item) =>
          item.department_id === target.department_id
            ? { ...item, is_jiaguan: isJiaguan }
            : item,
        ),
      );
    } catch (error) {
      void message.error(apiErrorMessage(error, t("common.saveFailed"), t));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const cleanName = name.trim();
    if (!edit || !cleanName || busy) return;
    setBusy(true);
    try {
      if (edit.mode === "rename" && edit.target) {
        const row = await departmentsApi.rename(
          edit.target.department_id,
          cleanName,
        );
        setDepartments((current) =>
          current.map((item) =>
            item.department_id === row.department_id ? row : item,
          ),
        );
      } else {
        const parentId = edit.target?.department_id ?? null;
        const row = await departmentsApi.create(cleanName, parentId);
        setDepartments((current) => [...current, row]);
        setSelectedId(row.department_id);
        if (parentId) {
          setExpanded((keys) => [
            ...new Set([...(keys ?? rootKeys), parentId]),
          ]);
        }
      }
      setEdit(null);
    } catch (error) {
      void message.error(apiErrorMessage(error, t("common.saveFailed"), t));
    } finally {
      setBusy(false);
    }
  }

  async function remove(row: Department) {
    setBusy(true);
    try {
      await departmentsApi.remove(row.department_id);
      setDepartments((current) =>
        current.filter((item) => item.department_id !== row.department_id),
      );
      setSelectedId(row.parent_id);
    } catch (error) {
      void message.error(apiErrorMessage(error, t("common.deleteFailed"), t));
    } finally {
      setBusy(false);
    }
  }

  const editorTitle =
    edit?.mode === "rename"
      ? t("adminUsers.departments.rename")
      : edit?.target
      ? t("adminUsers.departments.addChild")
      : t("adminUsers.departments.addRoot");

  return (
    <div className={styles.departmentsPanel}>
      <TabPanelHeader
        icon={<Building2 size={22} />}
        title={
          selected
            ? t("adminUsers.departments.selectedTitle", { name: selected.name })
            : t("adminUsers.tabDepartments")
        }
        actions={
          <Space wrap>
            <Button
              disabled={busy || loading}
              onClick={() => setReload((value) => value + 1)}
            >
              {t("common.refresh")}
            </Button>
            <Button
              type="primary"
              icon={<Plus size={16} />}
              disabled={busy || loading || loadError}
              onClick={() => openEditor("create", null)}
            >
              {t("adminUsers.departments.addRoot")}
            </Button>
          </Space>
        }
      />
      {loadError ? (
        <Alert
          type="error"
          showIcon
          message={t("adminUsers.departments.loadFailed")}
        />
      ) : (
        <Spin spinning={loading} wrapperClassName={styles.departmentBody}>
          <div className={styles.departmentLayout}>
            <div className={styles.departmentTreeColumn}>
              <div className={styles.departmentTree}>
                {tree.length ? (
                  <Tree
                    aria-label={t("adminUsers.tabDepartments")}
                    treeData={tree}
                    showIcon
                    draggable={!loading && !busy && !pendingMove}
                    onDrop={onDrop}
                    showLine
                    blockNode
                    expandedKeys={expanded ?? rootKeys}
                    selectedKeys={selected ? [selected.department_id] : []}
                    onExpand={setExpanded}
                    onSelect={(keys) =>
                      setSelectedId(keys.length ? Number(keys[0]) : null)
                    }
                  />
                ) : !loading ? (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={t("adminUsers.departments.empty")}
                  />
                ) : null}
              </div>
              {selected && !loading && (
                <Space className={styles.departmentActions} wrap>
                  <Button
                    disabled={busy}
                    onClick={() => openEditor("create", selected)}
                  >
                    {t("adminUsers.departments.addChild")}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => openEditor("rename", selected)}
                  >
                    {t("common.rename")}
                  </Button>
                  <Button
                    disabled={busy}
                    loading={loadingLevel}
                    onClick={() => void openDataLevel(selected)}
                  >
                    {t("adminUsers.departments.fields.data_level")}
                  </Button>
                  <Popconfirm
                    key={selected.department_id}
                    title={t(
                      selected.is_jiaguan
                        ? "adminUsers.departments.confirmUnmarkJiaguan"
                        : "adminUsers.departments.confirmMarkJiaguan",
                      { name: selected.name },
                    )}
                    onConfirm={() => setJiaguan(selected)}
                    okText={t("common.save")}
                    cancelText={t("common.cancel")}
                    disabled={busy}
                  >
                    <Button disabled={busy}>
                      {t("adminUsers.departments.jiaguan")}
                    </Button>
                  </Popconfirm>
                  {!hasChildren && (
                    <Popconfirm
                      title={t("adminUsers.departments.confirmDelete", {
                        name: selected.name,
                      })}
                      onConfirm={() => remove(selected)}
                      okText={t("common.delete")}
                      cancelText={t("common.cancel")}
                      okButtonProps={{ danger: true }}
                    >
                      <Button danger disabled={busy}>
                        {t("common.delete")}
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              )}
            </div>
            {selected && (
              <DepartmentProfilePanel
                key={selected.department_id}
                department={selected}
                parent={parent}
                revision={reload}
                onSaved={() => setReload((value) => value + 1)}
              />
            )}
            {!selected && !loading && (
              <div className={styles.departmentWelcome}>
                <Building2 size={32} aria-hidden />
                {departments.length ? (
                  <>
                    <strong>
                      {t("adminUsers.departments.selectDepartment")}
                    </strong>
                    <span>
                      {t("adminUsers.departments.selectDepartmentHint")}
                    </span>
                  </>
                ) : (
                  <>
                    <strong>{t("adminUsers.departments.empty")}</strong>
                    <span>
                      {t("adminUsers.departments.firstDepartmentHint")}
                    </span>
                    <Button onClick={() => openEditor("create", null)}>
                      {t("adminUsers.departments.createFirst")}
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
        </Spin>
      )}
      <Modal
        open={pendingMove !== null}
        title={t(
          crossesParent
            ? pendingMove?.finalStep
              ? "adminUsers.departments.drag.finalTitle"
              : "adminUsers.departments.drag.moveTitle"
            : "adminUsers.departments.drag.sortTitle",
        )}
        onCancel={() => {
          if (!busy) setPendingMove(null);
        }}
        onOk={(event) => {
          // A double-click on the first prompt must not also accept the second.
          if (pendingMove?.finalStep && event.detail > 1) return;
          void confirmMove();
        }}
        okText={t(
          crossesParent && !pendingMove?.finalStep
            ? "adminUsers.departments.drag.continue"
            : "adminUsers.departments.drag.save",
        )}
        cancelText={t("common.cancel")}
        confirmLoading={busy}
        cancelButtonProps={{ disabled: busy }}
        closable={!busy}
        maskClosable={false}
        keyboard={!busy}
      >
        {pendingMove && (
          <>
            <p>
              {t(`adminUsers.departments.drag.${pendingMove.move.position}`, {
                name: pendingMove.source.name,
                target: pendingMove.target.name,
              })}
            </p>
            {crossesParent ? (
              <>
                <p>
                  {t("adminUsers.departments.drag.from", {
                    path: parentPath(pendingMove.move.source_parent_id),
                  })}
                </p>
                <p>
                  {t("adminUsers.departments.drag.to", {
                    path: parentPath(pendingMove.move.parent_id),
                  })}
                </p>
                {pendingMove.finalStep && (
                  <p>{t("adminUsers.departments.drag.scope")}</p>
                )}
              </>
            ) : (
              <p>
                {t("adminUsers.departments.drag.within", {
                  path: parentPath(pendingMove.move.parent_id),
                })}
              </p>
            )}
          </>
        )}
      </Modal>
      <Modal
        open={levelTarget !== null}
        title={t("adminUsers.departments.fields.data_level")}
        onCancel={() => setLevelTarget(null)}
        onOk={() => void saveDataLevel()}
        okText={t("common.save")}
        cancelText={t("common.cancel")}
        cancelButtonProps={{ disabled: busy }}
        confirmLoading={busy}
        closable={!busy}
        keyboard={!busy}
        maskClosable={!busy}
        destroyOnHidden
      >
        <Form layout="vertical">
          <Form.Item label={levelTarget?.name} htmlFor="department-data-level">
            <Select<DepartmentDataLevel | "unset">
              id="department-data-level"
              value={dataLevel ?? "unset"}
              disabled={busy}
              options={[...departmentDataLevels, "unset"].map((level) => ({
                value: level,
                label: t(`adminUsers.departments.dataLevels.${level}`),
              }))}
              onChange={(level) =>
                setDataLevel(level === "unset" ? null : level)
              }
            />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        open={edit !== null}
        title={editorTitle}
        onCancel={() => setEdit(null)}
        onOk={() => void save()}
        okText={t("common.save")}
        cancelText={t("common.cancel")}
        okButtonProps={{ disabled: !name.trim() }}
        cancelButtonProps={{ disabled: busy }}
        confirmLoading={busy}
        closable={!busy}
        keyboard={!busy}
        maskClosable={!busy}
        destroyOnHidden
      >
        <Form layout="vertical" onFinish={() => void save()}>
          <Form.Item
            label={t("adminUsers.departments.name")}
            htmlFor="department-name"
          >
            <Input
              id="department-name"
              autoFocus
              maxLength={64}
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
