'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';

export function PasswordField({ label = 'Пароль', hint, invalid, value, onChange, autoComplete = 'current-password', required = true }: {
  label?: string;
  hint?: string;
  invalid?: boolean;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: 'current-password' | 'new-password' | 'off';
  required?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-field">
        <input id={id} name="password" className="input" type={visible ? 'text' : 'password'} autoComplete={autoComplete}
          required={required} value={value} onChange={event => onChange(event.target.value)} spellCheck={false}
          aria-invalid={invalid || undefined} aria-describedby={hint ? `${id}-hint` : undefined} />
        <button type="button" className="icon-button" aria-label={visible ? 'Приховати пароль' : 'Показати пароль'}
          onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
      </div>
      {hint && <span id={`${id}-hint`} className="hint">{hint}</span>}
    </div>
  );
}

export function Modal({ title, onClose, className = '', returnFocus, children }: {
  title: string;
  onClose: () => void;
  className?: string;
  returnFocus?: HTMLElement;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = returnFocus ?? document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [returnFocus]);

  return <dialog ref={ref} className={`dialog ${className}`} aria-labelledby={id} onCancel={event => {
    event.preventDefault();
    onClose();
  }}>
    <div className="section-head dialog-head">
      <h2 id={id}>{title}</h2>
      <button type="button" className="icon-button" aria-label="Закрити" onClick={onClose}><X size={18} /></button>
    </div>
    <div className="dialog-body">{children}</div>
  </dialog>;
}
