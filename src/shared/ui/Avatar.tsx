import styles from "./Avatar.module.css";

type Props = {
  name: string;
  size?: "sm" | "md";
  muted?: boolean;
  className?: string;
};

export function initialsOf(name: string) {
  const parts = name
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  const named = parts.filter((part) => !/^\d+$/.test(part));
  const used = named.length > 0 ? named : parts;
  const letters = used.length > 1 ? `${used[0][0]}${used[used.length - 1][0]}` : (used[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

export function Avatar({ name, size = "md", muted = false, className }: Props) {
  return (
    <span
      className={[styles.avatar, size === "sm" ? styles.small : undefined, muted ? styles.muted : undefined, className]
        .filter(Boolean)
        .join(" ")}
      aria-hidden="true"
    >
      {initialsOf(name)}
    </span>
  );
}
