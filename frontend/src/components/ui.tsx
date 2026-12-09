import Link from 'next/link';
import { AlertCircle, CheckCircle2, LoaderCircle, Video } from 'lucide-react';

export function SkipLink() {
  return <a href="#main" tabIndex={0} className="skip-link">До основного вмісту</a>;
}

export function Brand({ href = '/', light = false }: { href?: string; light?: boolean }) {
  return (
    <Link className={`brand${light ? ' brand-light' : ''}`} href={href} aria-label="VideoConfPro — головна">
      <span className="brand-mark"><Video size={19} aria-hidden="true" /></span>
      <span>VideoConf<span className="brand-accent">Pro</span></span>
    </Link>
  );
}

export function Notice({ children, success }: { children: React.ReactNode; success?: boolean }) {
  if (!children) return null;
  const Icon = success ? CheckCircle2 : AlertCircle;
  return <div role={success ? 'status' : 'alert'} className={`notice${success ? ' notice-success' : ''}`}><Icon size={17} aria-hidden="true" /><span>{children}</span></div>;
}

export function Loading({ label = 'Завантаження…' }: { label?: string }) {
  return <div className="loading" role="status"><LoaderCircle aria-hidden="true" size={22} className="spin" />{label}</div>;
}

export function Avatar({ name, url, size = 'small' }: { name: string; url?: string | null; size?: 'small' | 'large' | 'tile' }) {
  const initials = name.trim().split(/\s+/u).slice(0, 2).map(part => [...part][0]).join('').toLocaleUpperCase('uk') || '?';
  return <span className={`avatar avatar-${size}`} aria-hidden="true">{url
    // Uploaded avatars use an authenticated same-origin route.
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={url} alt="" /> : initials}</span>;
}
