import type { ButtonHTMLAttributes, ComponentChildren, InputHTMLAttributes } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { tr } from '../lib/i18n';
import { ICONS } from './icons.gen';

export type IconName = keyof typeof ICONS;

export const Icon = ({ name, size = 22 }: { name: IconName; size?: number }) => (
  <svg class="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />
);

/** The mark: a registration bullseye that doubles as an eye. */
export const Logo = ({ size = 34 }: { size?: number }) => (
  <svg class="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="16" cy="16" r="12.5" fill="none" stroke="currentColor" stroke-width="5" />
    <circle class="pupil" cx="16" cy="16" r="5" fill="var(--pen)" />
  </svg>
);

/** A pen scribble that fills a circle of radius 10 around the origin. */
export const SCRIBBLE = 'M-7.5 -5.2 L3.4 -8.4 L-8.6 -2.4 L8.2 -5 L-9 1 L9 -1.2 L-8.4 4.4 L8.6 2.6 L-6.6 7.2 L7 6 L-1.5 9';

export function Bubble({ on, label, tone, ...rest }: { on: boolean; label: string; tone?: 'good' | 'bad' } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'label'>) {
  return (
    <button type="button" class={`bubble ${on ? 'on' : ''} ${tone ?? ''}`} aria-pressed={on} {...rest}>
      <span class="bubble-l">{label}</span>
      <svg viewBox="-12 -12 24 24" aria-hidden="true">
        <path d={SCRIBBLE} pathLength={1} />
      </svg>
    </button>
  );
}

export type ButtonProps = {
  icon?: IconName;
  kind?: 'primary' | 'plain' | 'quiet' | 'danger';
  small?: boolean;
  busy?: boolean;
  href?: string;
  children?: ComponentChildren;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'icon'>;

export function Button({ icon, kind = 'plain', small, busy, href, children, class: cls, ...rest }: ButtonProps) {
  const c = `btn ${kind} ${small ? 'small' : ''} ${children ? '' : 'only'} ${cls ?? ''}`;
  const inner = (
    <>
      {busy ? <span class="spin" /> : icon && <Icon name={icon} size={small ? 18 : 21} />}
      {children && <span>{children}</span>}
    </>
  );
  if (href) return <a class={c} href={href} {...(rest as object)}>{inner}</a>;
  return <button type="button" class={c} {...rest} disabled={rest.disabled || busy}>{inner}</button>;
}

export function Field({ label, hint, children, wide }: { label: string; hint?: ComponentChildren; children: (id: string) => ComponentChildren; wide?: boolean }) {
  const id = useId();
  return (
    <div class={`field ${wide ? 'wide' : ''}`}>
      <label for={id}>{label}</label>
      {children(id)}
      {hint && <p class="hint">{hint}</p>}
    </div>
  );
}

/** Text that is saved as it is typed, without fighting the caret. */
export function TextInput({ value, onValue, ...rest }: { value: string; onValue: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value'>) {
  const [draft, set] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) set(value);
  }, [value]);
  return (
    <input
      class="input"
      {...(rest as object)}
      value={draft}
      onFocus={() => (focused.current = true)}
      onBlur={() => {
        focused.current = false;
        set(value);
      }}
      onInput={(e) => {
        const v = e.currentTarget.value;
        set(v);
        onValue(v);
      }}
    />
  );
}

export function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { v: T; t: string; off?: boolean }[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset class="choice">
      <legend>{label}</legend>
      <div class="choice-row">
        {options.map((o) => (
          <label key={o.v} class={o.off ? 'off' : ''}>
            <input type="radio" name={name} checked={o.v === value} disabled={o.off} onChange={() => onChange(o.v)} />
            <i />
            <span>{o.t}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Stepper({ value, min, max, step = 1, onChange, label }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; label: string }) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, v)));
  return (
    <div class="stepper" role="group" aria-label={label}>
      <button type="button" onClick={() => set(value - step)} disabled={value <= min} aria-label={tr('أقل', 'Less')}>−</button>
      <input
        inputMode="decimal"
        aria-label={label}
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => {
          const v = parseFloat(e.currentTarget.value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[,٫]/, '.'));
          if (Number.isFinite(v)) set(step >= 1 ? Math.round(v) : Math.round(v / step) * step);
          e.currentTarget.value = String(value);
        }}
      />
      <button type="button" onClick={() => set(value + step)} disabled={value >= max} aria-label={tr('أكثر', 'More')}>+</button>
    </div>
  );
}

export function Switch({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: ComponentChildren }) {
  return (
    <label class="switch">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.currentTarget.checked)} />
      <i />
      <span>{children}</span>
    </label>
  );
}

export function Modal({ onClose, title, children, wide, foot }: { onClose: () => void; title: ComponentChildren; children: ComponentChildren; wide?: boolean; foot?: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    const cancel = (e: Event) => {
      e.preventDefault();
      close.current();
    };
    d.addEventListener('cancel', cancel);
    return () => {
      d.removeEventListener('cancel', cancel);
      d.close();
    };
  }, []);
  return (
    <dialog ref={ref} class={`modal ${wide ? 'wide' : ''}`} onClick={(e) => e.target === ref.current && onClose()}>
      <div class="modal-in">
        <header>
          <h2>{title}</h2>
          <Button icon="close" kind="quiet" aria-label={tr('إغلاق', 'Close')} onClick={onClose} />
        </header>
        <div class="modal-body">{children}</div>
        {foot && <footer>{foot}</footer>}
      </div>
    </dialog>
  );
}

/* ---------- toasts ---------- */

interface Toast {
  id: number;
  text: string;
  bad?: boolean;
  action?: { label: string; run: () => void };
}
let toasts: Toast[] = [];
let paint: (() => void) | null = null;
let nextToast = 1;

export function toast(text: string, o: Omit<Toast, 'id' | 'text'> = {}) {
  const t = { id: nextToast++, text, ...o };
  toasts = [...toasts.slice(-2), t];
  paint?.();
  setTimeout(() => dismiss(t.id), o.action ? 8000 : 4000);
}
const dismiss = (id: number) => {
  toasts = toasts.filter((t) => t.id !== id);
  paint?.();
};

export function Toasts() {
  const [, bump] = useState(0);
  useEffect(() => {
    paint = () => bump((n) => n + 1);
    return () => void (paint = null);
  }, []);
  return (
    <div class="toasts" role="status">
      {toasts.map((t) => (
        <div key={t.id} class={`toast ${t.bad ? 'bad' : ''}`}>
          <span>{t.text}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                t.action!.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export const Empty = ({ icon, title, children }: { icon: IconName; title: string; children?: ComponentChildren }) => (
  <div class="empty">
    <Icon name={icon} size={44} />
    <h3>{title}</h3>
    {children}
  </div>
);
