import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './Tooltip.module.css';

export interface TooltipProps {
  /** The text or the elements that the bubble shows. */
  content: ReactNode;
  /** The element that the tooltip describes. */
  children: ReactNode;
}

interface BubblePosition {
  top: number;
  left: number;
  isBelow: boolean;
}

const GAP_PX = 8;

/**
 * Above the anchor is the usual position.
 * Near the top of the window there is no room, thus the bubble goes below.
 */
const MIN_ROOM_ABOVE_PX = 80;

function positionFor(anchor: HTMLElement): BubblePosition {
  const box: DOMRect = anchor.getBoundingClientRect();
  const isBelow: boolean = box.top < MIN_ROOM_ABOVE_PX;

  return {
    top: isBelow ? box.bottom + GAP_PX : box.top - GAP_PX,
    left: box.left + box.width / 2,
    isBelow,
  };
}

/**
 * A bubble with more information about one element.
 * The bubble shows on pointer hover and on keyboard focus.
 *
 * The bubble renders in the document body.
 * Thus a table or a card that hides its overflow does not cut the bubble.
 */
export default function Tooltip({ content, children }: TooltipProps) {
  const bubbleId: string = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<BubblePosition | null>(null);

  const show = useCallback((): void => {
    if (anchorRef.current) {
      setPosition(positionFor(anchorRef.current));
    }
  }, []);

  const hide = useCallback((): void => {
    setPosition(null);
  }, []);

  const isVisible: boolean = position !== null;

  useEffect(() => {
    if (!isVisible) {
      return undefined;
    }

    const hideOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        hide();
      }
    };

    /**
     * A scroll moves the anchor, but the bubble has a fixed position.
     * Thus we hide the bubble when something scrolls.
     */
    window.addEventListener('scroll', hide, true);
    window.addEventListener('keydown', hideOnEscape);

    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('keydown', hideOnEscape);
    };
  }, [isVisible, hide]);

  return (
    <span
      ref={anchorRef}
      className={styles.anchor}
      aria-describedby={isVisible ? bubbleId : undefined}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {children}
      {position && createPortal(
        <div
          id={bubbleId}
          role="tooltip"
          className={position.isBelow ? `${styles.bubble} ${styles.below}` : styles.bubble}
          style={{ top: position.top, left: position.left }}
        >
          {content}
        </div>,
        document.body,
      )}
    </span>
  );
}
