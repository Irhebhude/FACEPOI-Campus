// FACEPOI CAMPUS — Firebase Cloud Messaging & Web Push Service Worker
/* eslint-disable no-restricted-globals */

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { title: 'FACEPOI CAMPUS Alert', body: event.data.text() };
    }
  }

  const title = data.notification?.title || data.title || 'FACEPOI CAMPUS';
  const options = {
    body: data.notification?.body || data.body || 'You have a new campus notification.',
    icon: '/facepoi-campus-logo-120.png',
    badge: '/facepoi-campus-logo-120.png',
    vibrate: [200, 100, 200],
    data: {
      url: data.data?.url || data.actionUrl || '/',
      id: data.data?.id || data.id,
    },
    actions: [
      { action: 'open', title: 'Open' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') {
    return;
  }

  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          if ('navigate' in client && targetUrl !== '/') {
            client.navigate(targetUrl);
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
