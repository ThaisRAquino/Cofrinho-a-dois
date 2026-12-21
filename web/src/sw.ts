/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;

// Deixa o app abrir rápido e funcionar sem internet (só a "casca"; os dados vêm do servidor).
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/ws/] }));

self.addEventListener('install', () => void self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Notificação chegando do servidor.
self.addEventListener('push', (event) => {
  let data: { title?: string; body?: string; url?: string; tag?: string; silent?: boolean } = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { body: event.data?.text() };
  }
  event.waitUntil(
    self.registration.showNotification(data.title ?? 'Cofrinho a Dois', {
      body: data.body ?? '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: data.tag,
      // Aviso novo com a mesma tag substitui o antigo, mas toca de novo (senão chegaria em silêncio).
      renotify: !!data.tag && !data.silent,
      silent: !!data.silent,
      data: { url: data.url ?? '/' },
      lang: 'pt-BR',
    } as NotificationOptions),
  );
});

// Tocar na notificação abre o app na página do aviso (ou traz o app para frente se já estiver aberto).
// O app pede a digital/senha antes de mostrar qualquer dado.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data?.url as string) ?? '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const app = all.find((c) => new URL(c.url).origin === self.location.origin);
      if (app) {
        try {
          const focused = await app.focus();
          await (focused ?? app).navigate(url);
          return;
        } catch {
          /* se não der para levar a janela aberta até a página, abre uma nova */
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
