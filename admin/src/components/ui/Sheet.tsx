import { useId, type ReactNode, type Ref, type RefObject } from "react";
import { Button } from "./Button";
import styles from "./Sheet.module.css";

/** One subject on the page: a white sheet whose grey head names it. */
export function Sheet(props: { title: string; aside?: ReactNode; headingRef?: Ref<HTMLHeadingElement>; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.sheet} aria-labelledby={id}>
      <div className={styles.head}>
        <h2 id={id} ref={props.headingRef} tabIndex={props.headingRef ? -1 : undefined}>{props.title}</h2>
        {props.aside}
      </div>
      {props.children}
    </section>
  );
}

/** The room inside a sheet or a tab for what brings no edges of its own. */
export function SheetBody(props: { children: ReactNode }) {
  return <div className={styles.body}>{props.children}</div>;
}

/** The room inside a sheet or a tab for a table: it runs to both edges, and its cells keep the distance instead. */
export function Flush(props: { children: ReactNode }) {
  return <div className={styles.flush}>{props.children}</div>;
}

/** The row of tabs and the open panel in one frame: `Tabs` first, then its panels. */
export function Folder(props: { children: ReactNode }) {
  return <div className={styles.folder}>{props.children}</div>;
}

/** A titled part of a sheet or a tab, set apart from the next one by a line. */
export function Group(props: { title: string; note?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h2 id={id}>{props.title}</h2>
      {props.children}
      {props.note ? <p className={styles.note}>{props.note}</p> : null}
    </section>
  );
}

/** What names a record at a glance: a few facts side by side in one frame. */
export function Strip(props: { children: ReactNode }) {
  return <dl className={styles.strip}>{props.children}</dl>;
}

/** Label and value on one line, so that a column is read down the labels or down the values. */
export function Terms(props: { children: ReactNode }) {
  return <div className={styles.room}><dl className={styles.terms}>{props.children}</dl></div>;
}

/**
 * One fact of a `Strip` or of `Terms`, left out when the record has no value for it. `code` is for an identifier: left to right.
 * `wide` gives it the whole line. `confidential` says that the other side of the market does not see it.
 */
export function Term(props: { label: string; code?: boolean; wide?: boolean; confidential?: boolean; children: ReactNode }) {
  const { children } = props;
  if (children === null || children === undefined || children === "" || children === false) return null;
  return (
    <div data-wide={props.wide || undefined}>
      <dt>{props.label}{props.confidential ? <> <span className={styles.tag}>محرمانه</span></> : null}</dt>
      <dd>{props.code ? <bdi dir="ltr">{children}</bdi> : children}</dd>
    </div>
  );
}

/**
 * What is read, and beside it where there is room what is done about it. Without that room the second part follows the first,
 * and `jump` leads to it from above without the long way down.
 */
export function Beside(props: { children: ReactNode; aside: ReactNode; jump?: { label: string; to: RefObject<HTMLElement | null> } | null }) {
  const { jump } = props;
  return (
    <div className={styles.room}>
      {jump ? <div className={styles.jump}><Button variant="secondary" block onClick={() => jump.to.current?.focus()}>{jump.label}</Button></div> : null}
      <div className={styles.beside} data-alone={props.aside ? undefined : true}>
        <div>{props.children}</div>
        {props.aside ? <div className={styles.aside}>{props.aside}</div> : null}
      </div>
    </div>
  );
}
