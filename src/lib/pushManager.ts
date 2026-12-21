import type { DeviceTokenRegistration, NotificationPreferences } from './types';

const TOKEN_STORAGE_KEY = 'facepoi_campus_device_token';

/**
 * Synthesizes an elegant in-app notification chime using Web Audio API
 * (no external mp3 or wav files required).
 */
export function playNotificationChime(): void {
  try {
    const AudioContextClass =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    // First note: C6 (1046.5 Hz)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(1046.5, now);
    gain1.gain.setValueAtTime(0.08, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.15);

    // Second note: G6 (1567.98 Hz)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1567.98, now + 0.08);
    gain2.gain.setValueAtTime(0.09, now + 0.08);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.08);
    osc2.stop(now + 0.28);
  } catch {
    // Non-fatal if audio context is blocked by browser autoplay policy
  }
}

/**
 * Triggers device vibration pattern on supported mobile / Android devices
 */
export function triggerDeviceVibration(pattern: number[] = [80, 40, 80]): void {
  try {
    if ('vibrate' in navigator && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported
  }
}

/**
 * Checks whether current time falls within active quiet hours
 */
export function isWithinQuietHours(prefs?: Partial<NotificationPreferences>, now: Date = new Date()): boolean {
  if (!prefs?.quietHoursEnabled) return false;
  try {
    const start = prefs.quietHoursStart || '22:00';
    const end = prefs.quietHoursEnd || '07:00';

    const [startH, startM] = start.split(':').map(Number);
    const [endH, endM] = end.split(':').map(Number);

    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;

    if (startMinutes <= endMinutes) {
      return currentMinutes >= startMinutes && currentMinutes < endMinutes;
    }
    // Overnight window (e.g. 22:00 to 07:00)
    return currentMinutes >= startMinutes || currentMinutes < endMinutes;
  } catch {
    return false;
  }
}

/**
 * Gets or creates persistent client device token
 */
export function getOrCreateClientDeviceToken(): string {
  try {
    let token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) {
      token = `web_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    }
    return token;
  } catch {
    return `session_${Date.now()}`;
  }
}

/**
 * Registers service worker for Web Push & FCM
 */
export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const reg = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/',
    });
    return reg;
  } catch (err) {
    console.warn('Service worker registration note:', err);
    return null;
  }
}

/**
 * Requests browser push notification permission and registers device token
 */
export async function requestAndRegisterPushToken(userId: string): Promise<{
  granted: boolean;
  token?: string;
  error?: string;
}> {
  if (!('Notification' in window)) {
    return { granted: false, error: 'Push notifications are not supported by this browser.' };
  }

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { granted: false, error: 'Push notification permission was denied or dismissed.' };
    }

    await registerPushServiceWorker();
    const token = getOrCreateClientDeviceToken();

    // Register token with backend server
    const platform = /android/i.test(navigator.userAgent)
      ? 'android'
      : /iphone|ipad|ipod/i.test(navigator.userAgent)
        ? 'ios'
        : 'web';

    const regPayload: DeviceTokenRegistration = {
      token,
      userId,
      platform,
      deviceName: `${platform.toUpperCase()} Browser`,
      userAgent: navigator.userAgent,
      registeredAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      active: true,
    };

    await fetch('/api/notifications/device-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(regPayload),
    });

    return { granted: true, token };
  } catch (err) {
    return {
      granted: false,
      error: err instanceof Error ? err.message : 'Failed to register push device token.',
    };
  }
}
