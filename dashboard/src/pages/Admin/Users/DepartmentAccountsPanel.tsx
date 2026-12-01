import { useEffect, useState } from "react";
import { Alert, App, Button, List, Select, Space, Spin } from "antd";
import { useTranslation } from "react-i18next";
import {
  departmentsApi,
  type DepartmentAccount,
} from "../../../api/modules/departments";
import { apiErrorMessage } from "../../../utils/apiError";
import styles from "./index.module.less";

export default function DepartmentAccountsPanel({
  departmentId,
}: {
  departmentId: number;
}) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [accounts, setAccounts] = useState<DepartmentAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<number>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(false);
    departmentsApi
      .accounts(departmentId)
      .then(
        (rows) => {
          if (active) setAccounts(rows);
        },
        () => {
          if (active) setError(true);
        },
      )
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [departmentId, retry]);

  async function changeMembership(userId: number, assigned: boolean) {
    setSaving(true);
    try {
      if (assigned) await departmentsApi.addAccount(departmentId, userId);
      else await departmentsApi.removeAccount(departmentId, userId);
      setAccounts((current) =>
        current.map((user) =>
          user.id === userId ? { ...user, assigned } : user,
        ),
      );
      if (assigned) setSelected(undefined);
    } catch (exc) {
      void message.error(apiErrorMessage(exc, t("common.saveFailed"), t));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Spin />;
  if (error)
    return (
      <Alert
        type="error"
        showIcon
        message={t("adminUsers.departments.accounts.loadFailed")}
        action={
          <Button onClick={() => setRetry((n) => n + 1)}>
            {t("common.refresh")}
          </Button>
        }
      />
    );
  const label = (user: DepartmentAccount) =>
    user.display_name && user.display_name !== user.username
      ? `${user.display_name} (${user.username})`
      : user.username;
  const pickerLabel = t("adminUsers.departments.accounts.select");
  return (
    <>
      <div className={styles.departmentAccountPicker}>
        <Select<number>
          aria-label={pickerLabel}
          placeholder={pickerLabel}
          showSearch
          allowClear
          optionFilterProp="label"
          value={selected}
          onChange={setSelected}
          disabled={saving}
          options={accounts
            .filter((user) => !user.assigned && !user.disabled)
            .map((user) => ({ value: user.id, label: label(user) }))}
        />
        <Button
          type="primary"
          disabled={selected === undefined || saving}
          onClick={() =>
            selected !== undefined && void changeMembership(selected, true)
          }
        >
          {t("adminUsers.departments.accounts.add")}
        </Button>
      </div>
      <List
        dataSource={accounts.filter((user) => user.assigned)}
        rowKey="id"
        locale={{ emptyText: t("adminUsers.departments.accounts.empty") }}
        renderItem={(user) => (
          <List.Item
            actions={[
              <Button
                key="remove"
                type="link"
                disabled={saving}
                onClick={() => void changeMembership(user.id, false)}
              >
                {t("adminUsers.departments.accounts.remove")}
              </Button>,
            ]}
          >
            <Space>
              {label(user)}
              {user.disabled && t("adminUsers.departments.disabled")}
            </Space>
          </List.Item>
        )}
      />
    </>
  );
}
