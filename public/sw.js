// Walink PWA Service Worker (walink.ma & wclient.walink.ma)
const CACHE_NAME = "walink-v5";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Handle Background Web Push Notifications (Android WebAPK + iOS WebClip lock screen)
self.addEventListener("push", (event) => {
  let data = {
    title: "Walink • والينك",
    body: "لديك عرض أو تحديث جديد على بطاقة الوفاء الخاصة بك",
    icon: "/icon-192.png?v=2",
    badge: "/badge-96.png?v=2",
    tag: "",
    renotify: true,
    dir: "rtl",
    lang: "ar",
    url: "",
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        data = { ...data, ...parsed };
      }
    } catch {
      const txt = event.data.text();
      if (txt) data.body = txt;
    }
  }

  const uniqueTag =
    typeof data.tag === "string" && data.tag.trim()
      ? data.tag.trim()
      : `walink-${Date.now()}`;

  const options = {
    body: data.body,
    icon: data.icon || "/icon-192.png?v=2",
    badge: data.badge || "/badge-96.png?v=2",
    tag: uniqueTag,
    renotify: true,
    dir: data.dir || "rtl",
    lang: data.lang || "ar",
    vibrate: [200, 100, 200],
    data: {
      url: data.url && data.url !== "/" ? data.url : "/wallet",
    },
  };

  event.waitUntil(self.registration.showNotification(data.title, options));
});

// Open or focus exact store card URL inside unified installed Android/iOS PWA (/wallet?store=...)
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = event.notification.data?.url;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clientList) => {
        let targetUrl = `${self.location.origin}/wallet`;
        if (typeof rawUrl === "string" && rawUrl && rawUrl !== "/") {
          try {
            targetUrl = new URL(rawUrl, self.location.origin).href;
          } catch {
            targetUrl = `${self.location.origin}/wallet`;
          }
        }

        const targetParsed = new URL(targetUrl);
        const isMerchantTarget = targetParsed.pathname.startsWith("/m/");

        // Prefer already-open matching window (/m/ for merchant PWA, /wallet or /pass/ for wallet)
        for (const client of clientList) {
          try {
            const clientParsed = new URL(client.url);
            const matchesScope = isMerchantTarget
              ? clientParsed.pathname.startsWith("/m/")
              : clientParsed.pathname.startsWith("/wallet") ||
                clientParsed.pathname.startsWith("/pass/");

            if (clientParsed.origin === self.location.origin && matchesScope) {
              if (client.url !== targetUrl && "navigate" in client) {
                try {
                  await client.navigate(targetUrl);
                } catch (navErr) {
                  console.warn("[SW] Client navigate fallback:", navErr);
                }
              }
              if ("focus" in client) {
                return client.focus();
              }
            }
          } catch (urlErr) {
            console.warn("[SW] Ignored unparseable client URL:", urlErr);
          }
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

// Bridge message from active web pass page when document becomes hidden or badge clears
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "CLEAR_BADGE") {
    const clearTasks = [];
    if (self.registration && typeof self.registration.getNotifications === "function") {
      clearTasks.push(
        self.registration
          .getNotifications()
          .then((list) => list.forEach((n) => n.close()))
          .catch(() => {})
      );
    }
    if (self.navigator && typeof self.navigator.clearAppBadge === "function") {
      clearTasks.push(
        Promise.resolve(self.navigator.clearAppBadge()).catch(() => {})
      );
    }
    event.waitUntil(Promise.all(clearTasks));
    return;
  }

  if (event.data && event.data.type === "SHOW_NOTIFICATION") {
    const { title, body, icon, url, dir, lang, tag } = event.data;
    const options = {
      body: body || "",
      icon: icon || "/icon-192.png?v=2",
      badge: "/badge-96.png?v=2",
      dir: dir || (lang === "ar" ? "rtl" : "ltr"),
      lang: lang || "ar",
      tag: tag || `walink-alert-${Date.now()}`,
      renotify: true,
      vibrate: [200, 100, 200],
      data: { url: url && url !== "/" ? url : "/wallet" },
    };
    event.waitUntil(
      self.registration.showNotification(title || "Walink", options)
    );
  }
});
