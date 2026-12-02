import React from 'react';
import { Apple, Globe, Laptop, Monitor, Smartphone, Tablet } from 'lucide-react';

/** Small brand marks for the browsers and systems a sign-in can come from (drawn here, so nothing is loaded from elsewhere). */
const box = 'h-5 w-5 shrink-0';

export const BrowserLogo: React.FC<{ name: string; className?: string }> = ({ name, className = box }) => {
  switch (name) {
    case 'Chrome':
      return (
        <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Chrome">
          <circle cx="12" cy="12" r="11" fill="#DB4437" />
          <path d="M12 12 L22.6 6 A11 11 0 0 1 17.5 21.5 Z" fill="#F4B400" />
          <path d="M12 12 L17.5 21.5 A11 11 0 0 1 1.4 17 Z" fill="#0F9D58" />
          <circle cx="12" cy="12" r="4.6" fill="#fff" />
          <circle cx="12" cy="12" r="3.4" fill="#4285F4" />
        </svg>
      );
    case 'Edge':
      return (
        <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Edge">
          <circle cx="12" cy="12" r="11" fill="#0F7BC0" />
          <path d="M5 13c0-4 3-7 7-7 3.5 0 6 2.2 6 5.2 0 1.6-1 2.6-2.6 2.6H9.5c.4 2 2.1 3.2 4.4 3.2 1.5 0 2.8-.4 4-1.2-1.1 2.5-3.6 4.2-6.6 4.2C7.9 20 5 17 5 13Z" fill="#3DD3B5" />
        </svg>
      );
    case 'Firefox':
      return (
        <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Firefox">
          <circle cx="12" cy="12" r="11" fill="#FF7139" />
          <path d="M6 13a6 6 0 0 0 12 0c0-3-1.5-4.5-3-5.5.3 1.5-.5 2.5-1.5 2.7C14 8.5 12.5 6 10 5.5 10.6 7 9.5 8.2 8.5 9 7 10 6 11 6 13Z" fill="#FFCB2E" />
        </svg>
      );
    case 'Safari':
      return (
        <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Safari">
          <circle cx="12" cy="12" r="11" fill="#1B9CF2" />
          <path d="M12 12 8 16l2.5-5.5L16 8Z" fill="#fff" />
          <path d="M12 12 16 8l-2.5 5.5L8 16Z" fill="#FF3B30" />
        </svg>
      );
    case 'Opera':
      return (
        <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Opera">
          <circle cx="12" cy="12" r="11" fill="#FF1B2D" />
          <ellipse cx="12" cy="12" rx="3.4" ry="6.4" fill="#fff" />
        </svg>
      );
    case 'Samsung Internet':
      return (
        <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Samsung Internet">
          <circle cx="12" cy="12" r="11" fill="#7B5CE5" />
          <circle cx="12" cy="12" r="5" fill="none" stroke="#fff" strokeWidth="2" />
        </svg>
      );
    default:
      return <Globe className={`${className} text-[var(--tm-ink-muted)]`} aria-label="Browser" />;
  }
};

export const OsLogo: React.FC<{ name: string; className?: string }> = ({ name, className = box }) => {
  switch (name) {
    case 'Windows':
      return (
        <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Windows">
          <path fill="#0078D4" d="M2 4.5 10.5 3.3v8.1H2zM11.6 3.1 22 1.6v9.8H11.6zM2 12.6h8.5v8.1L2 19.5zM11.6 12.6H22v9.8l-10.4-1.5z" />
        </svg>
      );
    case 'macOS':
    case 'iOS':
      return <Apple className={`${className} text-[var(--tm-ink)]`} aria-label={name} />;
    case 'Android':
      return (
        <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Android">
          <path fill="#3DDC84" d="M6 10a6 6 0 0 1 12 0v7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 17Z" />
          <circle cx="9.3" cy="8.2" r=".9" fill="#fff" />
          <circle cx="14.7" cy="8.2" r=".9" fill="#fff" />
        </svg>
      );
    case 'Linux':
    case 'ChromeOS':
      return <Monitor className={`${className} text-[var(--tm-ink-soft)]`} aria-label={name} />;
    default:
      return <Laptop className={`${className} text-[var(--tm-ink-muted)]`} aria-label="Device" />;
  }
};

export const DeviceKindIcon: React.FC<{ kind: string; className?: string }> = ({ kind, className = box }) =>
  kind === 'Mobile' ? <Smartphone className={`${className} text-[var(--tm-ink-soft)]`} /> : kind === 'Tablet' ? <Tablet className={`${className} text-[var(--tm-ink-soft)]`} /> : <Laptop className={`${className} text-[var(--tm-ink-soft)]`} />;
