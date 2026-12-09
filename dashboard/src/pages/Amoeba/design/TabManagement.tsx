import { useEffect, useId, useRef, useState, type DragEvent } from "react";
import {
  Alert,
  Button,
  Divider,
  Drawer,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Spin,
  Switch,
  Typography,
  type InputRef,
} from "antd";
import {
  GripVertical,
  Network,
  Pencil,
  Plus,
  Shield,
  Trash2,
  UsersRound,
} from "lucide-react";
import EmojiPicker from "@/components/EmojiPicker";
import AudiencePickerRow from "@/components/StaticBoard/AudiencePickerRow";
import SharedBoardAudiencePicker from "@/components/StaticBoard/SharedBoardAudiencePicker";
import audienceStyles from "@/components/StaticBoard/SharedBoardEditor.module.less";
import { useTranslation } from "react-i18next";
import {
  amoebaDesignApi,
  type DesignAccess,
  type DesignCatalog,
  type DesignGrants,
  type DesignViewScope,
} from "@/api/modules/amoebaDesign";
import { apiErrorMessage, parseApiError } from "@/utils/apiError";
import { ApiResponseError } from "@/api/responseError";
import { tabManagementText } from "./tabManagementText";
import { boardTabIcon, defaultTabIcon, tabIconOptions } from "../tabIcons";
import styles from "./TabManagement.module.less";

interface Props {
  open: boolean;
  onClose: () => void;
  onChange: () => void;
  onDesign?: (tabId: string) => void;
}

type Copy = typeof tabManagementText.en;
type ManagedTab = DesignCatalog["tabs"][number];

