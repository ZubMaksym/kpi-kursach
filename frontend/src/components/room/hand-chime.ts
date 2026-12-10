const duration = 0.14;

export function createHandChime() {
  let audio: AudioContext | undefined;
  let tone: OscillatorNode | undefined;

  function unlock() {
    const Audio = window.AudioContext;
    if (!Audio) return;
    try {
      audio ??= new Audio();
      if (audio.state !== 'running' && audio.state !== 'closed') void audio.resume().catch(() => {});
    } catch {
      // Unavailable sound does not prevent the room from showing the raised hand.
    }
  }

  function userGesture(event: Event) {
    if (event.isTrusted) unlock();
  }

  window.addEventListener('click', userGesture, true);
  window.addEventListener('keydown', userGesture, true);
  // Joining the call already activated the document in browsers with sticky activation.
  if (navigator.userActivation?.hasBeenActive) unlock();

  return {
    play() {
      // Never queue a notification for a later gesture or overlap notifications.
      if (audio?.state !== 'running' || tone) return;
      const now = audio.currentTime;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      tone = oscillator;
      oscillator.frequency.value = 660;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.045, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
        if (tone === oscillator) tone = undefined;
      };
      oscillator.start(now);
      oscillator.stop(now + duration);
    },
    dispose() {
      window.removeEventListener('click', userGesture, true);
      window.removeEventListener('keydown', userGesture, true);
      tone?.stop();
      if (audio && audio.state !== 'closed') void audio.close().catch(() => {});
    },
  };
}
