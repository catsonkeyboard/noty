import { useLayoutEffect, useRef, type ReactNode } from "react";

type Props = {
  label: string;
  listDialog?: boolean;
  onDismiss: () => void;
  children: ReactNode;
};

const controls = ":is(button, input, textarea, select, a[href], [tabindex]):not(:disabled):not([tabindex='-1'])";

/** A native modal keeps the editor inert, including during asynchronous panel loading. */
export function Modal({ label, listDialog, onDismiss, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    dialog.showModal();
    if (!dialog.contains(document.activeElement)) dialog.querySelector<HTMLElement>(controls)?.focus();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      data-list-dialog={listDialog || undefined}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none items-start justify-center bg-transparent px-3 pt-[min(12vh,6rem)] pb-3 text-foreground open:flex backdrop:bg-black/40"
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onDismiss();
        } else if (event.key === "Tab") {
          const items = event.currentTarget.querySelectorAll<HTMLElement>(controls);
          const first = items[0];
          const last = items[items.length - 1];
          if (event.target === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first)?.focus();
          }
        }
      }}
    >
      {children}
    </dialog>
  );
}
