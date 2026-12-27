import { useEffect, useRef } from "react";
import type { PageHelp } from "../lib/admin-help";
import { Button } from "./ui/Button";
import styles from "./HelpPanel.module.css";

/** Beside the page there is room for the help; on a narrower screen it covers the page. */
const BESIDE = "(min-width: 1280px)";

/**
 * Help beside the page it explains. A native dialog: beside the page it leaves the page usable,
 * over the page it is modal. Closing returns the focus to the button that opened it.
 */
export function HelpPanel(props: { help: PageHelp; open: boolean; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const { open, onClose } = props;

  useEffect(() => {
    const dialog = box.current;
    if (!dialog || !open) return;
    const beside = window.matchMedia(BESIDE);
    const place = () => {
      dialog.close();
      if (beside.matches) dialog.show();
      else dialog.showModal();
    };
    place();
    // The help stays open when the window changes from one layout to the other.
    beside.addEventListener("change", place);
    return () => {
      beside.removeEventListener("change", place);
      dialog.close();
    };
  }, [open]);

  return (
    <dialog
      ref={box}
      className={styles.panel}
      aria-labelledby="admin-help-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className={styles.head}>
        <h2 id="admin-help-title" className={styles.title}>راهنما</h2>
        <Button variant="ghost" onClick={onClose}>بستن راهنما</Button>
      </div>
      <p className={styles.purpose}>{props.help.purpose}</p>
      {props.help.topics.map((topic) => (
        <section key={topic.title}>
          <h3 className={styles.topic}>{topic.title}</h3>
          <p className={styles.text}>{topic.text}</p>
        </section>
      ))}
    </dialog>
  );
}
