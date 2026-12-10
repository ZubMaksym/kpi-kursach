'use client';

import { useState } from 'react';

export function Avatar({ name, url, size = 'small' }: { name: string; url?: string | null; size?: 'small' | 'large' | 'tile' }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const initials = name.trim().split(/\s+/u).slice(0, 2).map(part => [...part][0]).join('').toLocaleUpperCase('uk') || '?';
  const image = url && /^\/api\/(?:rooms|users)\//u.test(url) && failedUrl !== url;
  return <span className={`avatar avatar-${size}`} aria-hidden="true">{image
    // The avatar is served by the same-origin API.
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={url} alt="" onError={() => setFailedUrl(url)} /> : initials}</span>;
}
