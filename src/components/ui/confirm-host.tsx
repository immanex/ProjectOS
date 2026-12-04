import { useEffect, useRef, useState } from "react";
import { Button } from "./button";
import { settleConfirm, useConfirmStore, type ConfirmOptions } from "./confirm";
import { Dialog, DialogContent } from "./dialog";

/** Mount once near the root. Renders whatever confirmAction() is waiting on. */
export function ConfirmHost() {
  const request = useConfirmStore((state) => state.request);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Keep the last copy on screen while the dialog animates closed.
  const [shown, setShown] = useState<ConfirmOptions | null>(null);
  if (request && request !== shown) setShown(request);

  useEffect(() => {
    useConfirmStore.setState((state) => ({ hosts: state.hosts + 1 }));
    return () => useConfirmStore.setState((state) => ({ hosts: state.hosts - 1 }));
  }, []);

  return (
    <Dialog onOpenChange={(open) => { if (!open) settleConfirm(false); }} open={Boolean(request)}>
      {shown && (
        <DialogContent
          description={shown.description}
          footer={
            <>
              <Button onClick={() => settleConfirm(false)} ref={cancelRef} variant="outline">{shown.cancelLabel ?? "Cancel"}</Button>
              <Button onClick={() => settleConfirm(true)} variant={shown.tone === "danger" ? "danger" : "primary"}>{shown.confirmLabel}</Button>
            </>
          }
          hideClose
          onOpenAutoFocus={(event) => { event.preventDefault(); cancelRef.current?.focus(); }}
          role="alertdialog"
          size="sm"
          title={shown.title}
        />
      )}
    </Dialog>
  );
}
