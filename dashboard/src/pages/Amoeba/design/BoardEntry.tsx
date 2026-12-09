import { useCurrentUser } from "../../../hooks/useCurrentUser";
import { BoardPeriodProvider } from "../BoardPeriod";
import DesignBoard from "./DesignBoard";

export default function BoardEntry() {
  const user = useCurrentUser();
  return (
    <BoardPeriodProvider>
      <DesignBoard key={user?.id} />
    </BoardPeriodProvider>
  );
}
