import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import {
  Alert,
  Button,
  Divider,
  Drawer,
  Input,
  Segmented,
  Select,
  Spin,
  Switch,
  Tag,
  Typography,
} from "antd";
import { GripVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  amoebaDesignApi,
  type DesignAccess,
  type DesignCatalog,
  type DesignGrants,
  type DesignViewScope,
} from "@/api/modules/amoebaDesign";
import { apiErrorMessage, parseApiError } from "@/utils/apiError";
import { tabManagementText } from "./tabManagementText";
import styles from "./TabManagement.module.less";

interface Props {
  open: boolean;
  onClose: () => void;
  onChange: () => void;
  onDesign?: (tabId: string) => void;
}

type Copy = typeof tabManagementText.en;
type ManagedTab = DesignCatalog["tabs"][number];

function GrantList<T extends string | number>({
  label,
  options,
  granted,
  disabled,
  copy,
  onUpdate,
}: {
  label: string;
  options: { id: T; name: string }[];
  granted: T[];
  disabled: boolean;
  copy: Copy;
  onUpdate: (ids: T[], accountId?: T) => void;
}) {
  const [candidate, setCandidate] = useState<T>();
  const available = options.filter(({ id }) => !granted.includes(id));
  const canGrant = available.some(({ id }) => id === candidate);

  return (
    <section className={styles.section} aria-label={label}>
      <Typography.Text strong>{label}</Typography.Text>
      {granted.length ? (
        <ul className={styles.list}>
          {granted.map((id) => {
            const name = options.find((option) => option.id === id)?.name ?? id;
            return (
              <li className={styles.row} key={id}>
                <span>{name}</span>
                <Button
                  size="small"
                  aria-label={`${copy.revoke} · ${name}`}
                  disabled={disabled}
                  onClick={() =>
                    onUpdate(
                      granted.filter((item) => item !== id),
                      id,
                    )
                  }
                >
                  {copy.revoke}
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <Typography.Text type="secondary">{copy.noGrants}</Typography.Text>
      )}
      <div className={styles.control}>
        <Select<T>
          className={styles.principalSelect}
          aria-label={label}
          placeholder={label}
          value={canGrant ? candidate : undefined}
          disabled={disabled || !available.length}
          showSearch
          optionFilterProp="label"
          options={available.map(({ id, name }) => ({
            value: id,
            label: name,
          }))}
          onChange={setCandidate}
        />
        <Button
          aria-label={`${copy.add} · ${label}`}
          disabled={disabled || !canGrant}
          onClick={() => {
            if (candidate !== undefined)
              onUpdate([...granted, candidate], candidate);
          }}
        >
          {copy.add}
        </Button>
      </div>
    </section>
  );
}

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
    name?: string;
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
  const [name, setName] = useState(tab.name);
  const [inspected, setInspected] = useState<number>();
  const [access, setAccess] = useState<DesignAccess>("edit");
  const grants = access === "edit" ? tab.grants : tab.view_grants;
  const showGrants = access === "edit" || tab.view_scope === "selected";
  const account = catalog.users.find(({ id }) => id === inspected);
  const departmentLabels = new Map(
    catalog.departments.map(({ id, name }) => [id, name]),
  );
  const departments = catalog.departments.map(({ id, name, parent_id }) => ({
    id,
    name:
      parent_id !== null && departmentLabels.has(parent_id)
        ? `${departmentLabels.get(parent_id)} / ${name}`
        : name,
  }));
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
      <form
        className={styles.control}
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && name.trim() && name.trim() !== tab.name) {
            onUpdate({ name: name.trim() });
          }
        }}
      >
        <Input
          aria-label={copy.name}
          value={name}
          maxLength={80}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
        <Button
          htmlType="submit"
          disabled={busy || !name.trim() || name.trim() === tab.name}
        >
          {copy.rename}
        </Button>
      </form>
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
      <Segmented<DesignAccess>
        value={access}
        onChange={setAccess}
        disabled={busy}
        options={[
          { value: "edit", label: copy.editingAccess },
          { value: "view", label: copy.viewingAccess },
        ]}
      />
      {access === "view" && (
        <div className={styles.section}>
          <Typography.Text strong>{copy.viewScope}</Typography.Text>
          <Select<DesignViewScope>
            aria-label={copy.viewScope}
            value={tab.view_scope}
            disabled={busy}
            options={[
              { value: "all", label: copy.allViewers },
              { value: "selected", label: copy.selectedPrincipals },
            ]}
            onChange={(view_scope) => onUpdate({ view_scope })}
          />
          <Typography.Text type="secondary">
            {tab.view_scope === "all" ? copy.allViewersHint : copy.selectedHint}
          </Typography.Text>
        </div>
      )}
      {showGrants && (
        <>
          <Typography.Text type="secondary">{copy.grantHint}</Typography.Text>
          <div className={styles.grants} key={access}>
            <GrantList
              label={copy.roles}
              options={catalog.roles}
              granted={grants.role_ids}
              disabled={busy}
              copy={copy}
              onUpdate={(role_ids, roleId) => {
                if (
                  roleId &&
                  !role_ids.includes(roleId) &&
                  account?.role_id !== roleId
                ) {
                  setInspected(
                    catalog.users.find(({ role_id }) => role_id === roleId)?.id,
                  );
                }
                onGrants({ ...grants, role_ids }, grants, access);
              }}
            />
            <GrantList
              label={copy.accounts}
              options={catalog.users}
              granted={grants.user_ids}
              disabled={busy}
              copy={copy}
              onUpdate={(user_ids, accountId) => {
                // Keep the affected account visible when one of its grants is revoked.
                if (accountId !== undefined) setInspected(accountId);
                onGrants({ ...grants, user_ids }, grants, access);
              }}
            />
            <GrantList
              label={copy.departments}
              options={departments}
              granted={grants.department_ids}
              disabled={busy}
              copy={copy}
              onUpdate={(department_ids, id) => {
                if (
                  id !== undefined &&
                  !department_ids.includes(id) &&
                  !account?.department_ids.includes(id)
                ) {
                  setInspected(
                    catalog.users.find(({ department_ids }) =>
                      department_ids.includes(id),
                    )?.id,
                  );
                }
                onGrants({ ...grants, department_ids }, grants, access);
              }}
            />
          </div>
        </>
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
  const keyboardFocus = useRef<string>(undefined);
  const [dropTarget, setDropTarget] = useState<string>();
  const [newName, setNewName] = useState("");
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
        const conflict =
          parseApiError(reason)?.code === "AMOEBA_DESIGN_CONFLICT" ||
          (reason instanceof Error &&
            /^Request failed: 409\b/.test(reason.message));
        setError(
          conflict
            ? copy.conflict
            : apiErrorMessage(reason, copy.saveFailed, t),
        );
        if (conflict) await refreshCatalog();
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

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newName.trim();
    if (!name || busy || loading) return;
    void save(async () => {
      const result = await amoebaDesignApi.createTab(name);
      setSelected(result.id);
      setNewName("");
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

  const locked = busy || loading;
  useEffect(() => {
    if (locked || !keyboardFocus.current) return;
    chipButtons.current.get(keyboardFocus.current)?.focus();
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
      keyboard={!busy}
      maskClosable={!busy}
    >
      <div className={styles.sections}>
        {error && (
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
                <form className={styles.control} onSubmit={create}>
                  <Input
                    aria-label={copy.createName}
                    placeholder={copy.createName}
                    maxLength={80}
                    disabled={locked}
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                  />
                  <Button
                    type="primary"
                    htmlType="submit"
                    disabled={locked || !newName.trim()}
                  >
                    {copy.create}
                  </Button>
                </form>
                {catalog.tabs.length ? (
                  <>
                    <Typography.Text type="secondary">
                      {copy.orderHint}
                    </Typography.Text>
                    <ul className={styles.chips}>
                      {catalog.tabs.map((row, index) => (
                        <li
                          key={row.id}
                          data-drop={
                            dropTarget === row.id && dragging !== row.id
                          }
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
                            type={row.id === tab?.id ? "primary" : "default"}
                            shape="round"
                            aria-label={`${row.name} ${
                              row.enabled ? copy.enabled : copy.disabled
                            }`}
                            aria-pressed={row.id === tab?.id}
                            aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"
                            disabled={locked}
                            onKeyDown={(event) => {
                              if (!event.altKey) return;
                              const previous = [
                                "ArrowLeft",
                                "ArrowUp",
                              ].includes(event.key);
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
                                event.dataTransfer.setData(
                                  "text/plain",
                                  row.id,
                                );
                              }
                              setDragging(row.id);
                              setSelected(row.id);
                            }}
                            onDragEnd={clearDrag}
                            onClick={() => setSelected(row.id)}
                          >
                            <GripVertical size={15} aria-hidden="true" />
                            <span>{row.name}</span>
                            {!row.enabled && (
                              <Tag style={{ margin: 0 }}>{copy.disabled}</Tag>
                            )}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <Typography.Text type="secondary">
                    {copy.noTabs}
                  </Typography.Text>
                )}
              </section>
              {tab && (
                <TabDetails
                  key={`${tab.id}:${tab.name}`}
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
    </Drawer>
  );
}
