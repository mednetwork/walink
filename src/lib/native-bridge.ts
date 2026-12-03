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

export async function registerNativePushNotifications(): Promise<{
  granted: boolean;
  token?: string;
}> {
  if (!isCapacitorNative()) {
    return { granted: false };
  }
  const push = getCapacitorRuntime()?.Plugins?.PushNotifications;
  if (!push?.requestPermissions || !push?.register) {
    return { granted: false };
  }
  try {
    let status = await push.checkPermissions?.();
    if (status?.receive !== "granted") {
      status = await push.requestPermissions();
    }
    if (status?.receive !== "granted") {
      return { granted: false };
    }
    const tokenPromise = new Promise<string | undefined>((resolve) => {
      const timer = window.setTimeout(() => resolve(undefined), 3500);
      void Promise.resolve(
        push.addListener?.("registration", (ev) => {
          window.clearTimeout(timer);
          const val = Reflect.get(ev, "value");
          resolve(typeof val === "string" ? val : undefined);
        })
      );
      void Promise.resolve(
        push.addListener?.("registrationError", () => {
          window.clearTimeout(timer);
          resolve(undefined);
        })
      );
    });
    await push.register();
    const token = await tokenPromise;
    return { granted: true, token };
  } catch {
    return { granted: false };
  }
}

export async function initNativeShell(handlers?: {
  onDeepLink?: (url: string) => void;
  onBackButton?: () => boolean;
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

  return () => {
    for (const h of handles) {
      void h.remove().catch(() => {});
    }
  };
}
