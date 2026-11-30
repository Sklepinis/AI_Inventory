import { User } from "../types";

const PALETTE = ["#4f7df5", "#10b981", "#f59e0b", "#ec4899", "#8b5cf6", "#06b6d4", "#ef4444"];

/** Profile photo, or initials on a coloured background (colour depends on the user ID). */
export default function Avatar({ user, size = 40, className = "" }: {
  user: Pick<User, "id" | "name" | "email" | "avatar_url">; size?: number; className?: string;
}) {
  const label = (user.name || user.email).trim();
  const initials = label.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  const style = { width: size, height: size, fontSize: size * 0.38 };
  if (user.avatar_url)
    return <img src={user.avatar_url} alt={label} style={style} className={`shrink-0 rounded-full object-cover ${className}`} />;
  return (
    <span style={{ ...style, background: PALETTE[user.id % PALETTE.length] }} aria-label={label}
          className={`inline-grid shrink-0 place-items-center rounded-full font-semibold text-white ${className}`}>{initials}</span>
  );
}
