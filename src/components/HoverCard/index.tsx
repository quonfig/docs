import React from "react";
import styles from "./styles.module.css";

type Props = {
  /** Heading shown at the top of the card. */
  title?: string;
  /** Label and detail pairs, one per row. */
  items: [string, string][];
  /** The inline text the reader hovers or focuses. */
  children: React.ReactNode;
};

/**
 * An inline term that shows a small card of details on hover or keyboard
 * focus. CSS only, so it works without JavaScript and in the static build.
 */
export default function HoverCard({ title, items, children }: Props) {
  return (
    <span className={styles.wrap} tabIndex={0}>
      <span className={styles.term}>{children}</span>
      <span className={styles.card} role="tooltip">
        {title && <span className={styles.title}>{title}</span>}
        {items.map(([label, detail]) => (
          <span className={styles.row} key={label}>
            <span className={styles.label}>{label}</span>
            <span className={styles.detail}>{detail}</span>
          </span>
        ))}
      </span>
    </span>
  );
}
