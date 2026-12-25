import { useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AVATAR_OPTIONS, makeAvatar } from '../lib/avatars';

interface AvatarPickerProps {
  name: string;
  value: number;
  onChange: (seed: number) => void;
  disabled?: boolean;
}

export function AvatarPicker({ name, value, onChange, disabled = false }: AvatarPickerProps) {
  const pickerRef = useRef<HTMLDivElement>(null);
  const selectedIndex = Math.max(
    0,
    AVATAR_OPTIONS.findIndex((option) => option.seed === value),
  );
  const selected = AVATAR_OPTIONS[selectedIndex];

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return;
    let nextIndex = index;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % AVATAR_OPTIONS.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + AVATAR_OPTIONS.length) % AVATAR_OPTIONS.length;
    } else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = AVATAR_OPTIONS.length - 1;
    else return;
    event.preventDefault();
    onChange(AVATAR_OPTIONS[nextIndex].seed);
    pickerRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]?.focus();
  };

  return (
    <>
      <div className="avatar-picker" role="radiogroup" aria-label="Profile picture choices" ref={pickerRef}>
        {AVATAR_OPTIONS.map((option, index) => {
          const active = option.seed === selected.seed;
          return (
            <button
              type="button"
              role="radio"
              key={option.seed}
              className={`avatar-choice ${active ? 'is-selected' : ''}`}
              onClick={() => onChange(option.seed)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              aria-label={`Profile picture: ${option.label}`}
              aria-checked={active}
              title={option.label}
              tabIndex={active ? 0 : -1}
              disabled={disabled}
            >
              <img src={makeAvatar(name, option.seed)} alt="" />
            </button>
          );
        })}
      </div>
      <p className="avatar-picker-caption" aria-live="polite">
        {selected.label}
      </p>
    </>
  );
}
