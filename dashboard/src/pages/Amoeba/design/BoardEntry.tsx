import { lazy, Suspense, useEffect, useState } from "react";
import { Alert, Button, Spin } from "antd";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { amoebaDesignApi } from "../../../api/modules/amoebaDesign";
import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { BoardPeriodProvider } from "../BoardPeriod";

const LegacyBoard = lazy(() => import("../versions/BoardHost"));
const DesignBoard = lazy(() => import("./DesignBoard"));

export default function BoardEntry() {
  const [params] = useSearchParams();
  const user = useCurrentUser();
  const { t } = useTranslation();
  const [entry, setEntry] = useState<"legacy" | "design" | "failed" | null>(
    null,
  );
  const [retry, setRetry] = useState(0);
  const override =
    params.has("version") || params.get("legacy") === "1"
      ? "legacy"
      : params.get("layout") === "design" || params.has("design")
      ? "design"
      : null;
  useEffect(() => {
    if (override) return;
    let live = true;
    amoebaDesignApi.entry().then(
      (result) => {
        if (live) setEntry(result.entry);
      },
      () => {
        if (live) setEntry("failed");
      },
    );
    return () => {
      live = false;
    };
  }, [override, retry]);
  const selected = override ?? entry;
  if (!selected) return <Spin />;
  if (selected === "failed")
    return (
      <Alert
        type="error"
        showIcon
        message={t("amoeba.designHost.loadError")}
        action={
          <Button onClick={() => setRetry(retry + 1)}>
            {t("amoeba.designHost.retry")}
          </Button>
        }
      />
    );
  return (
    <Suspense fallback={<Spin />}>
      {selected === "legacy" ? (
        <LegacyBoard />
      ) : (
        <BoardPeriodProvider>
          <DesignBoard key={user?.id} />
        </BoardPeriodProvider>
      )}
    </Suspense>
  );
}
