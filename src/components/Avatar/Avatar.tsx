/**
 * The face of a worker: the photo when there is one, the initials on the
 * worker's colour when there is not. One component for the sidebar, the
 * board, the ticket page, the lists and the staff screen, so a photo set in
 * one place shows in every place.
 *
 * The link of the photo comes from the AvatarUrls context: the shell signs
 * the links of the whole team in one call. A chip that has a path but no
 * link yet shows the initials until the link lands.
 */

import { useAvatarUrl } from './useAvatarUrls';
import styles from './Avatar.module.css';

export interface AvatarProps {
  initials: string;
  color: string;
  /** The object path of the photo. Null or undefined shows the initials. */
  avatarPath?: string | null;
  /** A local link shown in place of the stored photo: a picture chosen in a form, not saved yet. */
  previewUrl?: string | null;
  /** The diameter in pixels. Default 28. */
  size?: number;
  className?: string;
  title?: string;
  /** The text for a screen reader. Empty hides the element from it. */
  label?: string;
}

export default function Avatar({
  initials, color, avatarPath, previewUrl, size = 28, className, title, label,
}: AvatarProps) {
  const storedUrl: string | null = useAvatarUrl(avatarPath ?? null);
  const url: string | null = previewUrl ?? storedUrl;
  const classes: string = [styles.avatar, className].filter(Boolean).join(' ');
  const dimensions = { width: size, height: size, fontSize: Math.round(size * 0.46) };

  if (url) {
    return (
      <span className={classes} style={{ ...dimensions, background: color }} title={title} aria-label={label} aria-hidden={label ? undefined : true}>
        <img className={styles.photo} src={url} alt={label ?? ''} width={size} height={size} />
      </span>
    );
  }

  return (
    <span className={classes} style={{ ...dimensions, background: color }} title={title} aria-label={label} aria-hidden={label ? undefined : true}>
      {initials}
    </span>
  );
}
