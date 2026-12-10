import Link from 'next/link';
import { AlertCircle, CheckCircle2, LoaderCircle, Video } from 'lucide-react';

export { Avatar } from './avatar';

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
