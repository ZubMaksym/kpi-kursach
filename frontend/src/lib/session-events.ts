const changeKey = 'videoconfpro.session-changed';

export function announceSessionChange() {
  try {
    // Other tabs revalidate the cookie. The notification contains no account data.
    window.localStorage.setItem(changeKey, crypto.randomUUID());
  } catch {
    // Foreground and action checks still work when browser storage is unavailable.
  }
}

export function observeSessionChange(listener: () => void) {
  function changed(event: StorageEvent) {
    if (event.key === changeKey) listener();
  }
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

export function observeSessionRecheck(onForeground: () => void, onChange = onForeground) {
  function visible() {
    if (document.visibilityState === 'visible') onForeground();
  }
  function restored(event: PageTransitionEvent) {
    if (event.persisted) onForeground();
  }
  const unsubscribe = observeSessionChange(onChange);
  window.addEventListener('focus', visible);
  window.addEventListener('pageshow', restored);
  document.addEventListener('visibilitychange', visible);
  return () => {
    unsubscribe();
    window.removeEventListener('focus', visible);
    window.removeEventListener('pageshow', restored);
    document.removeEventListener('visibilitychange', visible);
  };
}
