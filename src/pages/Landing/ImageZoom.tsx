/**
 * The screenshots of the landing page open large on a click.
 * ZoomableImage is the image on the page. ImageLightbox shows the large image.
 * The close button, a click outside the image and the Escape key
 * bring the visitor back to the page.
 */

import { useEffect, useRef, type ReactElement } from 'react';
import styles from './landing.module.css';

export interface ZoomImage {
  src: string;
  alt: string;
  width: number;
  height: number;
}

interface ZoomableImageProps {
  image: ZoomImage;
  openLabel: string;
  onOpen: (image: ZoomImage) => void;
  imageClassName?: string;
  isLazy?: boolean;
}

const ZOOM_ICON = (
  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.5 15.5L21 21" />
    <path d="M10.5 7.5v6" />
    <path d="M7.5 10.5h6" />
  </svg>
);

export function ZoomableImage({ image, openLabel, onOpen, imageClassName, isLazy = true }: ZoomableImageProps): ReactElement {
  return (
    <button
      type="button"
      className={styles.zoomable}
      aria-label={`${openLabel}: ${image.alt}`}
      onClick={() => onOpen(image)}
    >
      <img
        src={image.src}
        width={image.width}
        height={image.height}
        alt=""
        loading={isLazy ? 'lazy' : undefined}
        className={imageClassName}
      />
      <span className={styles.zoomBadge} aria-hidden="true">{ZOOM_ICON}</span>
    </button>
  );
}

interface ImageLightboxProps {
  image: ZoomImage;
  closeLabel: string;
  onClose: () => void;
}

export function ImageLightbox({ image, closeLabel, onClose }: ImageLightboxProps): ReactElement {
  const closeRef = useRef<HTMLButtonElement>(null);

  /**
   * The focus goes to the close button, so the Enter key closes the image again.
   * The page under the image does not scroll while the image is open.
   * When the image closes, the focus goes back to the image that opened it.
   */
  useEffect(() => {
    const opener: Element | null = document.activeElement;
    const previousOverflow: string = document.body.style.overflow;

    closeRef.current?.focus();
    document.body.style.overflow = 'hidden';

    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        onClose();
      }
    }

    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      document.body.style.overflow = previousOverflow;
      if (opener instanceof HTMLElement) {
        opener.focus();
      }
    };
  }, [onClose]);

  return (
    <div className={styles.lightbox} role="dialog" aria-modal="true" aria-label={image.alt} onClick={onClose}>
      <button ref={closeRef} type="button" className={styles.lightboxClose} onClick={onClose}>
        {closeLabel}
      </button>
      <img src={image.src} width={image.width} height={image.height} alt={image.alt} />
    </div>
  );
}
