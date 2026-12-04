"use client";

export type CapacitorPlatform = "ios" | "android" | "web";

interface HapticsPlugin {
  impact?: (opts: { style: "LIGHT" | "MEDIUM" | "HEAVY" }) => Promise<void>;
  notification?: (opts: {
    type: "SUCCESS" | "WARNING" | "ERROR";
  }) => Promise<void>;
}

interface StatusBarPlugin {
  setStyle?: (opts: { style: "DARK" | "LIGHT" | "DEFAULT" }) => Promise<void>;
  setBackgroundColor?: (opts: { color: string }) => Promise<void>;
  setOverlaysWebView?: (opts: { overlay: boolean }) => Promise<void>;
}

interface SplashScreenPlugin {
  hide?: (opts?: { fadeOutDuration?: number }) => Promise<void>;
}

interface PluginListenerHandle {
  remove: () => Promise<void>;
}

interface AppPlugin {
  addListener?: (
    eventName: string,
    listenerFunc: (event: Record<string, unknown>) => void
  ) => Promise<PluginListenerHandle> | PluginListenerHandle;
}

interface PushNotificationsPlugin {
  checkPermissions?: () => Promise<{ receive?: string }>;
  requestPermissions?: () => Promise<{ receive?: string }>;
  register?: () => Promise<void>;
  removeAllDeliveredNotifications?: () => Promise<void>;
  createChannel?: (opts: {
    id: string;
    name: string;
    description?: string;
    importance?: number;
    visibility?: number;
    sound?: string;
    vibration?: boolean;
  }) => Promise<void>;
  addListener?: (
    eventName: string,
    listenerFunc: (event: Record<string, unknown>) => void
  ) => Promise<PluginListenerHandle> | PluginListenerHandle;
}

interface CapacitorPluginsMap {
  Haptics?: HapticsPlugin;
  StatusBar?: StatusBarPlugin;
  SplashScreen?: SplashScreenPlugin;
  App?: AppPlugin;
  PushNotifications?: PushNotificationsPlugin;
}

interface CapacitorRuntime {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: CapacitorPluginsMap;
}

function getCapacitorRuntime(): CapacitorRuntime | null {
  if (typeof window === "undefined") {
    return null;
  }
  const candidate = Reflect.get(window, "Capacitor");
  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }
  return candidate as CapacitorRuntime;
}

/**
 * Detects whether the web app is running inside a native Capacitor iOS/Android shell.
 */
export function isCapacitorNative(): boolean {
  const cap = getCapacitorRuntime();
  if (!cap) return false;
  try {
    if (typeof cap.isNativePlatform === "function") {
      return Boolean(cap.isNativePlatform());
    }
    const platform =
      typeof cap.getPlatform === "function" ? cap.getPlatform() : "web";
    return platform === "ios" || platform === "android";
  } catch {
    return false;
  }
}

export function getCapacitorPlatform(): CapacitorPlatform {
  const cap = getCapacitorRuntime();
  if (!cap || typeof cap.getPlatform !== "function") {
    return "web";
  }
  const p = cap.getPlatform();
  if (p === "ios" || p === "android") {
    return p;
  }
  return "web";
}

export async function triggerNativeHaptic(
  kind: "light" | "medium" | "heavy" | "success" | "warning" | "error" = "light"
): Promise<void> {
  if (!isCapacitorNative()) return;
  const haptics = getCapacitorRuntime()?.Plugins?.Haptics;
  if (!haptics) return;
  try {
    if (kind === "success" || kind === "warning" || kind === "error") {
      const type =
        kind === "success"
          ? "SUCCESS"
          : kind === "warning"
            ? "WARNING"
            : "ERROR";
      await haptics.notification?.({ type });
      return;
    }
    const style =
      kind === "heavy" ? "HEAVY" : kind === "medium" ? "MEDIUM" : "LIGHT";
    await haptics.impact?.({ style });
  } catch {
    // Non-fatal native haptic fallback
  }
}

export interface NativePushDeviceInfo {
  platform: "ios" | "android";
  token: string;
}

