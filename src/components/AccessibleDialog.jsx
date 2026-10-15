import { useEffect, useRef } from "react";

export default function AccessibleDialog({ children, label, className, onClose }) {
  const root = useRef(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const viewport = window.visualViewport;
    const size = () => {
      root.current?.style.setProperty("--dialog-height", `${viewport?.height || window.innerHeight}px`);
      root.current?.style.setProperty("--dialog-top", `${viewport?.offsetTop || 0}px`);
    };
    size();
    viewport?.addEventListener("resize", size);
    viewport?.addEventListener("scroll", size);
    const focusable = () => [...root.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]')].filter((element) => element.getClientRects().length > 0);
    (focusable()[0] || root.current).focus({ preventScroll: true });
    const handleKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); close.current(); }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); root.current.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    const current = root.current;
    current.addEventListener("keydown", handleKey);
    return () => {
      current.removeEventListener("keydown", handleKey);
      viewport?.removeEventListener("resize", size);
      viewport?.removeEventListener("scroll", size);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  return <div ref={root} className={className} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>{children}</div>;
}
