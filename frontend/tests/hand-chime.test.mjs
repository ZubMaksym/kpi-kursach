import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHandChime } from '../src/components/room/hand-chime.ts';

test('hand audio stays silent while blocked and releases the oscillator and activation listeners', () => {
  const listeners = new Map();
  const started = [];
  const stopped = [];
  const levels = [];
  let contextsCreated = 0;
  let oscillator;

  class Audio {
    currentTime = 10;
    state = 'suspended';

    resume() { return Promise.resolve(); }

    createOscillator() {
      oscillator = {
        frequency: {},
        connect: destination => destination,
        disconnect() {},
        start: at => started.push(at),
        stop: at => stopped.push(at),
      };
      return oscillator;
    }

    createGain() {
      return {
        connect() {},
        disconnect() {},
        gain: {
          setValueAtTime: value => levels.push(value),
          linearRampToValueAtTime: value => levels.push(value),
          exponentialRampToValueAtTime: value => levels.push(value),
        },
      };
    }

    close() { this.state = 'closed'; return Promise.resolve(); }
  }

  const audio = new Audio();
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    AudioContext: function () { contextsCreated += 1; return audio; },
    addEventListener: (name, listener) => listeners.set(name, listener),
    removeEventListener: name => listeners.delete(name),
  } });
  try {
    const chime = createHandChime();
    listeners.get('click')({ isTrusted: false });
    assert.equal(contextsCreated, 0);
    listeners.get('click')({ isTrusted: true });
    assert.equal(contextsCreated, 1);
    chime.play();
    assert.deepEqual(started, []);

    audio.state = 'running';
    assert.deepEqual(started, []);
    chime.play();
    chime.play();
    assert.deepEqual(started, [10]);
    assert.deepEqual(stopped, [10.14]);
    assert.deepEqual(levels, [0, 0.045, 0.0001]);

    oscillator.onended();
    audio.currentTime = 11;
    chime.play();
    assert.deepEqual(started, [10, 11]);

    chime.dispose();
    assert.equal(stopped.at(-1), undefined);
    assert.equal(audio.state, 'closed');
    assert.equal(listeners.size, 0);
  } finally {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