let cachedNativePushDevice: NativePushDeviceInfo | null = null;
let listenersInitialized = false;
let latestTokenCallback: ((device: NativePushDeviceInfo) => void) | null = null;

export function getCachedNativePushDevice(): NativePushDeviceInfo | null {
  return cachedNativePushDevice;
}

export const NATIVE_PUSH_RECEIVED_EVENT = "walink:native-push-received";

export function isValidRelativeAppUrl(rawUrl: unknown): rawUrl is string {
  return (
    typeof rawUrl === "string" &&
    rawUrl.startsWith("/") &&
    !rawUrl.startsWith("//")
  );
}

export async function registerNativePushNotifications(
  onToken?: (device: NativePushDeviceInfo) => void
): Promise<{
  granted: boolean;
  platform?: "ios" | "android";
  token?: string;
}> {
  if (onToken) {
    latestTokenCallback = onToken;
  }
  if (!isCapacitorNative()) {
    return { granted: false };
  }
  const platform = getCapacitorPlatform();
  if (platform !== "ios" && platform !== "android") {
    return { granted: false };
  }

  const push = getCapacitorRuntime()?.Plugins?.PushNotifications;
  if (!push?.requestPermissions || !push?.register) {
    return { granted: false };
  }

  try {
    if (platform === "android" && push.createChannel) {
      await push
        .createChannel({
          id: "walink_loyalty",
          name: "Walink Loyalty",
          description: "Stamps, cashback, rewards, and store updates",
          importance: 4,
          visibility: 1,
          sound: "default",
          vibration: true,
        })
        .catch(() => {});
    }

    let status = await push.checkPermissions?.();
    if (status?.receive !== "granted") {
      status = await push.requestPermissions();
    }
    if (status?.receive !== "granted") {
      return { granted: false };
    }

    if (cachedNativePushDevice) {
      latestTokenCallback?.(cachedNativePushDevice);
      return {
        granted: true,
        platform: cachedNativePushDevice.platform,
        token: cachedNativePushDevice.token,
      };
    }

    const tokenPromise = new Promise<string | undefined>((resolve) => {
      const timer = window.setTimeout(() => resolve(undefined), 5000);
      if (!listenersInitialized) {
        listenersInitialized = true;
        void Promise.resolve(
          push.addListener?.("registration", (ev) => {
            window.clearTimeout(timer);
            const val = Reflect.get(ev, "value");
            if (typeof val === "string" && val.trim().length >= 32) {
              const info: NativePushDeviceInfo = {
                platform,
                token: val.trim(),
              };
              cachedNativePushDevice = info;
              latestTokenCallback?.(info);
              resolve(info.token);
            } else {
              resolve(undefined);
            }
          })
        );
        void Promise.resolve(
          push.addListener?.("registrationError", () => {
            window.clearTimeout(timer);
            resolve(undefined);
          })
        );
      }
    });

    await push.register();
    const token = await tokenPromise;
    return { granted: true, platform, token };
  } catch {
    return { granted: false };
  }
}

export async function syncNativePushTokenToServer(
  locale: string,
  explicitDevice?: NativePushDeviceInfo | null
): Promise<boolean> {
  if (!isCapacitorNative()) return false;
  const device = explicitDevice || cachedNativePushDevice;
  if (!device?.token) return false;
  try {
    const res = await fetch("/api/wallet/push-device", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        platform: device.platform,
        token: device.token,
        locale,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function unregisterNativePushTokenFromServer(): Promise<void> {
  if (!isCapacitorNative() || !cachedNativePushDevice?.token) return;
  try {
    await fetch("/api/wallet/push-device", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ token: cachedNativePushDevice.token }),
    });
  } catch {
    // Non-fatal on logout
  }
}

/**
 * Clears home-screen app icon badges and delivered tray notifications
 * across Capacitor native iOS/Android shells and installed Web PWAs.
 */
