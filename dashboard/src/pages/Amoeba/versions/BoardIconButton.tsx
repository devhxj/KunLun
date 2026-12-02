import { forwardRef, useId } from "react";
import { Button, Tooltip, type ButtonProps } from "antd";

export const BoardIconButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, "children"> & { label: string }
>(function BoardIconButton({ label, ...props }, ref) {
  const hintId = useId();
  return (
    <Tooltip
      id={hintId}
      title={label}
      trigger={["hover", "focus"]}
      placement="bottom"
    >
      <Button {...props} ref={ref} aria-label={label} />
    </Tooltip>
  );
});
