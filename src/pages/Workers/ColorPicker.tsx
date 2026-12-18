import styles from './WorkerDrawer.module.css';
import { WORKER_COLORS } from './useWorkers';

export interface ColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  label: string;
  isDisabled?: boolean;
}

/**
 * The colour is the chip on the board. Squares show the choice better than a hex code.
 * A fixed list also stops a white chip on a white board.
 */
export default function ColorPicker({ value, onChange, label, isDisabled = false }: ColorPickerProps) {
  return (
    <div className={styles.colors} role="radiogroup" aria-label={label}>
      {WORKER_COLORS.map((color: string) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={color === value}
          aria-label={color}
          disabled={isDisabled}
          className={`${styles.colorDot}${color === value ? ` ${styles.colorOn}` : ''}`}
          style={{ background: color }}
          onClick={(): void => onChange(color)}
        />
      ))}
    </div>
  );
}