export async function clearNativeAppBadge(): Promise<void> {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return;
  }

  try {
    const clearFn = Reflect.get(navigator, "clearAppBadge");
    if (typeof clearFn === "function") {
      await Promise.resolve(Reflect.apply(clearFn, navigator, [])).catch(() => {});
    }
  } catch {
    // Unsupported in current browser context
  }

  try {
    navigator.serviceWorker?.controller?.postMessage({ type: "CLEAR_BADGE" });
  } catch {
    // Non-fatal service worker messaging fallback
  }

  if (!isCapacitorNative()) {
    return;
  }

  const push = getCapacitorRuntime()?.Plugins?.PushNotifications;
  if (!push?.removeAllDeliveredNotifications) {
    return;
  }

  try {
    const perm = await push.checkPermissions?.().catch(() => undefined);
    if (perm?.receive && perm.receive !== "granted") {
      return;
    }

    if (
      !cachedNativePushDevice &&
      getCapacitorPlatform() === "ios" &&
      push.register
    ) {
      await push.register().catch(() => {});
    }

    await push.removeAllDeliveredNotifications().catch(() => {});
  } catch {
    // Non-fatal native badge clear fallback
  }
}

export async function initNativeShell(handlers?: {
  onDeepLink?: (url: string) => void;
  onBackButton?: () => boolean;
  onPushTap?: (relativePath: string) => void;
}): Promise<() => void> {
  if (!isCapacitorNative()) {
    return () => {};
  }

  const plugins = getCapacitorRuntime()?.Plugins;
  const handles: PluginListenerHandle[] = [];

  try {
    await plugins?.StatusBar?.setStyle?.({ style: "LIGHT" });
    if (getCapacitorPlatform() === "android") {
      await plugins?.StatusBar?.setBackgroundColor?.({ color: "#EFEAE4" });
      await plugins?.StatusBar?.setOverlaysWebView?.({ overlay: false });
    }
  } catch {
    // Ignore status bar unsupported errors
  }

  try {
    await plugins?.SplashScreen?.hide?.({ fadeOutDuration: 200 });
  } catch {
    // Ignore splash screen errors
  }

  if (plugins?.App?.addListener) {
    if (handlers?.onDeepLink) {
      try {
        const handle = await plugins.App.addListener("appUrlOpen", (event) => {
          const url = Reflect.get(event, "url");
          if (typeof url === "string" && url.trim()) {
            handlers.onDeepLink?.(url.trim());
          }
        });
        if (handle) handles.push(handle);
      } catch {
        // ignore listener failure
      }
    }

    if (handlers?.onBackButton) {
      try {
        const handle = await plugins.App.addListener("backButton", (event) => {
          const handled = handlers.onBackButton?.();
          if (handled) return;
          const canGoBack = Reflect.get(event, "canGoBack");
          if (canGoBack === true && window.history.length > 1) {
            window.history.back();
          }
        });
        if (handle) handles.push(handle);
      } catch {
        // ignore listener failure
      }
    }
  }

  if (plugins?.PushNotifications?.addListener) {
    try {
      const recvHandle = await plugins.PushNotifications.addListener(
        "pushNotificationReceived",
        (notification) => {
          window.dispatchEvent(
            new CustomEvent(NATIVE_PUSH_RECEIVED_EVENT, {
              detail: notification,
            })
          );
        }
      );
      if (recvHandle) handles.push(recvHandle);
    } catch {
      // Ignore foreground push listener error
    }

    if (handlers?.onPushTap) {
      try {
        const handle = await plugins.PushNotifications.addListener(
          "pushNotificationActionPerformed",
          (event) => {
            const notification = Reflect.get(event, "notification");
            if (!notification || typeof notification !== "object") return;
            const data = Reflect.get(notification as object, "data");
            if (!data || typeof data !== "object") return;
            const rawUrl = Reflect.get(data as object, "url");
            if (isValidRelativeAppUrl(rawUrl)) {
              handlers.onPushTap?.(rawUrl);
            }
          }
        );
        if (handle) handles.push(handle);
      } catch {
        // Ignore notification tap listener error
      }
    }
  }

  return () => {
    for (const h of handles) {
      void h.remove().catch(() => {});
    }
  };
}