function TabDetails({
  tab,
  catalog,
  busy,
  copy,
  onUpdate,
  onGrants,
  onDesign,
}: {
  tab: ManagedTab;
  catalog: DesignCatalog;
  busy: boolean;
  copy: Copy;
  onUpdate: (patch: {
    enabled?: boolean;
    view_scope?: DesignViewScope;
  }) => void;
  onGrants: (
    grants: DesignGrants,
    previous: DesignGrants,
    access: DesignAccess,
  ) => void;
  onDesign?: () => void;
}) {
  const [inspected, setInspected] = useState<number>();
  const [access, setAccess] = useState<DesignAccess>("edit");
  const [picker, setPicker] = useState<keyof DesignGrants | null>(null);
  const { t } = useTranslation();
  const grants = access === "edit" ? tab.grants : tab.view_grants;
  const showGrants = access === "edit" || tab.view_scope === "selected";
  const account = catalog.users.find(({ id }) => id === inspected);
  const departmentLabels = new Map(
    catalog.departments.map(({ id, name }) => [id, name]),
  );
  const pickers = {
    role_ids: {
      label: copy.roles,
      title: t("amoeba.sharedBoards.chooseRoles"),
      icon: <Shield size={17} />,
      names: new Map(catalog.roles.map((row) => [row.id, row.name])),
    },
    user_ids: {
      label: copy.accounts,
      title: copy.chooseAccounts,
      icon: <UsersRound size={17} />,
      names: new Map(catalog.users.map((row) => [row.id, row.name])),
    },
    department_ids: {
      label: copy.departments,
      title: t("amoeba.sharedBoards.chooseDepartments"),
      icon: <Network size={17} />,
      names: departmentLabels,
    },
  };
  function confirmGrants(next: DesignGrants) {
    setPicker(null);
    if (!picker) return;
    const before = new Set<string | number>(grants[picker]);
    const after = new Set<string | number>(next[picker]);
    const changed =
      [...before].find((id) => !after.has(id)) ??
      [...after].find((id) => !before.has(id));
    if (changed === undefined) return;
    if (picker === "user_ids") setInspected(Number(changed));
    else if (before.has(changed)) {
      const matches = (user: DesignCatalog["users"][number]) =>
        picker === "role_ids"
          ? user.role_id === changed
          : user.department_ids.includes(Number(changed));
      if (!account || !matches(account))
        setInspected(catalog.users.find(matches)?.id);
    }
    onGrants(next, grants, access);
  }
  const sources: string[] = [];
  if (account?.can_view) {
    if (account.role_id === "admin") {
      sources.push(copy.administrator);
    } else if (!showGrants) {
      sources.push(copy.allViewers);
    } else {
      if (
        access === "view" &&
        (tab.grants.user_ids.includes(account.id) ||
          tab.grants.role_ids.includes(account.role_id) ||
          tab.grants.department_ids.some((id) =>
            account.department_ids.includes(id),
          ))
      )
        sources.push(copy.editingAccess);
      if (grants.user_ids.includes(account.id)) sources.push(copy.direct);
      if (grants.role_ids.includes(account.role_id)) {
        const roleName = catalog.roles.find(({ id }) => id === account.role_id)
          ?.name;
        sources.push(`${copy.role} · ${roleName ?? account.role_id}`);
      }
      for (const id of account.department_ids) {
        if (grants.department_ids.includes(id)) {
          sources.push(
            `${copy.department} · ${departmentLabels.get(id) ?? id}`,
          );
        }
      }
    }
  }

  return (
    <section className={styles.section} aria-label={tab.name}>
      <Typography.Title level={4} style={{ margin: 0 }}>
        {tab.name}
      </Typography.Title>
      <div className={styles.row}>
        <span>{copy.showTab}</span>
        <Switch
          className={styles.switch}
          aria-label={copy.showTab}
          checked={tab.enabled}
          disabled={busy || (!tab.enabled && tab.active_version_id === null)}
          onChange={(enabled) => onUpdate({ enabled })}
        />
      </div>
      {!tab.enabled && tab.active_version_id === null && (
        <Typography.Text type="secondary">{copy.createHint}</Typography.Text>
      )}
      {onDesign && (
        <div>
          <Button type="link" disabled={busy} onClick={onDesign}>
            {copy.design}
          </Button>
        </div>
      )}
      <Divider style={{ margin: "4px 0" }} />
      <Typography.Title level={5} style={{ margin: 0 }}>
        {copy.grantTitle}
      </Typography.Title>
      <Radio.Group
        className={audienceStyles.audienceChoices}
        aria-label={copy.grantTitle}
        value={access}
        onChange={(event) => setAccess(event.target.value)}
        disabled={busy}
        options={[
          { value: "edit", label: copy.editingAccess },
          { value: "view", label: copy.viewingAccess },
        ]}
      />
      {access === "view" && (
        <div className={styles.section}>
          <Typography.Text strong>{copy.viewScope}</Typography.Text>
          <Radio.Group
            className={audienceStyles.audienceChoices}
            aria-label={copy.viewScope}
            value={tab.view_scope}
            disabled={busy}
            options={[
              { value: "all", label: copy.allViewers },
              { value: "selected", label: copy.selectedPrincipals },
            ]}
            onChange={(event) => onUpdate({ view_scope: event.target.value })}
          />
        </div>
      )}
      {showGrants && (
        <div>
          <div className={audienceStyles.audienceRows}>
            {(["role_ids", "user_ids", "department_ids"] as const).map(
              (kind) => {
                const { label, title, icon, names } = pickers[kind];
                const lookup: ReadonlyMap<string | number, string> = names;
                return (
                  <AudiencePickerRow
                    key={kind}
                    label={label}
                    chooseLabel={title}
                    icon={icon}
                    count={grants[kind].length}
                    names={grants[kind].map(
                      (id) => lookup.get(id) ?? String(id),
                    )}
                    open={picker === kind}
                    disabled={busy}
                    onOpen={() => setPicker(kind)}
                  />
                );
              },
            )}
          </div>
          <Typography.Text type="secondary">
            {access === "view" ? copy.selectedHint : copy.grantHint}
          </Typography.Text>
        </div>
      )}
      {picker && (
        <SharedBoardAudiencePicker
          open
          title={pickers[picker].title}
          onClose={() => setPicker(null)}
          {...(picker === "department_ids"
            ? {
                kind: "departments",
                options: catalog.departments.map(({ id, name, parent_id }) => ({
                  department_id: id,
                  name,
                  parent_id,
                })),
                value: grants.department_ids,
                onConfirm: (department_ids) =>
                  confirmGrants({ ...grants, department_ids }),
              }
            : picker === "role_ids"
            ? {
                kind: "list",
                options: catalog.roles,
                value: grants.role_ids,
                onConfirm: (role_ids) => confirmGrants({ ...grants, role_ids }),
              }
            : {
                kind: "list",
                options: catalog.users.map(({ id, name }) => ({
                  id: String(id),
                  name,
                })),
                value: grants.user_ids.map(String),
                onConfirm: (ids) =>
                  confirmGrants({ ...grants, user_ids: ids.map(Number) }),
              })}
        />
      )}
      <div className={styles.section}>
        <Typography.Text strong>{copy.inspect}</Typography.Text>
        <Select<number>
          aria-label={copy.inspect}
          placeholder={copy.account}
          value={inspected}
          showSearch
          optionFilterProp="label"
          options={catalog.users.map(({ id, name }) => ({
            value: id,
            label: name,
          }))}
          onChange={setInspected}
        />
        {account && (
          <div aria-label={copy.sources} aria-live="polite">
            <Typography.Text>{copy.sources}</Typography.Text>
            {sources.length ? (
              <ul>
                {sources.map((source) => (
                  <li key={source}>{source}</li>
                ))}
              </ul>
            ) : (
              <div>
                <Typography.Text type="secondary">
                  {account.can_view
                    ? access === "edit"
                      ? copy.none
                      : copy.noViewing
                    : copy.noViewer}
                </Typography.Text>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export default function TabManagement({
  open,
  onClose,
  onChange,
  onDesign,
}: Props) {
  const { i18n, t } = useTranslation();
  const copy = tabManagementText[i18n.language?.startsWith("zh") ? "zh" : "en"];
  const [catalog, setCatalog] = useState<DesignCatalog>();
  const [selected, setSelected] = useState<string>();
  const [dragging, setDragging] = useState<string>();
  const chipButtons = useRef(new Map<string, HTMLButtonElement>());
  const keyboardFocus = useRef<string | null>(undefined);
  const [dropTarget, setDropTarget] = useState<string>();
  const [editor, setEditor] = useState<{
    tab?: ManagedTab;
    name: string;
    icon: string;
  } | null>(null);
  const editorTrigger = useRef<HTMLElement | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<InputRef>(null);
  const nameInputId = useId();
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const tab =
    catalog?.tabs.find(({ id }) => id === selected) ?? catalog?.tabs[0];

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    setError("");
    amoebaDesignApi
      .catalog()
      .then(
        (result) => {
          if (current) setCatalog(result);
        },
        (reason: unknown) => {
          if (!current) return;
          setCatalog(undefined);
          setError(apiErrorMessage(reason, copy.loadFailed, t));
        },
      )
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [open, reload, copy, t]);

  async function save(operation: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      try {
        await operation();
      } catch (reason: unknown) {
        const code = parseApiError(reason)?.code;
        const conflict =
          code === "AMOEBA_DESIGN_CONFLICT" ||
          (reason instanceof Error &&
            /^Request failed: 409\b/.test(reason.message));
        setError(
          conflict
            ? copy.conflict
            : apiErrorMessage(reason, copy.saveFailed, t),
        );
        if (
          conflict ||
          code === "AMOEBA_DESIGN_TAB_IN_USE" ||
          (reason instanceof ApiResponseError && reason.status === 404)
        ) {
          await refreshCatalog();
        }
        return;
      }
      onChange();
      await refreshCatalog();
    } finally {
      setBusy(false);
    }
  }

  async function refreshCatalog() {
    try {
      setCatalog(await amoebaDesignApi.catalog());
    } catch (reason: unknown) {
      setCatalog(undefined);
      setError(apiErrorMessage(reason, copy.loadFailed, t));
    }
  }

  const name = editor?.name.trim() ?? "";
  const editedTab = editor?.tab;
  const nameChanged = name !== editedTab?.name;
  const iconChanged =
    editedTab && editor?.icon !== boardTabIcon(editedTab.id, editedTab.icon);
  const canSubmit = !!name && (!editedTab || nameChanged || iconChanged);

  function openEditor(trigger: HTMLElement, row?: ManagedTab) {
    editorTrigger.current = trigger;
    setError("");
    setEditor({
      tab: row,
      name: row?.name ?? "",
      icon: row ? boardTabIcon(row.id, row.icon) : defaultTabIcon,
    });
  }

  function submitTab() {
    if (!editor || !canSubmit || busy || loading) return;
    void save(async () => {
      let id: string;
      if (editedTab) {
        await amoebaDesignApi.updateTab(editedTab.id, {
          ...(nameChanged && { name }),
          ...(iconChanged && { icon: editor.icon }),
        });
        id = editedTab.id;
      } else {
        id = (await amoebaDesignApi.createTab(name, editor.icon)).id;
      }
      setSelected(id);
      keyboardFocus.current = id;
      setEditor(null);
    });
  }

  function moveTo(tabId: string, next: number) {
    if (!catalog || busy || loading) return false;
    const ids = catalog.tabs.map(({ id }) => id);
    const index = ids.indexOf(tabId);
    if (index < 0 || next < 0 || next >= ids.length || next === index)
      return false;
    const order = [...ids];
    order.splice(index, 1);
    order.splice(next, 0, tabId);
    setSelected(tabId);
    void save(() => amoebaDesignApi.reorder(order, ids));
    return true;
  }

  function deleteTab(row: ManagedTab, index: number) {
    if (!row.can_delete || !catalog || busy || loading) return;
    return save(async () => {
      await amoebaDesignApi.deleteTab(row.id);
      const next =
        tab?.id === row.id
          ? catalog.tabs[index + 1] ?? catalog.tabs[index - 1]
          : tab;
      setSelected(next?.id);
      keyboardFocus.current = next?.id ?? null;
    });
  }

  const locked = busy || loading;
  useEffect(() => {
    if (locked || keyboardFocus.current === undefined) return;
    (
      chipButtons.current.get(keyboardFocus.current ?? "") ?? addButton.current
    )?.focus();
    keyboardFocus.current = undefined;
  }, [locked]);

  function clearDrag() {
    setDragging(undefined);
    setDropTarget(undefined);
  }

  function drop(event: DragEvent<HTMLLIElement>, index: number) {
    if (!dragging || locked) return;
    event.preventDefault();
    moveTo(dragging, index);
    clearDrag();
  }

  return (
    <Drawer
      title={copy.title}
      width="min(820px, 100vw)"
      open={open}
      onClose={busy ? undefined : onClose}
      closable={!busy}
      keyboard={!busy && !editor}
      maskClosable={!busy}
    >
      <div className={styles.sections}>
        {error && !editor && (
          <Alert
            showIcon
            type="error"
            message={error}
            action={
              catalog ? undefined : (
                <Button
                  size="small"
                  disabled={locked}
                  onClick={() => setReload((value) => value + 1)}
                >
                  {copy.retry}
                </Button>
              )
            }
          />
        )}
        {loading && !catalog && <Spin />}
        {catalog && (
          <>
            <div className={styles.layout}>
              <section
                className={styles.section}
                aria-label={copy.businessTabs}
              >
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {copy.businessTabs}
                </Typography.Title>
                <Typography.Text type="secondary">
                  {catalog.tabs.length ? copy.orderHint : copy.noTabs}
                </Typography.Text>
                <ul className={styles.chips}>
                  {catalog.tabs.map((row, index) => (
                    <li
                      key={row.id}
                      className={styles.chip}
                      data-selected={row.id === tab?.id || undefined}
                      data-drop={dropTarget === row.id && dragging !== row.id}
                      onDragOver={(event) => {
                        if (!dragging || locked) return;
                        event.preventDefault();
                        if (event.dataTransfer)
                          event.dataTransfer.dropEffect = "move";
                        setDropTarget(row.id);
                      }}
                      onDrop={(event) => drop(event, index)}
                    >
                      <Button
                        ref={(node) => {
                          if (node instanceof HTMLButtonElement)
                            chipButtons.current.set(row.id, node);
                          else chipButtons.current.delete(row.id);
                        }}
                        className={styles.selector}
                        type="text"
                        shape="round"
                        aria-label={`${row.name} ${
                          row.enabled ? copy.enabled : copy.disabled
                        }`}
                        aria-pressed={row.id === tab?.id}
                        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
                        disabled={locked}
                        onKeyDown={(event) => {
                          if (!event.altKey) return;
                          const previous = ["ArrowLeft", "ArrowUp"].includes(
                            event.key,
                          );
                          const following = [
                            "ArrowRight",
                            "ArrowDown",
                          ].includes(event.key);
                          if (!previous && !following) return;
                          event.preventDefault();
                          if (moveTo(row.id, index + (previous ? -1 : 1))) {
                            keyboardFocus.current = row.id;
                          }
                        }}
                        draggable={!locked}
                        onDragStart={(event) => {
                          if (locked) return;
                          if (event.dataTransfer) {
                            event.dataTransfer.effectAllowed = "move";
                            event.dataTransfer.setData("text/plain", row.id);
                          }
                          setDragging(row.id);
                          setSelected(row.id);
                        }}
                        onDragEnd={clearDrag}
                        onClick={() => setSelected(row.id)}
                      >
                        <GripVertical size={15} aria-hidden="true" />
                        <span aria-hidden>
                          {boardTabIcon(row.id, row.icon)}
                        </span>
                        <span>{row.name}</span>
                      </Button>
                      <Button
                        className={styles.chipAction}
                        type="text"
                        icon={<Pencil size={14} aria-hidden />}
                        aria-label={copy.editTab(row.name)}
                        title={copy.editTab(row.name)}
                        aria-haspopup="dialog"
                        disabled={locked}
                        onClick={(event) =>
                          openEditor(event.currentTarget, row)
                        }
                      />
                      {row.can_delete && (
                        <Popconfirm
                          title={copy.confirmDelete(row.name)}
                          okText={copy.delete}
                          okButtonProps={{ danger: true }}
                          cancelText={t("common.cancel")}
                          onConfirm={() => deleteTab(row, index)}
                        >
                          <Button
                            className={styles.chipAction}
                            type="text"
                            danger
                            icon={<Trash2 size={14} aria-hidden />}
                            aria-label={copy.deleteTab(row.name)}
                            title={copy.deleteTab(row.name)}
                            disabled={locked}
                          />
                        </Popconfirm>
                      )}
                    </li>
                  ))}
                  <li>
                    <Button
                      ref={addButton}
                      className={styles.selector}
                      shape="circle"
                      type="dashed"
                      icon={<Plus size={16} />}
                      title={copy.addTab}
                      aria-label={copy.addTab}
                      aria-haspopup="dialog"
                      aria-expanded={!!editor && !editedTab}
                      draggable={false}
                      disabled={locked}
                      onClick={(event) => openEditor(event.currentTarget)}
                    />
                  </li>
                </ul>
              </section>
              {tab && (
                <TabDetails
                  key={tab.id}
                  tab={tab}
                  catalog={catalog}
                  busy={locked}
                  copy={copy}
                  onUpdate={(patch) => {
                    void save(() => amoebaDesignApi.updateTab(tab.id, patch));
                  }}
                  onGrants={(grants, previous, access) => {
                    void save(() =>
                      amoebaDesignApi.setGrants(
                        tab.id,
                        grants,
                        previous,
                        access,
                      ),
                    );
                  }}
                  onDesign={
                    tab.can_edit && onDesign
                      ? () => onDesign(tab.id)
                      : undefined
                  }
                />
              )}
            </div>
          </>
        )}
      </div>
      <Modal
        open={open && !!editor}
        title={editedTab ? copy.editTitle : copy.newTab}
        width={400}
        centered
        destroyOnHidden
        focusTriggerAfterClose={false}
        afterOpenChange={(visible) => {
          if (visible) nameInput.current?.focus();
        }}
        closable={!busy}
        keyboard={!busy}
        maskClosable={!busy}
        cancelText={t("common.cancel")}
        cancelButtonProps={{ disabled: busy }}
        onCancel={() => {
          setEditor(null);
          if (catalog) setError("");
          editorTrigger.current?.focus();
        }}
        okText={editedTab ? copy.save : copy.create}
        okButtonProps={{ disabled: locked || !canSubmit }}
        confirmLoading={busy}
        onOk={submitTab}
      >
        <div className={styles.newTabFields}>
          <div className={styles.newTabField}>
            <label htmlFor={nameInputId}>
              {editedTab ? copy.name : copy.createName}
            </label>
            <Input
              id={nameInputId}
              ref={nameInput}
              maxLength={80}
              disabled={locked}
              value={editor?.name ?? ""}
              onChange={(event) =>
                editor && setEditor({ ...editor, name: event.target.value })
              }
              onPressEnter={(event) => {
                if (!event.nativeEvent.isComposing) submitTab();
              }}
            />
          </div>
          <div className={styles.newTabField}>
            <span>{copy.icon}</span>
            <EmojiPicker
              label={copy.chooseIcon}
              options={tabIconOptions}
              value={editor?.icon}
              onChange={(icon) => editor && setEditor({ ...editor, icon })}
              disabled={locked}
            />
          </div>
          {error && <Alert showIcon type="error" message={error} />}
        </div>
      </Modal>
    </Drawer>
  );
}
